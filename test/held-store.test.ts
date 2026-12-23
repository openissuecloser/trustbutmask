import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Activity, createDashboard, fileSecrets } from '../src/dashboard.ts';
import { HELD_RECORDS_MAX, HeldStore, validRecord } from '../src/held-store.ts';
import { createProxy } from '../src/proxy.ts';
import { SentFiles } from '../src/sent-files.ts';
import { Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

const TOKEN = 'a'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
const snapshot = async (files: SentFiles, vault: Vault, values = false) => {
  const d = createDashboard({ vault, activity: new Activity(), token: TOKEN, sentFiles: files });
  const req = new Request(`http://127.0.0.1:8787/_trustbutmask/api${values ? '?values=1' : ''}`, { headers: page });
  return (await (await d(req, new URL(req.url))).json()).proxy.heldFiles;
};
const S1 = '11111111-1111-4111-8111-111111111111';
// Fake values assembled at runtime.
const MAIL = 'kept@' + 'mail.example.org';
const OTHER = 'seen@' + 'files.example.org';
const png = (c: string) => Buffer.from(`fake png ${c}`).toString('base64');
const KEY = Buffer.alloc(32, 7);
// The records are written once the code running now is done (one write per request).
const written = () => new Promise((r) => setImmediate(r));

function setup() {
  const dir = tempDir('tbm-held-');
  const store = new HeldStore(join(dir, 'held-files.json'), KEY);
  const vault = new Vault();
  vault.add(MAIL, 'EMAIL', { basis: 'shape' });
  const warns: string[] = [];
  const make = () => new SentFiles(1000, { store, labelOf: (v) => vault.labelOf(v), warn: (l) => warns.push(l) });
  return { store, vault, warns, make };
}

test('held files: the records survive a restart without the values, and a file held again takes its record back', async () => {
  const { store, vault, make } = setup();
  const files = make();
  const held = { outcome: 'shown' as const, found: { EMAIL: 2 }, hits: [{ kind: 'EMAIL', value: MAIL }, { kind: 'EMAIL', value: OTHER }], src: 'Read' as const };
  assert.equal(files.add({ type: 'image/png', data: png('a'), key: 'ka' }, held, false, S1), 1);
  await written();
  const raw = readFileSync(store.path, 'utf8');
  assert.ok(!raw.includes(MAIL) && !raw.includes(OTHER) && !raw.includes('kept@') && !raw.includes('seen@'), 'no value in the file');
  assert.ok(!raw.includes('"ka"'), 'no ledger key in the file');
  assert.equal(statSync(store.path).mode & 0o777, 0o600);
  const live = await snapshot(files, vault);

  // Restarted: the record without bytes or values, the remembered value by its label, the other by length.
  const again = make();
  assert.deepEqual(again.ids(), []);
  const past = await snapshot(again, vault, true);
  assert.equal(past.length, 1);
  assert.equal(past[0].type, 'image/png');
  assert.equal(past[0].times, 1);
  assert.deepEqual(past[0].sessions, [S1]);
  assert.deepEqual(past[0].sources, ['Read']);
  assert.deepEqual(past[0].hits[0], { ...live[0].hits[0], value: MAIL }); // as before the restart
  assert.equal(past[0].hits[0].label, vault.labelOf(MAIL));
  assert.equal(past[0].hits[1].value, undefined); // never kept: not even with values on
  assert.equal(past[0].hits[1].past, true);
  assert.equal(past[0].hits[1].hint, undefined);
  assert.equal(past[0].hits[1].id, live[0].hits[1].id); // the same row as before the restart
  assert.equal(past[0].hits[1].length, [...OTHER].length);

  // Held again: the same record, its bytes and values back.
  assert.equal(again.add({ type: 'image/png', data: png('a'), key: 'ka' }, held, false, S1), 1);
  assert.deepEqual(again.ids(), [1]);
  const back = await snapshot(again, vault, true);
  assert.equal(back[0].times, 2);
  assert.equal(back[0].hits[1].value, OTHER);
  assert.equal(back[0].hits[1].past, undefined);
});

test('held files: a label the vault now gives another value is not used (a kind forgotten whole)', async () => {
  const vault = new Vault();
  vault.add(MAIL, 'EMAIL', { basis: 'shape' });
  const dir = tempDir('tbm-held-');
  const store = new HeldStore(join(dir, 'held-files.json'), KEY);
  const first = new SentFiles(1000, { store, labelOf: (v) => vault.labelOf(v) });
  first.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: MAIL }] });
  await written();
  // Every EMAIL forgotten, and another value remembered under the same label.
  const renumbered = new Vault();
  renumbered.add(OTHER, 'EMAIL', { basis: 'shape' });
  assert.equal(renumbered.labelOf(OTHER), vault.labelOf(MAIL));
  const hits = (await snapshot(new SentFiles(1000, { store }), renumbered, true))[0].hits;
  assert.equal(hits[0].label, undefined);
  assert.equal(hits[0].value, undefined);
  assert.equal(hits[0].past, true);
});

