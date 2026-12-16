// Why a value was masked, as remembered (vault.ts Entry.basis): set once when it is first added,
// kept through saving, loading, merging kinds and forgetting others; never filled in for an older
// entry. Values are built from fragments, as in test/basis.test.ts.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WORDS } from '../src/bip39-words.ts';
import { decodedTwin } from '../src/decode.ts';
import { Detector, type Kind } from '../src/detect.ts';
import { forgetLabels } from '../src/forget.ts';
import { maskRequest } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import { VaultFile } from '../src/store.ts';
import { type Entry, Ledger, type Slot, Vault } from '../src/vault.ts';

const EMAIL = ['tbm', 'fake'].join('.') + '@' + ['mail', 'example', 'com'].join('.');
const PHONE = ['010', '2345', '6789'].join('-');
const PW = 'Zq' + '%40' + 'xY7pLm3kQ';

const basisOf = (v: Vault, value: string) => v.entries().find((e) => e.value === value)?.basis;
const req = (content: unknown) => ({ model: 'm', messages: [{ role: 'user', content }] });
const ctx = (opts: ConstructorParameters<typeof Detector>[0] = {}) => ({ vault: new Vault(), ledger: new Ledger(), detector: new Detector(opts) });
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'trustbutmask-basis-'));
  test.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

// --- the vault ---

test('vault: the basis is set when a value is added, and never changed after', () => {
  const v = new Vault();
  const label = v.add(EMAIL, 'EMAIL', { basis: 'shape' });
  // Found again as another kind: the kind is kept beside it, the basis stays the first one.
  assert.equal(v.add(EMAIL, 'SECRET', { basis: 'keyword' }), label);
  assert.deepEqual(v.get(label), { value: EMAIL, kind: 'EMAIL', from: ['EMAIL', 'SECRET'], basis: 'shape' });
  // The copy made before merging kinds (the file first) carries it too.
  const merged = v.slotsWithKinds([{ value: EMAIL, kind: 'PHONE' }]);
  assert.deepEqual(merged, [{ value: EMAIL, kind: 'EMAIL', from: ['EMAIL', 'SECRET', 'PHONE'], basis: 'shape' }]);
  // A copy (the masking preview) changes nothing in the vault it came from.
  const copy = new Vault(v.slots());
  copy.add(EMAIL, 'PHONE', { basis: 'checksum' });
  assert.deepEqual(v.get(label)?.from, ['EMAIL', 'SECRET']);
  assert.equal(copy.get(label)?.basis, 'shape');
});

test('vault: an older entry has none and gets none; a name it does not know is kept; a damaged one dropped', () => {
  const slots = [
    { value: EMAIL, kind: 'EMAIL' },
    { value: PHONE, kind: 'PHONE', basis: 'someday' },
    { value: 'x' + PW, kind: 'SECRET', basis: 42 },
    { value: 'y' + PW, kind: 'SECRET', basis: 'b'.repeat(41) },
  ] as unknown as Slot[];
  const v = new Vault(slots);
  v.add(EMAIL, 'EMAIL', { basis: 'shape' }); // found again: not filled in
  assert.equal(basisOf(v, EMAIL), undefined);
  assert.equal(basisOf(v, PHONE), 'someday');
  // Dropped, the value and its label stay.
  assert.deepEqual(v.slots().slice(2), [{ value: 'x' + PW, kind: 'SECRET' }, { value: 'y' + PW, kind: 'SECRET' }]);
  assert.equal(v.labelOf('y' + PW)?.slice(1, -1), 'SECRET_2');
  // Saved and loaded: as they were.
  const store = new VaultFile(join(tempDir(), 'vault.bin'), randomBytes(32));
  store.save(v.slots());
  assert.deepEqual(new Vault(store.load()).slots(), v.slots());
  assert.equal(basisOf(new Vault(store.load()), PHONE), 'someday');
});

