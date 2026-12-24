import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import { checkSettings, configFile, DEFAULT_UPSTREAM, mergeSettings, settingsOf, type Settings } from '../src/settings.ts';
import { checkConfig } from '../src/config.ts';
import type { StatsData } from '../src/stats.ts';
import { tempDir } from './tmp.ts';

const OPEN = String.fromCodePoint(0x27e6);
const TOKEN = 'b'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
const URL0 = 'http://127.0.0.1:8787';

function setup(initial?: object, extra: Partial<Parameters<typeof createProxy>[0]> = {}) {
  const dir = tempDir('trustbutmask-settings-');
  const path = join(dir, 'config.json');
  if (initial) writeFileSync(path, JSON.stringify(initial));
  const cfg = configFile(path).read().config;
  const sent: { url: string; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: String(init.body) });
    return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] });
  }) as unknown as typeof fetch;
  const p = createProxy({
    upstream: cfg.upstream ?? DEFAULT_UPSTREAM, dictionary: cfg.dictionary, allow: cfg.allow, domains: cfg.domains, allowBinary: cfg.allowBinary,
    fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, ...extra,
  });
  const view = async () => (await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).json();
  const save = (version: string, settings: unknown) =>
    p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version, settings }) }));
  const post = (messages: unknown[]) =>
    p.handle(new Request(`${URL0}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x', max_tokens: 1, messages }) }));
  const say = (text: string) => post([{ role: 'user', content: text }]);
  return { p, path, sent, view, save, post, say, file: () => JSON.parse(readFileSync(path, 'utf8')) };
}

test('config: the page reads the file, saves a term, and the next request masks it without a restart', async () => {
  const t = setup({ port: 8787, dictionary: ['Acme'] });
  const v = await t.view();
  assert.deepEqual(v.settings, { dictionary: ['Acme'], allow: [], domains: [], allowBinary: false, binaryCleanFail: 'send', learnCredentials: false, learnProjects: false, shadowMode: false, skipKinds: [], inspectBinary: 'strip', inspectPdf: 'strip', upstream: DEFAULT_UPSTREAM });
  assert.equal(v.applied, true);
  // Shown on the 관리 tab from every refresh, not from here (api/config is dropped off the settings tab).
  assert.equal('port' in v, false);
  assert.equal((await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json()).connection.port, 8787);

  await t.say('about Falcon');
  assert.ok(t.sent.at(-1)!.body.includes('Falcon'));

  const res = await t.save(v.version, { ...v.settings, dictionary: ['Acme', 'Falcon'] });
  assert.equal(res.status, 200);
  assert.notEqual((await res.json()).version, v.version);
  // port is kept; defaults stay out of the file; owner-only
  assert.deepEqual(t.file(), { port: 8787, dictionary: ['Acme', 'Falcon'] });
  assert.equal(statSync(t.path).mode & 0o777, 0o600);

  await t.say('about Falcon again');
  const body = t.sent.at(-1)!.body;
  assert.ok(!body.includes('Falcon'), body);
  assert.ok(body.includes(`${OPEN}DICT_`));
});

test('config: a term added now is masked in earlier turns too (fresh ledger, as after a restart)', async () => {
  const t = setup();
  const first = { role: 'user', content: 'plan for Falcon' };
  await t.post([first]);
  assert.ok(t.sent.at(-1)!.body.includes('Falcon'));
  const v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, dictionary: ['Falcon'] })).status, 200);
  await t.post([first, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'next' }]);
  assert.ok(!t.sent.at(-1)!.body.includes('Falcon'));
});

test('config: a save over a file edited meanwhile is refused and changes nothing', async () => {
  const t = setup({ dictionary: ['Acme'] });
  const v = await t.view();
  writeFileSync(t.path, JSON.stringify({ dictionary: ['Acme', 'HandEdit'] }));
  const res = await t.save(v.version, { ...v.settings, dictionary: [] });
  assert.equal(res.status, 409);
  assert.deepEqual(t.file(), { dictionary: ['Acme', 'HandEdit'] });
  // and the page sees the hand edit as not applied yet
  const again = await t.view();
  assert.equal(again.applied, false);
  assert.deepEqual(again.settings.dictionary, ['Acme', 'HandEdit']);
  await t.say('Acme');
  assert.ok(!t.sent.at(-1)!.body.includes('Acme'));
});

test('config: invalid settings are refused before anything is written or applied', async () => {
  const t = setup({ dictionary: ['Acme'] });
  const v = await t.view();
  const before = readFileSync(t.path, 'utf8');
  const bad: [string, unknown][] = [
    ['broken regex', { ...v.settings, dictionary: [{ pattern: '(', regex: true }] }],
    ['one letter', { ...v.settings, dictionary: ['Acme', 'x'] }],
    ['blank', { ...v.settings, allow: ['  '] }],
    ['bad domain', { ...v.settings, domains: ['not a domain'] }],
    ['wrong type', { ...v.settings, allowBinary: 'true' }],
    ['port', { ...v.settings, port: 9999 }],
    ['not an object', ['Acme']],
  ];
  for (const [name, s] of bad) {
    const res = await t.save(v.version, s);
    assert.equal(res.status, 400, name);
    assert.match(await res.text(), /^not saved: /, name);
  }
  assert.equal(readFileSync(t.path, 'utf8'), before);
  await t.say('Acme');
  assert.ok(!t.sent.at(-1)!.body.includes('Acme'));
});

test('config: allowBinary applies to the next request; a save never changes the upstream, running or in the file', async () => {
  const t = setup({}, { inspectBinary: 'strip', inspector: { inspect: async () => ({ text: '' }), ready: true } });
  const img = [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] }];
  let v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: false })).status, 200);
  assert.equal((await t.post(img)).status, 400);

  // The upstream gets the Claude credentials: anything holding the dashboard token can save, so a
  // save carrying another one (a page or a program) goes through for the rest and leaves it alone.
  v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: true, upstream: 'https://gw.example.test/' })).status, 200);
  assert.equal((await t.post(img)).status, 200);
  assert.equal(t.sent.at(-1)!.url, `${DEFAULT_UPSTREAM}/v1/messages`);
  assert.deepEqual(t.file(), {}); // the default while inspected: left out
  const snap = await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json();
  assert.equal(snap.upstream, DEFAULT_UPSTREAM);
  assert.equal(snap.settingsEditable, true);
  assert.equal(snap.inspectMode, 'strip');
  assert.equal(snap.features.inspector, 'ready');
});

test('config: with inspection off the page cannot turn files on; a hand edit doing it rides along, and off is never refused', async () => {
  const t = setup({});
  const img = [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] }];
  assert.equal((await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json()).features.inspector, 'off');
  let v = await t.view();
  const res = await t.save(v.version, { ...v.settings, allowBinary: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /inspectBinary/);
  assert.deepEqual(t.file(), {}); // nothing written
  assert.equal((await t.post(img)).status, 400);

  // Turned on in the file by hand: the file says so already, so any save applies it, as a restart would.
  writeFileSync(t.path, JSON.stringify({ allowBinary: true }));
  v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, dictionary: ['Falcon'] })).status, 200);
  assert.equal((await t.post(img)).status, 200);
  v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: false })).status, 200);
  assert.deepEqual(t.file(), { dictionary: ['Falcon'], allowBinary: false }); // chosen, so kept: inspection turned on later must not start sending
});

test('config: files cannot be turned on while the inspector is not set up or still being checked', async () => {
  let ready = false;
  let problem: 'unavailable' | 'models-missing' | undefined = 'unavailable';
  let starts = 0;
  const inspector = {
    inspect: async () => ({ error: 'unavailable' as const }),
    get ready() { return ready; },
    get setupProblem() { return problem; },
    start: async () => (starts++, true as const),
    stop: () => {},
  };
  const t = setup({ allowBinary: false }, { inspectBinary: 'strip', inspector });
  const features = async () => (await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json()).features;
  assert.equal((await features()).inspector, 'unavailable');
  let v = await t.view();
  let res = await t.save(v.version, { ...v.settings, allowBinary: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /npm run inspector-setup/);
  problem = 'models-missing';
  res = await t.save(v.version, { ...v.settings, allowBinary: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /OCR 모델/);
  problem = undefined;
  res = await t.save(v.version, { ...v.settings, allowBinary: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /확인하는 중/);
  assert.deepEqual(t.file(), { allowBinary: false });
  ready = true;
  assert.equal((await features()).inspector, 'ready');
  v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: true })).status, 200);
  assert.ok(starts >= 1);
});

test('config: a start that dies is "failed", refused in its own words, and not started again on every look', async () => {
  let starts = 0;
  const inspector = { inspect: async () => ({ text: '' }), ready: false, setupProblem: undefined, start: async () => (starts++, 'crashed' as const), stop: () => {} };
  const t = setup({ allowBinary: false }, { inspectBinary: 'strip', inspector });
  const features = async () => (await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json()).features;
  assert.equal((await features()).inspector, 'checking');
  await new Promise((r) => setImmediate(r));
  assert.equal((await features()).inspector, 'failed');
  assert.equal((await features()).inspector, 'failed');
  assert.equal(starts, 1, 'once per RETRY_SETUP_MS');
  const v = await t.view();
  const res = await t.save(v.version, { ...v.settings, allowBinary: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /\[inspector\]/);
});

test('config: a check made while files are off ends the inspector again; one while they are on leaves it', async () => {
  let stops = 0;
  let resolve!: (r: true) => void;
  const inspector = {
    inspect: async () => ({ text: '' }),
    ready: false,
    setupProblem: undefined,
    start: () => new Promise<true>((r) => (resolve = r)),
    stop: () => void stops++,
  };
  const t = setup({ allowBinary: false }, { inspectBinary: 'strip', inspector });
  const features = async () => (await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json()).features;
  assert.equal((await features()).inspector, 'checking');
  assert.equal((await features()).inspector, 'checking'); // one start at a time
  resolve(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(stops, 1);
  // Turned off by a save: ended too.
  const v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: true })).status, 400); // still not ready (the fake)
  inspector.ready = true;
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: true })).status, 200);
  const v2 = await t.view();
  assert.equal((await t.save(v2.version, { ...v2.settings, allowBinary: false })).status, 200);
  assert.equal(stops, 2);
  inspector.ready = false;

  const on = setup({}, { inspectBinary: 'strip', inspector: { ...inspector, start: () => new Promise<true>((r) => (resolve = r)) } });
  await (await on.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json();
  resolve(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(stops, 2, 'files on: left running');
});

test('config: an upstream edited in the file waits for a restart; saves keep it in the file and do not apply it', async () => {
  const t = setup({ upstream: 'http://gw.lan.example:4000' });
  writeFileSync(t.path, JSON.stringify({ upstream: 'https://other.example.test' }));
  let v = await t.view();
  // Only the upstream differs: nothing for 파일 내용 적용 to apply.
  assert.equal(v.applied, true);
  assert.equal((await t.save(v.version, { ...v.settings, dictionary: ['Falcon'] })).status, 200);
  assert.deepEqual(t.file(), { upstream: 'https://other.example.test', dictionary: ['Falcon'] });
  await t.say('hello');
  assert.equal(t.sent.at(-1)!.url, 'http://gw.lan.example:4000/v1/messages');
  // A save asking for the default keeps the file's too.
  v = await t.view();
  assert.equal((await t.save(v.version, { ...v.settings, upstream: DEFAULT_UPSTREAM })).status, 200);
  assert.equal(t.file().upstream, 'https://other.example.test');
});

test('config: needs the page origin and the token; without a config file it says so', async () => {
  const t = setup();
  const refused: Record<string, string>[] = [{ 'x-trustbutmask-token': TOKEN }, { 'sec-fetch-site': 'same-origin' }, { ...page, 'x-trustbutmask-token': 'c'.repeat(64) }];
  for (const headers of refused) {
    assert.equal((await t.p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers }))).status, 403);
    const res = await t.p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { method: 'POST', headers, body: JSON.stringify({ version: 'none', settings: {} }) }));
    assert.equal(res.status, 403);
  }
  const p = createProxy({ upstream: 'https://api.example.test', log: () => {}, dashboardToken: TOKEN });
  assert.equal((await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).status, 409);
});

test('preview: shows the masking without the vault learning anything', async () => {
  const t = setup({ dictionary: ['Acme'] });
  const preview = (text: string) =>
    t.p.handle(new Request(`${URL0}/_trustbutmask/api/preview`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ text }) }));
  const mail = 'alice@' + 'mail.example.org';
  const res = await preview(`mail ${mail} about Acme`);
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.ok(!r.masked.includes(mail) && !r.masked.includes('Acme'), r.masked);
  assert.deepEqual(r.found, { EMAIL: 1, DICT: 1 });
  assert.equal(t.p.vault.size, 0);
  assert.equal((await preview('x'.repeat(20001))).status, 413);
  assert.equal((await t.p.handle(new Request(`${URL0}/_trustbutmask/api/preview`, { method: 'POST', headers: page, body: '{}' }))).status, 400);
});

test('mergeSettings keeps keys the page does not edit and drops defaults', () => {
  const out = mergeSettings({ port: 9000, ipRanges: ['legacy'], allow: ['x'] }, { dictionary: [], allow: [], domains: ['a.example'], allowBinary: false, binaryCleanFail: 'send', learnCredentials: false, learnProjects: false, shadowMode: false, skipKinds: [], inspectBinary: 'strip', inspectPdf: 'strip', upstream: DEFAULT_UPSTREAM });
  assert.deepEqual(out, { port: 9000, ipRanges: ['legacy'], domains: ['a.example'] });
});

test('config: with the text in files inspected, images/PDFs go out unless the file says false', async () => {
  // server.ts resolves a left-out allowBinary the same way and passes it; here the proxy's own default.
  const t = setup({ port: 8787 }, { inspectBinary: 'strip', inspector: { inspect: async () => ({ text: '' }), ready: true } });
  let v = await t.view();
  assert.equal(v.settings.allowBinary, true);
  assert.equal(v.applied, true); // the file without the key matches what runs
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: false })).status, 200);
  assert.equal(t.file().allowBinary, false); // not the default: written
  v = await t.view();
  assert.equal(v.settings.allowBinary, false);
  assert.equal((await t.save(v.version, { ...v.settings, allowBinary: true })).status, 200);
  assert.equal('allowBinary' in t.file(), false); // the default again: left out
  // Inspection off (left out here, as in tests): left out still means blocked.
  assert.equal((await setup({ port: 8787 }).view()).settings.allowBinary, false);
});

test('settingsOf and mergeSettings: allowBinary left out follows binDefault', () => {
  assert.equal(settingsOf({}).allowBinary, false);
  assert.equal(settingsOf({}, true).allowBinary, true);
  assert.equal(settingsOf({ allowBinary: false }, true).allowBinary, false);
  const s: Settings = { dictionary: [], allow: [], domains: [], allowBinary: true, binaryCleanFail: 'send', learnCredentials: false, learnProjects: false, shadowMode: false, skipKinds: [], inspectBinary: 'strip', inspectPdf: 'strip', upstream: DEFAULT_UPSTREAM };
  assert.deepEqual(mergeSettings({ allowBinary: false }, s, true), {});
  assert.deepEqual(mergeSettings({}, { ...s, allowBinary: false }, true), { allowBinary: false });
  assert.deepEqual(mergeSettings({}, s), { allowBinary: true });
  // Inspection off: a "false" the user chose (the file had the key) stays written, or turning
  // inspection on would send; a file that never had it stays without.
  assert.deepEqual(mergeSettings({ allowBinary: true }, { ...s, allowBinary: false }), { allowBinary: false });
  assert.deepEqual(mergeSettings({ allowBinary: false }, { ...s, allowBinary: false }), { allowBinary: false });
  assert.deepEqual(mergeSettings({}, { ...s, allowBinary: false }), {});
});

test('config: a symlinked config stays a link and its target gets the save', async () => {
  const dir = tempDir('trustbutmask-link-');
  const real = join(dir, 'dotfiles-config.json');
  writeFileSync(real, JSON.stringify({ dictionary: ['Acme'] }));
  const link = join(dir, 'config.json');
  symlinkSync(real, link);
  const f = configFile(link);
  f.write(mergeSettings(f.read().config, { dictionary: ['Acme', 'Falcon'], allow: [], domains: [], allowBinary: false, binaryCleanFail: 'send', learnCredentials: false, learnProjects: false, shadowMode: false, skipKinds: [], inspectBinary: 'strip', inspectPdf: 'strip', upstream: DEFAULT_UPSTREAM }));
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { dictionary: ['Acme', 'Falcon'] });
  assert.deepEqual(readdirSync(dir).sort(), ['config.json', 'dotfiles-config.json']);
});

test('config: a failed write leaves no temp file with the terms behind', () => {
  const dir = tempDir('trustbutmask-fail-');
  const path = join(dir, 'config.json');
  mkdirSync(path); // rename onto a directory fails after the temp file is written
  assert.throws(() => configFile(path).write({ dictionary: ['Secretname'] }));
  assert.deepEqual(readdirSync(dir), ['config.json']);
});

test('config: the view carries the running settings next to the file, for pending hand edits', async () => {
  const t = setup({ dictionary: ['Acme'] });
  writeFileSync(t.path, JSON.stringify({ dictionary: ['Acme', 'HandEdit'], upstream: 'https://gw.example.test' }));
  const v = await t.view();
  assert.equal(v.applied, false);
  assert.equal(v.running.upstream, DEFAULT_UPSTREAM);
  assert.equal(v.settings.upstream, 'https://gw.example.test');
});

test('config: a save landing while a request waits on its body still masks it with one consistent snapshot', async () => {
  const t = setup();
  const v = await t.view();
  let feed!: (s: string) => void;
  const body = new ReadableStream({ start: (c) => (feed = (s) => (c.enqueue(new TextEncoder().encode(s)), c.close())) });
  const pending = t.p.handle(new Request(`${URL0}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal((await t.save(v.version, { ...v.settings, dictionary: ['Falcon'] })).status, 200);
  feed(JSON.stringify({ model: 'x', max_tokens: 1, messages: [{ role: 'user', content: 'about Falcon' }] }));
  assert.equal((await pending).status, 200);
  assert.ok(!t.sent.at(-1)!.body.includes('Falcon'));
});

