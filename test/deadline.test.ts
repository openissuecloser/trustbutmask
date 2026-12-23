import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { entryPlace } from '../src/config.ts';
import { budget, cuts, DEFAULT_TIMING, expired, guarded, setTiming, withinDeadline, type Timing } from '../src/deadline.ts';
import { Detector, DetectTimeout } from '../src/detect.ts';
import { scanForLearning } from '../src/learn.ts';
import { createProxy } from '../src/proxy.ts';
import { entryCounts } from '../src/report.ts';
import { configFile } from '../src/settings.ts';
import { Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

const rx = (pattern: string) => ({ pattern, regex: true });
// Exponential backtracking: hours on 40 characters, unless cut.
const SLOW = rx('(a+)+b');
const RUN = 'a'.repeat(40);
// A made-up secret-looking value, built so no literal looks like one in the source.
// A slow regex the check when settings are read misses (its head is out of the check's reach:
// src/slow-regex.ts), and a text it is slow on.
const MISSED = rx('CUST-\\d{2}-(\\d+)+X');
const MISSED_RUN = `CUST-12-${'1'.repeat(40)}`;
// done and given only: `left` (the call's own time) depends on how much of the job's time had passed.
const cutOf = <T>(r: { done: boolean; given?: number; byJob?: boolean; value?: T }) => (r.done ? r : { done: false, given: r.given, byJob: r.byJob });
const token = (n: number) => Array.from({ length: 28 }, (_, i) => 'Kq7Zx2Wm9Rt4Bv8Np3Ls6Hd5Jc'[(i * 7 + n) % 26]).join('');
// The kinds of line the tests below detect in: a rule behind a gate runs (and compiles) only on a text that opens it.
const WARM = [
  `x ${RUN} y`,
  `Acme CUST-123456 and cookie: sid=${token(1)}; path=/`,
  `Set-Cookie: session=${token(2)}; HttpOnly`,
  `| name | password |\n|---|---|\n| admin | ${token(3)} |`,
  `host ${[10, 20, 30, 7].join('.')} answered`,
  `token=${RUN}`,
  `DB_PASSWORD=${token(4)}`,
  `notes ${MISSED_RUN}`,
].join('\n');

// Short limits here, so a cut costs a fifth of a second.
let was: Timing | null;
before(() => {
  was = setTiming(null);
  // The built-in rules' regexes compiled first, with no limit. V8 compiles a regex to bytecode at its
  // first run and to native code at its second: about 30 and 10 ms for them all on a free machine, under
  // a millisecond from the third. Under the 200 ms here a busy CI machine (macos-15-intel) cut the second
  // detection of a short text in a built-in rule; with every core taken, the first run left the slow
  // entry after the rules too little of the time to be named (10 runs of 36 of that test alone).
  for (let i = 0; i < 3; i++) new Detector().detect(WARM);
  setTiming({ baseMs: 200, perCharMs: 0.001 });
});
after(() => {
  setTiming(was);
});

/**
 * fn under the default limit (2 s and more), awaited if it is a promise: for a call meant to finish,
 * which a pause of a busy machine must not cut as the 200 ms here would. Tests in a file run one at a time.
 */
function unhurried<T>(fn: () => T): T {
  const t = setTiming(DEFAULT_TIMING);
  let r: T;
  try {
    r = fn();
  } catch (err) {
    setTiming(t);
    throw err;
  }
  if (r instanceof Promise) return r.finally(() => setTiming(t)) as T;
  setTiming(t);
  return r;
}

test('guarded: cuts a regex as it backtracks, returns what a fast call returns, passes errors on', () => {
  const t = performance.now();
  const before = cuts();
  assert.deepEqual(guarded(150, () => /(a+)+b/.test(RUN)), { done: false, given: 150, left: 150, byJob: false });
  assert.ok(performance.now() - t < 1000);
  assert.equal(cuts(), before + 1);
  assert.deepEqual(guarded(150.5, () => 42), { done: true, value: 42 }, 'a fractional limit is rounded up, not refused');
  assert.throws(() => guarded(150, () => { throw new RangeError('mine'); }), RangeError);
  // Inside another guarded call it runs as it is: the outer limit cuts both.
  assert.deepEqual(guarded(150, () => guarded(10_000, () => /(a+)+b/.test(RUN))), { done: false, given: 150, left: 150, byJob: false });
});

test('guarded: a job shares one deadline; once it is up, nothing more starts', () => {
  assert.equal(expired(), false);
  withinDeadline(150, () => {
    assert.deepEqual(cutOf(guarded(10_000, () => /(a+)+b/.test(RUN))), { done: false, given: 150, byJob: true }, 'the job is nearer than the call: its time');
    assert.equal(expired(), true);
    let started = false;
    assert.deepEqual(guarded(10_000, () => { started = true; return 1; }), { done: false, given: 150, left: 0, byJob: true });
    assert.equal(started, false, 'refused before it starts');
    // A job inside keeps the nearer deadline.
    withinDeadline(10_000, () => assert.equal(expired(), true));
  });
  assert.equal(expired(), false);
  assert.deepEqual(guarded(150, () => 1), { done: true, value: 1 });
});

test('guarded: a cut in a job inside spends the outer only when it ran on the outer deadline', () => {
  withinDeadline(10_000, () => {
    // Its own, nearer deadline: cut there, the outer still has time.
    withinDeadline(150, () => {
      assert.equal(guarded(10_000, () => /(a+)+b/.test(RUN)).done, false);
      assert.equal(expired(), true);
    });
    assert.equal(expired(), false);
    assert.equal(guarded(150, () => 1).done, true);
  });
  withinDeadline(150, () => {
    // The outer's, kept: a cut there is the outer's time up, after the inner ends too.
    withinDeadline(10_000, () => assert.equal(guarded(10_000, () => /(a+)+b/.test(RUN)).done, false));
    assert.equal(expired(), true);
    assert.deepEqual(guarded(10_000, () => 1), { done: false, given: 150, left: 0, byJob: true });
  });
  assert.equal(expired(), false);
});

test('guarded: the cost of a call itself (the vm watchdog, tens of µs) is not charged to the job', () => {
  // 10000 calls cost about 350 ms in vm alone, their functions next to nothing. The job gets half the
  // wall time the same calls take with no job, measured here: charged their overhead, it would end about
  // halfway; it takes them all. Measured, not fixed, so a slow or busy machine (a CI runner shared with
  // the other test files) scales both alike: a fixed 100 ms ran out at 3280 there.
  const calls = () => {
    let n = 0;
    for (let i = 0; i < 10_000; i++) if (guarded(1000, () => i).done) n++;
    return n;
  };
  const t = performance.now();
  assert.equal(calls(), 10_000);
  const wall = performance.now() - t;
  assert.equal(withinDeadline(wall / 2, calls), 10_000);
});

test('budget grows with the text up to its cap, and no limit turns it all off', () => {
  assert.equal(budget(0), 200);
  assert.equal(budget(100_000), 300);
  const prev = setTiming({ baseMs: 200, perCharMs: 0.001, maxMs: 250 });
  try {
    assert.equal(budget(10_000), 210);
    assert.equal(budget(100_000), 250, 'never past maxMs, however long the text');
    // The default: a body at the 64 MB limit gets 30 s, not over five minutes.
    setTiming(DEFAULT_TIMING);
    assert.equal(budget(64 * 2 ** 20), 30_000);
    assert.equal(budget(1_000_000), 7000);
  } finally {
    setTiming(prev);
  }
  const t = setTiming(null);
  try {
    assert.equal(budget(5), Infinity);
    assert.deepEqual(guarded(1, () => 7), { done: true, value: 7 });
  } finally {
    setTiming(t);
  }
});

test('detect: a slow dictionary regex is cut and named by its place, never by its text', () => {
  const d = new Detector({ dictionary: ['Acme', rx('CUST-\\d{6}'), SLOW] });
  const t = performance.now();
  assert.throws(
    () => d.detect(`x ${RUN} y`),
    (e: unknown) => e instanceof DetectTimeout && JSON.stringify(e.place) === JSON.stringify({ list: 'dictionary', index: 2 }) && !/a\+/.test(e.message),
  );
  assert.ok(performance.now() - t < 2000);
  // Afterwards it detects as a fresh Detector does: no regex goes on from where the cut left it.
  const text = `Acme CUST-123456 and cookie: sid=${token(1)}; path=/`;
  assert.deepEqual(unhurried(() => d.detect(text)), unhurried(() => new Detector({ dictionary: ['Acme', rx('CUST-\\d{6}'), SLOW] }).detect(text)));
});

test('detect: an allow regex slow on a value is named, then skipped (its values masked)', () => {
  const d = new Detector({ allow: ['keep-me', rx('([a-z0-9]+_?)+test')] });
  // The value a built-in rule finds is tested against allow before it is reported.
  const value = 'a'.repeat(40);
  assert.equal(d.allows(value), false, 'cut: exempts nothing');
  assert.deepEqual(d.takeSlowAllow(), [1], 'its place in the allow list');
  assert.deepEqual(d.takeSlowAllow(), [], 'told once');
  // Skipped from then on: another value it is slow on (none kept for it) is not cut again,
  // and a value it matches at once is no longer exempt.
  const before = cuts();
  assert.equal(d.allows('b'.repeat(40)), false);
  assert.equal(cuts(), before, 'skipped from then on: no call cut');
  assert.equal(d.allows('abc_test'), false, 'its values masked');
  assert.equal(d.allows('keep-me'), true, 'the other entries still exempt');
});

test('detect: an answer of allows is kept, a cut one is not', () => {
  const d = new Detector({ allow: [rx('qa-\\d+')] });
  assert.equal(d.allows('qa-1'), true);
  // Kept: answered in a job whose time is up, where any guarded call is refused before it starts.
  assert.equal(withinDeadline(0, () => d.allows('qa-1')), true, 'no guarded call each time');
  // Cut by a job whose time is up: no answer, and none kept.
  withinDeadline(0, () => assert.equal(d.allows('qa-2'), false));
  assert.equal(d.allows('qa-2'), true);
});

test('detect: prime answers many values in a few guarded calls', () => {
  const d = new Detector({ allow: [rx('qa-\\d+')] });
  const values = Array.from({ length: 20_000 }, (_, i) => (i % 2 ? `qa-${i}` : `x-${i}`));
  d.prime(values);
  // In a job whose time is up any guarded call is refused before it starts: only answers kept say yes.
  assert.equal(withinDeadline(0, () => values.filter((v) => d.allows(v)).length), 10_000);
});

test('detect: prime past the room of the memo keeps what fits; a value after that is not kept', () => {
  const d = new Detector({ allow: [rx('qa-\\d+')] });
  const values = Array.from({ length: 2 ** 18 + 10 }, (_, i) => `qa-${i}`);
  d.prime(values);
  assert.ok(d.allows('qa-999999999'), 'one more, tested on its own');
  // Not a clear of what prime answered: those still answer with no call allowed.
  assert.equal(withinDeadline(0, () => values.slice(0, 1000).filter((v) => d.allows(v)).length), 1000);
  assert.equal(withinDeadline(0, () => d.allows('qa-999999999')), false, 'not kept: the memo is full');
});

test('detect: a call refused before it starts names nothing', () => {
  const d = new Detector({ dictionary: [SLOW] });
  assert.throws(() => d.detect(`x ${RUN} y`), (e: unknown) => e instanceof DetectTimeout && e.place !== undefined);
  assert.throws(
    () => withinDeadline(0, () => d.detect('the notes')),
    (e: unknown) => e instanceof DetectTimeout && e.place === undefined,
  );
});

test('detect: a job of many calls is cut without naming any one', () => {
  const d = new Detector({ dictionary: ['Acme'] });
  assert.throws(
    // A job long enough that naming one needs a rule to run 200 ms (SLOW_MS): a busy machine's pause does not.
    () => withinDeadline(500, () => { for (let i = 0; i < 100_000; i++) d.detect('Acme '.repeat(500)); }),
    (e: unknown) => e instanceof DetectTimeout && e.place === undefined,
  );
});

test('entryPlace: an own entry by its place, a shared one by its file and place there', () => {
  const team = [
    { path: '/team/a.json', dictionary: ['Acme', 'Falcon'], domains: [], allow: [] },
    { path: '/team/b.json', dictionary: ['Falcon', rx('X-\\d+')], domains: [], allow: [] },
  ];
  const own = { dictionary: ['Acme', 'Mine'] };
  // Merged: Acme, Mine, Falcon (a.json 1), X-\d+ (b.json 1): Acme and the second Falcon are there already.
  assert.deepEqual(entryPlace(own, team, 'dictionary', 1), { index: 1 });
  assert.deepEqual(entryPlace(own, team, 'dictionary', 2), { file: '/team/a.json', index: 1 });
  assert.deepEqual(entryPlace(own, team, 'dictionary', 3), { file: '/team/b.json', index: 1 });
});

function proxy(opts: Partial<Parameters<typeof createProxy>[0]> = {}) {
  const sent: unknown[] = [];
  const logs: string[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
  }) as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: (l) => logs.push(l), ...opts });
  const send = async (content: string) => {
    const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'm', max_tokens: 8, messages: [{ role: 'user', content }] }) }));
    return { status: res.status, message: ((await res.json()) as { error?: { message?: string } }).error?.message ?? '' };
  };
  return { p, sent, logs, send };
}

