// Secrets that went out before they were remembered: a string sent unmasked is resent byte for
// byte (ledger), so a value learned later shows it already left. Those labels are listed as
// exposed (SECRET only), kept in the stats file without values, until cleared or forgotten.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { forgetLabels } from '../src/forget.ts';
import { maskRequest } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import { HitStats } from '../src/stats.ts';
import { numberingOf, VaultFile } from '../src/store.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;
// Strong and mixed, put together at run time: no secret-shaped literal in the source.
const SECRET = ['Qx7', 'mP2', 'vL9', 'kR4', 'tW8', 'nB3'].join('');
const KEY = ['DB', 'PASSWORD'].join('_');

const req = (...texts: string[]) => ({
  model: 'claude-x',
  max_tokens: 10,
  messages: texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: t }] })),
});
const TURN1 = `here it is: ${SECRET}`; // no context: not detected, goes out as written
const TURN2 = [TURN1, 'ok', `${KEY}=${SECRET}`]; // the same value with context: remembered now

test('maskRequest: a resent string holding a secret learned later lists its label; other kinds only count', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({}) };
  const r1 = maskRequest(req(TURN1), ctx);
  assert.ok(JSON.stringify(r1.body).includes(SECRET), 'first turn: not recognised');
  assert.deepEqual(r1.stats.exposed, []);
  const r2 = maskRequest(req(...TURN2), ctx);
  assert.equal(r2.stats.postHoc, 1);
  assert.deepEqual(r2.stats.exposed, [L('SECRET', 1)]);

  // A non-secret kind learned later: counted, not listed.
  const ledger = new Ledger();
  const v = new Vault();
  maskRequest(req('owner Zentrolix'), { vault: v, ledger, detector: ctx.detector });
  v.add('Zentrolix', 'DICT', { basis: 'shape' });
  const r4 = maskRequest(req('owner Zentrolix'), { vault: v, ledger, detector: ctx.detector });
  assert.equal(r4.stats.postHoc, 1);
  assert.deepEqual(r4.stats.exposed, []);
});

function setup() {
  const dir = tempDir('trustbutmask-exposed-');
  const file = join(dir, 'stats.json');
  const stats = new HitStats(file);
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, stats, dashboardToken: TOKEN });
  const send = (body: unknown) =>
    p.handle(new Request('http://localhost:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { p, stats, file, send };
}
const TOKEN = 'b'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
const api = (path: string, init: RequestInit = {}) => new Request(`http://localhost:8787/_trustbutmask/${path}`, { ...init, headers: { ...page, ...(init.headers as object) } });
const post = (path: string, body?: unknown) => api(path, { method: 'POST', ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
const snapshot = async (p: ReturnType<typeof setup>['p'], values = false) => (await p.handle(api(`api${values ? '?values=1' : ''}`))).text();

test('proxy: two turns list the secret as exposed, kept in the stats file by label only', async () => {
  const { p, stats, file, send } = setup();
  assert.equal((await send(req(TURN1))).status, 200);
  assert.equal((await send(req(...TURN2))).status, 200);
  const label = L('SECRET', 1);
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [label]);
  const saved = readFileSync(file, 'utf8');
  assert.ok(saved.includes(label) && !saved.includes(SECRET));

  // Values hidden: length and a hint, never the whole secret. Values shown: the whole secret.
  const hidden = await snapshot(p);
  const rows = JSON.parse(hidden).report.exposed;
  assert.deepEqual(rows.map((r: { label: string }) => r.label), [label]);
  assert.ok(!hidden.includes(SECRET));
  const row = rows[0];
  assert.equal(row.length, SECRET.length);
  assert.equal(row.value, undefined);
  assert.equal(JSON.parse(await snapshot(p, true)).report.exposed[0].value, SECRET);
  // No format marker here: both ends, up to 3 characters each, dots between.
  const [head, tail] = row.hint.split(/•+(?:…•+)?/);
  assert.ok(head.length > 0 && head.length <= 3 && tail.length === head.length, row.hint);
  assert.ok(SECRET.startsWith(head) && SECRET.endsWith(tail));

  // A third turn does not move its first time.
  const at = stats.data.exposed![label];
  await send(req(...TURN2, 'ok', 'more'));
  assert.equal(stats.data.exposed![label], at);

  // The stats reset keeps the list; a new HitStats reads it back.
  assert.equal((await p.handle(post('api/reset'))).status, 200);
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [label]);
  assert.deepEqual(Object.keys(new HitStats(file).data.exposed ?? {}), [label]);

  // Cleared: the list goes, the value stays remembered.
  const size = p.vault.size;
  assert.equal((await p.handle(post('api/clear-exposed'))).status, 200);
  assert.equal(stats.data.exposed, undefined);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).exposed, undefined);
  assert.equal(p.vault.size, size);
  assert.deepEqual(JSON.parse(await snapshot(p)).report.exposed, []);
});