test('config: a dangling symlink stays a link and its target is created', () => {
  const dir = tempDir('trustbutmask-dangle-');
  const real = join(dir, 'dotfiles', 'trustbutmask.json');
  const link = join(dir, 'config.json');
  symlinkSync(join('dotfiles', 'trustbutmask.json'), link); // relative, and its folder does not exist yet
  configFile(link).write({ dictionary: ['Falcon'] });
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { dictionary: ['Falcon'] });
  assert.deepEqual(readdirSync(join(dir, 'dotfiles')), ['trustbutmask.json']);
});

test('config: a value put in the allow list is forgotten too, so memory stops masking it', async () => {
  const t = setup({ port: 8787 });
  const a = 'qa-bot@' + 'build.example.org';
  const b = 'ops@' + 'build.example.org';
  await t.say(`mail ${a} and ${b}`);
  assert.ok(!t.sent.at(-1)!.body.includes(a));
  assert.ok(t.p.vault.has(a));
  const v = await t.view();
  const res = await t.save(v.version, { ...v.settings, allow: [a] });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).forgotten, 1);
  assert.equal(t.p.vault.has(a), false);
  assert.ok(t.p.vault.has(b), 'other values stay');
  await t.say(`mail ${a} and ${b}`);
  assert.ok(t.sent.at(-1)!.body.includes(a), 'sent as is now');
  assert.ok(!t.sent.at(-1)!.body.includes(b));
});