test('held files: emptied with a reset, pending ones not written, the oldest past the limit dropped', async () => {
  const { store, make } = setup();
  const files = make();
  files.add({ type: 'image/png', data: png('p'), key: 'kp' }, { outcome: 'unread', found: {}, hits: [], pending: true });
  await written();
  assert.equal(existsSync(store.path), false); // only a pending one: nothing to write
  for (let i = 0; i <= HELD_RECORDS_MAX; i++) files.add({ type: 'image/png', data: png(String(i)), key: `k${i}` }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] });
  assert.equal(files.held().length, HELD_RECORDS_MAX);
  await written();
  assert.equal(store.load().length, HELD_RECORDS_MAX);
  files.clear();
  assert.equal(existsSync(store.path), false);
  assert.equal(make().held().length, 0);
});

test('held files: a broken file starts empty with a warning; a malformed record or field goes alone', () => {
  const { store, warns, make } = setup();
  writeFileSync(store.path, '{ not json');
  assert.equal(make().held().length, 0);
  assert.equal(warns.length, 1);
  assert.ok(!warns[0].includes('not json'));
  const good = { key: 'A'.repeat(43), time: '2026-12-01T00:00:00.000Z', type: 'image/png', bytes: 10, outcome: 'shown', found: { EMAIL: 1 }, times: 1, last: '2026-12-01T00:00:00.000Z', hits: [{ kind: 'EMAIL', id: '0123456789abcdef', length: 5 }] };
  writeFileSync(store.path, JSON.stringify({ v: 1, files: [
    good,
    { ...good, key: 'B'.repeat(43), outcome: 'sent' }, // an outcome this version does not hold
    { ...good, key: 'short' },
    { ...good, key: 'C'.repeat(43), type: 'text/html; x', failed: 'Not A Reason', sessions: ['nope'], hits: [{ kind: 'EMAIL', id: 'zz', length: 5 }, { kind: 'EMAIL', id: 'fedcba9876543210', length: 3, label: 'EMAIL_1' }] },
    { ...good, key: 'D'.repeat(43), hits: [{ kind: 'EMAIL', id: 'fedcba9876543210', length: 3, label: 'not a label' }] },
  ] }));
  const loaded = store.load();
  assert.deepEqual(loaded.map((r) => r.key), ['A'.repeat(43), 'D'.repeat(43)]);
  assert.equal(loaded[1].hits[0].label, undefined); // the label alone left out
  assert.equal(validRecord({ ...good, found: [] }), undefined);
  assert.equal(validRecord({ ...good, times: 0 }), undefined);
  assert.throws(() => (writeFileSync(store.path, JSON.stringify({ v: 2, files: [] })), store.load()), /unknown shape/);
});

