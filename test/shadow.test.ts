import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaultInspectorVenv } from '../src/config.ts';
import { inspectorLaunch, macProfile, MAC_PROFILE, type Launch, type SandboxHost } from '../src/sandbox.ts';
import { ShadowModel } from '../src/shadow.ts';

// A stand-in for inspector/shadow.py speaking the same lines: "spans" are the offsets of every
// "Kim" in the text (names); "!exit", "!hang", "!code", "!bad", "!stdout" and "!null" act up instead.
const FAKE = `
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const req = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    const out = (o) => process.stdout.write(JSON.stringify({ id: req.id, ...o }) + '\\n');
    if (req.ping) { out({ ready: true }); continue; }
    const t = req.text;
    if (t === '!exit') process.exit(3);
    if (t === '!hang') continue;
    if (t === '!code') { out({ error: 'made-up' }); continue; }
    if (t === '!missing') { out({ error: 'models-missing' }); continue; }
    if (t === '!unavailable') { out({ error: 'unavailable' }); process.exit(3); }
    if (t === '!far') { out({ spans: [{ s: 0, e: 2, score: 1, kind: 'name' }, { s: 1, e: 99, score: 1, kind: 'name' }] }); continue; }
    if (t.startsWith('!echo')) { out({ spans: [{ s: 0, e: t.length, score: [...t].some((c) => c.charCodeAt(0) >= 0xd800 && c.charCodeAt(0) < 0xe000 && c.codePointAt(0) < 0x10000) ? 0 : 1, kind: 'name' }] }); continue; }
    if (t === '!bad') { out({ spans: [{ s: 2, e: 1, score: 1, kind: 'name' }, { s: 'a', e: 3, score: 1, kind: 'name' }, null, { s: 0, e: 2, score: 0.5, kind: 'phone' }, { s: 1, e: 2, score: 0.5 }, { s: 0, e: 2, score: 0.5, kind: 'address', text: 'leaked' }] }); continue; }
    if (t === '!stdout') process.stdout.write('a library printing\\n');
    if (t.startsWith('!null')) process.stdout.write('null\\n1\\n"a"\\n[]\\n');
    const spans = [];
    for (let j = t.indexOf('Kim'); j >= 0; j = t.indexOf('Kim', j + 1)) spans.push({ s: j, e: j + 3, score: 0.9, kind: 'name' });
    out({ spans });
  }
});
`;

let launches = 0;
const launch = (): Launch => (launches++, { command: process.execPath, args: ['-e', FAKE], env: {} });
const fake = (timeoutMs?: number, log?: (l: string) => void) => new ShadowModel({ launch, timeoutMs, log });

test('ShadowModel: Korean text goes and comes back whole; a lone surrogate is sent as U+FFFD; offsets past the text are dropped', async (t) => {
  const m = fake();
  t.after(() => m.close());
  const ko = '!echo 김가짜 😀 님';
  assert.deepEqual(await m.spans(ko), { spans: [{ s: 0, e: ko.length, score: 1, kind: 'name' }] });
  // The fake scores 0 when a lone surrogate reached it.
  assert.deepEqual(await m.spans('!echo a\ud800b'), { spans: [{ s: 0, e: 9, score: 1, kind: 'name' }] });
  assert.deepEqual(await m.spans('!far'), { spans: [{ s: 0, e: 2, score: 1, kind: 'name' }] });
});

test('ShadowModel: answered unavailable (a package missing), it is not started again on every text, and says so once', async (t) => {
  const lines: string[] = [];
  const m = fake(undefined, (l) => lines.push(l));
  t.after(() => m.close());
  assert.equal(await m.start(), true);
  const before = launches;
  assert.deepEqual(await m.spans('!unavailable'), { error: 'unavailable' });
  assert.deepEqual(await m.spans('Kim'), { error: 'unavailable' });
  assert.deepEqual(await m.spans('Kim'), { error: 'unavailable' });
  assert.equal(launches, before);
  assert.equal(m.setupProblem, 'unavailable');
  assert.equal(lines.length, 1);
});

test('ShadowModel: a command that is not there is not set up, said once; closed mid-text, the text fails as closed', async () => {
  const lines: string[] = [];
  const gone = new ShadowModel({ launch: () => ({ command: '/nonexistent/python', args: [], env: {} }), log: (l) => lines.push(l) });
  assert.deepEqual(await gone.spans('Kim'), { error: 'unavailable' });
  assert.deepEqual(await gone.spans('Kim'), { error: 'unavailable' });
  assert.equal(lines.length, 1);
  gone.close();
  const m = fake();
  const hung = m.spans('!hang');
  await new Promise((r) => setTimeout(r, 200));
  m.close();
  assert.deepEqual(await hung, { error: 'closed' });
});