test('config: taking a term or domain out forgets what only it masked, so it goes out as is', async () => {
  const t = setup({ port: 8787, dictionary: ['Falcon', 'Kestrel'], domains: ['corp.example.net'] });
  await t.say('Falcon and FALCON and Kestrel at corp.example.net');
  for (const v of ['Falcon', 'FALCON', 'Kestrel', 'corp.example.net']) assert.ok(t.p.vault.has(v), v);
  const v = await t.view();
  const res = await t.save(v.version, { ...v.settings, dictionary: ['Kestrel'], domains: [] });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).unlisted, 3, 'both casings of the term and the domain');
  assert.equal(t.p.vault.has('Falcon'), false);
  assert.equal(t.p.vault.has('corp.example.net'), false);
  assert.ok(t.p.vault.has('Kestrel'), 'a term still listed stays');
  await t.say('Falcon and Kestrel at corp.example.net');
  const body = t.sent.at(-1)!.body;
  assert.ok(body.includes('Falcon') && body.includes('corp.example.net'), 'sent as is now');
  assert.ok(!body.includes('Kestrel'));
});

test('config: allowing a password as written takes its decoded twin along', async () => {
  const pw = 'Zq' + '%40' + 'xY7pLm3kQ';
  const twin = 'Zq' + '@' + 'xY7pLm3kQ';
  const t = setup({ port: 8787 });
  await t.say(`password=${pw}`);
  assert.ok(t.p.vault.has(pw) && t.p.vault.has(twin));
  const v = await t.view();
  const res = await t.save(v.version, { ...v.settings, allow: [pw] });
  assert.equal(res.status, 200);
  assert.equal(t.p.vault.has(pw), false);
  assert.equal(t.p.vault.has(twin), false, 'the twin goes too');
});

