import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { clean } from '../src/binmeta.ts';
import { checkConfig, defaultInspectorVenv } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import { Inspector, inspectionFindings, inspectionHits, tidyOcr, type Inspection } from '../src/inspect.ts';
import { BlockedError, inspectKey, maskRequest } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import { buildReport } from '../src/report.ts';
import { HeldStore } from '../src/held-store.ts';
import { HitStats } from '../src/stats.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';
import { assertLinear } from './linear.ts';

// A stand-in for inspector/inspector.py speaking the same lines: the text it returns is the
// base64 decoded, so a test picks it; "!exit", "!hang", "!code", "!stdout" and "!null" act up instead, and
// "!qr:a|b" answers QR codes a and b (with a number and an empty one the proxy must drop).
const FAKE = `
let buf = '', n = 0;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const req = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (req.ping) { process.stdout.write(JSON.stringify({ id: req.id, ready: true }) + '\\n'); continue; }
    const text = Buffer.from(req.data, 'base64').toString();
    n++;
    if (text === '!exit') process.exit(3);
    if (text === '!hang') continue;
    if (text === '!code') { process.stdout.write(JSON.stringify({ id: req.id, error: 'made-up' }) + '\\n'); continue; }
    if (text.startsWith('!qr:')) { process.stdout.write(JSON.stringify({ id: req.id, text: 'a caption', qr: [...text.slice(4).split('|'), 7, ''] }) + '\\n'); continue; }
    if (text.startsWith('!spans:')) { process.stdout.write(JSON.stringify({ id: req.id, text: 'ab\\tcd', spans: JSON.parse(text.slice(7)) }) + '\\n'); continue; }
    if (text === '!stdout') process.stdout.write('a library printing\\n');
    if (text === '!null') process.stdout.write('null\\n1\\n"a"\\n[]\\n');
    process.stdout.write(JSON.stringify({ id: req.id, text: text + ' #' + n }) + '\\n');
  }
});
`;

test('config: inspectBinary and inspectFail take their values only', () => {
  assert.deepEqual(checkConfig({ inspectBinary: 'block', inspectFail: 'send' }, ''), { inspectBinary: 'block', inspectFail: 'send' });
  assert.throws(() => checkConfig({ inspectBinary: true }, ''), /"inspectBinary"/);
  assert.throws(() => checkConfig({ inspectBinary: 'on' }, ''), /"inspectBinary"/);
  assert.throws(() => checkConfig({ inspectFail: 'skip' }, ''), /"inspectFail"/);
});

const b64 = (s: string) => Buffer.from(s).toString('base64');
const fake = (timeoutMs?: number) => new Inspector({ command: process.execPath, args: ['-e', FAKE], timeoutMs });

test('Inspector: text by file, models loaded by start, cached by content', async (t) => {
  const ins = fake();
  t.after(() => ins.close());
  assert.equal(await ins.start(), true);
  assert.deepEqual(await ins.inspect('image/png', b64('hello')), { text: 'hello #1' });
  // Resent every turn: read once.
  assert.deepEqual(await ins.inspect('image/png', b64('hello')), { text: 'hello #1' });
  assert.deepEqual(await ins.inspect('image/png', b64('other')), { text: 'other #2' });
  // Lines that are not replies are skipped.
  assert.deepEqual(await ins.inspect('image/png', b64('!stdout')), { text: '!stdout #3' });
  // JSON that is not an object (null would throw out of the stdout handler and end the proxy).
  assert.deepEqual(await ins.inspect('image/png', b64('!null')), { text: '!null #4' });
  // The same bytes as another type are read again (a PNG that is also a PDF).
  assert.deepEqual(await ins.inspect('application/pdf', b64('hello')), { text: 'hello #5' });
  // QR codes come apart from the text, strings only; none, no field (above).
  assert.deepEqual(await ins.inspect('image/png', b64('!qr:otpauth://totp/x|https://example.org/')), { text: 'a caption', qr: ['otpauth://totp/x', 'https://example.org/'] });
  // Where the pieces sit (src/redact.ts): kept when they fit the text, left out as a whole otherwise.
  assert.deepEqual(await ins.inspect('image/png', b64('!spans:[[0,2,1,2,3,4],[3,5,5,2,9,4]]')), { text: 'ab\tcd', spans: [[0, 2, 1, 2, 3, 4], [3, 5, 5, 2, 9, 4]] });
  assert.deepEqual(await ins.inspect('image/png', b64('!spans:[[0,2,1,2,3,4],[3,9,5,2,9,4]]')), { text: 'ab\tcd' });
});

test('Inspector: unknown codes, a dying process and a missing one fail; failures of the process are not kept', async (t) => {
  const ins = fake();
  t.after(() => ins.close());
  assert.deepEqual(await ins.inspect('image/png', b64('!code')), { error: 'internal' });
  assert.deepEqual(await ins.inspect('image/png', b64('!exit')), { error: 'crashed' });
  // A new process for the next file (its count starts over).
  assert.deepEqual(await ins.inspect('image/png', b64('after')), { text: 'after #1' });
  // Crashed is tried again, not answered from the cache.
  assert.deepEqual(await ins.inspect('image/png', b64('!exit')), { error: 'crashed' });

  // Not set up: fails, and later files fail at once without trying (and logging) again each time.
  const logs: string[] = [];
  const missing = new Inspector({ command: '/nonexistent/python', args: [], log: (l) => logs.push(l) });
  assert.equal(missing.setupProblem, undefined, 'not known before it is tried');
  assert.equal(await missing.start(), 'unavailable');
  assert.equal(missing.setupProblem, 'unavailable');
  assert.deepEqual(await missing.inspect('image/png', b64('x')), { error: 'unavailable' });
  assert.deepEqual(await missing.inspect('image/png', b64('y')), { error: 'unavailable' });
  assert.equal(logs.length, 1);
  // A crash or a made-up code says nothing about the setup; a file read clears nothing it did not set.
  assert.equal(ins.setupProblem, undefined);
});

test('Inspector: a process that answers "unavailable" and exits (a package missing, OCR that reads nothing): files queued behind it fail without a process each', async (t) => {
  // Like inspector.py on an ImportError or a failed check line: one answer, then exit.
  const script = `process.stdin.setEncoding('utf8'); process.stdin.once('data', (c) => { const req = JSON.parse(c.split('\\n')[0]);
    process.stdout.write(JSON.stringify({ id: req.id, error: 'unavailable' }) + '\\n', () => process.exit(3)); });`;
  let started = 0;
  const ins = new Inspector({ command: process.execPath, args: [], launch: () => (started++, { command: process.execPath, args: ['-e', script], env: process.env as Record<string, string> }) });
  t.after(() => ins.close());
  const results = await Promise.all(['x', 'y', 'z'].map((s) => ins.inspect('image/png', b64(s))));
  assert.deepEqual(results, [{ error: 'unavailable' }, { error: 'unavailable' }, { error: 'unavailable' }]);
  assert.equal(ins.setupProblem, 'unavailable');
  // Started again only after a while (every model would load again for each file).
  assert.equal(started, 1);
  assert.deepEqual(await ins.inspect('image/png', b64('w')), { error: 'unavailable' });
  assert.equal(started, 1);
});

test('Inspector: only its own stderr lines are logged as written; a banner on stdout is no start', async (t) => {
  // A library's warning or a traceback can quote the file: said once for each process, in fixed words.
  const script = `process.stderr.write('inspector: ValueError\\nTraceback (most recent call last):\\n  bad token near zq-file-content-1\\nbwrap: no user namespace\\nWarning: zq-file-');
    process.stderr.write('content-2\\n', () => { process.stdout.write('loading models...\\n', () => process.exit(1)); });`;
  const logs: string[] = [];
  let started = 0;
  const ins = new Inspector({ command: process.execPath, args: [], log: (l) => logs.push(l), launch: () => (started++, { command: process.execPath, args: ['-e', script], env: process.env as Record<string, string> }) });
  t.after(() => ins.close());
  assert.deepEqual(await ins.inspect('image/png', b64('x')), { error: 'unavailable' });
  assert.ok(logs.includes('[inspector] inspector: ValueError') && logs.includes('[inspector] bwrap: no user namespace'), logs.join('\n'));
  assert.ok(!logs.some((l) => l.includes('zq-file-content') || l.includes('Traceback')), 'no line of a library');
  assert.equal(logs.filter((l) => l.includes('다른 진단 줄')).length, 1, 'said once');
  // The line on stdout was no reply: the process never started, so the next file does not start another.
  assert.equal(ins.setupProblem, 'unavailable');
  assert.deepEqual(await ins.inspect('image/png', b64('y')), { error: 'unavailable' });
  assert.equal(started, 1);
});

test('Inspector: a file refused before any OCR code runs does not clear a setup problem', async (t) => {
  const script = `let buf = '', n = 0; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => { buf += c; let i;
    while ((i = buf.indexOf('\\n')) >= 0) { const req = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      process.stdout.write(JSON.stringify({ id: req.id, error: ++n === 1 ? 'models-missing' : 'encrypted' }) + '\\n'); } });`;
  const ins = new Inspector({ command: process.execPath, args: ['-e', script] });
  t.after(() => ins.close());
  assert.equal(await ins.start(), 'models-missing');
  assert.deepEqual(await ins.inspect('application/pdf', b64('locked')), { error: 'encrypted' });
  assert.equal(ins.setupProblem, 'models-missing');
});

test('Inspector: a model missing from an older setup says to run the setup again, and is not kept', async (t) => {
  // Answers the ping and every file with models-missing until it has answered three times.
  const script = `let buf = '', n = 0; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => { buf += c; let i;
    while ((i = buf.indexOf('\\n')) >= 0) { const req = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      process.stdout.write(JSON.stringify(++n <= 2 ? { id: req.id, error: 'models-missing' } : { id: req.id, text: 'ok' }) + '\\n'); } });`;
  const ins = new Inspector({ command: process.execPath, args: ['-e', script] });
  t.after(() => ins.close());
  // The reason goes back, for server.ts to say what to do.
  assert.equal(await ins.start(), 'models-missing');
  assert.equal(ins.setupProblem, 'models-missing', 'for the session-status line and the dashboard');
  assert.deepEqual(await ins.inspect('image/png', b64('x')), { error: 'models-missing' });
  // Tried again on the next request (set up meanwhile), not answered from the cache.
  assert.deepEqual(await ins.inspect('image/png', b64('x')), { text: 'ok' });
  assert.equal(ins.setupProblem, undefined, 'a file read clears it');
});

test('Inspector: files queued when it is closed fail instead of starting a process', async () => {
  const ins = fake();
  const first = ins.inspect('image/png', b64('one'));
  const queued = ins.inspect('image/png', b64('two'));
  ins.close();
  // Neither was sent yet (the queue runs on later ticks): both fail, and no process is left behind.
  assert.deepEqual(await first, { error: 'unavailable' });
  assert.deepEqual(await queued, { error: 'unavailable' });
});

test('Inspector: ready once a start loaded the models, not after a setup problem; stop ends the process and the next file starts another', async (t) => {
  const ins = fake();
  t.after(() => ins.close());
  assert.equal(ins.ready, false, 'nothing tried yet');
  assert.equal(await ins.start(), true);
  assert.equal(ins.ready, true);
  assert.deepEqual(await ins.inspect('image/png', b64('one')), { text: 'one #1' });
  ins.stop();
  assert.equal(ins.ready, true, 'stopped, still set up');
  // A new process: its count starts again.
  assert.deepEqual(await ins.inspect('image/png', b64('two')), { text: 'two #1' });

  // Not while a file is queued: files turned off just after a request took one must not fail it as crashed.
  const queued = ins.inspect('image/png', b64('three'));
  ins.stop();
  assert.deepEqual(await queued, { text: 'three #2' });

  const script = `let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => { buf += c; let i;
    while ((i = buf.indexOf('\\n')) >= 0) { const req = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      process.stdout.write(JSON.stringify({ id: req.id, error: 'models-missing' }) + '\\n'); } });`;
  const missing = new Inspector({ command: process.execPath, args: ['-e', script] });
  t.after(() => missing.close());
  assert.equal(await missing.start(), 'models-missing');
  assert.equal(missing.ready, false);
});