test('held files: a value has one id across instances under one key, another under another key', () => {
  const a = new SentFiles(10, { store: new HeldStore(join(tempDir('tbm-held-'), 'x.json'), KEY) });
  const b = new SentFiles(10, { store: new HeldStore(join(tempDir('tbm-held-'), 'x.json'), KEY) });
  const c = new SentFiles(10, { store: new HeldStore(join(tempDir('tbm-held-'), 'x.json'), Buffer.alloc(32, 9)) });
  assert.equal(a.hitId(OTHER), b.hitId(OTHER));
  assert.notEqual(a.hitId(OTHER), c.hitId(OTHER));
  assert.match(a.hitId(OTHER), /^[0-9a-f]{16}$/);
});

test('held files: read again for a failure after a restart, a file keeps its record and is not counted again', async () => {
  const { store, make } = setup();
  const held = { outcome: 'shown' as const, found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }] };
  const f = { type: 'image/png', data: png('a'), key: 'ka' };
  make().add(f, held, false, S1);
  await written();
  // Restarted: the first look is pending (the models loading), the next one reads it.
  const again = make();
  again.add(f, { outcome: 'unread', found: {}, failed: 'pending', hits: [], pending: true }, false, S1);
  await written();
  const [r] = store.load();
  assert.equal(r.outcome, 'shown');
  assert.equal(r.times, 2);
  assert.equal(r.hits.length, 1);
  assert.equal(again.recorded(f, 'shown'), true); // proxy.ts heldOnce: not counted again
  again.add(f, held, false, S1);
  await written();
  assert.equal(store.load()[0].times, 3);
  // Never held before: a pending one is still not counted, nor written.
  assert.equal(again.add({ type: 'image/png', data: png('b'), key: 'kb' }, { outcome: 'unread', found: {}, hits: [], pending: true }), 2);
  assert.equal(again.recorded({ type: 'image/png', key: 'kb' }, 'unread'), false);
  await written();
  assert.equal(store.load().length, 1);
});

test('held files: turning images/PDFs off drops the bytes and the values read, the record stays', async () => {
  const { vault, make } = setup();
  const files = make();
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 2 }, hits: [{ kind: 'EMAIL', value: MAIL }, { kind: 'EMAIL', value: OTHER }] });
  const before = await snapshot(files, vault, true);
  files.dropData();
  assert.deepEqual(files.ids(), []);
  const after = await snapshot(files, vault, true);
  assert.equal(after.length, 1);
  assert.equal(after[0].hits[0].value, MAIL); // remembered: from the vault
  assert.equal(after[0].hits[1].value, undefined);
  assert.equal(after[0].hits[1].past, true);
  assert.equal(after[0].hits[1].id, before[0].hits[1].id);
  assert.ok(!JSON.stringify(after).includes(OTHER));
});

test('held files: a value is one row id remembered or not', async () => {
  const { vault, make } = setup();
  const files = make();
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }] });
  const [notYet] = (await snapshot(files, vault))[0].hits;
  vault.add(OTHER, 'EMAIL', { basis: 'shape' });
  const [now] = (await snapshot(files, vault))[0].hits;
  assert.equal(now.label, vault.labelOf(OTHER));
  assert.equal(now.id, notYet.id);
});

test('held files: a record file that cannot be opened is not written over until a reset', async () => {
  const saved: unknown[] = [];
  const warns: string[] = [];
  const store = {
    key: KEY,
    load: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
    save: (r: unknown[]) => void saved.push(r),
  };
  const files = new SentFiles(1000, { store, warn: (l) => warns.push(l) });
  assert.equal(warns.length, 1);
  assert.ok(warns[0].includes('EACCES') && !warns[0].includes('denied'));
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] });
  await written();
  assert.equal(saved.length, 0);
  files.clear();
  assert.deepEqual(saved, [[]]);
  files.add({ type: 'image/png', data: png('b'), key: 'kb' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] });
  files.add({ type: 'image/png', data: png('c'), key: 'kc' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] });
  await written();
  assert.equal(saved.length, 2); // the two files of one request: one write
});

