import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import { configFile } from '../src/settings.ts';
import type { ModelSpan, ShadowResult } from '../src/shadow.ts';
import { ShadowSlot } from '../src/shadow-slot.ts';
import type { ShadowState } from '../src/shadow-store.ts';
import { ShadowWatch, type ShadowItem } from '../src/shadow-watch.ts';
import { tempDir } from './tmp.ts';

// Fake names: obviously made up.
const NAME1 = '김가짜';
const NAME2 = '남궁가짜';
const TOKEN = 'd'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };

const item = (text: string): ShadowItem => ({ text, context: 'prose' });
const tick = () => new Promise((r) => setImmediate(r));

/** Every 3-4 syllable Hangul word read as a name; held until released when `hold` is set. */
function fakeModel(hold = false) {
  const waiting: (() => void)[] = [];
  let closed = 0;
  return {
    get closed() { return closed; },
    release: () => waiting.splice(0).forEach((f) => f()),
    async spans(text: string): Promise<ShadowResult> {
      if (hold) await new Promise<void>((r) => waiting.push(r));
      const spans: ModelSpan[] = [...text.matchAll(/[가-힣]{3,4}/g)].map((m) => ({ s: m.index, e: m.index + m[0].length, score: 0.9, kind: 'name' as const }));
      return { spans };
    },
    close: () => void closed++,
  };
}

/** The candidates file in memory: what was written last, and how often. */
function fakeFile() {
  let state: ShadowState | undefined;
  let writes = 0;
  return {
    get state() { return state; },
    get writes() { return writes; },
    load: () => state ?? { candidates: [], rejected: [] },
    save: (s: ShadowState) => void ((state = structuredClone(s)), writes++),
    remove: () => void ((state = undefined), writes++),
  };
}

test('ShadowWatch.close: writes what waited for its timer at once, ends the models, and takes or writes nothing after', async () => {
  const file = fakeFile();
  const model = fakeModel();
  const w = new ShadowWatch({ model, persist: file, saveDelayMs: 60_000 });
  w.watch([item(`${NAME1} 왔다`)]);
  await w.idle();
  assert.deepEqual(file.state?.candidates.map((c) => c.value), [NAME1]);
  // A sighting waits for the timer...
  w.watch([item(`또 ${NAME1}`)]);
  await w.idle();
  assert.equal(file.state?.candidates[0]!.seen, 1);
  // ...and is written by close, not lost.
  w.close();
  assert.equal(file.state?.candidates[0]!.seen, 2);
  assert.equal(model.closed, 1);
  const writes = file.writes;
  w.watch([item(`${NAME2} 왔다`)]);
  await w.idle();
  assert.equal(file.writes, writes);
  assert.deepEqual(w.candidates().map((c) => c.value), [NAME1]);
  w.close(); // twice: nothing more
  assert.equal(model.closed, 1);
});

test('ShadowWatch.close: a read still running when it closes does not write over the file a new ShadowWatch read', async () => {
  const file = fakeFile();
  const slow = fakeModel(true);
  const old = new ShadowWatch({ model: slow, persist: file });
  old.watch([item(`${NAME1} 왔다`)]);
  await tick();
  old.close();
  // Turned on again: a new ShadowWatch reads the file and finds a name of its own.
  const next = new ShadowWatch({ model: fakeModel(), persist: file });
  next.watch([item(`${NAME2} 왔다`)]);
  await next.idle();
  slow.release();
  await old.idle();
  assert.deepEqual(file.state?.candidates.map((c) => c.value), [NAME2]);
});

test('ShadowSlot: on makes a ShadowWatch, off closes it, and the hooks follow; turned on again it reads the file again', async () => {
  const file = fakeFile();
  const models: ReturnType<typeof fakeModel>[] = [];
  let made = 0;
  const make = () => {
    made++;
    const m = fakeModel();
    models.push(m);
    return new ShadowWatch({ model: m, persist: file });
  };
  let removed = 0;
  const slot = new ShadowSlot({ make, installed: () => true, forgetFile: () => void removed++, on: false });
  assert.equal(made, 0);
  assert.equal(slot.active(), false);
  assert.deepEqual(slot.candidates(), []);
  assert.equal(slot.stats, undefined);
  slot.watch([item(`${NAME1} 왔다`)]); // off: nothing to hand it to
  slot.forgetAll(); // off: the file left from when it was on
  assert.equal(removed, 1);

  slot.set(true);
  assert.equal(made, 1);
  slot.set(true); // already on: no second set of processes
  assert.equal(made, 1);
  slot.watch([item(`${NAME1} 왔다`)]);
  await tick();
  assert.deepEqual(slot.candidates().map((c) => c.value), [NAME1]);
  const id = slot.idOf(NAME1);
  assert.equal(slot.byId(id)?.value, NAME1);
  assert.ok(slot.judge(NAME1, 'name'));
  assert.equal(slot.tally('name').prose?.name, 1);

  slot.set(false);
  assert.equal(models[0]!.closed, 1);
  assert.equal(slot.active(), false);
  assert.deepEqual(slot.candidates(), []);
  assert.equal(slot.judge(NAME1, 'not'), false);
  slot.set(true);
  assert.equal(made, 2);
  // Kept from before, with its judgment.
  assert.deepEqual(slot.candidates().map((c) => [c.value, c.verdict]), [[NAME1, 'name']]);
  slot.forgetAll(); // on: the ShadowWatch forgets and deletes the file
  assert.equal(removed, 1);
  assert.equal(file.state, undefined);
});