test('ShadowModel: spans by text, one at a time, the model loaded by start', async (t) => {
  const m = fake();
  t.after(() => m.close());
  assert.equal(await m.start(), true);
  const [a, b] = await Promise.all([m.spans('to Kim and Kim'), m.spans('nobody')]);
  assert.deepEqual(a, { spans: [{ s: 3, e: 6, score: 0.9, kind: 'name' }, { s: 11, e: 14, score: 0.9, kind: 'name' }] });
  assert.deepEqual(b, { spans: [] });
  assert.equal(m.setupProblem, undefined);
});

test('ShadowModel: malformed spans and unknown or missing kinds are dropped; only offsets, score and kind are kept', async (t) => {
  const m = fake();
  t.after(() => m.close());
  assert.deepEqual(await m.spans('!bad'), { spans: [{ s: 0, e: 2, score: 0.5, kind: 'address' }] });
});

test('ShadowModel: an unknown code is internal; models missing lets the process go and starts a new one only after a while', async (t) => {
  const m = fake();
  t.after(() => m.close());
  assert.deepEqual(await m.spans('!code'), { error: 'internal' });
  const before = launches;
  assert.deepEqual(await m.spans('!missing'), { error: 'models-missing' });
  assert.equal(m.setupProblem, 'models-missing');
  // Not on every text: a new process (a new sandbox, binding a model folder made since) after the wait.
  assert.deepEqual(await m.spans('Kim'), { error: 'unavailable' });
  assert.equal(launches, before);
});

test('ShadowModel: stderr lines of unknown source (a native panic quoting the text) are said once in fixed words', async (t) => {
  const lines: string[] = [];
  const noisy = `process.stderr.write("shadow: ValueError\\nthread '<unnamed>' panicked at a.rs: byte index 3 of \`Kim secret\`\\nmore Kim\\n");` + FAKE;
  const m = new ShadowModel({ launch: () => ({ command: process.execPath, args: ['-e', noisy], env: {} }), log: (l) => lines.push(l) });
  t.after(() => m.close());
  assert.deepEqual(await m.spans('Kim'), { spans: [{ s: 0, e: 3, score: 0.9, kind: 'name' }] });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(lines.includes('[shadow] shadow: ValueError'), lines.join('\n'));
  assert.equal(lines.filter((l) => l.includes('알 수 없는 진단 줄')).length, 1);
  assert.ok(lines.every((l) => !l.includes('secret') && !l.includes('more Kim')));
});

test('ShadowModel: a hang times out and the next text starts a fresh process; a crash too', async (t) => {
  const lines: string[] = [];
  // Long enough for a fresh node to start and answer on a slow runner.
  const m = fake(2000, (l) => lines.push(l));
  t.after(() => m.close());
  assert.deepEqual(await m.spans('!hang'), { error: 'timeout' });
  assert.deepEqual(await m.spans('Kim'), { spans: [{ s: 0, e: 3, score: 0.9, kind: 'name' }] });
  assert.deepEqual(await m.spans('!exit'), { error: 'crashed' });
  assert.deepEqual(await m.spans('!stdout Kim'), { spans: [{ s: 8, e: 11, score: 0.9, kind: 'name' }] });
  // JSON that is not an object (null would throw out of the stdout handler and end the proxy).
  assert.deepEqual(await m.spans('!null Kim'), { spans: [{ s: 6, e: 9, score: 0.9, kind: 'name' }] });
  // Nothing of a text in the log.
  assert.ok(lines.every((l) => !l.includes('Kim')));
});

test('ShadowModel: a launch that cannot start fails at once, said once, and does not reject', async (t) => {
  const lines: string[] = [];
  const m = new ShadowModel({ launch: () => ({ why: 'python' }), log: (l) => lines.push(l) });
  t.after(() => m.close());
  assert.deepEqual(await m.spans('Kim'), { error: 'unavailable' });
  assert.deepEqual(await m.spans('Kim'), { error: 'unavailable' });
  assert.equal(m.setupProblem, 'unavailable');
  assert.equal(lines.length, 1);
  const thrown = new ShadowModel({ launch: () => { throw new Error('a path with Kim'); } });
  assert.deepEqual(await thrown.spans('x'), { error: 'unavailable' });
});