test('held files: forgetting a value takes its HMAC and label off the records, kind and length staying', async () => {
  const { store, vault, make } = setup();
  const files = make();
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 2 }, hits: [{ kind: 'EMAIL', value: MAIL }, { kind: 'EMAIL', value: OTHER }] });
  await written();
  const before = store.load()[0].hits;
  files.forget([MAIL]);
  await written();
  const after = store.load()[0].hits;
  assert.equal(after[0].label, undefined);
  assert.notEqual(after[0].id, files.hitId(MAIL));
  assert.deepEqual([after[0].kind, after[0].length], [before[0].kind, before[0].length]);
  assert.deepEqual(after[1], before[1]); // the other value as it was
  // After a restart: a row of its own, by length only.
  vault.add(MAIL, 'EMAIL', { basis: 'shape' });
  const past = (await snapshot(make(), vault, true))[0].hits;

  assert.equal(past[0].past, true);
  assert.equal(past[0].value, undefined);
});

test('held files: a forgotten value stays one row across files; a file that cannot be written is removed instead', async () => {
  const { store, make } = setup();
  const files = make();
  const held = { outcome: 'shown' as const, found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: MAIL }] };
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, held);
  files.add({ type: 'image/png', data: png('b'), key: 'kb' }, held);
  files.forget([MAIL]);
  const [a, b] = store.load(); // written at once
  assert.equal(a.hits[0].id, b.hits[0].id);
  assert.notEqual(a.hits[0].id, files.hitId(MAIL));

  // Not read at start: the file, whose records are not known here, is removed.
  const saved: unknown[][] = [];
  const warns: string[] = [];
  const unread = new SentFiles(1000, { store: { key: KEY, load: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); }, save: (r) => void saved.push(r) }, warn: (l) => warns.push(l) });
  unread.forget([OTHER]);
  assert.deepEqual(saved, [[]]);
  unread.add({ type: 'image/png', data: png('c'), key: 'kc' }, held);
  await written();
  assert.equal(saved.length, 2); // written again from then on

  // The write fails: removed too.
  const calls: number[] = [];
  const failing = new SentFiles(1000, { store: { key: KEY, load: () => [], save: (r) => { calls.push(r.length); if (r.length) throw Object.assign(new Error('x'), { code: 'ENOSPC' }); } }, warn: () => {} });
  failing.add({ type: 'image/png', data: png('d'), key: 'kd' }, held);
  await written();
  failing.forget([MAIL]);
  assert.deepEqual(calls, [1, 1, 0]);
});

test('held files: a file held before and sent every turn since is written once as sent', async () => {
  let saves = 0;
  const files = new SentFiles(1000, { store: { key: KEY, load: () => [], save: () => void saves++ } });
  const f = { type: 'image/png', data: png('a'), key: 'ka' };
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] });
  await written();
  files.add(f); // sent: marked
  await written();
  files.add(f); // sent again, nothing new
  await written();
  assert.equal(saves, 2);
  assert.equal(files.held()[0].sent, true);
});

test('held files: clearing the exposed secrets marks the values of the files sent so far, across a restart; one sent or read later is not', async () => {
  const { store, vault, make } = setup();
  const files = make();
  const a = { type: 'image/png', data: png('a'), key: 'ka' };
  const b = { type: 'image/png', data: png('b'), key: 'kb' };
  const c = { type: 'image/png', data: png('c'), key: 'kc' };
  files.add(a, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: MAIL }] }, true); // held, sent before
  files.add(b, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }] }); // held only
  files.add(c, { outcome: 'unread', found: {}, hits: [], pending: true }, true); // sent before, not read yet
  await written();
  files.ackSent();
  const ofKey = (fs: SentFiles, v: string) => fs.held().find((f) => f.rec.some((r) => r.id === fs.hitId(v)));
  assert.deepEqual(ofKey(files, MAIL)?.acked, [files.hitId(MAIL)]);
  assert.equal(ofKey(files, OTHER)?.acked, undefined);
  const again = make();
  assert.deepEqual(ofKey(again, MAIL)?.acked, [again.hitId(MAIL)], 'kept in the record');
  again.add(b); // sent now, after the clear: its value not acked
  // read now: a value it showed is not among those cleared (here c was pending, so not written before: added anew)
  again.add(c, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: MAIL }, { kind: 'EMAIL', value: OTHER }] }, true);
  await written();
  const shown = await snapshot(again, vault);
  const unacked = shown.flatMap((f: { sent?: true; acked?: string[]; hits: { id: string }[] }) => (f.sent ? f.hits.filter((h) => !f.acked?.includes(h.id)).map((h) => h.id) : []));
  assert.deepEqual(unacked.sort(), [again.hitId(OTHER), again.hitId(MAIL), again.hitId(OTHER)].sort());
  // A value forgotten takes a new id: its ack follows it.
  again.forget([MAIL]);
  const moved = again.held().find((f) => f.acked)!;
  assert.deepEqual(moved.acked, [moved.rec[0].id]);
  assert.notEqual(moved.rec[0].id, again.hitId(MAIL));
  // A record not sent keeps its acked too (a value let go: SentFiles.forget ack); ids malformed go.
  const rec = JSON.parse(readFileSync(store.path, 'utf8')).files.find((r: { acked?: string[] }) => r.acked);
  assert.deepEqual(validRecord({ ...rec, sent: undefined })?.acked, rec.acked);
  assert.deepEqual(validRecord({ ...rec, acked: [...rec.acked, 'not-an-id', 5] })?.acked, rec.acked);
});

