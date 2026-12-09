import assert from 'node:assert/strict';
import { createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import type { ShadowResult } from '../src/shadow.ts';
import { deriveKey, rejectMac, ShadowFile, shadowPath, type ShadowState } from '../src/shadow-store.ts';
import { ShadowWatch, type ShadowCandidate } from '../src/shadow-watch.ts';
import { VaultFile } from '../src/store.ts';
import { tempDir } from './tmp.ts';

// Fake names: obviously made up.
const NAME1 = '김가짜';
const NAME2 = '남궁가짜';
// A fake address: no such place.
const ADDR1 = '가짜시 가짜구 가짜로 12';
// A fake organization: no such company.
const ORG1 = '가짜전자공업';
// A fake secret and a fake internal number, built here so the file holds neither whole.
const SECRET1 = ['fake', 'Shadow', 'Pass', '7q'].join('');
const ID1 = ['CUST', '000123'].join('-');
const DAY = 86_400_000;

const cand = (value: string, over: Partial<ShadowCandidate> = {}): ShadowCandidate => ({ value, context: 'prose', score: 0.9, before: '앞 ', after: ' 뒤', at: 1, last: 1, seen: 1, ...over });

test('ShadowFile: kept encrypted under a key derived from the vault key, read back; another key cannot read it; removed with its temp file', () => {
  const dir = tempDir();
  const vaultKey = randomBytes(32);
  const vault = new VaultFile(join(dir, 'vault.bin'), vaultKey);
  // Derived per use, never the vault key itself.
  const fileKey = vault.deriveKey('shadow-file');
  assert.deepEqual(fileKey, deriveKey(vaultKey, 'shadow-file'));
  assert.notDeepEqual(fileKey, vaultKey);
  assert.notDeepEqual(fileKey, deriveKey(vaultKey, 'shadow-reject'));
  const path = shadowPath(join(dir, 'vault.bin'));
  assert.equal(path, join(dir, 'shadow.bin'));
  const f = new ShadowFile(path, fileKey);
  assert.deepEqual(f.load(), { candidates: [], rejected: [], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} });
  const mac = rejectMac(deriveKey(vaultKey, 'shadow-reject'), NAME2);
  f.save({ candidates: [cand(NAME1)], rejected: [mac] });
  assert.ok(!readFileSync(path).toString('utf8').includes(NAME1));
  assert.deepEqual(f.load(), { candidates: [cand(NAME1)], rejected: [mac], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} });
  assert.throws(() => new ShadowFile(path, deriveKey(randomBytes(32), 'shadow-file')).load());
  writeFileSync(`${path}.tmp`, 'x');
  f.remove();
  assert.ok(!existsSync(path) && !existsSync(`${path}.tmp`));
});

test('ShadowFile: entries of a shape it does not know are left out, the rest kept', () => {
  const dir = tempDir();
  const key = deriveKey(randomBytes(32), 'shadow-file');
  const f = new ShadowFile(join(dir, 'shadow.bin'), key);
  const odd = [cand(NAME1), { ...cand(NAME2), context: 'novel' }, { ...cand('가나다'), seen: 0 }, { ...cand('나다라'), before: 'x'.repeat(500) }, { ...cand('라마바'), kind: 'phone' }, cand(ADDR1, { kind: 'address' }), cand(ORG1, { kind: 'org' }), cand(SECRET1, { kind: 'secret' }), cand(ID1, { kind: 'id' }), null, 'text'];
  f.save({ candidates: odd as ShadowCandidate[], rejected: ['short', 'A'.repeat(44)] });
  // An address, an organization, a secret and a number keep their kind; a kind this version does not know is left out with its entry.
  assert.deepEqual(f.load(), { candidates: [cand(NAME1), cand(ADDR1, { kind: 'address' }), cand(ORG1, { kind: 'org' }), cand(SECRET1, { kind: 'secret' }), cand(ID1, { kind: 'id' })], rejected: ['A'.repeat(44)], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} });
  // On disk the other kinds are apart, with no kind: a version from before them ignores them
  // instead of reading them as names.
  const buf = readFileSync(join(dir, 'shadow.bin'));
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  const raw = JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8'));
  assert.ok(!raw.candidates.some((c: ShadowCandidate | null) => [ADDR1, ORG1, SECRET1, ID1].includes(c?.value ?? '') || ['address', 'org', 'secret', 'id'].includes(c?.kind ?? '')));
  assert.deepEqual(raw.addressCandidates.map((c: ShadowCandidate) => [c.value, 'kind' in c]), [[ADDR1, false]]);
  assert.deepEqual(raw.orgCandidates.map((c: ShadowCandidate) => [c.value, 'kind' in c]), [[ORG1, false]]);
  assert.deepEqual(raw.secretCandidates.map((c: ShadowCandidate) => [c.value, 'kind' in c]), [[SECRET1, false]]);
  assert.deepEqual(raw.idCandidates.map((c: ShadowCandidate) => [c.value, 'kind' in c]), [[ID1, false]]);
});