test('Inspector: a reply too long fails its file as too large (kept), and the next one gets a fresh process', async (t) => {
  const ins = new Inspector({ command: process.execPath, args: ['-e', FAKE], maxReply: 1000 });
  t.after(() => ins.close());
  const long = b64('x'.repeat(5000));
  assert.deepEqual(await ins.inspect('image/png', long), { error: 'too-large' });
  assert.deepEqual(await ins.inspect('image/png', b64('next')), { text: 'next #1' });
  // Not a failure of the moment: the same file is not read again.
  assert.deepEqual(await ins.inspect('image/png', long), { error: 'too-large' });
  // One under the limit is read whole.
  assert.deepEqual(await ins.inspect('image/png', b64('y'.repeat(900))), { text: `${'y'.repeat(900)} #2` });
});

test('Inspector: a reply over many chunks is joined, and one over the limit fails before its line ends', async (t) => {
  const roomy = new Inspector({ command: process.execPath, args: ['-e', FAKE], maxReply: 1_000_000 });
  t.after(() => roomy.close());
  const long = 'z'.repeat(200_000); // several pipe chunks of 64 KB
  assert.deepEqual(await roomy.inspect('image/png', b64(long)), { text: `${long} #1` });
  const tight = new Inspector({ command: process.execPath, args: ['-e', FAKE], maxReply: 50_000 });
  t.after(() => tight.close());
  assert.deepEqual(await tight.inspect('image/png', b64(long)), { error: 'too-large' });
  assert.deepEqual(await tight.inspect('image/png', b64('after')), { text: 'after #1' });
});

test('Inspector: a file that takes too long fails, and the next one gets a fresh process', async (t) => {
  // The allowance counts from the process start, and "next" starts a fresh node: 300 ms was too
  // little for that on a slow CI runner (Intel macOS), so a roomy one; "!hang" waits it out twice.
  const ins = fake(3000);
  t.after(() => ins.close());
  assert.deepEqual(await ins.inspect('image/png', b64('!hang')), { error: 'timeout' });
  assert.deepEqual(await ins.inspect('image/png', b64('next')), { text: 'next #1' });
  // Read once more; out of time twice, it is kept as too slow and not read again.
  assert.deepEqual(await ins.inspect('image/png', b64('!hang')), { error: 'too-slow' });
  const started = Date.now();
  assert.deepEqual(await ins.inspect('image/png', b64('!hang')), { error: 'too-slow' });
  assert.ok(Date.now() - started < 200);
});

test('tidyOcr: a CSV screenshot back into table lines (gutter numbers, wrapped rows); other text kept', () => {
  // Editor gutter: misread on the header, missing on a row.
  assert.equal(tidyOcr('7\tid,name,passport,note\n1,kim,M1,a\n3\t2,lee,M2,b'), 'id,name,passport,note\n1,kim,M1,a\n2,lee,M2,b');
  // A row wrapped by a narrow terminal, the split falling inside a value.
  assert.equal(tidyOcr('id,name,card,passport,note\n1,kim,4360-0288-\n9101,M1,a\n2,lee,1,M2,b'), 'id,name,card,passport,note\n1,kim,4360-0288-9101,M1,a\n2,lee,1,M2,b');
  // Not CSV: kept as read (OCR rows are tab-joined, prose has a comma or two, a number column is data).
  for (const t of ['1\tkim\tM1', 'Hello, world.\nSee you, then.', 'a,b\n1,2', '12\t3,456 won', 'id,name,passport,note\n\n1,kim']) assert.equal(tidyOcr(t), t);
  // After a table, lines without commas stay apart: prose, code, digits on their own lines.
  for (const t of [
    'id,name,phone,note\n1,kim\nThe build log shows\nretry count 3\nfinished ok',
    '{"a": 1, "b": 2, "c": 3, "d": 4}\nconst x = 1\nreturn x',
    'id,name,phone,note\n1,kim\n계좌\n110\n234567890',
  ]) assert.equal(tidyOcr(t), t);
  // Two short rows are not one wrapped row: joined, the id would sit under the passport column.
  // Whatever the ids (consecutive, gaps, repeated) and with a gutter left on the short row.
  for (const t of ['id,name,passport,note\n1,kim\n2,M7001,x', 'id,name,passport,note\n10,kim\n12,M7001,x', 'id,name,passport,note\n5,kim\n5,M7001,x', 'id,name,passport,note\n3\t1,kim\n4\t2,M7001,x', 'id,name,amount,passport,memo\n7,kim,1200\n8,M7001,a'])
    assert.equal(tidyOcr(t).split('\n').length, 3, t);
  // A wrap right after a comma (an editor's soft wrap): the next cell starts the line.
  assert.equal(tidyOcr('id,name,acct,memo\n1,kim,\n110234567890,x'), 'id,name,acct,memo\n1,kim,110234567890,x');
  // A quoted cell split by the wrap: counted on the joined row.
  assert.equal(tidyOcr('id,addr,pp,note\n1,"서울로 1,\n 2",PP,x'), 'id,addr,pp,note\n1,"서울로 1, 2",PP,x');
  // A long line of commas after a gutter: no slow backtracking.
  assertLinear((n) => {
    const s = '1\t' + ','.repeat(n) + '\tx';
    return () => tidyOcr(s);
  }, 4000);
  // A quoted comma is part of a cell: the table goes on, and its wrapped row is joined.
  assert.equal(tidyOcr('id,addr,card,note\n1,"서울로 1, 2",4360-\n0288,a\n2,"b",3,c'), 'id,addr,card,note\n1,"서울로 1, 2",4360-0288,a\n2,"b",3,c');
});

test('inspectionFindings: a value in a wrapped CSV row is found by its column name', () => {
  const pp = 'M' + '70001111';
  const wrapped = `id,name,card,passport,note\n1,kim,4360-0288-\n9101-8233,${pp},a`;
  assert.equal(new Detector({}).detect(wrapped).some((h) => h.kind === 'PASSPORT'), false, 'missed as read');
  assert.equal(inspectionFindings(wrapped, new Detector({}), new Vault()).PASSPORT, 1);
});

test('inspectionFindings: detector hits and known values, each value once', () => {
  const vault = new Vault();
  vault.add('Project Nimbus', 'DICT', { basis: 'shape' });
  const det = new Detector({});
  const f = inspectionFindings('mail jane@corp.example.com\nagain jane@corp.example.com\nProject Nimbus', det, vault);
  assert.deepEqual(f, { EMAIL: 1, DICT: 1 });
  assert.deepEqual(inspectionFindings('nothing here', det, vault), {});
  // Label-shaped text a client once sent is not a value.
  vault.add('zz-literal-text', 'LITERAL', { basis: 'shape' });
  assert.deepEqual(inspectionFindings('see zz-literal-text', det, vault), {});
});

// A two-factor setup code with a made-up key (the RFC 6238 example kind), as test/fixtures/qr-otpauth.png holds.
const OTP = 'otpauth://totp/Example:tester?secret=' + 'JBSWY3DP' + 'EHPK3PXP' + '&issuer=Example';
const MENU = 'https://www.example.org/menu';

test('inspectionFindings: each QR code is a text of its own, apart from what OCR read', () => {
  const det = new Detector({});
  assert.deepEqual(inspectionFindings('Scan with your authenticator app', det, new Vault(), [OTP]), { SECRET: 1 });
  assert.deepEqual(inspectionFindings('Menu', det, new Vault(), [MENU]), {});
  // A key word read beside a code does not name what the code holds, nor one code another's.
  const value = 'Xk29fmQ8' + 'pLw3vR7t';
  assert.deepEqual(inspectionFindings(`password: ${value}`, det, new Vault()), { SECRET: 1 });
  assert.deepEqual(inspectionFindings('password:', det, new Vault(), [value]), {});
  assert.deepEqual(inspectionFindings('', det, new Vault(), ['password:', value]), {});
  // A value the vault knows is found in a code too, and values a URL in a code holds encoded.
  const vault = new Vault();
  vault.add('Project Nimbus', 'DICT', { basis: 'shape' });
  assert.deepEqual(inspectionFindings('', det, vault, ['https://example.org/?q=Project%20Nimbus']), { DICT: 1 });
  assert.deepEqual(inspectionFindings('', det, new Vault(), ['https://forms.example.org/invite?email=a.tester' + '%40' + 'corp.example.com']), { EMAIL: 1 });
});

const DATA = 'iVBORw0KGgo='; // not a real image: cleanup calls it unclean, sent anyway by default
const PNG = inspectKey('image/png', DATA);
const body = () => ({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }, { type: 'text', text: 'look' }] }] });
const ctx = (results: [string, Inspection][], fail: 'send' | 'block') => ({
  vault: new Vault(),
  ledger: new Ledger(),
  detector: new Detector({}),
  allowBinary: true,
  inspect: { fail, results: new Map(results) },
});

test('maskRequest: a file whose text holds values is refused by kind, clean text goes through', () => {
  const found: [string, Inspection][] = [[PNG, { text: 'jane@corp.example.com' }]];
  assert.throws(() => maskRequest(body(), ctx(found, 'send')), (e: unknown) => e instanceof BlockedError && /holds values to mask \(EMAIL\)/.test(e.message) && !e.message.includes('@') && !e.userMessage!.includes('@'));
  const clean = maskRequest(body(), ctx([[PNG, { text: 'just a chart' }]], 'block'));
  assert.deepEqual(clean.stats.binary[0].inspected, { found: {} });
});

test('maskRequest: the same bytes under two types are judged by both readings', () => {
  const two = { messages: [{ role: 'user', content: [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } },
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: DATA } },
  ] }] };
  const results: [string, Inspection][] = [[PNG, { text: 'just a chart' }], [inspectKey('application/pdf', DATA), { text: 'jane@corp.example.com' }]];
  assert.throws(() => maskRequest(two, ctx(results, 'send')), /holds values to mask \(EMAIL\)/);
  // One reading missing: both outcomes kept.
  const r = maskRequest(two, ctx([[PNG, { text: 'just a chart' }]], 'send'));
  assert.deepEqual(r.stats.binary[0].inspected, { found: {}, failed: 'unavailable' });
  // One reading failing does not hide what the other found: blocked although failures are sent.
  const foundAndFailed: [string, Inspection][] = [[PNG, { text: 'jane@corp.example.com' }], [inspectKey('application/pdf', DATA), { error: 'unreadable' }]];
  assert.throws(() => maskRequest(two, ctx(foundAndFailed, 'send')), /holds values to mask \(EMAIL\)/);
  // Failures of both: the lasting one is named, not the one a resend would clear.
  const pendingAndEncrypted: [string, Inspection][] = [[PNG, { error: 'pending' }], [inspectKey('application/pdf', DATA), { error: 'encrypted' }]];
  assert.throws(() => maskRequest(two, ctx(pendingAndEncrypted, 'block')), /\(an encrypted PDF\)/);
});

test('maskRequest: a file without text is failed, never clean; inspectFail decides', () => {
  const r = maskRequest(body(), ctx([], 'send'));
  assert.deepEqual(r.stats.binary[0].inspected, { found: {}, failed: 'unavailable' });
  // With an inspector that just did not get the file (allowBinary turned on mid-wait): still being read.
  const late = { ...ctx([], 'block'), inspect: { fail: 'block' as const, results: new Map(), missing: 'pending' as const } };
  assert.throws(() => maskRequest(body(), late), /\(it is still being read\)/);
  assert.throws(() => maskRequest(body(), ctx([[PNG, { error: 'timeout' }]], 'block')), (e: unknown) => e instanceof BlockedError && /could not be inspected \(it took too long\)/.test(e.message));
});