test('proxy: a request a dictionary regex is slow on is refused by place, nothing sent, the next one goes', async () => {
  const { p, sent, logs, send } = proxy({ dictionary: ['Acme', SLOW] });
  const r = await send(`notes ${RUN}`);
  assert.equal(r.status, 400);
  assert.match(r.message, /마스킹할 단어의 2번째 항목\(정규식\)이 이 요청의 글에서 너무 느려 요청을 차단했습니다/);
  assert.equal(sent.length, 0);
  const all = [...logs, JSON.stringify(p.activity.failures), r.message].join('\n');
  assert.ok(!all.includes('(a+)+b') && !all.includes(RUN), 'neither the pattern nor the text');
  assert.ok(p.activity.failures.some((e) => e.reason === 'detection took too long (dictionary entry)'));
  assert.equal((await unhurried(() => send('the Acme notes'))).status, 200);
  assert.equal(sent.length, 1);
});

test('proxy: a shared file entry is named by its file', async () => {
  const { send } = proxy({ team: [{ path: '/team/shared.json', dictionary: [SLOW], domains: [], allow: [] }] });
  assert.match((await send(`notes ${RUN}`)).message, /공용 파일 \/team\/shared\.json의 dictionary 1번째 항목/);
});

test('proxy: a slow allow regex refuses one request, then is skipped and logged once', async () => {
  const { send, logs } = proxy({ allow: [rx('([a-z0-9]+_?)+test')] });
  // A token-looking value the secret rules find, tested against allow.
  const value = 'a'.repeat(40);
  const first = await send(`token=${value}`);
  assert.equal(first.status, 400);
  assert.match(first.message, /마스킹 예외의 1번째 항목\(정규식\)이 너무 느려 이번 요청을 차단했습니다/);
  assert.equal((await unhurried(() => send(`token=${value}`))).status, 200);
  assert.equal(logs.filter((l) => l.includes('마스킹 예외의 1번째 항목(정규식)이 너무 느려 건너뜁니다')).length, 1);
});