function fakeModel() {
  return {
    async spans(text: string): Promise<ShadowResult> {
      return { spans: [...text.matchAll(/[가-힣]{3,4}/g)].map((m) => ({ s: m.index, e: m.index + m[0].length, score: 0.9, kind: 'name' as const })) };
    },
  };
}

function memoryPersist(initial?: ShadowState) {
  const saves: (ShadowState | 'removed')[] = [];
  let state = initial ?? { candidates: [], rejected: [] };
  let fail = false;
  return {
    saves,
    last: () => saves.filter((x): x is ShadowState => x !== 'removed').at(-1)!,
    setFail: (f: boolean) => (fail = f),
    persist: {
      load: () => state,
      save: (s: ShadowState) => {
        if (fail) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        saves.push(structuredClone(s));
        state = structuredClone(s);
      },
      remove: () => {
        if (fail) throw Object.assign(new Error('denied'), { code: 'EACCES' });
        saves.push('removed');
        state = { candidates: [], rejected: [] };
      },
    },
  };
}

const item = (text: string) => [{ text, context: 'prose' as const }];

test('ShadowWatch: candidates survive a restart, with their sightings; old ones are dropped at load', async () => {
  let now = 100 * DAY;
  const m = memoryPersist({ candidates: [cand('옛사람', { last: 5 * DAY })], rejected: [] });
  const w = new ShadowWatch({ model: fakeModel(), persist: m.persist, now: () => now, saveDelayMs: 0 });
  // Not seen for 95 days: gone, and with nothing left the file goes too.
  assert.deepEqual(w.candidates(), []);
  assert.deepEqual(m.saves, ['removed']);
  w.watch(item(`${NAME1} 왔다`));
  await w.idle();
  now += DAY;
  w.watch(item(`다시 ${NAME1}`));
  await w.idle();
  const again = new ShadowWatch({ model: fakeModel(), persist: m.persist, now: () => now });
  const c = again.candidates().find((x) => x.value === NAME1)!;
  assert.deepEqual([c.at, c.last, c.seen], [100 * DAY, 101 * DAY, 2]);
});

test('ShadowWatch: a value judged not a name is kept only as an HMAC and does not come back, even after a restart', async () => {
  const key = deriveKey(randomBytes(32), 'shadow-reject');
  const mac = (v: string) => rejectMac(key, v);
  const m = memoryPersist();
  const w = new ShadowWatch({ model: fakeModel(), persist: m.persist, rejectMac: mac });
  // Apart: the context kept around one candidate is the sent text, which may hold the other.
  w.watch([...item(`${NAME1} 왔다`), ...item(`${NAME2} 갔다`)]);
  await w.idle();
  w.reject(NAME1);
  assert.deepEqual(w.candidates().map((c) => c.value), [NAME2]);
  const saved = JSON.stringify(m.last());
  assert.ok(!saved.includes(NAME1));
  assert.deepEqual(m.last().rejected, [mac(NAME1)]);
  const again = new ShadowWatch({ model: fakeModel(), persist: m.persist, rejectMac: mac });
  again.watch(item(`또 ${NAME1}`));
  await again.idle();
  assert.deepEqual(again.candidates().map((c) => c.value), [NAME2]);
});