test('config: when a removed term cannot forget (vault save fails) the value stays masked and the save says what to do', async () => {
  const dir = tempDir('trustbutmask-settings-');
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ port: 8787, dictionary: ['Falcon'] }));
  const p = createProxy({
    upstream: DEFAULT_UPSTREAM, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, dictionary: ['Falcon'],
    store: { load: () => [{ value: 'Falcon', kind: 'DICT' }], save: () => { throw new Error('disk full'); } },
  });
  const v = await (await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).json();
  const res = await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, dictionary: [] } }) }));
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.equal(r.unlisted, 0);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /마스킹하지 않기를 누르세요/);
  assert.ok(p.vault.has('Falcon'), 'still masked');
});

test('config: a value a remaining term still finds stays when an overlapping one is taken out', async () => {
  const t = setup({ port: 8787, dictionary: ['Falcon', 'falcon'] });
  await t.say('Falcon');
  const v = await t.view();
  const res = await t.save(v.version, { ...v.settings, dictionary: ['falcon'] });
  assert.equal((await res.json()).unlisted, 0);
  assert.ok(t.p.vault.has('Falcon'));
});

test('start: values the allow list exempts are forgotten, one by one with numbers kept', () => {
  const a = 'qa-bot@' + 'build.example.org';
  const b = 'ops@' + 'build.example.org';
  const saved: unknown[] = [];
  const p = createProxy({
    upstream: DEFAULT_UPSTREAM, allow: [{ pattern: 'qa-.*', regex: true }], log: () => {},
    store: { load: () => [{ value: a, kind: 'EMAIL' }, { value: b, kind: 'EMAIL' }], save: (s) => saved.push(s) },
  });
  assert.equal(p.vault.has(a), false);
  assert.equal(p.vault.labelOf(b), `${OPEN}EMAIL_2${String.fromCodePoint(0x27e7)}`);
  assert.deepEqual(saved.at(-1), [{ kind: 'EMAIL', gone: true }, { value: b, kind: 'EMAIL' }]);
});