test('proxy: files inspected before masking, blocked under block, the inspector skipped when off', async () => {
  const calls: string[] = [];
  const inspector = { inspect: async (type: string, data: string): Promise<Inspection> => (calls.push(type), data === DATA ? { text: 'jane@corp.example.com' } : { text: '' }) };
  const sent: unknown[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(init.body), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const post = (b: unknown) => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

  const blocking = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'block', inspector });
  const res = await blocking.handle(post(body()));
  assert.equal(res.status, 400);
  assert.match(await res.text(), /마스킹할 값\(이메일\)/); // the kind by its screen name, not its code
  assert.deepEqual(calls, ['image/png']);
  assert.equal(sent.length, 0);

  const off = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspector });
  assert.equal((await off.handle(post(body()))).status, 200);
  assert.equal(calls.length, 1);

  // On without an inspector (not set up): failed; under block that blocks.
  const unset = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'block' });
  const r2 = await unset.handle(post(body()));
  assert.equal(r2.status, 400);
  assert.match(await r2.text(), /OCR 검사기가 설치되지 않음/);
});

test('proxy: a request waits for its files only so long, and stops waiting when the client hangs up', async () => {
  let finish!: (r: Inspection) => void;
  const slow = new Promise<Inspection>((resolve) => (finish = resolve));
  const inspector = { inspect: () => slow };
  const lines: string[] = [];
  const sent: unknown[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(init.body), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const post = (signal?: AbortSignal) => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()), signal });
  const make = (inspectFail?: 'send') => createProxy({ upstream: 'https://api.example.test', fetch, log: (l) => lines.push(l), allowBinary: true, inspectBinary: 'block', inspectFail, inspector, inspectWaitMs: 20 });

  // Time up: the file is still being read. Refused by default (saying a resend will use the
  // reading), sent when failures are sent.
  const blocked = await make().handle(post());
  assert.equal(blocked.status, 400);
  assert.match(await blocked.text(), /아직 검사 중.*다시 보내면/);
  assert.equal((await make('send').handle(post())).status, 200);
  assert.equal(sent.length, 1);
  assert.ok(lines.some((l) => l.includes('failed-pending')), lines.join('\n'));

  // A hang-up while waiting ends the request at once, before the time limit, with nothing sent.
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'block', inspector });
  const ac = new AbortController();
  const pending = proxy.handle(post(ac.signal));
  setTimeout(() => ac.abort(), 10);
  const started = Date.now();
  const res = await pending;
  assert.equal(res.status, 499);
  assert.ok(Date.now() - started < 5000);
  assert.equal(sent.length, 1);
  finish({ text: '' });
});

test('proxy: a file sent after the time limit is judged again when its reading arrives', async () => {
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) });
  const counted: number[] = []; // files the persistent stats got, per request
  const slowProxy = (lines: string[]) => {
    let finish!: (r: Inspection) => void;
    const slow = new Promise<Inspection>((resolve) => (finish = resolve));
    const stats = { add: (_h: unknown, binary?: unknown[]) => void counted.push(binary?.length ?? 0) };
    const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: (l) => lines.push(l), allowBinary: true, inspectBinary: 'block', inspectFail: 'send', inspector: { inspect: () => slow }, inspectWaitMs: 20, stats });
    return { proxy, finish };
  };

  // Values found later: the next request is refused although the file went out once.
  const a = slowProxy([]);
  assert.equal((await a.proxy.handle(post())).status, 200);
  a.finish({ text: 'contact a.tester' + '@' + 'corp.example.com' });
  const refused = await a.proxy.handle(post());
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /마스킹할 값\(이메일\)/);

  // Clean later: logged then (not marked as sent while still being read), and counted once.
  const lines: string[] = [];
  const b = slowProxy(lines);
  counted.length = 0;
  assert.equal((await b.proxy.handle(post())).status, 200);
  assert.ok(lines.some((l) => l.includes('failed-pending')), lines.join('\n'));
  assert.equal((await b.proxy.handle(post())).status, 200); // still being read: listed again, not counted
  b.finish({ text: 'just a chart' });
  await b.proxy.handle(post());
  assert.ok(lines.some((l) => l.includes('(text:-)')), lines.join('\n'));
  const before = lines.length;
  await b.proxy.handle(post());
  assert.ok(!lines.slice(before).some((l) => l.includes('binary=')), lines.join('\n'));
  assert.deepEqual(counted, [0, 0, 1, 0]);
  // The diagnostic totals count its cleanup the same way: once, when it is judged.
  assert.equal(Object.values(b.proxy.activity.totals.cleanup.unclean).reduce((x: number, y) => x + (y ?? 0), 0), 1);
});

// "strip": the file goes, a note to the model takes its block; nothing is refused.
const strip = (results: [string, Inspection][], fail: 'send' | 'block') => ({ ...ctx(results, fail), inspect: { mode: 'strip' as const, fail, results: new Map(results) } });
const email = () => 'contact a.tester' + '@' + 'corp.example.com';
type Block = { type: string; text?: string; source?: unknown; cache_control?: unknown; content?: Block[] };
const blocksOf = (b: unknown) => (b as { messages: { content: Block[] }[] }).messages[0].content;

test('maskRequest strip: a file whose text holds values is replaced by a note naming the kinds', () => {
  const withBreakpoint = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA }, cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'look' }] }] };
  const r = maskRequest(withBreakpoint, strip([[PNG, { text: email() }]], 'block'));
  const [note, rest] = blocksOf(r.body);
  assert.equal(note.type, 'text');
  assert.match(note.text!, /left out an image here/);
  assert.match(note.text!, /\(EMAIL\)/);
  assert.ok(!note.text!.includes('@'), 'no value in the note');
  assert.deepEqual(note.cache_control, { type: 'ephemeral' });
  assert.equal(rest.text, 'look');
  assert.ok(!JSON.stringify(r.body).includes(DATA), 'the file is gone');
  assert.equal(r.stats.binary[0].inspected?.withheld, true);
  // The same verdict, the same note: the prompt cache holds.
  assert.deepEqual(maskRequest(withBreakpoint, strip([[PNG, { text: email() }]], 'block')).body, r.body);
});

test('maskRequest: a QR code holding a key leaves the file out under strip and blocks under block; a clean one passes', () => {
  const otp: [string, Inspection][] = [[PNG, { text: 'Scan with your authenticator app', qr: [OTP] }]];
  const r = maskRequest(body(), strip(otp, 'block'));
  const note = blocksOf(r.body)[0];
  assert.equal(note.type, 'text');
  assert.match(note.text!, /\(SECRET\)/);
  assert.ok(!JSON.stringify(r.body).includes(DATA), 'the file is gone');
  assert.ok(!JSON.stringify(r.body).includes('otpauth'), 'nothing of the code goes in its place');
  assert.deepEqual(r.stats.binary[0].inspected, { found: { SECRET: 1 }, withheld: true, hits: [{ kind: 'SECRET', value: 'JBSWY3DP' + 'EHPK3PXP' }] });
  assert.throws(() => maskRequest(body(), ctx(otp, 'send')), (e: unknown) => e instanceof BlockedError && /holds values to mask \(SECRET\)/.test(e.message) && !e.message.includes('otpauth') && !e.userMessage!.includes('otpauth'));
  const menu: [string, Inspection][] = [[PNG, { text: 'Menu', qr: [MENU] }]];
  assert.equal(blocksOf(maskRequest(body(), strip(menu, 'block')).body)[0].type, 'image');
  assert.deepEqual(maskRequest(body(), ctx(menu, 'block')).stats.binary[0].inspected, { found: {} });
});

test('maskRequest strip: failures go too unless inspectFail is "send"; clean files stay', () => {
  const note = blocksOf(maskRequest(body(), strip([[PNG, { error: 'pending' }]], 'block')).body)[0];
  assert.match(note.text!, /could not be checked \(it is still being read\)/);
  assert.match(note.text!, /checked again with the next message/);
  const lasting = blocksOf(maskRequest(body(), strip([[PNG, { error: 'encrypted' }]], 'block')).body)[0];
  assert.ok(!/checked again/.test(lasting.text!));
  // Failures sent as they are: the image stays.
  assert.equal(blocksOf(maskRequest(body(), strip([[PNG, { error: 'pending' }]], 'send')).body)[0].type, 'image');
  // Values found go even when failures are sent.
  assert.equal(blocksOf(maskRequest(body(), strip([[PNG, { text: email() }]], 'send')).body)[0].type, 'text');
  const clean = maskRequest(body(), strip([[PNG, { text: 'just a chart' }]], 'block'));
  assert.equal(blocksOf(clean.body)[0].type, 'image');
  assert.equal(clean.stats.binary[0].inspected?.withheld, undefined);
});

test('maskRequest strip: images in tool results go too, and a file it cannot replace blocks the request', () => {
  const inResult = { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }] }] }] };
  const r = maskRequest(inResult, strip([[PNG, { text: email() }]], 'block'));
  assert.equal(blocksOf(r.body)[0].content![0].type, 'text');
  assert.ok(!JSON.stringify(r.body).includes(DATA));
  // A base64 source not under "source": no block to swap, so nothing goes out.
  const odd = { messages: [{ role: 'user', content: [{ type: 'image', picture: { type: 'base64', media_type: 'image/png', data: DATA } }] }] };
  assert.throws(() => maskRequest(odd, strip([[PNG, { text: email() }]], 'block')), (e: unknown) => e instanceof BlockedError && /cannot be replaced/.test(e.message));
});

test('maskRequest strip: judged with what this request teaches, listed each time, never marked as sent', () => {
  // A key typed beside its own screenshot: the image text alone holds no context, the message does.
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const withNote = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }, { type: 'text', text: `my password: ${key}` }] }] };
  const c = strip([[PNG, { text: key }]], 'block');
  const r = maskRequest(withNote, c);
  assert.equal(blocksOf(r.body)[0].type, 'text', 'left out on the turn the key first appears');
  assert.equal(r.stats.binary[0].inspected?.withheld, true);
  // The next turn: listed again (it is left out again), still not marked as sent.
  const again = maskRequest(withNote, { ...c, inspect: { ...c.inspect } });
  assert.equal(again.stats.binary.length, 1);
  assert.equal(again.stats.binary[0].sentBefore, undefined);
  // "block" too: refused on that very turn, not one later.
  const blocking = { ...ctx([[PNG, { text: key }]], 'block'), inspect: { mode: 'block' as const, fail: 'block' as const, results: new Map([[PNG, { text: key }]]) } };
  assert.throws(() => maskRequest(withNote, blocking), /holds values to mask \(SECRET\)/);

  // Sent clean first, left out later (a value learned since): marked as having gone out before.
  const ledger = new Ledger();
  const vault = new Vault();
  const base = { ...ctx([], 'block'), ledger, vault };
  maskRequest(body(), { ...base, inspect: { mode: 'strip' as const, fail: 'block' as const, results: new Map([[PNG, { text: 'just a chart' }]]) } });
  const later = maskRequest(body(), { ...base, inspect: { mode: 'strip' as const, fail: 'block' as const, results: new Map([[PNG, { text: email() }]]) } });
  assert.equal(later.stats.binary[0].inspected?.withheld, true);
  assert.equal(later.stats.binary[0].sentBefore, true);
  // The model is told it went once, not to say it was never sent; a file never sent is.
  const note = (x: { body: unknown }) => blocksOf(x.body).find((b) => b.type === 'text' && b.text?.includes('TrustButMask'))!.text!;
  assert.match(note(later), /already went out once and is not sent again/);
  assert.doesNotMatch(note(later), /was not sent to you/);
  assert.match(note(r), /Tell the user it was not sent to you/);
  assert.doesNotMatch(note(r), /went out once/);
  // A fresh ledger (a value learned, settings saved) still knows the file went; a new one (a restart) does not.
  const learned = maskRequest(body(), { ...base, ledger: ledger.fresh(), inspect: { mode: 'strip' as const, fail: 'block' as const, results: new Map([[PNG, { text: email() }]]) } });
  assert.equal(learned.stats.binary[0].sentBefore, true);
  assert.match(note(learned), /already went out once/);
  const restarted = maskRequest(body(), { ...base, ledger: new Ledger(), inspect: { mode: 'strip' as const, fail: 'block' as const, results: new Map([[PNG, { text: email() }]]) } });
  assert.equal(restarted.stats.binary[0].sentBefore, undefined);
  // Left out for a failed reading after it went: said it went before, without the values it does not have.
  const failed = maskRequest(body(), { ...base, ledger: ledger.fresh(), inspect: { mode: 'strip' as const, fail: 'block' as const, results: new Map([[PNG, { error: 'timeout' }]]) } });
  assert.match(note(failed), /went out once before and is left out this time/);
  assert.doesNotMatch(note(failed), /before those values were known/);
});