test('ShadowWatch: forgetAll empties candidates and rejections; prune drops what is now allowed; a failed save is said once and retried', async () => {
  const lines: string[] = [];
  const m = memoryPersist();
  const w = new ShadowWatch({ model: fakeModel(), persist: m.persist, rejectMac: (v) => rejectMac(Buffer.alloc(32), v), log: (l) => lines.push(l) });
  w.watch(item(`${NAME1} 와 ${NAME2}`));
  await w.idle();
  w.prune((v) => v === NAME2);
  assert.deepEqual(w.candidates().map((c) => c.value), [NAME1]);
  m.setFail(true);
  w.reject(NAME1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /ENOSPC/);
  assert.ok(lines.every((l) => !l.includes(NAME1)));
  // Neither deleted nor overwritten: forgetAll says so (the proxy logs it) rather than seem done.
  assert.throws(() => w.forgetAll(), /disk full/);
  m.setFail(false);
  // Empty in memory but not on disk (the saves failed): forgetAll deletes the file all the same.
  w.forgetAll();
  assert.equal(m.saves.at(-1), 'removed');
  w.watch(item('새사람 등장'));
  await w.idle();
  assert.deepEqual(m.last().rejected, []);
  assert.deepEqual(m.last().candidates.map((c) => c.value), ['새사람']);
});

test('ShadowWatch: a file it cannot read starts the candidates over, said by error name only', () => {
  const lines: string[] = [];
  const done: string[] = [];
  const w = new ShadowWatch({
    model: fakeModel(),
    persist: { load: () => { throw new Error(`bad tag near ${NAME1}`); }, save: () => void done.push('save'), remove: () => void done.push('remove') },
    log: (l) => lines.push(l),
  });
  assert.deepEqual(w.candidates(), []);
  assert.deepEqual(done, ['remove']);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(NAME1));
});

test('proxy: 모두 잊기 forgets the candidates too; the allow list prunes them at start', async () => {
  const TOKEN = 'b'.repeat(64);
  const calls: string[] = [];
  const shadow = {
    watch: () => {},
    forgetAll: () => void calls.push('forgetAll'),
    prune: (allows: (v: string) => boolean) => void calls.push(`prune:${allows(NAME2)}`),
  };
  const fetch = (async () => new Response('{}')) as unknown as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, dashboardToken: TOKEN, allow: [NAME2], shadow });
  assert.deepEqual(calls, ['prune:true']);
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/forget-all', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN } }));
  assert.equal(res.status, 200);
  assert.deepEqual(calls, ['prune:true', 'forgetAll']);
});