test('forget: places an older version wrote as {kind} alone still count as forgotten', () => {
  const b = 'ops@' + 'build.example.org';
  const p = createProxy({ upstream: DEFAULT_UPSTREAM, log: () => {}, store: { load: () => [{ kind: 'EMAIL' } as never, { value: b, kind: 'EMAIL' }], save: () => {} } });
  assert.equal(p.vault.labelOf(b), `${OPEN}EMAIL_2${String.fromCodePoint(0x27e7)}`);
  assert.deepEqual(p.vault.slots(), [{ kind: 'EMAIL', gone: true }, { value: b, kind: 'EMAIL' }]);
});

test('forget: a kind or everything with only forgotten places left still clears them from the file', async () => {
  for (const body of [{ kind: 'EMAIL' }, null]) {
    const saved: unknown[] = [];
    const p = createProxy({
      upstream: DEFAULT_UPSTREAM, log: () => {}, dashboardToken: TOKEN,
      // Forgetting everything: only forgotten places, no values (the old code saved nothing then).
      store: { load: () => (body ? [{ kind: 'EMAIL', gone: true }, { value: 'alpha-term', kind: 'DICT' }] : [{ kind: 'EMAIL', gone: true }]) as never, save: (s) => saved.push(s) },
    });
    const path = body ? 'forget' : 'forget-all';
    const res = await p.handle(new Request(`${URL0}/_trustbutmask/api/${path}`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).removed, 0);
    assert.deepEqual(saved.at(-1), body ? [{ value: 'alpha-term', kind: 'DICT' }] : []);
  }
});