test('held files: clear-exposed marks the files sent with no stats kept (memory-only) and 409s with neither', async () => {
  const files = new SentFiles(1000);
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: MAIL }] }, true);
  const post = (d: ReturnType<typeof createDashboard>) => {
    const req = new Request('http://127.0.0.1:8787/_trustbutmask/api/clear-exposed', { method: 'POST', headers: page });
    return d(req, new URL(req.url));
  };
  assert.equal((await post(createDashboard({ vault: new Vault(), activity: new Activity(), token: TOKEN, sentFiles: files }))).status, 200);
  assert.deepEqual(files.held()[0].acked, [files.hitId(MAIL)]);
  assert.equal((await post(createDashboard({ vault: new Vault(), activity: new Activity(), token: TOKEN }))).status, 409);
});

test('held files: a value of a file held this run, forgotten after the list was cleared, stays cleared on the page', async () => {
  const { vault, make } = setup();
  const files = make();
  files.add({ type: 'image/png', data: png('a'), key: 'ka' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }] }, true);
  files.ackSent();
  files.forget([OTHER]);
  const [f] = await snapshot(files, vault);
  assert.notEqual(f.hits[0].id, files.hitId(OTHER), 'by its new id');
  assert.deepEqual(f.acked, [f.hits[0].id]);
});

test('held files: secrets in files sent whole are counted once on the server, not again as text, each with its first time kept across a restart and a forget', async () => {
  const { vault, make } = setup();
  // A made-up secret, built so no literal looks like one in the source.
  const KEYV = 'zq' + 'P9vT4mWx2Lk8';
  const files = make();
  files.add({ type: 'image/png', data: png('s'), key: 'ks' }, { outcome: 'shown', found: { SECRET: 1 }, hits: [{ kind: 'SECRET', value: KEYV }] }, true); // sent before
  files.add({ type: 'image/png', data: png('h'), key: 'kh' }, { outcome: 'shown', found: { SECRET: 1 }, hits: [{ kind: 'SECRET', value: KEYV + 'x' }] }); // held only: never went
  files.add({ type: 'image/png', data: png('e'), key: 'ke' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }] }, true); // sent, not a secret
  await written();
  const id = files.hitId(KEYV);
  assert.deepEqual(fileSecrets(files, vault, undefined).map((h) => h.id), [id]);
  // The page gets the same list.
  const d = createDashboard({ vault, activity: new Activity(), token: TOKEN, sentFiles: files });
  const req = new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: page });
  assert.deepEqual((await (await d(req, new URL(req.url))).json()).proxy.fileSecrets.map((h: { id: string }) => h.id), [id]);
  // Remembered and listed as gone in text: counted there, not again.
  const label = vault.add(KEYV, 'SECRET', { basis: 'shape' });
  // Taken before the next line: listed as gone in text since now, it is first known there (noteExposed).
  const before = Date.now();
  assert.equal(fileSecrets(files, vault, { [label]: new Date().toISOString() }).length, 0);
  assert.equal(fileSecrets(files, vault, {}).length, 1);

  // First known now, and not later on the next look.
  const first = files.exposedSince([id])!;
  assert.ok(first >= before);
  assert.equal(files.exposedSince([id]), first);
  assert.equal(files.exposedSince([]), undefined);
  // After a restart: from the record's time, not now (the hooks do not tell it again).
  const again = make();
  const recTime = Date.parse(again.held().find((f) => f.rec.some((r) => r.id === id))!.time);
  assert.equal(again.exposedSince([id]), recTime);
  assert.ok(recTime <= first);
  // Forgotten: a new id, the same time.
  again.forget([KEYV]);
  const moved = again.held().find((f) => f.sent && f.rec.some((r) => r.kind === 'SECRET'))!.rec[0].id;
  assert.notEqual(moved, id);
  assert.equal(again.exposedSince([moved]), recTime);
  // A file held again after the forget takes the value's old id back: not new either.
  assert.equal(again.exposedSince([id]), recTime);
  // Cleared: none left; the same value going again in another file is new, after a restart too.
  again.ackSent();
  assert.equal(fileSecrets(again, vault, undefined).length, 0);
  await written();
  const third = make();
  const t = Date.now();
  assert.ok(third.exposedSince([moved])! >= t, 'a cleared id starts anew');
});