test('vault: forgetting one value keeps the others with their basis; truncate too', () => {
  const v = new Vault();
  v.add(EMAIL, 'EMAIL', { basis: 'shape' });
  const second = 'z' + EMAIL;
  v.add(second, 'EMAIL', { basis: 'learned' });
  const { kept } = forgetLabels(v.slots(), [v.labelOf(EMAIL)!]);
  assert.deepEqual(kept, [{ kind: 'EMAIL', gone: true }, { value: second, kind: 'EMAIL', basis: 'learned' }]);
  const after = new Vault(kept);
  assert.equal(after.labelOf(second)?.slice(1, -1), 'EMAIL_2');
  assert.equal(basisOf(after, second), 'learned');
  const n = v.slotCount;
  v.add(PHONE, 'PHONE', { basis: 'shape' });
  v.truncate(n);
  assert.deepEqual(v.slots().map((s) => (s as Entry).basis), ['shape', 'learned']);
});

// --- requests ---

test('mask: a found value keeps its rule basis; its decoded twin is another spelling (variant)', () => {
  const c = ctx();
  maskRequest(req(`mail ${EMAIL} password=${PW}`), c);
  assert.equal(basisOf(c.vault, EMAIL), 'shape');
  assert.equal(basisOf(c.vault, PW), 'keyword');
  assert.equal(basisOf(c.vault, decodedTwin(PW)!), 'variant', 'not the password’s basis');
});

test('mask: a form (Rule.also) takes the rule’s basis; a value of a skipped kind the first rule’s', () => {
  const road = ['서울특별시 강남구 ', '시험', '로 ', '15', '2'].join('');
  const c = ctx();
  maskRequest(req(`${road}(시험회관)`), c);
  assert.deepEqual(c.vault.entries().map((e) => e.basis), ['keyword', 'keyword']);
  // Found first as a password (SECRET, left unprotected), kept for being a phone number too.
  const s = ctx({ skipKinds: ['SECRET'] });
  maskRequest(req(`ADMIN_PASSWORD=${PHONE}`), s);
  assert.deepEqual(s.vault.entries().map((e) => [e.kind, e.from, e.basis]), [['SECRET', ['SECRET', 'PHONE'], 'keyword']]);
});

test('mask: the user’s lists, a run of overlapping values, an answer to a question', () => {
  const c = ctx({ dictionary: ['Tbmproject Blue', 'Blue Tbmfalcon'], domains: ['corp.example'] });
  maskRequest(req('see Tbmproject Blue Tbmfalcon at admin.corp.example'), c);
  assert.equal(basisOf(c.vault, 'Tbmproject Blue'), 'dictionary');
  assert.equal(basisOf(c.vault, 'Blue Tbmfalcon'), 'dictionary');
  assert.equal(basisOf(c.vault, 'Tbmproject Blue Tbmfalcon'), 'run');
  assert.equal(basisOf(c.vault, 'corp.example'), 'domain');
  assert.equal(basisOf(c.vault, 'admin.corp.example'), 'domain');
  // A secret typed as the answer to a question asking for one: the question is the words around it.
  const pw = ['Tbm', 'Ans', '7wer', 'Q9z'].join('');
  const input = { questions: [{ question: 'DB 비밀번호를 입력해 주세요.', header: 'h', multiSelect: false, options: [{ label: '건너뜀', description: 'd' }] }] };
  const body = {
    model: 'm',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'AskUserQuestion', input }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: `The user answered: "DB 비밀번호를 입력해 주세요."="${pw}". Read the answers carefully.` }] },
    ],
  };
  const a = ctx();
  maskRequest(body, a);
  assert.equal(basisOf(a.vault, pw), 'keyword');
});