test('config: when the allow list cannot forget (vault save fails) the values stay masked and the save says so', async () => {
  const a = 'qa-bot@' + 'build.example.org';
  const dir = tempDir('trustbutmask-settings-');
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ port: 8787 }));
  const p = createProxy({
    upstream: DEFAULT_UPSTREAM, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787,
    store: { load: () => [{ value: a, kind: 'EMAIL' }], save: () => { throw new Error('disk full'); } },
  });
  const v = await (await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).json();
  const res = await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, allow: [a] } }) }));
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.equal(r.forgotten, 0);
  assert.equal(r.warnings.length, 1);
  assert.ok(p.vault.has(a), 'still masked');
});

test('binaryCleanFail: a dashboard save applies at once; "send" is left out of the file; other values are refused', async () => {
  const t = setup({ allowBinary: true });
  const v = await t.view();
  const gif = { type: 'image', source: { type: 'base64', media_type: 'image/gif', data: Buffer.from('GIF89a').toString('base64') } };
  assert.equal((await t.post([{ role: 'user', content: [gif] }])).status, 200);
  assert.equal((await t.save(v.version, { ...v.settings, binaryCleanFail: 'block' })).status, 200);
  assert.equal(t.file().binaryCleanFail, 'block');
  assert.equal((await t.post([{ role: 'user', content: [gif] }])).status, 400);
  const v2 = await t.view();
  assert.equal((await t.save(v2.version, { ...v2.settings, binaryCleanFail: 'send' })).status, 200);
  assert.equal('binaryCleanFail' in t.file(), false);
  for (const bad of ['BLOCK', true, 'drop']) assert.throws(() => checkSettings({ binaryCleanFail: bad }), /binaryCleanFail/);
});