test('proxy: a remembered value and a slow allow regex at start: it starts, the value stays masked', () => {
  const value = 'a'.repeat(40);
  const store = { load: () => [{ value, kind: 'SECRET' as const }], save: () => {} };
  const t = performance.now();
  const { p, logs } = proxy({ allow: [rx('([a-z0-9]+_?)+test')], store });
  assert.ok(performance.now() - t < 5000);
  assert.ok(p.vault.has(value), 'not forgotten: allow could not vouch for it');
  assert.ok(logs.some((l) => /마스킹 예외의 1번째 항목\(정규식\)이 너무 느려 건너뜁니다/.test(l)));
});

test('proxy: a request of many strings that runs out of time is refused without naming an entry', async () => {
  // Each string detects in well under a millisecond; together they take longer than the request's 10 ms.
  const t = setTiming({ baseMs: 10, perCharMs: 0 });
  try {
    const { p, sent } = proxy();
    const content = Array.from({ length: 4000 }, (_, i) => ({ type: 'text', text: `note ${i}: the build step ${i * 7} ran and wrote its log` }));
    const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'm', max_tokens: 8, messages: [{ role: 'user', content }] }) }));
    assert.equal(res.status, 400);
    // No entry named. Which message: on a busy machine a pause of a few ms inside one built-in rule
    // names it (the limit here is 10 ms; a real request gets 2 s and names nothing under 200 ms).
    const message = ((await res.json()) as { error: { message: string } }).error.message;
    assert.match(message, /너무 오래 걸려 요청을 차단했습니다|기본 탐지 규칙/);
    assert.doesNotMatch(message, /번째 항목/);
    assert.equal(sent.length, 0);
  } finally {
    setTiming(t);
  }
});