test('ShadowSlot: pinned stays on; the state says whether it can be turned on and why the model cannot read', () => {
  const problem = { setupProblem: undefined as string | undefined, spans: async (): Promise<ShadowResult> => ({ spans: [] }) };
  let made = 0;
  const make = () => (made++, new ShadowWatch({ model: problem }));
  const pinned = new ShadowSlot({ make, installed: () => false, on: false, pinned: true });
  assert.equal(made, 1);
  pinned.set(false);
  assert.equal(pinned.active(), true);
  assert.deepEqual(pinned.state(), { on: true, pinned: true, installed: true, problem: null, keeps: false, second: 'missing' });
  problem.setupProblem = 'models-missing';
  assert.equal(pinned.state().problem, 'models-missing');

  let installed: boolean | 'throw' = false;
  const slot = new ShadowSlot({ make, installed: () => { if (installed === 'throw') throw new Error('x'); return installed; }, on: false });
  assert.deepEqual(slot.state(), { on: false, pinned: false, installed: false, problem: null, keeps: false, second: 'missing' });
  installed = true;
  assert.equal(slot.state().installed, true);
  installed = 'throw';
  assert.equal(slot.state().installed, false);
});

test('ShadowSlot: the state says whether the second model reads, will read from turning it on, or is missing', () => {
  const reader = { setupProblem: undefined as string | undefined, spans: async (): Promise<ShadowResult> => ({ spans: [] }) };
  let second: boolean | 'throw' = false;
  // As server.ts: the second model goes into the ShadowWatch when set up at turning on.
  const make = () => new ShadowWatch({ model: reader, ...(second === true && { second: reader }) });
  const slot = new ShadowSlot({ make, installed: () => true, second: () => { if (second === 'throw') throw new Error('x'); return second; }, on: false });
  assert.equal(slot.state().second, 'missing');
  second = 'throw';
  assert.equal(slot.state().second, 'missing');
  second = true;
  assert.equal(slot.state().second, 'used'); // off: read from turning it on
  second = false;
  slot.set(true);
  assert.equal(slot.state().second, 'missing');
  second = true; // set up while on: read from the next turning on
  assert.equal(slot.state().second, 'restart');
  slot.set(false);
  slot.set(true);
  assert.equal(slot.state().second, 'used');
  second = false; // its files gone while it reads: it still reads
  assert.equal(slot.state().second, 'used');
});

function proxyWith(slot: ShadowSlot, initial: object) {
  const path = join(tempDir('trustbutmask-shadow-slot-'), 'config.json');
  writeFileSync(path, JSON.stringify(initial));
  const fetch = (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as unknown as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), shadow: slot, shadowMode: (initial as { shadowMode?: boolean }).shadowMode });
  const req = (sub: string, body?: unknown) => new Request(`http://127.0.0.1:8787/_trustbutmask/api${sub}`, body === undefined ? { headers: page } : { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const snapshot = async () => (await p.handle(req(''))).json();
  const save = async (change: object) => {
    const v = await (await p.handle(req('/config'))).json();
    return p.handle(req('/config', { version: v.version, settings: { ...v.settings, ...change } }));
  };
  const post = async (content: string) => {
    await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));
    await tick();
    await tick();
  };
  return { p, path, snapshot, save, post };
}

test('config: a save turns shadow mode on and off at once; the candidates list goes with it and the sent text is not read meanwhile', async () => {
  const file = fakeFile();
  let made = 0;
  const slot = new ShadowSlot({ make: () => (made++, new ShadowWatch({ model: fakeModel(), persist: file })), installed: () => true, on: false, keeps: true });
  const t = proxyWith(slot, {});
  let snap = await t.snapshot();
  assert.equal(snap.shadow, null);
  assert.deepEqual(snap.features.shadow, { on: false, pinned: false, installed: true, problem: null, keeps: true, second: 'missing' });
  assert.equal((await t.save({ shadowMode: true })).status, 200);
  assert.equal(made, 1);
  await t.post(`회의에 ${NAME1} 왔다`);
  snap = await t.snapshot();
  assert.equal(snap.shadow.candidates.length, 2);
  assert.equal(snap.features.shadow.on, true);
  // Another save leaves it running: no second set of processes.
  assert.equal((await t.save({ dictionary: ['Falcon'] })).status, 200);
  assert.equal(made, 1);

  assert.equal((await t.save({ shadowMode: false })).status, 200);
  snap = await t.snapshot();
  assert.equal(snap.shadow, null);
  assert.equal(snap.features.shadow.on, false);
  assert.equal((await t.p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/shadow', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', verdict: 'name' }) }))).status, 409);
  await t.post(`회의에 ${NAME2} 왔다`);
  // Kept while off, without what went out meanwhile.
  const kept = file.state?.candidates.map((c) => c.value) ?? [];
  assert.ok(kept.includes(NAME1), JSON.stringify(kept));
  assert.ok(!kept.includes(NAME2), JSON.stringify(kept));
});

test('config: shadow mode cannot be turned on by the page with the model not set up; a hand edit rides along; off always works', async () => {
  let installed = false;
  let made = 0;
  const slot = new ShadowSlot({ make: () => (made++, new ShadowWatch({ model: fakeModel() })), installed: () => installed, on: false });
  const t = proxyWith(slot, {});
  const res = await t.save({ shadowMode: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /npm run shadow-setup/);
  assert.equal(made, 0);
  installed = true;
  assert.equal((await t.save({ shadowMode: true })).status, 200);
  assert.equal(made, 1);
  installed = false; // a model gone meanwhile: turning off still works
  assert.equal((await t.save({ shadowMode: false })).status, 200);
  assert.equal(slot.active(), false);
  // Turned on in the file by hand: the file says so already, so a save applies it, as a restart would.
  writeFileSync(t.path, JSON.stringify({ shadowMode: true }));
  assert.equal((await t.save({ dictionary: ['Falcon'] })).status, 200);
  assert.equal(slot.active(), true);
});