test('forgetting its kind or everything takes it off the list', async () => {
  for (const how of ['kind', 'all'] as const) {
    const { p, stats, file, send } = setup();
    p.vault.add('alice@example.com', 'EMAIL', { basis: 'shape' });
    await send(req(TURN1));
    await send(req(...TURN2));
    const label = L('SECRET', 1);
    assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [label], how);
    const res = await p.handle(how === 'all' ? post('api/forget-all') : post('api/forget', { kind: 'SECRET' }));
    assert.equal(res.status, 200, how);
    assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [], how);
    assert.ok(!readFileSync(file, 'utf8').includes(label), how);
  }
});

test('forgetting another value keeps the list', async () => {
  const { p, stats, send } = setup();
  p.vault.add('alice@example.com', 'EMAIL', { basis: 'shape' });
  await send(req(TURN1));
  await send(req(...TURN2));
  assert.equal((await p.handle(post('api/forget', { kind: 'EMAIL' }))).status, 200);
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [L('SECRET', 1)]);
});

test('a value forgotten because it was allowed (not a secret after all) goes off the list', async () => {
  const { p, stats, send } = setup();
  await send(req(TURN1));
  await send(req(...TURN2));
  const label = L('SECRET', 1);
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [label]);
  const slots = p.vault.slots();
  // Restarted with the value in "allow": forgotten at start, and off the list with it.
  const p2 = createProxy({ upstream: 'https://api.example.test', log: () => {}, stats, allow: [SECRET], store: { load: () => slots, save() {} } });
  assert.equal(p2.vault.get(label), undefined);
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), []);
});

test('cleared: the same conversation resending the string does not list it again; a new secret is listed', async () => {
  const { p, stats, file, send } = setup();
  await send(req(TURN1));
  await send(req(...TURN2));
  const label = L('SECRET', 1);
  assert.equal((await p.handle(post('api/clear-exposed'))).status, 200);
  assert.deepEqual(stats.data.exposedAck, [label]);
  // The next turn resends TURN1 byte for byte, the secret still in it.
  await send(req(...TURN2, 'ok', 'next'));
  assert.equal(stats.data.exposed, undefined);
  assert.deepEqual(JSON.parse(await snapshot(p)).report.exposed, []);
  // Kept across a restart.
  assert.deepEqual(new HitStats(file).data.exposedAck, [label]);

  // Another secret that went out unmasked first: listed.
  const other = ['Zr5', 'hN8', 'cY2', 'wF6', 'pJ4', 'gD7'].join('');
  const turn = `and this: ${other}`;
  await send(req(...TURN2, 'ok', turn));
  await send(req(...TURN2, 'ok', turn, 'ok', `${KEY}=${other}`));
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [L('SECRET', 2)]);
  assert.deepEqual(stats.data.exposedAck, [label]);
  // Cleared again: both kept as cleared.
  assert.equal((await p.handle(post('api/clear-exposed'))).status, 200);
  assert.deepEqual(stats.data.exposedAck, [label, L('SECRET', 2)]);
});