test('learn: a file whose detection is cut is skipped as slow, the rest still read', () => {
  const dir = tempDir('trustbutmask-deadline-');
  writeFileSync(join(dir, 'slow.txt'), `x ${RUN} y`);
  writeFileSync(join(dir, 'ok.env'), `DB_PASSWORD=${token(2)}`);
  const d = new Detector({ dictionary: [SLOW] });
  const { report } = scanForLearning([join(dir, '*')], d, () => false);
  const slow = report.read.find((f) => f.path.endsWith('slow.txt'));
  assert.equal(slow?.skipped, 'slow');
  assert.equal(report.skippedFiles, 1);
  assert.equal(report.files, 1);
  assert.deepEqual(report.added, { SECRET: 1 });
});

test('learn: once the scan time is up, the files left are not read', () => {
  const dir = tempDir('trustbutmask-deadline-');
  for (let i = 0; i < 3; i++) writeFileSync(join(dir, `f${i}.txt`), `x ${RUN} y`);
  const t = performance.now();
  const { report } = scanForLearning([join(dir, '*')], new Detector({ dictionary: [SLOW] }), () => false, { timeMs: 150 });
  assert.ok(performance.now() - t < 1500);
  assert.equal(report.skippedFiles, 3);
  assert.ok(report.read.every((f) => f.skipped === 'slow'));
});