test('ShadowFile: a file cut short is refused, not read with a shorter tag; a temp file left behind does not pass its mode on', () => {
  const dir = tempDir();
  const path = join(dir, 'shadow.bin');
  const key = deriveKey(randomBytes(32), 'shadow-file');
  const f = new ShadowFile(path, key);
  f.save({ candidates: [cand(NAME1)], rejected: [] });
  const whole = readFileSync(path);
  writeFileSync(path, whole.subarray(0, 20));
  assert.throws(() => f.load(), /too short/);
  writeFileSync(`${path}.tmp`, 'old', { mode: 0o644 });
  f.save({ candidates: [cand(NAME1)], rejected: [] });
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('ShadowWatch: forgetAll also drops what is queued or being read; prune holds for strings queued before it; reject is kept without a file key', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const m = memoryPersist();
  const w = new ShadowWatch({ model: { async spans(t: string) { await gate; return fakeModel().spans(t); } }, persist: m.persist });
  w.watch(item(`${NAME1} 왔다`));
  w.watch(item(`${NAME2} 왔다`));
  w.forgetAll();
  release();
  await w.idle();
  assert.deepEqual(w.candidates(), []);
  const w2 = new ShadowWatch({ model: fakeModel() });
  w2.watch(item(`${NAME1} 와`), () => false);
  w2.prune((v) => v === NAME1);
  await w2.idle();
  assert.deepEqual(w2.candidates(), []);
  // No rejectMac given (a memory-only vault): a process key, the judgment still holds.
  const w3 = new ShadowWatch({ model: fakeModel() });
  w3.watch(item(`${NAME2} 와`));
  await w3.idle();
  w3.reject(NAME2);
  w3.watch(item(`또 ${NAME2}`));
  await w3.idle();
  assert.deepEqual(w3.candidates(), []);
});

test('ShadowWatch: sightings of a known candidate wait for saveDelayMs; a new candidate is written when the queue empties', async () => {
  const m = memoryPersist();
  const w = new ShadowWatch({ model: fakeModel(), persist: m.persist, saveDelayMs: 50 });
  w.watch(item(`${NAME1} 왔다`));
  await w.idle();
  const writes = m.saves.length;
  assert.equal(m.last().candidates[0].seen, 1);
  w.watch(item(`다시 ${NAME1}`));
  await w.idle();
  assert.equal(m.saves.length, writes);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(m.last().candidates[0].seen, 2);
});

test('proxy: shadow mode off with a candidates file left over: 모두 잊기 still deletes it, and requests are not watched', async () => {
  const TOKEN = 'c'.repeat(64);
  const dir = tempDir();
  const file = new ShadowFile(join(dir, 'shadow.bin'), deriveKey(randomBytes(32), 'shadow-file'));
  file.save({ candidates: [cand(NAME1)], rejected: [] });
  const fetch = (async () => new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [] }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, dashboardToken: TOKEN, shadow: { forgetAll: () => file.remove() } });
  const sent = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: `${NAME2} 안녕` }] }) }));
  assert.equal(sent.status, 200);
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/forget-all', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN } }));
  assert.equal(res.status, 200);
  assert.ok(!existsSync(join(dir, 'shadow.bin')));
});

test('ShadowFile and ShadowWatch: verdicts and the tally survive a restart; a tally of unknown contexts, zeros or negatives is left out', async () => {
  const dir = tempDir();
  const key = deriveKey(randomBytes(32), 'shadow-file');
  const f = new ShadowFile(join(dir, 'shadow.bin'), key);
  const w = new ShadowWatch({ model: fakeModel(), persist: f });
  w.watch(item(`${NAME1} 와`));
  await w.idle();
  w.judge(NAME1, 'unsure');
  const again = new ShadowWatch({ model: fakeModel(), persist: f });
  assert.equal(again.candidates()[0].verdict, 'unsure');
  assert.deepEqual(again.tally('name'), { prose: { unsure: 1 } });
  assert.deepEqual(again.tally('address'), {});
  f.save({ candidates: [], rejected: [], tally: { prose: { name: 2, not: 0, unsure: -1 }, novel: { name: 3 }, code: 'x' } as any, addressTally: { doc: { not: 1, masked: -2 }, novel: { name: 1 } } as any, orgTally: { command: { masked: 1 }, prose: 'x' } as any, secretTally: { data: { name: 1 } }, idTally: { code: { not: 2 } } });
  assert.deepEqual(f.load().tally, { prose: { name: 2 } });
  assert.deepEqual(f.load().addressTally, { doc: { not: 1 } });
  assert.deepEqual(f.load().orgTally, { command: { masked: 1 } });
  // Each kind's counts come back under its own kind.
  const third = new ShadowWatch({ model: fakeModel(), persist: f });
  assert.deepEqual([third.tally('name'), third.tally('address'), third.tally('org'), third.tally('secret'), third.tally('id')], [{ prose: { name: 2 } }, { doc: { not: 1 } }, { command: { masked: 1 } }, { data: { name: 1 } }, { code: { not: 2 } }]);
});

test('ShadowWatch: forgetAll writes an empty state over a file it cannot delete', async () => {
  const saves: ShadowState[] = [];
  const persist = { load: () => ({ candidates: [cand(NAME1)], rejected: [], tally: { prose: { name: 1 } } }), save: (s: ShadowState) => void saves.push(structuredClone(s)), remove: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
  const w = new ShadowWatch({ model: fakeModel(), persist });
  w.forgetAll();
  assert.deepEqual(saves.at(-1), { candidates: [], rejected: [], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} });
});

