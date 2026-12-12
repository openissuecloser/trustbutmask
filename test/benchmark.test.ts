import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { csvFields, lineUp, READ_LINES, runCredData } from '../scripts/bench/creddata.ts';
import { crashText } from '../scripts/benchmark.ts';
import type { Slot } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

// Labels are built, not written: a tool input holding label-shaped text is stopped by the hook.
const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;
const rnd = (n: number, a = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789') => Array.from({ length: n }, () => a[Math.floor(Math.random() * a.length)]).join('');

test('csvFields reads quoted fields with commas and doubled quotes', () => {
  assert.deepEqual(csvFields('1,"a,b","say ""hi""",,x'), ['1', 'a,b', 'say "hi"', '', 'x']);
});

test('lineUp gives the characters each label replaced, and refuses text that does not line up', () => {
  const secret = rnd(16);
  const email = `${rnd(6, 'abcdefghjk')}@dev.example.com`;
  const slots: Slot[] = [
    { kind: 'SECRET', value: secret },
    { kind: 'EMAIL', value: email },
  ];
  const sent = `token=${secret} mail ${email.toUpperCase()} end`;
  const out = `token=${L('SECRET', 1)} mail ${L('EMAIL', 1)} end`;
  const m = lineUp(sent, out, slots)!;
  assert.ok(m);
  const s0 = 'token='.length;
  const e0 = sent.indexOf(email.toUpperCase());
  const masked = [...sent].map((_, i) => (m.at[i] ? m.kinds[m.at[i] - 1] : '')).join(',');
  const want = [...sent].map((_, i) => (i >= s0 && i < s0 + secret.length ? 'SECRET' : i >= e0 && i < e0 + email.length ? 'EMAIL' : '')).join(',');
  assert.equal(masked, want, 'an email in another case lines up too (a caseless kind)');
  assert.deepEqual(m.counts, { SECRET: 1, EMAIL: 1 });
  // A label standing for text that is not its stored value: up to the verbatim text after it.
  const other = lineUp('a=XyZ\nb', `a=${L('SECRET', 1)}\nb`, slots)!;
  assert.deepEqual([...other.at], [0, 0, 1, 1, 1, 0, 0]);
  assert.equal(lineUp('abc', 'abd', slots), null);
  assert.equal(lineUp('token=zzz', `token=${L('SECRET', 1)} extra`, slots), null);
});

test('runCredData: what each labeled line counts as, across Read chunks', async () => {
  const root = tempDir();
  mkdirSync(join(root, 'meta'));
  mkdirSync(join(root, 'data', 'r1', '_'), { recursive: true });
  const tok = 'gh' + 'p_' + rnd(36);
  const pw = rnd(11) + 'a7Q'; // letters of both cases and a digit: a password strong enough to catch
  const late = 'gh' + 'p_' + rnd(36);
  const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const hex = '0123456789abcdef';
  const uuid = `${rnd(8, hex)}-${rnd(4, hex)}-4${rnd(3, hex)}-a${rnd(3, hex)}-${rnd(12, hex)}`;
  const keyId = 'AK' + 'IA' + rnd(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
  const awsSecret = rnd(37) + '9aB';
  const keyId2 = 'AK' + 'IA' + rnd(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
  const awsSecret2 = rnd(37) + '8bC';
  const lines = [
    'import os',
    `TOKEN = "${tok}"`,
    `db_password = "${pw}"`,
    'password = os.environ["PW"]',
    'x = 1',
    '-----BEGIN RSA PRIVATE' + ' KEY-----',
    ...Array.from({ length: 6 }, () => rnd(64, b64)),
    '-----END RSA PRIVATE' + ' KEY-----',
    `request_id = "${uuid}"`,
    `AWS_ACCESS_KEY_ID = "${keyId}"`, // a "… Multi" row: an ID and its secret two lines apart
    'connection_pool_configuration = None', // not masked, between the two values
    `AWS_SECRET_ACCESS_KEY = "${awsSecret}"`,
    `aws_access_key_id=${keyId2} aws_secret_access_key=${awsSecret2}`, // a "… Multi" row on one line
  ];
  while (lines.length < READ_LINES + 10) lines.push(`n = ${lines.length}`);
  lines.push(`LATE = "${late}"`); // in the second Read chunk
  const file = 'data/r1/_/a1b2c3d4.py';
  writeFileSync(join(root, file), lines.join('\n'));
  const span = (ln: number, v: string) => [lines[ln - 1].indexOf(v), lines[ln - 1].indexOf(v) + v.length];
  const row = (ln: number, le: number, gt: string, [s, e]: (number | string)[], cat: string) => ['1', 'a1b2c3d4', 'X', 'r1', file, ln, le, gt, s, e, '', '', cat].join(',');
  writeFileSync(
    join(root, 'meta', 'r1.csv'),
    [
      'Id,FileID,Domain,RepoName,FilePath,LineStart,LineEnd,GroundTruth,ValueStart,ValueEnd,CryptographyKey,PredefinedPattern,Category',
      row(2, 2, 'T', span(2, tok), 'Token'),
      row(3, 3, 'T', span(3, pw), 'Password'),
      row(4, 4, 'F', ['', ''], 'Password'),
      row(5, 5, 'X', ['', ''], 'Other'),
      row(6, 13, 'T', ['', ''], 'PEM Private Key'),
      row(14, 14, 'T', span(14, uuid), 'UUID'),
      row(15, 17, 'T', [span(15, keyId)[0], span(17, awsSecret)[1]], 'AWS Multi'),
      row(18, 18, 'T', [span(18, keyId2)[0], span(18, awsSecret2)[1]], 'AWS Multi'),
      row(lines.length, lines.length, 'T', span(lines.length, late), 'Token'),
      row(lines.length + 5, lines.length + 5, 'T', [0, 4], 'Token'), // past the end of the file
    ].join('\n') + '\n',
  );
  const r = await runCredData({ root });
  assert.equal(r.files, 1);
  assert.equal(r.chunks, 2);
  assert.equal(r.unalignedChunks, 0);
  assert.deepEqual({ ...r.truth }, { rows: 8, masked: 6, part: 0, refused: 0, unscored: 1 });
  assert.deepEqual({ ...r.truthNoUuid }, { rows: 7, masked: 6, part: 0, refused: 0, unscored: 1 });
  assert.equal(r.byCategory['AWS Multi'].masked, 2, 'both values masked; the code between them is not scored, on one line or several');
  assert.equal(r.byCategory.UUID.masked, 0);
  assert.equal(r.byCategory['PEM Private Key'].masked, 1);
  assert.deepEqual({ ...r.falseRows }, { rows: 1, masked: 0, part: 0, refused: 0, unscored: 0 });
  assert.equal(r.exampleRows.masked, 0);
  assert.ok(r.perMillion.SECRET > 0);
});

test("crashText keeps a child's error name and place, not its message (it can quote the input)", () => {
  // Real crashes of this node, so the test follows the shape Node prints.
  const dir = tempDir();
  const quoted = rnd(20);
  const crash = (name: string, code: string) => {
    const file = join(dir, `${name}.mjs`);
    writeFileSync(file, code);
    const p = spawnSync(process.execPath, [file], { encoding: 'utf8' });
    return { file, text: crashText(p.stderr, p.status, p.signal, p.error) };
  };
  // JSON.parse quotes its input, and Node prints the input as the source line too.
  const json = crash('json', `JSON.parse(${JSON.stringify(`{"t": "${quoted}`)});\n`);
  assert.match(json.text, /^SyntaxError at file:\/\/\S+json\.mjs:1:6 exit 1$/);
  // A message of several lines that looks like a name and a stack: neither is read from it.
  const fake = rnd(8, 'abcdefgh');
  const multi = crash('multi', `function f() { throw new Error("one\\nFake${fake}Error: two\\n    at /fake/${fake}.js:1:2"); }\nf();\n`);
  assert.match(multi.text, /^Error at file:\/\/\S+multi\.mjs:1 exit 1$/);
  // A class whose name is set in its constructor (as DetectTimeout), thrown outside module code.
  const named = crash('named', 'class T extends Error { constructor() { super("x"); this.name = "SlowDown"; } }\nsetTimeout(() => { throw new T(); });\n');
  assert.match(named.text, /^SlowDown at file:\/\/\S+named\.mjs:2 exit 1$/);
  for (const t of [json.text, multi.text, named.text]) assert.ok(!t.includes(quoted) && !t.includes(fake));
  assert.equal(crashText('', null, 'SIGKILL'), 'failed signal SIGKILL');
  assert.equal(crashText(null, null, 'SIGTERM', Object.assign(new Error('x'), { code: 'ENOBUFS' })), 'failed ENOBUFS signal SIGTERM');
});

test('benchmark --only refuses a part it does not know', () => {
  const script = fileURLToPath(new URL('../scripts/benchmark.ts', import.meta.url));
  const p = spawnSync(process.execPath, [script, '--only', 'paths,bogus'], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(p.status, 2);
  assert.match(p.stderr, /bogus/);
});