test('maskRequest strip: a file sent under "send" while its reading was pending is known to have gone once a reading leaves it out', () => {
  const ledger = new Ledger();
  const base = { ...ctx([], 'send'), ledger, vault: new Vault() };
  const pending = maskRequest(body(), { ...base, inspect: { mode: 'strip' as const, fail: 'send' as const, results: new Map([[PNG, { error: 'timeout' as const }]]) } });
  assert.ok(JSON.stringify(pending.body).includes(DATA), 'it went');
  assert.equal(pending.stats.binary[0].recheck, true, 'not counted yet');
  // Sent again, still pending: listed again for the count once judged, as before.
  const still = maskRequest(body(), { ...base, inspect: { mode: 'strip' as const, fail: 'send' as const, results: new Map([[PNG, { error: 'timeout' as const }]]) } });
  assert.equal(still.stats.binary.length, 1);
  const read = maskRequest(body(), { ...base, inspect: { mode: 'strip' as const, fail: 'send' as const, results: new Map([[PNG, { text: email() }]]) } });
  assert.equal(read.stats.binary[0].sentBefore, true);
  const note = blocksOf(read.body).find((b) => b.type === 'text' && b.text?.includes('TrustButMask'))!.text!;
  assert.match(note, /already went out once/);
});

test('Ledger: a fresh one starts with no strings but keeps the files that went', () => {
  const l = new Ledger();
  l.record('text', 'sent text');
  l.markSent('file-key');
  const f = l.fresh();
  assert.equal(f.get(Ledger.key('text')), undefined);
  assert.equal(f.wasSent('file-key'), true);
  assert.equal(f.wasSent('other'), false);
  // Bounded: the oldest file goes first.
  const small = new Ledger(2);
  for (const k of ['a', 'b', 'c']) small.markSent(k);
  assert.deepEqual(['a', 'b', 'c'].map((k) => small.fresh().wasSent(k)), [false, true, true]);
});

test('maskRequest strip: a file in an assistant message (a server tool fetched it) blocks instead of becoming text', () => {
  const fetched = { messages: [
    { role: 'user', content: [{ type: 'text', text: 'read it' }] },
    { role: 'assistant', content: [{ type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_1', content: { type: 'web_fetch_result', url: 'https://docs.example.com/a.pdf', content: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: DATA } } } }] },
  ] };
  const results: [string, Inspection][] = [[inspectKey('application/pdf', DATA), { text: email() }]];
  assert.throws(() => maskRequest(fetched, strip(results, 'block')), (e: unknown) => e instanceof BlockedError && /cannot be replaced/.test(e.message));

  // Refused before anything is marked as sent: a clean image in the same request is counted once it really goes.
  const OTHER = 'R0lGODlhAQABAAAAACw=';
  const both = structuredClone(fetched);
  (both.messages[0].content as unknown[]).push({ type: 'image', source: { type: 'base64', media_type: 'image/gif', data: OTHER } });
  const ledger = new Ledger();
  const withClean: [string, Inspection][] = [...results, [inspectKey('image/gif', OTHER), { text: 'just a chart' }]];
  assert.throws(() => maskRequest(both, { ...strip(withClean, 'block'), ledger }), /cannot be replaced/);
  const later = maskRequest({ messages: [both.messages[0]] }, { ...strip(withClean, 'block'), ledger });
  assert.equal(later.stats.binary.length, 1, 'the clean image was not marked as sent by the refused request');
});

test('proxy default: allowBinary left out sends while inspected, so a file showing a value is left out, not the request blocked', async () => {
  const inspector = { inspect: async (): Promise<Inspection> => ({ text: email() }) };
  const sent: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, inspectBinary: 'strip', inspector });
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) }));
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].includes(DATA));
  assert.match(sent[0], /left out/);
});

test('proxy strip: the request goes out without the file, not counted as a sent file', async () => {
  const inspector = { inspect: async (): Promise<Inspection> => ({ text: email() }) };
  const sent: string[] = [];
  const counted: unknown[][] = [];
  const lines: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const stats = { add: (_h: unknown, binary?: unknown[]) => void counted.push(binary ?? []) };
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: (l) => lines.push(l), allowBinary: true, inspectBinary: 'strip', inspector, stats });
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) }));
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].includes(DATA));
  assert.match(sent[0], /left out/);
  assert.deepEqual(counted, [[]]);
  assert.ok(lines.some((l) => l.includes('(text:EMAIL+1)(withheld)')), lines.join('\n'));
});

test('stats: what became of each file is counted once per file, by outcome, kind and reason', async () => {
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  const post = (data = DATA) => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }, { type: 'text', text: 'look' }] }] }) });
  const CLEAN = 'Y2xlYW4=';
  const inspector = { inspect: async (_t: string, data: string): Promise<Inspection> => ({ text: data === DATA ? email() : 'a chart' }) };
  const path = join(tempDir('trustbutmask-'), 'stats.json');
  const stats = new HitStats(path);
  const make = (inspectBinary: 'strip' | 'block', insp?: typeof inspector) => createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary, ...(insp && { inspector: insp }), stats, dashboardToken: 'a'.repeat(64) });

  // Left out on every turn while it stays in the conversation: counted once. A clean file: sent.
  const strip = make('strip', inspector);
  for (let i = 0; i < 3; i++) assert.equal((await strip.handle(post())).status, 200);
  assert.equal((await strip.handle(post(CLEAN))).status, 200);
  // Refused under block, again on every turn: counted once. Not set up: unread under strip.
  const block = make('block', inspector);
  for (let i = 0; i < 2; i++) assert.equal((await block.handle(post())).status, 400);
  assert.equal((await make('strip').handle(post('bm9uZQ=='))).status, 200);
  // Inspection off: sent without a verdict.
  assert.equal((await createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, stats }).handle(post('b2Zm'))).status, 200);

  assert.deepEqual({ ...JSON.parse(readFileSync(path, 'utf8')).files }, {
    shown: 1, 'shown.EMAIL': 1, 'shown@image/png': 1, sent: 1, 'sent@image/png': 1, blocked: 1, 'blocked.EMAIL': 1, 'blocked@image/png': 1,
    unread: 1, 'unread.unavailable': 1, 'unread@image/png': 1, unchecked: 1, 'unchecked.off': 1, 'unchecked@image/png': 1,
  });
  const png = [{ type: 'image/png', count: 1 }];
  assert.deepEqual(buildReport(new HitStats(path).data, new Vault(), { top: 10, withValues: false }).files, [
    { outcome: 'sent', count: 1, types: png },
    // Why it went unchecked: inspection was off (the page tells that from a failed inspection sent anyway).
    { outcome: 'unchecked', count: 1, reasons: [{ reason: 'off', count: 1 }], types: png },
    { outcome: 'shown', count: 1, kinds: [{ kind: 'EMAIL', count: 1 }], types: png },
    { outcome: 'unread', count: 1, reasons: [{ reason: 'unavailable', count: 1 }], types: png },
    { outcome: 'blocked', count: 1, kinds: [{ kind: 'EMAIL', count: 1 }], types: png },
  ]);

  // Counted before outcomes were: the byte counts know of them, shown apart. A reset starts over.
  const old = buildReport({ since: 'x', hits: {}, binary: { 'image/png': { count: 5, bytes: 10 } }, files: { sent: 2, 'sent@image/png': 2, bogus: -1 } }, new Vault(), { top: 10, withValues: false }).files;
  assert.deepEqual(old, [{ outcome: 'sent', count: 2, types: [{ type: 'image/png', count: 2 }] }, { outcome: 'earlier', count: 3, types: [{ type: 'image/png', count: 3 }] }]);
  // Formats of the earlier ones only when they add up (not while some sent were counted without one).
  const mixed = buildReport({ since: 'x', hits: {}, binary: { 'image/png': { count: 5, bytes: 10 } }, files: { sent: 2, 'sent@image/png': 1 } }, new Vault(), { top: 10, withValues: false }).files;
  assert.deepEqual(mixed, [{ outcome: 'sent', count: 2, types: png }, { outcome: 'earlier', count: 3 }]);
  // The dashboard's reset: the stats and the records of the files kept from going together.
  assert.equal((await strip.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/reset', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': 'a'.repeat(64) } }))).status, 200);
  assert.equal((await strip.handle(post())).status, 200);
  assert.deepEqual({ ...stats.data.files }, { shown: 1, 'shown.EMAIL': 1, 'shown@image/png': 1 });

  // A failure read again next time (timeout) leaves the file out or refuses the request, but is not
  // counted: once judged it is counted once, under what it turned out to be.
  stats.reset();
  let result: Inspection = { error: 'timeout' };
  const flaky = { inspect: async (): Promise<Inspection> => result };
  const later = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector: flaky, stats });
  assert.equal((await later.handle(post(CLEAN))).status, 200);
  assert.equal((await make('block', flaky).handle(post(CLEAN))).status, 400);
  const files = () => stats.data.files; // read anew: the requests change it
  assert.equal(files(), undefined);
  result = { text: 'a chart' };
  assert.equal((await later.handle(post(CLEAN))).status, 200);
  assert.deepEqual({ ...files() }, { sent: 1, 'sent@image/png': 1 });
});

test('stats: a file left out before a restart is not counted again while its record stays', async () => {
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }, { type: 'text', text: 'look' }] }] }) });
  const inspector = { inspect: async (): Promise<Inspection> => ({ text: email() }) };
  const dir = tempDir('trustbutmask-');
  const heldStore = new HeldStore(join(dir, 'held-files.json'), Buffer.alloc(32, 3));
  const run = () => createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector, stats: new HitStats(join(dir, 'stats.json')), heldStore });
  assert.equal((await run().handle(post())).status, 200);
  assert.equal((await run().handle(post())).status, 200); // restarted, the file still in the conversation
  assert.deepEqual({ ...new HitStats(join(dir, 'stats.json')).data.files }, { shown: 1, 'shown.EMAIL': 1, 'shown@image/png': 1 });
  assert.equal(heldStore.load()[0].times, 2);
  // Without its record (another records file), counted again.
  const other = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector, stats: new HitStats(join(dir, 'stats.json')), heldStore: new HeldStore(join(dir, 'other.json'), Buffer.alloc(32, 3)) });
  assert.equal((await other.handle(post())).status, 200);
  assert.equal(new HitStats(join(dir, 'stats.json')).data.files?.shown, 2);
});

test('forgetting a kind takes its values off the records of the files kept from going', async () => {
  const TOKEN = 'a'.repeat(64);
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  // The message names the email, so it is remembered (a label in the record).
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }, { type: 'text', text: `write to ${email()}` }] }] }) });
  const inspector = { inspect: async (): Promise<Inspection> => ({ text: email() }) };
  const heldStore = new HeldStore(join(tempDir('trustbutmask-'), 'held-files.json'), Buffer.alloc(32, 3));
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector, dashboardToken: TOKEN, heldStore });
  assert.equal((await p.handle(post())).status, 200);
  await new Promise((r) => setImmediate(r));
  const [before] = heldStore.load()[0].hits;
  assert.ok(before.label);
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/forget', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN }, body: JSON.stringify({ kind: 'EMAIL' }) }));
  assert.equal(res.status, 200);
  await new Promise((r) => setImmediate(r));
  const [after] = heldStore.load()[0].hits;
  assert.equal(after.label, undefined);
  assert.notEqual(after.id, before.id);
  assert.deepEqual([after.kind, after.length], [before.kind, before.length]);
});