test('a refused save names the lists as the page does, with no config path and one final period', () => {
  const refusal = (body: unknown) => {
    try {
      checkSettings(body);
    } catch (err) {
      return (err as Error).message;
    }
    return assert.fail('not refused');
  };
  const regex = refusal({ dictionary: [{ pattern: '(', regex: true }] });
  assert.match(regex, /^마스킹할 단어 정규식 /);
  assert.match(regex, /[^.]\.$/);
  assert.match(refusal({ domains: ['localhost'] }), /^마스킹할 도메인 항목이 도메인 모양이 아닙니다/);
  assert.match(refusal({ allow: 'x' }), /^마스킹 예외에는 배열을 써야/);
  assert.doesNotMatch(refusal({ upstream: 5 }), /^settings:/);
});

test('config: the view names the entries no hit came from (whatever ?values says), none before any hit or without stats', async () => {
  const dir = tempDir('trustbutmask-settings-');
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ dictionary: ['Acme', 'Northwind', { pattern: 'CUST-\\d{6}', regex: true }, { pattern: 'Contoso' }], domains: ['corp.example', 'staging.example'] }));
  const cfg = configFile(path).read().config;
  const data: StatsData = { since: '2026-11-01T00:00:00.000Z', hits: {} };
  const stats = { data, add(hits: Record<string, number>) { for (const [k, c] of Object.entries(hits)) data.hits[k] = (data.hits[k] ?? 0) + c; }, reset() {} };
  const fakeFetch = (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as unknown as typeof fetch;
  const make = (withStats: boolean) => createProxy({
    upstream: DEFAULT_UPSTREAM, dictionary: cfg.dictionary, domains: cfg.domains,
    fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, ...(withStats ? { stats } : {}),
  });
  const view = async (p: ReturnType<typeof createProxy>) => (await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).json();
  const p = make(true);
  // Nothing counted yet: every entry is unhit, not worth a mark.
  assert.deepEqual((await view(p)).unused, []);

  await p.handle(new Request(`${URL0}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x', max_tokens: 1, messages: [{ role: 'user', content: 'Acme at corp.example, Acme again' }] }) }));
  const v = await view(p);
  assert.deepEqual(v.unused, [{ key: 'dictionary', entry: 'Northwind' }, { key: 'dictionary', entry: '/CUST-\\d{6}/' }, { key: 'dictionary', entry: 'Contoso' }, { key: 'domains', entry: 'staging.example' }]);
  // How many times the others masked stays out: the card no longer shows it.
  assert.equal(v.counts, undefined);
  assert.equal(v.unusedSince, data.since);

  assert.deepEqual((await view(make(false))).unused, []);
});

test('snapshot: says how images/PDFs are inspected, so the page knows whether a file can be left out', async () => {
  const t = setup(undefined, { inspectBinary: 'strip' });
  const snap = await (await t.p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json();
  assert.equal(snap.inspectMode, 'strip');
});

test('settingsOf and mergeSettings: inspectBinary left out is strip, written only when it is not', () => {
  assert.equal(settingsOf({}).inspectBinary, 'strip');
  assert.equal(settingsOf({ inspectBinary: 'block' }).inspectBinary, 'block');
  const s = settingsOf({});
  assert.deepEqual(mergeSettings({}, { ...s, inspectBinary: 'redact' }), { inspectBinary: 'redact' });
  assert.deepEqual(mergeSettings({ inspectBinary: 'redact' }, s), {});
  assert.deepEqual(mergeSettings({ inspectBinary: 'block' }, { ...s, inspectBinary: 'block', inspectPdf: 'block' }), { inspectBinary: 'block' });
});

test('settingsOf and mergeSettings: inspectPdf left out follows images (block under block, strip otherwise), written only when it differs or was written', () => {
  assert.equal(settingsOf({}).inspectPdf, 'strip');
  assert.equal(settingsOf({ inspectBinary: 'redact' }).inspectPdf, 'strip');
  assert.equal(settingsOf({ inspectBinary: 'block' }).inspectPdf, 'block');
  assert.equal(settingsOf({ inspectBinary: 'block', inspectPdf: 'strip' }).inspectPdf, 'strip');
  const s = settingsOf({});
  assert.deepEqual(mergeSettings({}, { ...s, inspectPdf: 'block' }), { inspectPdf: 'block' });
  assert.deepEqual(mergeSettings({}, { ...s, inspectBinary: 'redact', inspectPdf: 'strip' }), { inspectBinary: 'redact' });
  // Images switched off block: the PDFs' block a file left to follow images is written out, as the page sent it.
  assert.deepEqual(mergeSettings({ inspectBinary: 'block' }, { ...s, inspectBinary: 'strip', inspectPdf: 'block' }), { inspectPdf: 'block' });
  assert.deepEqual(mergeSettings({ inspectBinary: 'block' }, { ...s, inspectBinary: 'block', inspectPdf: 'strip' }), { inspectBinary: 'block', inspectPdf: 'strip' });
  // One the user wrote stays even when it is what images give it: a later hand edit of inspectBinary must not move it.
  assert.deepEqual(mergeSettings({ inspectBinary: 'block', inspectPdf: 'block' }, { ...s, inspectBinary: 'block', inspectPdf: 'block' }), { inspectBinary: 'block', inspectPdf: 'block' });
  assert.deepEqual(mergeSettings({ inspectPdf: 'strip' }, { ...s, inspectPdf: 'strip' }), { inspectPdf: 'strip' });
  assert.throws(() => checkConfig({ inspectPdf: 'redact' }, ''), /inspectPdf/);
});
