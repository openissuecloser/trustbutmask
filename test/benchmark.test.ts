import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { csvFields, lineUp, READ_LINES, runCredData } from '../scripts/bench/creddata.ts';
import { failText, formatBenchmark } from '../scripts/benchmark.ts';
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
  const keyId3 = 'AK' + 'IA' + rnd(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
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
    `creds = "${keyId3}:${awsSecret}"`, // ID:secret, the secret remembered from line 17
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
      row(19, 19, 'T', [span(19, keyId3)[0], span(19, awsSecret)[1]], 'AWS Multi'), // the ':' between them is not scored
      row(lines.length, lines.length, 'T', span(lines.length, late), 'Token'),
      row(lines.length + 5, lines.length + 5, 'T', [0, 4], 'Token'), // past the end of the file
    ].join('\n') + '\n',
  );
  const r = await runCredData({ root });
  assert.equal(r.files, 1);
  assert.equal(r.chunks, 2);
  assert.equal(r.unalignedChunks, 0);
  assert.deepEqual({ ...r.truth }, { rows: 9, masked: 7, part: 0, refused: 0, unscored: 1 });
  assert.deepEqual({ ...r.truthNoUuid }, { rows: 8, masked: 7, part: 0, refused: 0, unscored: 1 });
  assert.equal(r.byCategory['AWS Multi'].masked, 3, 'both values masked; the code between them is not scored, on one line or several');
  assert.equal(r.byCategory.UUID.masked, 0);
  assert.equal(r.byCategory['PEM Private Key'].masked, 1);
  assert.deepEqual({ ...r.falseRows }, { rows: 1, masked: 0, part: 0, refused: 0, unscored: 0 });
  assert.equal(r.exampleRows.masked, 0);
  assert.ok(r.perMillion.SECRET > 0);
});

test("failText names the command and how it ended, never the child's output", () => {
  assert.equal(failText('ner-eval/kdpii-rules.ts', 1, null), 'ner-eval/kdpii-rules.ts: exit 1 (run node scripts/ner-eval/kdpii-rules.ts in a terminal to see the error)');
  assert.equal(failText('verify.ts --seed 3', null, 'SIGKILL'), 'verify.ts --seed 3: signal SIGKILL (run node scripts/verify.ts --seed 3 in a terminal to see the error)');
  // Output over maxBuffer: spawnSync kills the child and reports ENOBUFS.
  assert.match(failText('bench/creddata.ts', null, 'SIGTERM', Object.assign(new Error('x'), { code: 'ENOBUFS' })), /: ENOBUFS signal SIGTERM \(/);
});

test('benchmark --only refuses a part it does not know', () => {
  const script = fileURLToPath(new URL('../scripts/benchmark.ts', import.meta.url));
  const p = spawnSync(process.execPath, [script, '--only', 'paths,bogus'], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(p.status, 2);
  assert.match(p.stderr, /bogus/);
});

test('formatBenchmark: the Indian and UK parts show the labels the rules look for, hard negatives apart', () => {
  const out = formatBenchmark({
    date: '2026-12-26',
    node: 'v0',
    india: { data: { records: 3, outside: {}, labels: { PAN: { gold: 4, found: 4, covered: 2 }, PERSON_NAME: { gold: 9, found: 0, covered: 0 }, 'ORDER_ID_SHAPED (hard negative)': { gold: 5, found: 1, covered: 1 }, 'TIMESTAMP_SHAPED (hard negative)': { gold: 2, found: 0, covered: 0 } } } },
    uk: { skipped: 'no data' },
  });
  assert.match(out, /\[indiapii-bench\] 3건/);
  assert.match(out, /PAN +4 +50\.0%/);
  assert.doesNotMatch(out, /PERSON_NAME/);
  assert.match(out, /hard negative\) 7개 중 잡은 것: 1/);
  assert.match(out, /\[QuantumAiuk tune\] 건너뜀: no data/);
});

test('formatBenchmark: the held Indian and UK parts say no rule was fixed by them', () => {
  const out = formatBenchmark({
    date: '2026-12-26',
    node: 'v0',
    indiaHeld: { data: { records: 5, outside: {}, labels: { voter_id: { gold: 4, found: 2, covered: 2 }, account_id: { gold: 3, found: 0, covered: 0 } } } },
    ukHeld: { data: { records: 2, outside: {}, labels: { NHS_NUMBER: { gold: 2, found: 2, covered: 2 } } } },
  });
  assert.match(out, /\[ylemis\] 5건\(규칙을 고칠 때 보지 않은 자료\)/);
  assert.match(out, /voter_id +4 +50\.0%/);
  assert.doesNotMatch(out, /account_id/);
  assert.match(out, /\[QuantumAiuk held\] 2건\(규칙을 고칠 때 보지 않은 자료\)/);
  assert.doesNotMatch(out, /부풀려진/);
});