test('report: a dictionary regex slow on the remembered values has no count', () => {
  const vault = new Vault([{ value: RUN, kind: 'DICT' }]);
  const t = performance.now();
  const counts = entryCounts({ [vault.labelOf(RUN)!]: 1 }, vault, [SLOW], []);
  assert.ok(performance.now() - t < 3000);
  assert.equal(counts[0].count, undefined);
});

test('detect: cut at any point, the next detection finds what a fresh Detector finds', () => {
  // Text that runs many kinds of rule, cookie lines and tables included (module state a cut skips resetting).
  const ip = (i: number) => [10, 20, i % 250, 7].join('.');
  const lines = (i: number) => [
    `cookie: sid=${token(i)}; path=/`,
    `Set-Cookie: session=${token(i + 1)}; HttpOnly`,
    `| name | password |\n|---|---|\n| admin | ${token(i + 2)} |`,
    `host ${ip(i)} answered`,
    `Acme notes CUST-${String(100000 + i)} done`,
  ][i % 5];
  const text = Array.from({ length: 400 }, (_, i) => `${lines(i)} #${i}`).join('\n');
  const settings = { dictionary: ['Acme', rx('CUST-\\d{6}')] };
  const want = unhurried(() => new Detector(settings).detect(text));
  assert.ok(want.length > 20, 'the text has values');
  const d = new Detector(settings);
  const t = setTiming(null);
  let cut = 0;
  try {
    for (let i = 0; i < 30; i++) {
      setTiming({ baseMs: 1 + (i % 12), perCharMs: 0 });
      try {
        d.detect(text);
      } catch (e) {
        assert.ok(e instanceof DetectTimeout);
        cut++;
      }
    }
  } finally {
    setTiming(t);
  }
  assert.ok(cut > 0, 'some were cut');
  assert.deepEqual(unhurried(() => d.detect(text)), want);
});