test('ShadowWatch: a name with a particle or title on it is kept as the name, so the 마스킹하기 button remembers the bare name', async () => {
  const w = new ShadowWatch({ model: fakeModel() });
  w.watch(item(`${NAME1}님 안녕, ${NAME1}가 왔다, 이영희씨`));
  await w.idle();
  assert.deepEqual(w.candidates().map((c) => [c.value, c.after.slice(0, 2)]), [[NAME1, '님 '], ['이영희', '씨']]);
});

test('ShadowFile and ShadowWatch: a candidate keeps every source it came up in; a source this version does not know goes alone', async () => {
  const dir = tempDir();
  const f = new ShadowFile(join(dir, 'shadow.bin'), deriveKey(randomBytes(32), 'shadow-file'));
  // A later version's source (judged already): the entry and its verdict stay, without that source.
  const later = { ...cand(NAME2, { verdict: 'name' }), sources: ['nowhere'] } as unknown as ShadowCandidate;
  const mixed = { ...cand(ADDR1, { kind: 'address' }), sources: ['nowhere', 'Bash', 'Bash'] } as unknown as ShadowCandidate;
  f.save({ candidates: [cand(NAME1, { sources: ['Read', 'user'] }), later, mixed], rejected: [] });
  assert.deepEqual(f.load().candidates, [cand(NAME1, { sources: ['Read', 'user'] }), cand(NAME2, { verdict: 'name' }), cand(ADDR1, { kind: 'address', sources: ['Bash'] })]);
  // Seen in a Read result, then in the user's message, then in Read again: both, in that order, once each.
  const w = new ShadowWatch({ model: fakeModel() });
  w.watch([{ text: `${NAME1} 왔다`, context: 'code', src: 'Read' }]);
  await w.idle();
  w.watch([{ text: `다시 ${NAME1}`, context: 'prose', src: 'user' }]);
  await w.idle();
  w.watch([{ text: `또 ${NAME1}`, context: 'code', src: 'Read' }]);
  await w.idle();
  const c = w.candidates().find((x) => x.value === NAME1)!;
  assert.deepEqual([c.sources, c.seen], [['Read', 'user'], 3]);
  // A candidate from before sources were kept takes them from its next sighting on.
  const old = new ShadowWatch({ model: fakeModel(), persist: { load: () => ({ candidates: [cand(NAME2)], rejected: [] }), save: () => {}, remove: () => {} } });
  old.watch([{ text: `${NAME2} 왔다`, context: 'prose', src: 'user' }]);
  await old.idle();
  assert.deepEqual(old.candidates()[0].sources, ['user']);
  // By session too, through the file: a session not listed is not read back.
  const S1 = '11111111-1111-4111-8111-111111111111';
  const S2 = '22222222-2222-4222-8222-222222222222';
  const bySession = new ShadowWatch({ model: fakeModel() });
  bySession.watch([{ text: `${NAME1} 왔다`, context: 'code', src: 'Read' }], undefined, S1);
  await bySession.idle();
  bySession.watch([{ text: `다시 ${NAME1}`, context: 'prose', src: 'user' }], undefined, S2);
  await bySession.idle();
  const seen = bySession.candidates()[0];
  assert.deepEqual([seen.sessions, seen.sessionSources], [[S1, S2], { [S1]: ['Read'], [S2]: ['user'] }]);
  f.save({ candidates: [{ ...seen, sessions: [S2] }], rejected: [] });
  assert.deepEqual(f.load().candidates[0].sessionSources, { [S2]: ['user'] });
});

test('ShadowWatch: 이 after three syllables is a particle too; a name on the allow list as written is not a candidate cut short', async () => {
  const w = new ShadowWatch({ model: fakeModel() });
  w.watch(item('박가짜이 왔고 남궁지은 갔다'), (v) => v === '남궁지은');
  await w.idle();
  assert.deepEqual(w.candidates().map((c) => c.value), ['박가짜']);
});