test('forgetting the kind (or everything) empties the cleared labels too: the numbers start over', async () => {
  for (const how of ['kind', 'all'] as const) {
    const { p, stats, send } = setup();
    await send(req(TURN1));
    await send(req(...TURN2));
    assert.equal((await p.handle(post('api/clear-exposed'))).status, 200);
    assert.deepEqual(stats.data.exposedAck, [L('SECRET', 1)], how);
    assert.equal((await p.handle(how === 'all' ? post('api/forget-all') : post('api/forget', { kind: 'SECRET' }))).status, 200, how);
    assert.equal(stats.data.exposedAck, undefined, how);
    // So a new value numbered 1 again that goes out unmasked is listed, not buried.
    await send(req(TURN1));
    await send(req(...TURN2));
    assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [L('SECRET', 1)], how);
  }
});

test('a value masked from the first turn on is not listed', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({}) };
  const first = `${KEY}=${SECRET}`;
  const r1 = maskRequest(req(first), ctx);
  assert.ok(!JSON.stringify(r1.body).includes(SECRET));
  const r2 = maskRequest(req(first, 'ok', 'more'), ctx);
  assert.equal(r2.stats.postHoc, 0);
  assert.deepEqual(r2.stats.exposed, []);
});

test('a number in a tool input sent as-is, remembered as a secret later, is listed', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({}) };
  const num = Number(['48', '21', '39', '57'].join(''));
  const body = {
    model: 'claude-x',
    max_tokens: 10,
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'go' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Run', input: { pin: num } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }] },
    ],
  };
  const r1 = maskRequest(body, ctx);
  assert.ok(JSON.stringify(r1.body).includes(String(num)), 'first turn: not recognised');
  ctx.vault.add(String(num), 'SECRET', { basis: 'shape' });
  const r2 = maskRequest(body, ctx);
  assert.equal(r2.stats.postHoc, 1);
  assert.deepEqual(r2.stats.exposed, [L('SECRET', 1)]);
});

test('vault.leakedSecrets: answered from memory by key until the secrets change', () => {
  const v = new Vault();
  v.add(SECRET, 'SECRET', { basis: 'shape' });
  const json = JSON.stringify(`x ${SECRET} y`);
  assert.deepEqual(v.leakedSecrets(json, 'k'), [L('SECRET', 1)]);
  // Same key: the remembered answer (here deliberately for other text, to show it is not rescanned).
  assert.deepEqual(v.leakedSecrets('"nothing"', 'k'), [L('SECRET', 1)]);
  // Another kind added: still remembered. A secret added: scanned again.
  v.add('alice@example.com', 'EMAIL', { basis: 'shape' });
  assert.deepEqual(v.leakedSecrets('"nothing"', 'k'), [L('SECRET', 1)]);
  v.add(['Tk3', 'qV6', 'mX9', 'bH2', 'sL5', 'yC8'].join(''), 'SECRET', { basis: 'shape' });
  assert.deepEqual(v.leakedSecrets('"nothing"', 'k'), []);
  // Without a key: always scanned.
  assert.deepEqual(v.leakedSecrets(json), [L('SECRET', 1)]);
});

const OTHER = () => ['Hv4', 'nK7', 'eS2', 'uQ9', 'aM6', 'jT3'].join('');