test('dashboard: files kept from going are listed with what they showed, values as the masked values show', async () => {
  const TOKEN = 'a'.repeat(64);
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  const phone = '010-' + '2345-6789';
  const card = '4111 1111 ' + '1111 1111';
  // The message names the email, so it is remembered; the term comes from the settings; the phone
  // number shows only in the file.
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }, { type: 'text', text: `write to ${email()}` }] }] }) });
  const inspector = { inspect: async (): Promise<Inspection> => ({ text: `${email()} Zentrox Labs ${phone} ref CUST-4821 card ${card}` }) };
  const make = (inspectBinary: 'strip' | 'block') => createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary, inspector, dashboardToken: TOKEN, dictionary: ['Zentrox Labs', { pattern: 'CUST-\\d{4}', regex: true }] });
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
  const snap = async (p: ReturnType<typeof make>, q = '') => (await (await p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api${q}`, { headers: page }))).json()).proxy;

  const strip = make('strip');
  for (let i = 0; i < 2; i++) assert.equal((await strip.handle(post())).status, 200);
  const hidden = await snap(strip);
  assert.equal(hidden.heldFiles.length, 1);
  const [f] = hidden.heldFiles;
  assert.deepEqual([f.outcome, f.times, f.type, f.found], ['shown', 2, 'image/png', { EMAIL: 1, DICT: 2, PHONE: 1, CARD: 1 }]);
  // Pasted into the user's message: that is where it came from (the stats tab's source filter).
  assert.deepEqual(f.sources, ['user']);
  // Without ?values=1, every value by its length and a part only.
  assert.ok(f.hits.every((h: object) => !('value' in h)));
  assert.deepEqual(f.hits.filter((h: { kind: string }) => h.kind === 'DICT').map((h: { hint: string }) => h.hint), ['Ze••••• ••bs', 'CU••-•••1']);
  const { id: phoneId, ...phoneHit } = f.hits.find((h: { kind: string }) => h.kind === 'PHONE');
  assert.deepEqual(phoneHit, { kind: 'PHONE', unknown: true, length: phone.length, hint: '010-••••-6789' });
  // Every value by an HMAC id (one not remembered has no label to tell two of one part and length apart).
  assert.match(phoneId, /^[0-9a-f]{16}$/);
  assert.equal(new Set(f.hits.map((h: { id: string }) => h.id)).size, f.hits.length);
  assert.ok(f.hits.every((h: { id: string }) => /^[0-9a-f]{16}$/.test(h.id)));
  assert.ok(!JSON.stringify(hidden).includes('Zentrox') && !JSON.stringify(hidden).includes(phone));
  // The request went (the file left out): not a failure, so not listed.
  assert.deepEqual(hidden.failures, []);

  const shown = await snap(strip, '?values=1');
  const hits = shown.heldFiles[0].hits;
  const of = (kind: string) => hits.filter((h: { kind: string }) => h.kind === kind);
  assert.equal(of('EMAIL')[0].value, email().replace('contact ', ''));
  assert.match(of('EMAIL')[0].label, /EMAIL_1/);
  // Every value shows, so the user need not guess which text it was; a term or domain found it, or only the file had it.
  const whole = (h: { kind: string; value?: string; unknown?: true }) => ({ kind: h.kind, value: h.value, ...(h.unknown && { unknown: true }) });
  assert.deepEqual(of('DICT').map(whole), [{ kind: 'DICT', value: 'Zentrox Labs' }, { kind: 'DICT', value: 'CUST-4821' }]);
  assert.deepEqual(of('PHONE').map(whole), [{ kind: 'PHONE', unknown: true, value: phone }]);
  // A card number seen only in the file: whole too, its part shaped as in the masked values.
  assert.deepEqual(of('CARD').map(({ id, ...h }: { id: string }) => h), [{ kind: 'CARD', unknown: true, length: card.length, hint: '•••• •••• •••• 1111', value: card }]);
  // The same value has the same id with values shown or not.
  assert.equal(of('PHONE')[0].id, phoneId);
  // The file itself, as kept (cleaned) bytes.
  const file = await strip.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api/file?id=${f.id}`, { headers: page }));
  assert.equal(file.status, 200);

  // Refused under block: listed as blocked, and linked from the blocked request's row.
  const block = make('block');
  assert.equal((await block.handle(post())).status, 400);
  const b = await snap(block);
  assert.deepEqual([b.heldFiles[0].outcome, b.heldFiles[0].found], ['blocked', { EMAIL: 1, DICT: 2, PHONE: 1, CARD: 1 }]);
  assert.deepEqual(b.heldFiles[0].sources, ['user']); // through BlockedError.files, not the stats
  assert.equal(b.failures[0].outcome, 'blocked');
  assert.deepEqual(b.failures[0].files.map((x: { held: string }) => x.held), ['blocked']);
});

test('held files: one left out only until read is dropped once it goes; one sent before says so', async () => {
  const { SentFiles } = await import('../src/sent-files.ts');
  const files = new SentFiles();
  const f = { type: 'image/png', data: DATA, key: 'k1' };
  files.add(f, { outcome: 'unread', found: {}, failed: 'pending', hits: [], pending: true });
  assert.equal(files.held().length, 1);
  files.add(f);
  assert.deepEqual([files.held(), files.ids()], [[], []], 'judged clean and sent: no longer kept');
  // Left out for good, then sent after the value was let go: listed, and marked as sent.
  const g = { type: 'image/png', data: DATA, key: 'k2' };
  files.add(g, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] });
  files.add(g);
  assert.deepEqual(files.held().map((x) => [x.held.outcome, x.sent]), [['shown', true]]);
  // Held now, sent by an earlier request this store no longer holds.
  const h = { type: 'image/png', data: DATA, key: 'k3' };
  files.add(h, { outcome: 'shown', found: { EMAIL: 1 }, hits: [] }, true);
  assert.equal(files.held().find((x) => x.held.times === 1 && x.sent)?.type, 'image/png');
});

test('dashboard: a value found as more than one kind goes by the kind with a part of its own', async () => {
  const TOKEN = 'a'.repeat(64);
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  // The same bytes under two types, read as two texts: the first finds a term of the settings, the
  // second the same value as a password (a part of its own, hintOf). The readings are merged.
  const v = 'Zq7' + 'mK2pL4vX8rT1';
  const inspector = { inspect: async (type: string): Promise<Inspection> => ({ text: type === 'image/png' ? `see ${v}` : `password: ${v}` }) };
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector, dashboardToken: TOKEN, dictionary: [v] });
  const img = (t: string) => ({ type: 'image', source: { type: 'base64', media_type: t, data: DATA } });
  const post = new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [img('image/png'), img('image/jpeg'), { type: 'text', text: 'see' }] }] }) });
  assert.equal((await p.handle(post)).status, 200);
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN } }));
  const body = await res.text();
  const hits = JSON.parse(body).proxy.heldFiles[0].hits;
  // Said as the kind its hint is made for; found by a term, so not "only in the file".
  assert.deepEqual(hits.map((h: { kind: string; length?: number; hint?: string; unknown?: true }) => [h.kind, h.length, h.hint, h.unknown]), [['SECRET', v.length, 'Zq7' + '•'.repeat(9) + 'rT1', undefined]]);
  assert.ok(!body.includes(v));
  // With values on, whole like every kind: a password too.
  const shown = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api?values=1', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN } }));
  assert.equal((await shown.json()).proxy.heldFiles[0].hits[0].value, v);
  // Every kind it was found as is kept, the one shown whole first (the text as read, then tidied,
  // can find one value as two kinds).
  const twice = { protects: () => true, skipped: new Set(), detect: () => [{ kind: 'PHONE', value: '110-123 456789' }, { kind: 'BANK_ACCOUNT', value: '110-123456789' }] } as unknown as Detector;
  assert.deepEqual(inspectionHits('x', twice, new Vault()), [{ kind: 'PHONE', value: '110-123 456789', also: ['BANK_ACCOUNT'] }]);
});

// The real inspector (npm run inspector-setup) on committed images with made-up values: skipped
// where it is not set up (CI). test/fixtures/qr-otpauth.png holds OTP above, qr-url.png MENU, each
// under a caption; qr-mixed-dark.png MENU beside OTP inverted on a dark panel; qr-kanji-otpauth.png a
// Kanji mode code beside OTP. Made with OpenCV's QRCodeEncoder at 5 px a module.
const inspectorPython = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
// Offline as the proxy runs it (server.ts): a setup without the models must not fetch them here.
function realInspector(): Inspector {
  const offline = 'http://127.0.0.1:9';
  const env = { ...process.env, HTTP_PROXY: offline, HTTPS_PROXY: offline, ALL_PROXY: offline, http_proxy: offline, https_proxy: offline, all_proxy: offline, NO_PROXY: '', no_proxy: '' };
  return new Inspector({ command: inspectorPython, args: ['-I', join(import.meta.dirname, '..', 'inspector', 'inspector.py')], env });
}
// Set up but not usable (a package or a model missing): that is what inspector-setup reports, not these
// tests. Only when the venv itself lacks a package: an import that fails in inspector.py with every
// package there is a bug these tests must catch, not skip. So is an OpenCV too old for the QR calls
// (TRUSTBUTMASK_INSPECTOR_PYTHON pointing elsewhere): a failure, its code in the message.
// Found, not imported: importing ONNX Runtime outside inspector.py would start its telemetry.
const FIND = 'import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in ("rapidocr", "pypdfium2", "onnxruntime", "cv2", "PIL", "numpy")))';
const venvComplete = existsSync(inspectorPython) && spawnSync(inspectorPython, ['-I', '-c', FIND]).status === 0;
const unusable = (r: Inspection) => 'error' in r && ((r.error === 'unavailable' && !venvComplete) || r.error === 'models-missing');
test('inspector: a QR code in a real PNG is read, the file left out or the request blocked by what it holds', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  const png = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name)).toString('base64');
  const otp = await inspector.inspect('image/png', png('qr-otpauth.png'));
  if (unusable(otp)) return t.skip('inspector not usable');
  assert.deepEqual('qr' in otp && otp.qr, [OTP], JSON.stringify('error' in otp && otp.error));
  const menu = await inspector.inspect('image/png', png('qr-url.png'));
  assert.deepEqual('qr' in menu && menu.qr, [MENU]);

  const sent: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const post = (data: string) => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }, { type: 'text', text: 'look' }] }] }) });
  const proxy = (mode: 'strip' | 'block') => createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, inspectBinary: mode, inspector });

  assert.equal((await proxy('strip').handle(post(png('qr-otpauth.png')))).status, 200);
  assert.match(sent[0], /left out an image here/);
  assert.match(sent[0], /\(SECRET\)/);
  assert.ok(!sent[0].includes('"type":"image"') && !sent[0].includes('otpauth'));
  const blocked = await proxy('block').handle(post(png('qr-otpauth.png')));
  assert.equal(blocked.status, 400);
  assert.match(await blocked.text(), /마스킹할 값\(비밀번호·키\)/);
  assert.equal(sent.length, 1);
  for (const mode of ['strip', 'block'] as const) {
    assert.equal((await proxy(mode).handle(post(png('qr-url.png')))).status, 200);
    assert.ok(sent.at(-1)!.includes('"type":"image"'), mode);
  }
  // An inverted code (light on dark) beside a plain one: both read.
  const mixed = await inspector.inspect('image/png', png('qr-mixed-dark.png'));
  assert.deepEqual('qr' in mixed && [...mixed.qr!].sort(), [MENU, OTP].sort());
  // A Kanji mode code (no UTF-8 once decoded) does not lose the code beside it.
  const kanji = await inspector.inspect('image/png', png('qr-kanji-otpauth.png'));
  assert.ok('qr' in kanji && kanji.qr!.includes(OTP), JSON.stringify('qr' in kanji && kanji.qr?.length));
});