test('ShadowModel: closed, a text fails without starting anything', async () => {
  const m = fake();
  assert.equal(await m.start(), true);
  m.close();
  assert.deepEqual(await m.spans('Kim'), { error: 'closed' });
});

// The launch: the same sandbox as the inspector, shadow.py, the model folder readable.
const REPO = '/home/u/src/trustbutmask';
const VENV = '/home/u/.local/state/trustbutmask/inspector';
const MODEL = '/home/u/.local/state/trustbutmask/models/names';
const host = (platform: NodeJS.Platform, files: string[]): SandboxHost => ({
  platform,
  home: '/home/u',
  exists: (p) => files.includes(p),
  realpath: (p) => p,
  link: () => undefined,
  read: () => undefined,
});
const opts = (h: SandboxHost, model = MODEL) => ({ python: `${VENV}/bin/python`, repo: REPO, port: 8787, host: h, script: 'shadow.py', reads: [model], vars: { TRUSTBUTMASK_SHADOW_MODEL: model } });

test('sandbox: shadow.py runs in the inspector\'s sandbox with the model folder readable', () => {
  const mac = inspectorLaunch(opts(host('darwin', [`${VENV}/bin/python`, '/usr/bin/sandbox-exec']))) as Launch;
  assert.deepEqual(mac.args.slice(0, 2), ['-p', macProfile(1)]);
  assert.ok(macProfile(1).startsWith(MAC_PROFILE) && macProfile(1).endsWith('(allow file-read* (subpath (param "READ0")))\n'));
  assert.equal(macProfile(0), MAC_PROFILE);
  assert.ok(mac.args.includes(`READ0=${MODEL}`));
  assert.deepEqual(mac.args.slice(-2), ['-I', `${REPO}/inspector/shadow.py`]);
  assert.equal(mac.env.TRUSTBUTMASK_SHADOW_MODEL, MODEL);
  assert.equal(mac.env.TRUSTBUTMASK_SANDBOX, '1');
  const linux = inspectorLaunch(opts(host('linux', [`${VENV}/bin/python`, '/usr/bin/bwrap']))) as Launch;
  const binds = linux.args.flatMap((a, i) => (a === '--ro-bind-try' ? [linux.args[i + 1]] : []));
  // The model folder alone may be missing (not set up yet): the rest is bound as required.
  assert.ok(!linux.args.flatMap((a, i) => (a === '--ro-bind' ? [linux.args[i + 1]] : [])).includes(MODEL));
  assert.ok(binds.includes(MODEL));
  assert.ok(linux.args.includes('--unshare-all'));
});