test('stats save failing while the kind is forgotten: a new secret numbered 1 again is still listed', { skip: process.getuid?.() === 0 && 'root writes anyway' }, async () => {
  const { p, stats, file, send } = setup();
  await send(req(TURN1));
  await send(req(...TURN2));
  const label = L('SECRET', 1);
  assert.equal((await p.handle(post('api/clear-exposed'))).status, 200);
  assert.deepEqual(stats.data.exposedAck, [label]);
  const dir = dirname(file);
  chmodSync(dir, 0o500);
  try {
    assert.equal((await p.handle(post('api/forget', { kind: 'SECRET' }))).status, 200);
  } finally {
    chmodSync(dir, 0o700);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).exposedAck, [label], 'the save failed');
  // Memory dropped the stale cleared label though the file could not be written.
  assert.equal(stats.data.exposedAck, undefined);
  const b = OTHER();
  await send(req(`here: ${b}`));
  await send(req(`here: ${b}`, 'ok', `${KEY}=${b}`));
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [label]);
  const saved = new HitStats(file).data;
  assert.deepEqual(Object.keys(saved.exposed ?? {}), [label]);
  assert.equal(saved.exposedAck, undefined);
});

test('restart: lists recorded under another numbering than the vault file are dropped', async () => {
  const dir = tempDir('trustbutmask-numbering-');
  const store = new VaultFile(join(dir, 'vault.bin'), randomBytes(32));
  const file = join(dir, 'stats.json');
  const open = () => new HitStats(file, false, numberingOf(store.numbering(), 'SECRET'));
  const stats = open();
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, stats, store, dashboardToken: TOKEN });
  const send = (body: unknown) =>
    p.handle(new Request('http://localhost:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  await send(req(TURN1));
  await send(req(...TURN2));
  assert.equal((await p.handle(post('api/clear-exposed'))).status, 200);
  const label = L('SECRET', 1);
  // Same numbering: kept across a restart.
  assert.deepEqual(open().data.exposedAck, [label]);

  // The stats save fails (its temporary file cannot be made), the vault and its numbering go through.
  const blocker = `${file}.${process.pid}.tmp`;
  mkdirSync(blocker);
  try {
    assert.equal((await p.handle(post('api/forget', { kind: 'SECRET' }))).status, 200);
  } finally {
    rmSync(blocker, { recursive: true });
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).exposedAck, [label], 'the file still holds it');
  assert.equal(open().data.exposedAck, undefined);

  // A legacy pair (no numbering on either side) keeps its lists.
  const legacy = join(tempDir('trustbutmask-numbering-'), 'stats.json');
  writeFileSync(legacy, JSON.stringify({ since: new Date().toISOString(), hits: {}, exposedAck: [label] }));
  assert.deepEqual(new HitStats(legacy, false, '').data.exposedAck, [label]);
});

test('forgetting a kind the vault no longer holds still clears its stale labels from the stats', async () => {
  const dir = tempDir('trustbutmask-exposed-');
  const file = join(dir, 'stats.json');
  writeFileSync(file, JSON.stringify({ since: new Date().toISOString(), hits: { [L('SECRET', 1)]: 2 }, exposedAck: [L('SECRET', 1)] }));
  const stats = new HitStats(file);
  const p = createProxy({ upstream: 'https://api.example.test', log: () => {}, stats, dashboardToken: TOKEN });
  assert.equal((await p.handle(post('api/forget', { kind: 'SECRET' }))).status, 200);
  assert.equal(stats.data.exposedAck, undefined);
  assert.deepEqual(stats.data.hits, {});
});

test('a broken stats file: malformed lists, other kinds and bad times are left out', () => {
  const dir = tempDir('trustbutmask-exposed-');
  const file = join(dir, 'stats.json');
  const since = new Date().toISOString();
  writeFileSync(file, JSON.stringify({ since, hits: {}, exposed: 'x', exposedAck: {} }));
  const a = new HitStats(file).data;
  assert.equal(a.exposed, undefined);
  assert.equal(a.exposedAck, undefined);
  writeFileSync(file, JSON.stringify({
    since,
    hits: {},
    exposed: { [L('EMAIL', 1)]: since, [L('SECRET', 2)]: 'not a time', [L('SECRET', 4)]: '12345', [L('SECRET', 3)]: since, plain: since },
    exposedAck: [L('EMAIL', 1), 5, L('SECRET', 1), 'SECRET_1'],
  }));
  const b = new HitStats(file).data;
  assert.deepEqual(Object.keys(b.exposed ?? {}), [L('SECRET', 3)]);
  assert.deepEqual(b.exposedAck, [L('SECRET', 1)]);
});