// inspector.py's QR text handling on its own, in the venv's Python: its top level imports only the
// standard library, so neither OCR nor ONNX Runtime loads.
const QR_UNITS = String.raw`
import json, sys, types
sys.path.insert(0, sys.argv[1])
import inspector as I
out = {
  "utf8": I.qr_texts("é a".encode()),
  "cp949": I.qr_texts("계좌 123".encode("cp949")),
  "cp932": I.qr_texts(bytes([0x87, 0x40, 0x41])),
  "latin1": I.qr_texts(b"\xc0abc"),
}
class Old:
    def detectAndDecodeMulti(self, g): return False, (), None, None
fake = types.ModuleType("cv2")
fake.QRCodeDetector = Old
fake.utils = types.SimpleNamespace(logging=types.SimpleNamespace(setLogLevel=lambda l: None, LOG_LEVEL_ERROR=2))
fake.COLOR_RGB2GRAY = 7
fake.cvtColor = lambda a, c: 0
sys.modules["cv2"] = fake
# Through qr_codes: the ImportError must not be passed over as a decode error.
try:
    I.qr_codes(None, [])
    out["old"] = "passed"
except ImportError:
    out["old"] = "ImportError"
print(json.dumps(out))
`;
// Only the standard library: any Python 3 will do where the inspector is not set up (CI).
const unitPython = existsSync(inspectorPython) ? inspectorPython : 'python3';
test('inspector: a QR code that is not UTF-8 is judged in every reading; an OpenCV without the QR calls is a setup problem', { skip: spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python' }, () => {
  // -B: no bytecode cache written next to inspector.py.
  const r = spawnSync(unitPython, ['-I', '-B', '-c', QR_UNITS, join(import.meta.dirname, '..', 'inspector')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.utf8, ['é a']);
  assert.ok(out.cp949.includes('계좌 123'), out.cp949);
  assert.ok(out.cp932.includes('①A'), out.cp932);
  // The reading that does not eat the letters after a byte it misreads is among them.
  assert.ok(out.latin1.includes('Àabc'), out.latin1);
  assert.equal(out.old, 'ImportError');
});

test('inspector: an unexpected error goes to the log by name only, as a parser quoting the file would word it', { skip: spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python' }, () => {
  const units = String.raw`
import io, sys
sys.path.insert(0, sys.argv[1])
import inspector as I
def handle(req):
    raise ValueError("bad key " + sys.argv[2] + " in object 7")
I.handle = handle
I.warm_up = lambda: True  # no OCR loaded
sys.stdin = io.StringIO('{"id": 1, "type": "image/png", "data": ""}\n')
I.main()
`;
  const held = 'held' + '-in-' + 'file';
  const r = spawnSync(unitPython, ['-I', '-B', '-c', units, join(import.meta.dirname, '..', 'inspector'), held], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { id: 1, error: 'internal' });
  assert.equal(r.stderr.trim(), 'inspector: ValueError');
});

test('inspector: OCR that does not read its check line reads no file, ping or not; checked once a process', { skip: spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python' }, () => {
  // READS: what warm_up answers; the calls are counted on stderr. A file first, as the proxy sends
  // to a process started again (no ping), then a ping and a second file.
  const units = String.raw`
import io, os, sys
sys.path.insert(0, sys.argv[1])
import inspector as I
def warm_up():
    print("warm_up", file=sys.stderr)
    return os.environ["READS"] == "1"
I.warm_up = warm_up
I.handle = lambda req: {"text": "read"}
sys.stdin = io.StringIO('{"id": 1, "type": "image/png", "data": ""}\n{"id": 2, "ping": true}\n{"id": 3, "type": "image/png", "data": ""}\n')
I.main()
`;
  const run = (reads: string) => spawnSync(unitPython, ['-I', '-B', '-c', units, join(import.meta.dirname, '..', 'inspector')], { encoding: 'utf8', env: { PATH: process.env.PATH, READS: reads } });
  const broken = run('0');
  assert.equal(broken.status, 3, broken.stderr);
  assert.deepEqual(broken.stdout.trim().split('\n').map((l) => JSON.parse(l)), [{ id: 1, error: 'unavailable' }]);
  assert.equal(broken.stderr.trim(), 'warm_up\ninspector: OCR did not read its check line: no file is read');
  const healthy = run('1');
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.deepEqual(healthy.stdout.trim().split('\n').map((l) => JSON.parse(l)), [{ id: 1, text: 'read' }, { id: 2, ready: true }, { id: 3, text: 'read' }]);
  assert.equal(healthy.stderr.trim(), 'warm_up');
});

test('inspector: the real OCR reads its check line, and one that reads nothing fails it', { skip: !venvComplete && 'inspector not set up' }, (t) => {
  const units = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import inspector as I
out = {"real": I.warm_up()}
I.ocr = lambda image, qr, det=I.IMAGE_DET, turn=True: ""
out["blank"] = I.warm_up()
print(json.dumps(out))
`;
  const offline = 'http://127.0.0.1:9';
  const r = spawnSync(inspectorPython, ['-I', '-B', '-c', units, join(import.meta.dirname, '..', 'inspector')], { encoding: 'utf8', env: { ...process.env, HTTP_PROXY: offline, HTTPS_PROXY: offline, http_proxy: offline, https_proxy: offline } });
  if (r.status !== 0 && /models-missing|DownloadFileException/.test(r.stderr)) return t.skip('OCR models not downloaded');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { real: true, blank: false });
});

test('inspector: started for a sandbox that does not block a connection, a write or a read, it reads no file', { skip: spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python' }, () => {
  // Outside any sandbox; sys.prefix moved where nothing can be written, and the connections faked
  // (a test may not listen inside Claude Code's sandbox): CONNECTS names the one that gets through.
  const units = String.raw`
import io, os, socket, sys
sys.path.insert(0, sys.argv[1])
import inspector as I
sys.prefix = "/nonexistent-prefix"
def connect(self, addr):
    if os.environ.get("CONNECTS") != str(self.type == socket.SOCK_DGRAM):
        raise PermissionError(1, "blocked")
socket.socket.connect = connect
def warm_up():  # a type it does not read is refused before the OCR check (an error here answers "internal")
    raise AssertionError("warm_up")
I.warm_up = warm_up
sys.stdin = io.StringIO('{"id": 1, "type": "text/plain", "data": ""}\n')
I.main()
`;
  const run = (env: Record<string, string>) => spawnSync(unitPython, ['-I', '-B', '-c', units, join(import.meta.dirname, '..', 'inspector')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: '/nonexistent-home', TRUSTBUTMASK_SANDBOX: '1', TRUSTBUTMASK_SANDBOX_PORT: '9', TRUSTBUTMASK_SANDBOX_PROBE: JSON.stringify(['/nonexistent-probe']), ...env },
  });
  const refused = (r: ReturnType<typeof run>, what: string) => {
    assert.equal(r.status, 3, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { id: 1, error: 'unavailable' });
    assert.equal(r.stderr.trim(), `inspector: the sandbox does not block ${what}: no file is read`);
  };
  // All blocked: the file is answered (a type it does not read).
  const ok = run({});
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { id: 1, error: 'unsupported-type' });
  refused(run({ CONNECTS: 'False' }), 'network'); // to the proxy's port
  refused(run({ CONNECTS: 'True' }), 'network'); // a route out
  const home = tempDir();
  refused(run({ HOME: home }), 'write');
  assert.deepEqual(readdirSync(home), [], 'the file it made to check is removed');
  refused(run({ TRUSTBUTMASK_SANDBOX_PROBE: JSON.stringify(['/nonexistent-probe', join(import.meta.dirname, '..', 'package.json')]) }), 'read');
  refused(run({ TRUSTBUTMASK_SANDBOX_PROBE: JSON.stringify([home]) }), 'read'); // a folder that can be listed
  refused(run({ TRUSTBUTMASK_SANDBOX_PROBE: '[]' }), 'config'); // nothing to check
  refused(run({ TRUSTBUTMASK_SANDBOX_PORT: '' }), 'config');
  // Not started by the proxy (npm run inspector-setup fetching the models): no check.
  const setup = run({ TRUSTBUTMASK_SANDBOX: '', HOME: home });
  assert.deepEqual(JSON.parse(setup.stdout), { id: 1, error: 'unsupported-type' });
});

// A PDF built by hand (objects numbered from 1, the catalog first), as base64: a form, a comment, a
// link, a bookmark, a script and an attached file, each holding text the page itself never draws.
function pdf(objs: string[]): string {
  let out = '%PDF-1.7\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1').toString('base64');
}
const stream = (dict: string, body: string) => `<< ${dict} /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`;
const EMAIL = 'applicant' + '@mail.example.com';
const hiddenPdf = (o: { field: string; attachment: string }) => pdf([
  '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R /Names << /JavaScript << /Names [(init) 13 0 R] >> /EmbeddedFiles << /Names [(notes.txt) 14 0 R] >> >> /AcroForm << /Fields [6 0 R 7 0 R] /DR << /Font << /F1 4 0 R >> >> /DA (/F1 12 Tf 0 g) >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 7 0 R 8 0 R 11 0 R] >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  stream('', 'BT /F1 18 Tf 72 720 Td (Application) Tj ET'),
  // A field with its own appearance, and one without (a viewer, and the form, draw its value).
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Drawn Field Value) /Rect [72 600 372 624] /P 3 0 R /DA (/F1 12 Tf 0 g) /AP << /N 12 0 R >> >>',
  `<< /Type /Annot /Subtype /Widget /FT /Tx /T (contact) /V (${o.field}) /Rect [72 560 372 584] /P 3 0 R /DA (/F1 12 Tf 0 g) /AA << /F << /S /JavaScript /JS (var f = "Field Script Text";) >> >> >>`,
  '<< /Type /Annot /Subtype /Text /Rect [400 700 420 720] /T (Reviewer Kim) /Contents (Closed Note Text) /Open false >>',
  '<< /Type /Outlines /First 10 0 R /Last 10 0 R /Count 1 >>',
  '<< /Title (Bookmark Title Text) /Parent 9 0 R /Dest [3 0 R /Fit] >>',
  '<< /Type /Annot /Subtype /Link /Rect [72 500 300 520] /Border [0 0 0] /A << /S /URI /URI (https://files.example.com/share?token=LinkTargetText) >> >>',
  stream('/Type /XObject /Subtype /Form /BBox [0 0 300 24] /Resources << /Font << /F1 4 0 R >> >>', '/Tx BMC BT /F1 12 Tf 2 6 Td (Drawn Field Value) Tj ET EMC'),
  '<< /S /JavaScript /JS (var note = "Script Text";) >>',
  '<< /Type /Filespec /F (notes.txt) /UF (notes.txt) /EF << /F 15 0 R >> >>',
  stream('/Type /EmbeddedFile', o.attachment),
]);

test('inspector: a PDF is read with its form fields, comments, links, bookmarks, scripts and attached text', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  const clean = hiddenPdf({ field: 'Blank Field Value', attachment: 'Attached Text\n' });
  const r = await inspector.inspect('application/pdf', clean);
  if (unusable(r)) return t.skip('inspector not usable');
  assert.ok('text' in r, JSON.stringify(r));
  const text = r.text.replace(/\s+/g, ' ');
  for (const s of ['Application', 'contact: Blank Field Value', 'Field Script Text', 'name: Drawn Field Value', 'Reviewer Kim', 'Closed Note Text', 'LinkTargetText', 'Bookmark Title Text', 'Script Text', 'notes.txt', 'Attached Text']) assert.ok(text.includes(s), s);
  // Drawn too: the rendered page shows both fields once the form is set up (OCR reads them, so
  // each shows once more than the field list has it).
  assert.ok((text.match(/Drawn\s*Field\s*Value/g) ?? []).length >= 2);
  assert.ok((text.match(/Blank\s*Field\s*Value/g) ?? []).length >= 2);
  // An attached file that is not text would go out unread: refused, never clean.
  assert.deepEqual(await inspector.inspect('application/pdf', hiddenPdf({ field: 'x', attachment: '\x00\x01PK\x03\x04' })), { error: 'attachment' });

  // A value only in a form field without its own appearance: the file is left out, the clean one goes.
  const sent: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, inspectBinary: 'strip', inspector });
  const post = (data: string) => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }, { type: 'text', text: 'look' }] }] }) });
  assert.equal((await proxy.handle(post(hiddenPdf({ field: EMAIL, attachment: 'Attached Text' })))).status, 200);
  assert.match(sent[0], /\(EMAIL\)/);
  assert.ok(!sent[0].includes('"type":"document"'));
  assert.equal((await proxy.handle(post(clean))).status, 200);
  assert.ok(sent[1].includes('"type":"document"'));
});

// UTF-16BE with its byte order mark, as a PDF hex string: how a PDF writes text beyond Latin-1.
const utf16 = (s: string) => `<FEFF${[...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`;
// What a PDF can hold in the less common places: a file attached by a comment (Acrobat's "Attach
// File" tool, not in the document's attachment list), a field with no AcroForm dictionary, a note
// with a NUL inside, a link that opens a file whose name is Korean (PDFium on macOS hands its
// slashes over as colons), and a widget no field type names.
const oddPdf = (commentFile: string) => pdf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 7 0 R 8 0 R 10 0 R 13 0 R] >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  stream('', 'BT /F1 18 Tf 72 720 Td (Odd Places) Tj ET'),
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (acct) /V (Lone Widget Value) /Rect [72 600 372 624] /P 3 0 R /AP << /N 11 0 R >> >>',
  '<< /Type /Annot /Subtype /Text /Rect [400 700 420 720] /Contents (Before\\000After Nul) >>',
  '<< /Type /Annot /Subtype /FileAttachment /Rect [400 650 420 670] /FS 9 0 R /Contents (see the sheet) >>',
  '<< /Type /Filespec /F (sheet.txt) /UF (sheet.txt) /EF << /F 12 0 R >> >>',
  `<< /Type /Annot /Subtype /Link /Rect [72 500 300 520] /Border [0 0 0] /A << /S /Launch /F ${utf16('/Users/kim/홍길동 계약서.xlsx')} >> >>`,
  stream('/Type /XObject /Subtype /Form /BBox [0 0 300 24] /Resources << /Font << /F1 4 0 R >> >>', 'BT /F1 12 Tf 2 6 Td (Lone Widget Value) Tj ET'),
  stream('/Type /EmbeddedFile', commentFile),
  // A widget with no field type on it, which the form does not take for a field.
  '<< /Type /Annot /Subtype /Widget /T (loose) /V (Loose Widget Value) /Rect [72 400 372 424] >>',
]);

test('inspector: a file a comment attaches, a field with no AcroForm, a NUL inside a note and a Korean file link', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  const r = await inspector.inspect('application/pdf', oddPdf('Comment Attached Text'));
  if (unusable(r)) return t.skip('inspector not usable');
  assert.ok('text' in r, JSON.stringify(r));
  const text = r.text.replace(/\s+/g, ' ');
  for (const s of ['acct: Lone Widget Value', 'Before After Nul', 'see the sheet', 'sheet.txt', 'Comment Attached Text', '/Users/kim/홍길동 계약서.xlsx', 'Loose Widget Value']) assert.ok(text.includes(s), s);
  // The field is drawn as well, though no AcroForm lists it.
  assert.ok((text.match(/Lone\s*Widget\s*Value/g) ?? []).length >= 2);
  assert.deepEqual(await inspector.inspect('application/pdf', oddPdf('\x00\x01PK\x03\x04')), { error: 'attachment' });
});

// XFA forms, drawn by no PDFium of this build: their data (here a hybrid form with no AcroForm
// fields, and one made only in XFA) is read from the XFA packets. A page with a sound annotation
// (data of its own that is not text) goes out unread, so it is refused. A field value only on a kid
// widget, which the form does not look at, is read from the widget.
const XFA_DATA = '<xdp:xdp><xfa:datasets><xfa:data><form><acct>Xfa Data Value</acct></form></xfa:data></xfa:datasets></xdp:xdp>';
const xfaPdf = (only: boolean, body = XFA_DATA) => pdf([
  `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [] /XFA 4 0 R >>${only ? ' /NeedsRendering true' : ''} >>`,
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  stream('', body),
]);
// The line LiveCycle Designer writes at the top of a form: a four-part version number the detector
// would take for an IP address (built here, so no address-shaped text sits in this file).
const GENERATOR = `<?xfa generator="AdobeLiveCycleDesignerES_V${[9, 0, 0, 2].join('.')}.20120627.2.892433" APIVersion="3.5"?>`;
// UTF-16 with its byte order mark, as the packet's bytes.
const utf16le = (s: string) => Buffer.from('\ufeff' + s, 'utf16le').toString('latin1');
const kidValuePdf = () => pdf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [5 0 R] >>',
  '<< /FT /Tx /T (acct) /Kids [5 0 R] >>',
  '<< /Type /Annot /Subtype /Widget /Parent 4 0 R /V (Kid Only Value) /Rect [72 600 372 624] >>',
]);
const soundPdf = () => pdf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
  '<< /Type /Annot /Subtype /Sound /Rect [72 700 92 720] /Sound 5 0 R >>',
  stream('/Type /Sound /R 8000', '\x00\x01\x02\x03'),
]);

test('inspector: XFA form data and a value on a kid widget are read; a PDF with a sound is refused', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  for (const only of [true, false]) {
    const r = await inspector.inspect('application/pdf', xfaPdf(only));
    if (unusable(r)) return t.skip('inspector not usable');
    assert.ok('text' in r && r.text.includes('Xfa Data Value'), JSON.stringify(r));
  }
  // The generator line is not read (its version is no IP); a UTF-16 packet is read; a picture in
  // the XML of a form made only in XFA is base64 nobody reads, so the file is refused.
  const generated = await inspector.inspect('application/pdf', xfaPdf(true, GENERATOR + XFA_DATA));
  assert.ok('text' in generated && generated.text.includes('Xfa Data Value'), JSON.stringify(generated));
  assert.deepEqual(inspectionFindings(generated.text, new Detector({}), new Vault()), {});
  const wide = await inspector.inspect('application/pdf', xfaPdf(true, utf16le(XFA_DATA)));
  assert.ok('text' in wide && wide.text.includes('Xfa Data Value'), JSON.stringify(wide));
  const picture = XFA_DATA.replace('<acct>', `<photo contentType="image/png">${'iVBORw0KGgo'.repeat(8)}</photo><acct>`);
  assert.deepEqual(await inspector.inspect('application/pdf', xfaPdf(true, picture)), { error: 'attachment' });
  // A hybrid form's pages are drawn and read, its pictures with them; an empty image field holds none.
  const hybrid = await inspector.inspect('application/pdf', xfaPdf(false, picture));
  assert.ok('text' in hybrid && hybrid.text.includes('Xfa Data Value'), JSON.stringify(hybrid));
  const empty = await inspector.inspect('application/pdf', xfaPdf(true, XFA_DATA.replace('<acct>', '<photo contentType="image/png"/><acct>')));
  assert.ok('text' in empty, JSON.stringify(empty));
  const kid = await inspector.inspect('application/pdf', kidValuePdf());
  assert.ok('text' in kid && kid.text.includes('Kid Only Value'), JSON.stringify(kid));
  assert.deepEqual(await inspector.inspect('application/pdf', soundPdf()), { error: 'attachment' });
});

// A PDF 1.5 file whose document information sits in a compressed object stream that an xref stream
// lists, as many writers save: metadata cleanup cannot blank it in place (src/pdfmeta.ts "packed"),
// so the file goes with it. xmp: an uncompressed metadata stream as well, typed by xmpDict (none:
// the catalog's /Metadata alone says what it is), and a page drawn by content.
function packedPdf(info: string, xmp: string, xmpDict = '/Type /Metadata /Subtype /XML', content = 'BT /F1 18 Tf 72 720 Td (Packed Page) Tj ET'): string {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /Metadata 7 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('', content),
  ];
  const head = '8 0 ';
  const packed = deflateSync(Buffer.from(head + info, 'latin1')).toString('latin1');
  objs.push(`<< /Type /ObjStm /N 1 /First ${head.length} /Filter /FlateDecode /Length ${packed.length} >>\nstream\n${packed}\nendstream`);
  objs.push(stream(xmpDict, xmp));
  let out = '%PDF-1.5\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const at = out.length;
  const row = (type: number, a: number, b: number) => [type, (a >>> 24) & 255, (a >>> 16) & 255, (a >>> 8) & 255, a & 255, (b >>> 8) & 255, b & 255];
  const rows = [row(0, 0, 65535), ...offsets.map((o) => row(1, o, 0)), row(2, 6, 0), row(1, at, 0)];
  const xref = Buffer.from(rows.flat()).toString('latin1');
  out += `9 0 obj\n<< /Type /XRef /Size 10 /W [1 4 2] /Root 1 0 R /Info 8 0 R /Length ${xref.length} >>\nstream\n${xref}\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`;
  return Buffer.from(out, 'latin1').toString('base64');
}
// An Adobe instance ID whose digits hold a card-number-like run (Photoshop lists hundreds of them),
// and a bare UUID: an ancestor's ID in a list, a token under another name (a value that stays).
// The hyphen keeps the hex run around the digits short, so the run counts as a card on its own.
const XMP_ID = 'xmp.iid:AB' + '4111' + '1111'.repeat(3) + 'CD-EF12345678AB';
const UUID = ['7c9e6679', '7425', '40de', '944b', 'e07fc1f90ae7'].join('-');
const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmpMM:InstanceID="${XMP_ID}" pdfx:token="${UUID}"><dc:creator><rdf:Seq><rdf:li>Xmp Creator ${EMAIL}</rdf:li></rdf:Seq></dc:creator><photoshop:DocumentAncestors><rdf:Bag><rdf:li>${XMP_ID}</rdf:li><rdf:li>uuid:0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d</rdf:li><rdf:li>${UUID.toUpperCase()}</rdf:li></rdf:Bag></photoshop:DocumentAncestors></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

test('inspector: the document information and XMP of a PDF are read when asked for, without Adobe IDs', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  const data = packedPdf('<< /Author (Info Author Name) /Reviewer (Info Custom ' + EMAIL + ') /Revision 7 >>', XMP);
  assert.equal((clean(Buffer.from(data, 'base64')) as { reason?: string }).reason, 'packed');
  const plain = await inspector.inspect('application/pdf', data);
  if (unusable(plain)) return t.skip('inspector not usable');
  assert.ok('text' in plain && plain.text.includes('Packed Page') && !plain.text.includes('Info Author') && !plain.text.includes('Xmp Creator'), JSON.stringify(plain));
  const r = await inspector.inspect('application/pdf', data, { meta: true });
  assert.ok('text' in r, JSON.stringify(r));
  // A standard key and one only the object stream names; the XMP without its IDs and processing instructions.
  assert.ok(r.text.includes('Author: Info Author Name') && r.text.includes(`Reviewer: Info Custom ${EMAIL}`) && r.text.includes(`Xmp Creator ${EMAIL}`), r.text);
  assert.ok(!r.text.includes(XMP_ID) && !r.text.includes('uuid:') && !r.text.includes(UUID.toUpperCase()) && !r.text.includes('W5M0'), r.text);
  assert.ok(r.text.includes(`pdfx:token="${UUID}"`), r.text);
  assert.deepEqual(inspectionFindings(`<rdf:li>${XMP_ID}</rdf:li>`, new Detector({}), new Vault()), { CARD: 1 });
  assert.deepEqual(inspectionFindings(r.text, new Detector({}), new Vault()), { EMAIL: 1, SECRET: 1 });
  // Bare RDF (Illustrator 10, Adobe PDF Library 5) in a stream only the catalog calls metadata.
  const bare = await inspector.inspect('application/pdf', packedPdf('<< /Title (T) >>', `<?xpacket begin=""?><rdf:RDF><rdf:Description><dc:creator>Bare Creator ${EMAIL}</dc:creator></rdf:Description></rdf:RDF>`, ''), { meta: true });
  assert.ok('text' in bare && bare.text.includes(`Bare Creator ${EMAIL}`), JSON.stringify(bare));
  // Page content that mentions XMP is no metadata (read as XMP, real pages' coordinates were taken for phone numbers).
  const about = await inspector.inspect('application/pdf', packedPdf('<< /Title (T) >>', XMP, undefined, 'BT /F1 9 Tf 52.095 255.3716 Td (the x:xmpmeta element) Tj ET'), { meta: true });
  assert.ok('text' in about && !about.text.includes('255.3716'), JSON.stringify(about));
});

test('proxy: a PDF metadata cleanup leaves as it is is inspected with its document information', async () => {
  const asked: [string, boolean | undefined][] = [];
  const inspector = { inspect: async (type: string, _data: string, o?: { meta?: boolean }) => (asked.push([type, o?.meta]), { text: 'nothing here' }) };
  const fetch = (async () => Response.json({ content: [] })) as typeof globalThis.fetch;
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'block', inspector });
  const doc = (data: string) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
  const body = { messages: [{ role: 'user', content: [doc(packedPdf('<< /Title (Packed Title) >>', XMP)), doc(pdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>']))] }] };
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(asked, [['application/pdf', true], ['application/pdf', false]]);
});

// A one-page PDF drawing lines of Helvetica text at [x, y] (a table: cells at their columns'
// x; off the 612 x 792 page past x 612); map, a ToUnicode that misnames glyphs (the layer then
// says something else than the page shows): every glyph as the next character, or digits as
// private-use characters; png: a grayscale PNG placed under the text (its IDAT is the image's
// FlateDecode data with PNG predictors), at half a point a pixel or, with cover, across the page.
function layerPdf(cells: [number, number, string][], o: { map?: 'shift' | 'digits'; png?: Buffer; cover?: boolean } = {}): string {
  const ranges = o.map === 'digits' ? '2 beginbfrange <20> <2F> <0020> <30> <39> <E000> endbfrange' : '1 beginbfrange <20> <7E> <0021> endbfrange';
  const shift = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Wrong def 1 begincodespacerange <00> <FF> endcodespacerange ${ranges} endcmap CMapName currentdict /CMap defineresource pop end end`;
  let image = '', draw = '';
  if (o.png) {
    const idat: Buffer[] = [];
    for (let at = 8; at < o.png.length; ) {
      const n = o.png.readUInt32BE(at);
      if (o.png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(o.png.subarray(at + 8, at + 8 + n));
      at += 12 + n;
    }
    const [w, h] = [o.png.readUInt32BE(16), o.png.readUInt32BE(20)];
    image = stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns ${w} >>`, Buffer.concat(idat).toString('latin1'));
    // Half a point a pixel: the page renders at 2x, one pixel a pixel (scaled up, a QR code blurs).
    draw = o.cover ? `q 540 0 0 ${(540 * h) / w} 36 100 cm /Im1 Do Q ` : `q ${w / 2} 0 0 ${h / 2} 72 ${640 - h / 2} cm /Im1 Do Q `;
  }
  const text = cells.map(([x, y, t]) => `BT /F1 14 Tf ${x} ${y} Td (${t}) Tj ET`).join(' ');
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >>${image ? ' /XObject << /Im1 7 0 R >>' : ''} >> /Contents 5 0 R >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica${o.map ? ' /ToUnicode 6 0 R' : ''} >>`,
    stream('', draw + text),
    stream('', shift),
    ...(image ? [image] : []),
  ]);
}

// For each PDF given in base64: how much of its page pictures cover (inspector.py picture_share),
// and the detector read_pdf reads the page with (OCR itself stubbed out, recording it).
const PICTURE_UNITS = String.raw`
import base64, json, sys
sys.path.insert(0, sys.argv[1])
import inspector as I
import pypdfium2 as pdfium
out = []
for b in sys.argv[2:]:
    data = base64.b64decode(b)
    dets = []
    I.ocr = lambda image, qr, det=I.IMAGE_DET, turn=True: dets.append(det) or ""
    I.read_pdf(data, [])
    out.append([I.picture_share(pdfium.PdfDocument(data)[0]), dets])
print(json.dumps(out))
`;

test('inspector: a page that a picture covers is read with the page detector even when its layer is trusted', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, () => {
  // A scan or screenshot of a table: the layer's rows do not keep it, the image detector runs its headers together.
  const png = readFileSync(join(import.meta.dirname, 'fixtures', 'qr-otpauth.png'));
  const page = (cover: boolean) => layerPdf([[72, 720, 'Archived copy exported by records office']], { png, cover });
  const r = spawnSync(inspectorPython, ['-I', '-B', '-c', PICTURE_UNITS, join(import.meta.dirname, '..', 'inspector'), page(false), page(true), layerPdf([[72, 720, 'Text only']])], { encoding: 'utf8' });
  if (r.status !== 0 && !venvComplete) return;
  assert.equal(r.status, 0, r.stderr);
  const [small, covering, none] = JSON.parse(r.stdout) as [number, string[]][];
  assert.ok(small[0] > 0 && small[0] < 0.05, `a small picture (a logo, a QR code) keeps the fast path: ${small[0]}`);
  assert.deepEqual(small[1], ['mobile']);
  assert.ok(covering[0] >= 0.05, `a picture across the page does not: ${covering[0]}`);
  assert.deepEqual(covering[1], ['server']);
  assert.deepEqual(none, [0, ['mobile']]);
});

// Which way a page went: a word placed off the page is in the text layer once, and once more in
// its rows when the layer was trusted (OCR cannot see it either way).
const OFF: [number, number, string] = [700, 700, 'Offpage'];
const times = (text: string, word: string) => text.split(word).length - 1;

test('inspector: a text page is read from its layer in rows and by OCR, a layer that misnames its glyphs by OCR alone', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  // A table: the layer alone runs its cells together with spaces, and the address cell holds spaces itself.
  const passport = 'M' + '7041' + '9235';
  const table = await inspector.inspect('application/pdf', layerPdf([
    [72, 700, 'id'], [110, 700, 'name'], [200, 700, 'address'], [380, 700, 'passport'],
    [72, 680, '1'], [110, 680, 'Kim'], [200, 680, '12 Hill Road 3'], [380, 680, passport], OFF,
  ]));
  if (unusable(table)) return t.skip('inspector not usable');
  assert.ok('text' in table && table.text.includes(`id\tname\taddress\tpassport\n1\tKim\t12 Hill Road 3\t${passport}`), JSON.stringify(table));
  assert.equal(times(table.text, 'Offpage'), 2, 'the layer was trusted (and text off the page broke nothing)');
  assert.equal(inspectionFindings(table.text, new Detector({}), new Vault()).PASSPORT, 1);
  // Digits only scattered (page and list numbers), no run holding three: left unchecked, not a reason to distrust the page.
  const scattered = await inspector.inspect('application/pdf', layerPdf([[72, 700, 'Invoice reference for customer account'], [72, 660, '1'], [72, 640, '2'], [300, 60, '3'], OFF]));
  assert.ok('text' in scattered && times(scattered.text, 'Offpage') === 2, JSON.stringify(scattered));
  // The layer names the next character for each glyph: the spot check fails, OCR reads the page.
  const shifted = await inspector.inspect('application/pdf', layerPdf([[72, 700, `Contact: ${EMAIL}`], OFF], { map: 'shift' }));
  assert.ok('text' in shifted && shifted.text.replace(/ /g, '').includes(EMAIL), JSON.stringify(shifted));
  assert.equal(times(shifted.text, 'Pggqbhf'), 1, 'the layer was not trusted');
  // Only the digits misnamed (as private-use characters) in a line mostly letters: still caught.
  const card = '4111 ' + '1111 '.repeat(2) + '1111';
  const digits = await inspector.inspect('application/pdf', layerPdf([[72, 700, 'Payment method on file for the customer account'], [72, 680, `Card number ${card}`], OFF], { map: 'digits' }));
  assert.ok('text' in digits, JSON.stringify(digits));
  assert.equal(times(digits.text, 'Offpage'), 1, 'the layer was not trusted');
  assert.equal(inspectionFindings(digits.text, new Detector({}), new Vault()).CARD, 1, digits.text);
  // A QR code in a picture on a text page: OCR reads the whole page.
  const qr = await inspector.inspect('application/pdf', layerPdf([[72, 700, 'Two factor setup']], { png: readFileSync(join(import.meta.dirname, 'fixtures', 'qr-otpauth.png')) }));
  assert.ok('text' in qr && qr.text.includes('Two factor setup'), JSON.stringify(qr));
  assert.deepEqual('qr' in qr && qr.qr, [OTP]);
});

// test/fixtures/turned-90.png and turned-180.png: two lines in Pillow's default font, the second a
// made-up address at mail.example.com, turned a quarter (counter-clockwise) and a half with no
// orientation tag, as a phone photo or a scan can be. Read as stored, OCR found no address in either.
// turned-gutter.png: an editor screenshot with a line-number column, a made-up address on one line,
// turned a quarter counter-clockwise: the digits read as upright square boxes and outnumber the
// lines, which a count of tall lines (rather than their length) missed.
test('inspector: text turned a quarter or a half is read turned back', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, async (t) => {
  const inspector = realInspector();
  t.after(() => inspector.close());
  for (const name of ['turned-90.png', 'turned-180.png', 'turned-gutter.png']) {
    const r = await inspector.inspect('image/png', readFileSync(join(import.meta.dirname, 'fixtures', name)).toString('base64'));
    if (unusable(r)) return t.skip('inspector not usable');
    assert.ok('text' in r, JSON.stringify(r));
    assert.deepEqual(inspectionFindings(r.text, new Detector({}), new Vault()), { EMAIL: 1 }, name);
  }
});

test('inspectionHits: a known value too long for the match regex is still found in the text', () => {
  const long = 'q '.repeat(15_001);
  const vault = new Vault([{ value: long, kind: 'SECRET' }]);
  assert.deepEqual(inspectionFindings(`read: ${long} end`, new Detector(), vault), { SECRET: 1 });
});

// read_image in the venv's Python with a stand-in `gs` first on PATH that leaves a mark when run.
const EPS_UNIT = String.raw`
import io, json, os, sys
sys.path.insert(0, sys.argv[1])
tmp = sys.argv[2]
gs = os.path.join(tmp, "gs")
with open(gs, "w") as f:
    f.write("#!/bin/sh\ntouch '" + os.path.join(tmp, "ran") + "'\n")
os.chmod(gs, 0o755)
os.environ["PATH"] = tmp + os.pathsep + os.environ.get("PATH", "")
import inspector as I
from PIL import Image
out = {}
eps = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n%%EndComments\nshowpage\n"
try:
    I.read_image(eps, [])
    out["eps"] = "read"
except I.Refused as e:
    out["eps"] = str(e)
out["ran"] = os.path.exists(os.path.join(tmp, "ran"))
# The formats the API takes still open, a camera JPEG with extra pictures as MPO.
b = io.BytesIO()
Image.new("RGB", (8, 8)).save(b, "MPO", save_all=True, append_images=[Image.new("RGB", (8, 8))])
out["mpo"] = Image.open(io.BytesIO(b.getvalue()), formats=I.IMAGE_FORMATS).format
out["opens"] = []
for fmt in ("PNG", "JPEG", "GIF", "WEBP"):
    b = io.BytesIO()
    Image.new("RGB", (8, 8)).save(b, fmt)
    out["opens"].append(Image.open(io.BytesIO(b.getvalue()), formats=I.IMAGE_FORMATS).format)
print(json.dumps(out))
`;
test('inspector: an EPS sent as an image is refused without running Ghostscript', { skip: !existsSync(inspectorPython) && 'inspector not set up' }, () => {
  // Pillow opened any format it knows: an EPS ran gs, with no time limit, left running after the
  // proxy killed the inspector.
  const r = spawnSync(inspectorPython, ['-I', '-B', '-c', EPS_UNIT, join(import.meta.dirname, '..', 'inspector'), tempDir()], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { eps: 'unreadable', ran: false, mpo: 'MPO', opens: ['PNG', 'JPEG', 'GIF', 'WEBP'] });
});