test('held files: a secret first known by the earliest of its records, and by its text row once that goes', async () => {
  const { vault, make } = setup();
  const KEYV = 'zq' + 'P9vT4mWx2Lk8';
  const hit = { outcome: 'shown' as const, found: { SECRET: 1 }, hits: [{ kind: 'SECRET', value: KEYV }] };
  const files = make();
  const a = { type: 'image/png', data: png('a'), key: 'ka' };
  files.add(a, hit, true);
  await new Promise((r) => setTimeout(r, 5));
  files.add({ type: 'image/png', data: png('b'), key: 'kb' }, hit, true);
  files.add(a, hit, true); // held again: written last, though first held
  await written();
  const id = files.hitId(KEYV);
  const again = make();
  const [first, later] = again.held().map((f) => Date.parse(f.time)).sort((x, y) => x - y);
  assert.ok(first < later);
  assert.equal(again.exposedSince([id]), first, 'the earliest, though its record is written last');

  // Gone in text too: the file row is left out, its time noted from the text row.
  const fresh = new SentFiles(1000);
  fresh.add(a, hit, true);
  const label = vault.add(KEYV, 'SECRET', { basis: 'shape' });
  const textAt = '2026-12-01T00:00:00.000Z';
  assert.equal(fileSecrets(fresh, vault, { [label]: textAt }).length, 0);
  // The text row goes (the value let go): the file row shows it, not as new.
  fresh.forget([KEYV]);
  const rows = fileSecrets(fresh, vault, {});
  assert.equal(rows.length, 1);
  assert.equal(fresh.exposedSince(rows.map((h) => h.id)), Date.parse(textAt));
});

test('held files: a secret let go as not secret (마스킹 예외) leaves the exposed warning, its file rows too; one forgotten otherwise stays', async () => {
  const { vault, make } = setup();
  const KEYV = 'zq' + 'P9vT4mWx2Lk8';
  const hit = { outcome: 'shown' as const, found: { SECRET: 1 }, hits: [{ kind: 'SECRET', value: KEYV }] };
  // Forgotten otherwise (a removed entry): its key may still need replacing, so it stays, by its new id.
  const kept = make();
  kept.add({ type: 'image/png', data: png('a'), key: 'ka' }, hit, true);
  kept.forget([KEYV]);
  assert.equal(fileSecrets(kept, vault, undefined).length, 1);
  // Let go: cleared under the new id, in every file.
  const { store, make: makeStored } = setup();
  const letGo = makeStored();
  const b = { type: 'image/png', data: png('b'), key: 'kb' };
  letGo.add({ type: 'image/png', data: png('a'), key: 'ka' }, hit, true);
  letGo.add(b, hit); // held only
  letGo.forget([KEYV], { ack: true });
  assert.equal(fileSecrets(letGo, vault, undefined).length, 0);
  for (const f of letGo.held()) assert.deepEqual(f.acked, [f.rec[0].id]);
  // The held one goes whole next (the value allowed now): no chip comes back, after a restart either.
  letGo.add(b);
  assert.equal(letGo.held().find((f) => f.id === 2)!.sent, true);
  assert.equal(fileSecrets(letGo, vault, undefined).length, 0);
  await written();
  assert.equal(fileSecrets(new SentFiles(1000, { store }), vault, undefined).length, 0);
});