function configured(config: object, remembered: { value: string; kind: 'DICT' }[]) {
  const path = join(tempDir('trustbutmask-deadline-'), 'config.json');
  writeFileSync(path, JSON.stringify(config));
  const file = configFile(path);
  const cfg = file.read().config;
  const store = { load: () => remembered, save: () => {} };
  const { p, logs } = proxy({ dictionary: cfg.dictionary, allow: cfg.allow, domains: cfg.domains, dashboardToken: TOKEN, configFile: file, port: 8787, store });
  const api = (sub: string, body?: unknown) =>
    p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api${sub}`, body === undefined ? { headers: PAGE } : { method: 'POST', headers: { ...PAGE, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { p, logs, api };
}
const TOKEN = 'b'.repeat(64);
const PAGE = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };

test('save: taking out the slow term a refusal named is saved; what it cannot judge stays masked', async () => {
  const { p, api } = configured({ dictionary: ['Acme', MISSED] }, [{ value: MISSED_RUN, kind: 'DICT' }]);
  const v = (await (await api('/config')).json()) as { version: string; settings: { dictionary: unknown[] } };
  const res = await api('/config', { version: v.version, settings: { ...v.settings, dictionary: ['Acme'] } });
  assert.equal(res.status, 200, await res.clone().text());
  const r = (await res.json()) as { warnings: string[]; unlisted: number };
  assert.equal(r.unlisted, 0);
  assert.ok(r.warnings.some((w) => w.includes('판정하는 데 너무 오래 걸려 잊지 않고 계속 마스킹합니다')), JSON.stringify(r.warnings));
  assert.ok(p.vault.has(MISSED_RUN), 'still remembered: still masked');
});

test('마스킹하지 않기: detection it leans on cut is refused, naming the entry', async () => {
  const { p, api } = configured({ dictionary: ['Acme', MISSED] }, [{ value: MISSED_RUN, kind: 'DICT' }]);
  const label = p.vault.labelOf(MISSED_RUN)!;
  const numbering = ((await (await api('')).json()) as { proxy: { numbering: unknown } }).proxy.numbering;
  const version = ((await (await api('/config')).json()) as { version: string }).version;
  const res = await api('/unmask', { label, numbering, version });
  assert.equal(res.status, 400);
  const text = await res.text();
  assert.match(text, /마스킹할 단어의 2번째 항목\(정규식\)이 너무 느려 적용하지 못했습니다/);
  assert.ok(!text.includes(MISSED_RUN) && !text.includes('(\\d+)+'), 'neither the value nor the pattern');
  assert.ok(p.vault.has(MISSED_RUN));
});

test('마스킹하지 않기: the entry is named by its place in the file, terms taken out for the value counted', async () => {
  // The literal term equal to the value is taken out for 마스킹하지 않기; the slow regex after it is
  // still the file's second entry.
  const { api, p } = configured({ dictionary: [MISSED_RUN, MISSED] }, [{ value: MISSED_RUN, kind: 'DICT' }]);
  const label = p.vault.labelOf(MISSED_RUN)!;
  const numbering = ((await (await api('')).json()) as { proxy: { numbering: unknown } }).proxy.numbering;
  const version = ((await (await api('/config')).json()) as { version: string }).version;
  const res = await api('/unmask', { label, numbering, version });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /마스킹할 단어의 2번째 항목\(정규식\)이 너무 느려/);
});

test('preview: a cut is refused like a request, by place', async () => {
  const { api } = configured({ dictionary: [MISSED] }, []);
  const res = await api('/preview', { text: `notes ${MISSED_RUN}` });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /detection took too long \(dictionary entry\)/);
});