test('sandbox: the script gets TRUSTBUTMASK_SHADOW_* variables only; the model folder is bound at the path given and its real path', () => {
  const h = host('linux', [`${VENV}/bin/python`, '/usr/bin/bwrap']);
  assert.throws(() => inspectorLaunch({ ...opts(h), vars: { TRUSTBUTMASK_SANDBOX: '0' } }), /TRUSTBUTMASK_SANDBOX/);
  assert.throws(() => inspectorLaunch({ ...opts(h), vars: { LD_PRELOAD: '/x.so' } }), /LD_PRELOAD/);
  const linked: SandboxHost = { ...h, realpath: (p) => p.replace(/^\/home\//, '/var/home/') };
  const run = inspectorLaunch(opts(linked)) as Launch;
  const binds = run.args.flatMap((a, i) => (a === '--ro-bind-try' ? [run.args[i + 1]] : []));
  assert.ok(binds.includes(MODEL) && binds.includes(`/var${MODEL}`), binds.join(' '));
  assert.equal(run.env.TRUSTBUTMASK_SHADOW_MODEL, MODEL);
});

test('sandbox: a model folder that takes in the home folder or a folder with secrets is refused', () => {
  const h = host('darwin', [`${VENV}/bin/python`, '/usr/bin/sandbox-exec']);
  assert.deepEqual(inspectorLaunch(opts(h, '/home/u')), { why: 'wide', folder: '/home/u' });
  assert.deepEqual(inspectorLaunch(opts(h, '/home/u/.local')), { why: 'wide', folder: '/home/u/.local' });
  assert.deepEqual(inspectorLaunch(opts(h, '/home/u/src')), { why: 'wide', folder: '/home/u/src' });
});

// shadow.py's own logic, with the standard library only (any Python 3: CI has no venv): decoding
// tags into name spans as the measurement did, windows, UTF-16 offsets, reading stdin as UTF-8
// whatever the locale, errors by name only, the start-up check.
const inspectorPython = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
const unitPython = existsSync(inspectorPython) ? inspectorPython : 'python3';
const noPython = spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python';
const units = (body: string, env: NodeJS.ProcessEnv = {}) => {
  const head = String.raw`
import importlib.util, io, json, os, sys
spec = importlib.util.spec_from_file_location("shadow", os.path.join(sys.argv[1], "shadow.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)
`;
  // -B: no bytecode cache next to the scripts.
  return spawnSync(unitPython, ['-I', '-B', '-c', head + body, join(import.meta.dirname, '..', 'inspector')], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
};

test('shadow.py: BIOES tags become name, address and organization spans as measured: closed at E-/S-, first and last name joined over one space, two kinds never joined, other types dropped, edges trimmed, the lowest score', { skip: noPython }, () => {
  const r = units(String.raw`
t = "to Ab Cdef and Gh,Ij ok"
P = "private_person"
def spans(tags):
    toks = [(0,2),(3,5),(6,10),(11,14),(15,17),(17,18),(18,20),(21,23)]
    return S.spans_from(tags, [0.9,0.8,0.7,0.9,0.6,0.9,0.5,0.9], toks, t)
out = {
  "bioes": spans(["O","B-"+P,"E-"+P,"O","S-"+P,"O","S-"+P,"O"]),
  "s_then_s_one_space": spans(["O","S-"+P,"S-"+P,"O","O","O","O","O"]),
  "i_without_b": spans(["O","I-"+P,"I-"+P,"O","O","O","O","O"]),
  "other_type": spans(["O","B-DATE","E-DATE","O","O","O","O","O"]),
  "org": spans(["O","B-ORGANIZATION","E-ORGANIZATION","O","O","O","O","O"]),
  "orgs_over_comma": spans(["O","O","O","O","S-ORGANIZATION","O","S-ORG","O"]),
  "org_then_name": spans(["O","S-ORGANIZATION","S-"+P,"O","O","O","O","O"]),
  "address": spans(["O","B-private_address","E-private_address","O","O","O","O","O"]),
  "name_then_address": spans(["O","S-"+P,"S-ADDRESS","O","O","O","O","O"]),
  "address_over_comma": spans(["O","O","O","O","S-ADDRESS","O","S-LC_ADDRESS","O"]),
  "names_over_comma": spans(["O","O","O","O","S-"+P,"O","S-"+P,"O"]),
  "u16": S.utf16("a\U0001F600b가"),
  "win_short": S.windows(5, 10),
  "win_long": S.windows(1000, 508),
}
print(json.dumps(out))
`);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  // "Ab Cdef" whole at the lowest score; "Gh" and "Ij" two people: a comma is no space.
  assert.deepEqual(out.bioes, [[3, 10, 0.7, 'name'], [15, 17, 0.6, 'name'], [18, 20, 0.5, 'name']]);
  assert.deepEqual(out.s_then_s_one_space, [[3, 10, 0.7, 'name']]);
  assert.deepEqual(out.i_without_b, [[3, 10, 0.7, 'name']]);
  assert.deepEqual(out.other_type, []);
  assert.deepEqual(out.org, [[3, 10, 0.7, 'org']]);
  // Two organizations listed with a comma stay two (joined over one space only, as names are).
  assert.deepEqual(out.orgs_over_comma, [[15, 17, 0.6, 'org'], [18, 20, 0.5, 'org']]);
  assert.deepEqual(out.org_then_name, [[3, 5, 0.8, 'org'], [6, 10, 0.7, 'name']]);
  assert.deepEqual(out.address, [[3, 10, 0.7, 'address']]);
  // A name and an address one space apart stay two spans.
  assert.deepEqual(out.name_then_address, [[3, 5, 0.8, 'name'], [6, 10, 0.7, 'address']]);
  // The parts of an address join over a comma, as the measurement joined them; two names do not.
  assert.deepEqual(out.address_over_comma, [[15, 20, 0.5, 'address']]);
  assert.deepEqual(out.names_over_comma, [[15, 17, 0.6, 'name'], [18, 20, 0.5, 'name']]);
  assert.deepEqual(out.u16, [0, 1, 3, 4, 5]);
  assert.deepEqual(out.win_short, [[0, 5]]);
  // Placed as the measurement placed them (models.py Windowed).
  assert.deepEqual(out.win_long, [[0, 508], [444, 952], [888, 1000]]);
});

test('shadow.py: TRUSTBUTMASK_SHADOW_KINDS chooses the kinds kept: the second model keeps secrets and internal numbers only, the default names, addresses and organizations', { skip: noPython }, () => {
  const body = String.raw`
t = "to Ab Cdef and Gh,Ij ok"
toks = [(0,2),(3,5),(6,10),(11,14),(15,17),(17,18),(18,20),(21,23)]
def spans(tags):
    return S.spans_from(tags, [0.9,0.8,0.7,0.9,0.6,0.9,0.5,0.9], toks, t)
print(json.dumps({
  "mixed": spans(["O","S-PERSON","S-PASSWORD","O","S-ACCOUNT_ID","O","S-ORGANIZATION","O"]),
  "secret_parts": spans(["O","B-SECRET","E-PASSWORD","O","O","O","O","O"]),
  "kinds": sorted(S.KINDS),
}))
`;
  const second = units(body, { TRUSTBUTMASK_SHADOW_KINDS: 'secret,id' });
  assert.equal(second.status, 0, second.stderr);
  const a = JSON.parse(second.stdout);
  assert.deepEqual(a.kinds, ['id', 'secret']);
  assert.deepEqual(a.mixed, [[6, 10, 0.7, 'secret'], [15, 17, 0.6, 'id']]);
  // Two secret tags one space apart stay two (names join over it): a secret holds no white space.
  assert.deepEqual(a.secret_parts, [[3, 5, 0.8, 'secret'], [6, 10, 0.7, 'secret']]);
  for (const env of [{}, { TRUSTBUTMASK_SHADOW_KINDS: 'nope' }]) {
    const first = units(body, env);
    assert.equal(first.status, 0, first.stderr);
    const b = JSON.parse(first.stdout);
    assert.deepEqual(b.kinds, ['address', 'name', 'org']);
    assert.deepEqual(b.mixed, [[3, 5, 0.8, 'name'], [18, 20, 0.5, 'org']]);
    assert.deepEqual(b.secret_parts, []);
  }
});

test('shadow.py: stdin is read as UTF-8 under any locale; no model is models-missing; an error goes to the log by name only', { skip: noPython }, () => {
  const held = 'held' + '-in-' + 'text';
  const r = units(String.raw`
S.sandbox_problem = lambda: None
def spans(text):
    if text.startswith("!raise"):
        raise ValueError("quoting " + text)
    return [{"s": 0, "e": len(text), "score": 1.0, "kind": "name"}]
S.spans = spans
lines = [{"id": 1, "text": "김가짜 님"}, {"id": 2, "ping": True}, {"id": 3, "text": "!raise ${held}"}]
data = "".join(json.dumps(l, ensure_ascii=False) + "\n" for l in lines).encode("utf-8")
sys.stdin = io.TextIOWrapper(io.BytesIO(data), encoding="latin-1")
S.main()
`, { LC_ALL: 'C', TRUSTBUTMASK_SHADOW_MODEL: '/nonexistent-model' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n').map((l) => JSON.parse(l)), [
    { id: 1, spans: [{ s: 0, e: 5, score: 1, kind: 'name' }] },
    { id: 2, error: 'models-missing' },
    { id: 3, error: 'internal' },
  ]);
  assert.equal(r.stderr.trim(), 'shadow: ValueError');
  assert.ok(!r.stderr.includes(held));
});

test('shadow.py: started for a sandbox that does not hold, it answers unavailable and exits without reading the text', { skip: noPython }, () => {
  const r = units(String.raw`
S.sandbox_problem = lambda: "network"
def spans(text):
    raise AssertionError("read")
S.spans = spans
sys.stdin = io.TextIOWrapper(io.BytesIO(b'{"id": 4, "text": "x"}\n'), encoding="utf-8")
S.main()
`);
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { id: 4, error: 'unavailable' });
  assert.match(r.stderr, /does not block network/);
});

test('shadow.py: a panic in native code (not an Exception) is answered internal and logged by name only', { skip: noPython }, () => {
  const held = 'held' + '-in-' + 'text';
  const r = units(String.raw`
S.sandbox_problem = lambda: None
class PanicException(BaseException):
    pass
def spans(text):
    raise PanicException("byte index is not a char boundary in " + text)
S.spans = spans
sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps({"id": 5, "text": "${held}"}).encode() + b"\n"), encoding="utf-8")
S.main()
`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { id: 5, error: 'internal' });
  assert.equal(r.stderr.trim(), 'shadow: PanicException');
});