test('mask: written forms of a remembered value are variants (URL-encoded, base64 kept as SECRET)', () => {
  const c = ctx();
  const encoded = encodeURIComponent(EMAIL);
  const b64 = Buffer.from(`to: ${EMAIL}\n`).toString('base64');
  maskRequest(req(`next=${encoded} data ${b64}`), c);
  assert.equal(basisOf(c.vault, EMAIL), 'shape', 'found in a decoded copy: its rule basis');
  assert.equal(basisOf(c.vault, encoded), 'variant');
  // The base64 run that holds the address, kept as SECRET with what it holds.
  const written = c.vault.entries().find((e) => e.kind === 'SECRET');
  assert.ok(written && b64.includes(written.value), written?.value);
  assert.deepEqual([written.from, written.basis], [['EMAIL'], 'variant']);
});

test('mask: a remembered number or seed phrase written again another way is a variant', () => {
  const c = ctx();
  const account = ['110', '123', '456789'].join('-');
  maskRequest(req(`계좌 ${account}`), c);
  assert.equal(basisOf(c.vault, account), 'keyword');
  const spaced = account.replaceAll('-', ' ');
  maskRequest(req(`ref ${spaced} end`), c);
  assert.equal(basisOf(c.vault, spaced), 'variant');
  // A phrase found by a word before it, then written one word a line with nothing around it.
  const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
  const entropy = sha256(Buffer.from('tbm-basis-seed')).subarray(0, 16);
  const bin = (b: Uint8Array) => [...b].map((x) => x.toString(2).padStart(8, '0')).join('');
  const words = (bin(entropy) + bin(sha256(entropy)).slice(0, 4)).match(/.{11}/g)!.map((x) => WORDS[parseInt(x, 2)]);
  maskRequest(req(`mnemonic: ${words.join(' ')}`), c);
  assert.equal(basisOf(c.vault, words.join(' ')), 'both');
  maskRequest(req(words.join('\n')), c);
  assert.equal(basisOf(c.vault, words.join('\n')), 'variant');
  // A remembered address as one integer, and in hex.
  const ip = new Vault();
  ip.add([10, 20, 30, 40].join('.'), 'PRIVATE_IP', { basis: 'shape' });
  const n = 10 * 2 ** 24 + 20 * 2 ** 16 + 30 * 2 ** 8 + 40;
  maskRequest(req(`ping ${n} and 0x${n.toString(16)}`), { vault: ip, ledger: new Ledger(), detector: new Detector() });
  assert.equal(basisOf(ip, String(n)), 'variant');
  assert.equal(basisOf(ip, '0x' + n.toString(16)), 'variant');
});

test('vault: two remembered values overlapping in a text are masked as one run', () => {
  const v = new Vault();
  v.add('Tbmalpha Blue', 'DICT', { basis: 'dictionary' });
  v.add('Blue Tbmgamma', 'DICT', { basis: 'dictionary' });
  v.mask('see Tbmalpha Blue Tbmgamma here');
  assert.equal(basisOf(v, 'Tbmalpha Blue Tbmgamma'), 'run');
});

// --- the proxy's own paths: what the file holds after a restart ---

function proxy(opts: Partial<Parameters<typeof createProxy>[0]>) {
  const store = new VaultFile(join(tempDir(), 'vault.bin'), randomBytes(32));
  const fetch = (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as unknown as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, store, ...opts });
  const reloaded = () => new Vault(store.load());
  return { p, reloaded };
}

test('proxy: values from files (learned), their decoded twins (variant), this computer (machine)', () => {
  const d = tempDir();
  writeFileSync(join(d, '.env'), `DB_PASSWORD=${PW}\n`);
  const { reloaded } = proxy({ learn: [join(d, '.env')], machine: { git: ['Avery Quill'] } });
  const v = reloaded();
  assert.equal(basisOf(v, PW), 'learned');
  assert.equal(basisOf(v, decodedTwin(PW)!), 'variant');
  const names = v.entries().filter((e) => e.kind === ('NAME' satisfies Kind));
  assert.ok(names.length > 0);
  for (const e of names) assert.equal(e.basis, 'machine', e.value);
});