test('a failed save of a new exposed secret is saved again by the next add', () => {
  const dir = tempDir('trustbutmask-exposed-');
  const file = join(dir, 'stats.json');
  const stats = new HitStats(file);
  const blocker = `${file}.${process.pid}.tmp`;
  mkdirSync(blocker);
  assert.throws(() => stats.add({}, [], [L('SECRET', 1)]));
  rmSync(blocker, { recursive: true });
  stats.add({});
  assert.deepEqual(Object.keys(new HitStats(file).data.exposed ?? {}), [L('SECRET', 1)]);
});

test('vault.leakedSecrets: forgetting one value drops the remembered answers', () => {
  const v = new Vault();
  v.add(SECRET, 'SECRET', { basis: 'shape' });
  const json = JSON.stringify(`x ${SECRET} y`);
  assert.deepEqual(v.leakedSecrets(json, 'k'), [L('SECRET', 1)]);
  v.reset(forgetLabels(v.slots(), [L('SECRET', 1)]).kept);
  assert.deepEqual(v.leakedSecrets(json, 'k'), []);
});

test('report: a forgotten exposed secret is marked with values hidden too', async () => {
  const { p, send } = setup();
  await send(req(TURN1));
  await send(req(...TURN2));
  const label = L('SECRET', 1);
  // Its place left behind, as a value forgotten one by one before (no longer offered) left it.
  p.vault.reset(forgetLabels(p.vault.slots(), [label]).kept);
  const row = JSON.parse(await snapshot(p)).report.exposed[0];
  assert.equal(row.missing, true);
  assert.equal(row.value, undefined);
});

test('an unreadable numbering file keeps the warnings but drops the cleared labels', () => {
  const dir = tempDir('trustbutmask-exposed-');
  const vaultPath = join(dir, 'vault.bin');
  const store = new VaultFile(vaultPath, randomBytes(32));
  store.save([]);
  const n = numberingOf(store.renumber(), 'SECRET')!;
  const statsPath = join(dir, 'stats.json');
  writeFileSync(statsPath, JSON.stringify({
    since: new Date().toISOString(), hits: {}, numbering: n,
    exposed: { [L('SECRET', 2)]: new Date().toISOString() }, exposedAck: [L('SECRET', 1)],
  }));
  writeFileSync(join(dir, 'numbering.json'), '{broken');
  assert.equal(store.numbering().unreadable, true);
  assert.equal(numberingOf(store.numbering(), 'SECRET'), null);
  const stats = new HitStats(statsPath, false, numberingOf(store.numbering(), 'SECRET'));
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [L('SECRET', 2)], 'the warning stays');
  assert.equal(stats.data.exposedAck, undefined, 'a cleared label could hide a new value under a reused number');
  // Forgetting the secrets whole then writes a numbering that is known again, and the stats take it
  // (as proxy.ts forget does): a secret exposed after that is still warned of after a restart.
  const fresh = numberingOf(store.renumber('SECRET'), 'SECRET') ?? undefined;
  assert.ok(fresh && fresh !== n, String(fresh));
  assert.equal(numberingOf(store.numbering(), 'SECRET'), fresh);
  assert.doesNotMatch(readFileSync(join(dir, 'numbering.json'), 'utf8'), /unreadable/);
  stats.setHits({}, () => false, fresh);
  stats.add({}, [], [L('SECRET', 1)]);
  const restarted = new HitStats(statsPath, false, numberingOf(store.numbering(), 'SECRET'), () => {});
  assert.deepEqual(Object.keys(restarted.data.exposed ?? {}), [L('SECRET', 1)], 'the new warning survives the restart');
  // A missing file is "none", not unknown: an old install keeps everything.
  rmSync(join(dir, 'numbering.json'));
  assert.equal(numberingOf(store.numbering(), 'SECRET'), '');
});