test('held files: an allow entry for a remembered secret at start takes its file row off the hooks count', async () => {
  const { store, make } = setup();
  const KEYV = 'zq' + 'P9vT4mWx2Lk8';
  const files = make();
  files.add({ type: 'image/png', data: png('s'), key: 'ks' }, { outcome: 'shown', found: { SECRET: 1 }, hits: [{ kind: 'SECRET', value: KEYV }] }, true);
  await written();
  const vaultStore = { load: () => [{ value: KEYV, kind: 'SECRET' as const }], save: () => {} };
  const health = async (allow: string[]) => {
    const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => Response.json({})) as typeof fetch, log: () => {}, heldStore: store, store: vaultStore, allow });
    return (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-exposed');
  };
  assert.match((await health([])) ?? '', /^1 /);
  assert.equal(await health([KEYV]), null);
});

test('held files: the health header for the hooks counts a secret that went in a file, by the time its record has', async () => {
  const { store, make } = setup();
  const files = make();
  files.add({ type: 'image/png', data: png('s'), key: 'ks' }, { outcome: 'shown', found: { SECRET: 1 }, hits: [{ kind: 'SECRET', value: 'zq' + 'P9vT4mWx2Lk8' }] }, true);
  await written();
  const time = Date.parse(files.held()[0].time);
  const health = async (heldStore?: HeldStore) => {
    const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => Response.json({})) as typeof fetch, log: () => {}, ...(heldStore && { heldStore }) });
    return (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-exposed');
  };
  assert.equal(await health(store), `1 ${time}`);
  assert.equal(await health(), null, 'none without one');
});

test('held files: an image that went covered is kept with its picture; its record (boxes, no picture) survives a restart, and left out later it is held as such', async () => {
  const { store, vault, make } = setup();
  const files = make();
  const covered = { type: 'image/png', data: png('c'), key: 'kc', cover: png('covered'), coverKey: 'pk', boxes: 2, found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }], src: 'user' as const };
  const id = files.covered(covered, S1)!;
  files.covered(covered, S1);
  assert.deepEqual([files.ids(), files.coverIds()], [[id], [id]]);
  assert.deepEqual(files.get(id, true)?.data, Buffer.from(png('covered'), 'base64'));
  assert.equal(files.get(id, true)?.type, 'image/png');
  assert.equal(files.total, Buffer.from(png('c'), 'base64').length + Buffer.from(png('covered'), 'base64').length);
  const live = await snapshot(files, vault, true);
  assert.deepEqual([live[0].outcome, live[0].boxes, live[0].times, live[0].sent, live[0].coverBytes], ['covered', 2, 2, undefined, Buffer.from(png('covered'), 'base64').length]);
  await written();
  assert.ok(!readFileSync(store.path, 'utf8').includes(OTHER));

  const again = make();
  const past = await snapshot(again, vault);
  assert.deepEqual([past[0].outcome, past[0].boxes, past[0].coverBytes], ['covered', 2, undefined]);
  assert.deepEqual(again.coverIds(), []);
  assert.equal(validRecord({ ...store.load()[0], outcome: 'shown', boxes: 2 })?.boxes, undefined, 'boxes are a covered record\'s only');

  // Left out now (switched to strip, or its picture not ready): held as that, the picture of before dropped.
  files.add({ type: 'image/png', data: png('c'), key: 'kc' }, { outcome: 'shown', found: { EMAIL: 1 }, hits: [{ kind: 'EMAIL', value: OTHER }] }, false, S1);
  assert.deepEqual(files.coverIds(), []);
  assert.equal(files.total, Buffer.from(png('c'), 'base64').length);
  const shown = await snapshot(files, vault);
  assert.deepEqual([shown[0].outcome, shown[0].boxes, shown[0].times], ['shown', undefined, 3]);
});

test('held files: a covered image counts the requests it went covered in, keeps what the stats counted it as before, and a new picture gets a new revision', async () => {
  const { store, vault, make } = setup();
  const files = make();
  const file = { type: 'image/png', data: png('w'), key: 'kw' };
  const hits = [{ kind: 'EMAIL', value: OTHER }];
  // Left out first (as under "strip", or its picture not ready), then covered.
  files.add(file, { outcome: 'shown', found: { EMAIL: 1 }, hits }, false, S1);
  const cover = (c: string) => ({ ...file, cover: png(c), coverKey: c, boxes: 1, found: { EMAIL: 1 }, hits });
  const id = files.covered(cover('a'), S1)!;
  files.covered(cover('a'), S1);
  let [v] = await snapshot(files, vault, true);
  assert.deepEqual([v.outcome, v.times, v.covers, v.was, v.coverRev], ['covered', 3, 2, ['shown'], 1]);
  assert.ok(files.recorded({ type: 'image/png', key: 'kw' }, 'shown'), 'not counted as left out again');
  // Other boxes, another picture: a new revision, so the page fetches it again.
  files.covered(cover('b'), S1);
  [v] = await snapshot(files, vault, true);
  assert.deepEqual([v.covers, v.coverRev], [3, 2]);
  assert.deepEqual(files.get(id, true)?.data, Buffer.from(png('b'), 'base64'));
  await written();
  const again = make();
  [v] = await snapshot(again, vault);
  assert.deepEqual([v.outcome, v.covers, v.was], ['covered', 3, ['shown']]);
  assert.ok(again.recorded({ type: 'image/png', key: 'kw' }, 'shown'), 'after a restart too');
  const shown = validRecord({ ...store.load()[0], outcome: 'shown' });
  assert.deepEqual([shown?.covers, shown?.was], [undefined, ['shown']], 'covers a covered record\'s only; was stays whatever comes after');
  assert.deepEqual(validRecord({ ...store.load()[0], was: ['shown', 'unread:timeout', 'sent', 'blocked:Bad reason', 'shown:a:b', 3] })?.was, ['shown', 'unread:timeout']);

  // Not read then (counted by its reason), covered since: kept with its reason, not counted again.
  const unread = { type: 'image/png', data: png('unread file'), key: 'ku' };
  files.add(unread, { outcome: 'unread', found: {}, failed: 'missing', hits: [] }, false, S1);
  files.covered({ ...unread, cover: png('cu'), coverKey: 'cu', boxes: 1, found: { EMAIL: 1 }, hits }, S1);
  const [u] = (await snapshot(files, vault)).filter((f: { bytes: number }) => f.bytes === Buffer.from(png('unread file'), 'base64').length);
  assert.deepEqual([u.outcome, u.was], ['covered', ['unread:missing']]);
  assert.ok(files.recorded({ type: 'image/png', key: 'ku' }, 'unread'));
  assert.ok(!files.recorded({ type: 'image/png', key: 'ku' }, 'shown'));
  // Left out with values shown after that, then covered again: what it was counted as before stays.
  files.add(unread, { outcome: 'shown', found: { EMAIL: 1 }, hits }, false, S1);
  files.covered({ ...unread, cover: png('cu'), coverKey: 'cu', boxes: 1, found: { EMAIL: 1 }, hits }, S1);
  const [u2] = (await snapshot(files, vault)).filter((f: { bytes: number }) => f.bytes === Buffer.from(png('unread file'), 'base64').length);
  assert.deepEqual([u2.outcome, u2.was], ['covered', ['unread:missing', 'shown']]);
});
