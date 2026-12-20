import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnv, countedFindings, HOOK_VERSION, hookScript, ignoredFingerprints, prePushTips, rangeFor, scanProblem, VERDICT } from '../scripts/secret-scan.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'secret-scan.mjs');

test('secret-scan: the installed hook refuses the push when the main checkout has no script', () => {
  const dir = mkdtempSync(join(tmpdir(), "secret-scan-hook-it's "));
  try {
    execFileSync('git', ['init', '-q', dir]);
    mkdirSync(join(dir, 'hooks'));
    const hook = join(dir, 'hooks', 'pre-push');
    writeFileSync(hook, hookScript());
    chmodSync(hook, 0o755);
    const r = spawnSync(hook, ['origin'], { cwd: dir, input: '', encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /scripts\/secret-scan\.mjs/);
    // A script that exits 0 without its verdict (an empty file) checked nothing.
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts', 'secret-scan.mjs'), '');
    const empty = spawnSync(hook, ['origin'], { cwd: dir, input: '', encoding: 'utf8' });
    assert.equal(empty.status, 2);
    assert.match(empty.stderr, /결과를 내지 않아/);
    writeFileSync(join(dir, 'scripts', 'secret-scan.mjs'), `console.log(${JSON.stringify(`${VERDICT} ok`)})`);
    assert.equal(spawnSync(hook, ['origin'], { cwd: dir, input: '', encoding: 'utf8' }).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secret-scan: a hook older than this script, or newer, refuses before scanning', () => {
  const old = spawnSync(process.execPath, [SCRIPT, '--pre-push', 'origin'], { input: '', encoding: 'utf8' });
  assert.equal(old.status, 2);
  assert.match(old.stderr, /--install-hook/);
  const newer = spawnSync(process.execPath, [SCRIPT, '--pre-push', 'origin', '--hook-version', String(HOOK_VERSION + 1)], { input: '', encoding: 'utf8' });
  assert.equal(newer.status, 2);
  assert.match(newer.stderr, /오래됐습니다/);
});

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

test('secret-scan: a pre-push scans each pushed tip, a deleted ref pushes nothing', () => {
  assert.deepEqual(prePushTips(`refs/heads/main ${A} refs/heads/main ${B}\nrefs/tags/v1 ${B} refs/tags/v1 ${ZERO}\n`), [A, B]);
  assert.deepEqual(prePushTips(`(delete) ${ZERO} refs/heads/old ${A}\n`), []);
  assert.deepEqual(prePushTips(''), []);
});

test('secret-scan: the scan stops at the remote only when its tracking refs stand for the push target', () => {
  assert.deepEqual(rangeFor([A, B], 'origin', ['origin'], true), [A, B, '--not', '--remotes=origin']);
  assert.deepEqual(rangeFor([], 'origin', ['origin'], true), []);
  // A push straight to a URL has no remote-tracking refs to stop at: everything reachable is checked.
  assert.deepEqual(rangeFor([A], 'https://example.com/r.git', ['origin'], true), [A]);
  // Fetched from one place, pushed to another: what the fetch side has may be new to the push side.
  assert.deepEqual(rangeFor([A], 'origin', ['origin'], false), [A]);
});

test('secret-scan: no BETTERLEAKS_ setting reaches betterleaks (validation would send the values out)', () => {
  const env = childEnv({ PATH: '/bin', BETTERLEAKS_VALIDATE: 'true', BETTERLEAKS_CONFIG: '/x.toml', BETTERLEAKS_IGNORE_FILE: '/y', GITLEAKS_CONFIG: '/z' });
  assert.deepEqual(env, { PATH: '/bin', GIT_NO_REPLACE_OBJECTS: '1' });
});

// betterleaks 2.0 log lines as it writes them to a pipe: colored.
const line = (level: string, color: number, text: string) => `\x1b[90m9:41PM\x1b[0m \x1b[${color}m${level}\x1b[0m \x1b[1m${text}\x1b[0m\n`;
const report = (state: string, findings: unknown[] = []) => ({ schema_version: '1', findings, scan: { state } });

test('secret-scan: a scan betterleaks did not finish, or finished skipping content, fails the check', () => {
  const ok = line('INF', 32, 'starting scan') + line('INF', 32, 'scanned ~81288 bytes (81.29 KB) in 70.5ms');
  assert.equal(scanProblem(0, ok + line('INF', 32, 'no leaks found'), report('complete')), undefined);
  assert.equal(scanProblem(10, ok + line('WRN', 33, 'leaks found: 1'), report('complete', [{}])), undefined);
  assert.match(scanProblem(1, ok, report('incomplete')) ?? '', /종료 코드 1/);
  assert.match(scanProblem(0, ok, report('incomplete')) ?? '', /incomplete/);
  assert.match(scanProblem(0, ok, undefined) ?? '', /보고서/);
  assert.match(scanProblem(0, ok, { findings: [] }) ?? '', /없음/);
  // A blob past --git-max-blob-mib is skipped with a warning and the scan still reads complete.
  assert.match(scanProblem(0, ok + line('WRN', 33, 'skipping blob larger than 4096 MiB'), report('complete')) ?? '', /skipping blob/);
  assert.match(scanProblem(10, line('ERR', 31, 'object not found') + line('WRN', 33, 'leaks found: 1'), report('complete', [{}])) ?? '', /object not found/);
  // Exit status and findings must agree.
  assert.match(scanProblem(0, ok, report('complete', [{}])) ?? '', /맞지 않습니다/);
  assert.match(scanProblem(10, ok, report('complete')) ?? '', /맞지 않습니다/);
});

test('secret-scan: .betterleaksignore counts for every finding with --all, on a push only for commits on a remote', () => {
  const F1 = '1'.repeat(64);
  const F2 = 'f'.repeat(64);
  const ignored = ignoredFingerprints(`# fake values\n${F1}\n\n  ${F2.toUpperCase()}  \nsha256:${'2'.repeat(64)}\nnot a hash\n`);
  assert.deepEqual([...ignored], [F1, F2]);
  const at = (fp: string, sha: string) => ({ match: { fingerprint: fp }, attributes: { ['git' + '.sha']: sha } });
  const old = at(F1, A);
  const fresh = at(F1, B);
  const other = at('3'.repeat(64), A);
  assert.deepEqual(countedFindings([old, fresh, other], ignored, undefined), [other], '--all');
  // On a push the same value in a commit not pushed yet still counts.
  assert.deepEqual(countedFindings([old, fresh, other], ignored, new Set([A])), [fresh, other]);
  assert.deepEqual(countedFindings([old], new Set(), new Set([A])), [old]);
});

const hasBetterleaks = spawnSync('betterleaks', ['version'], { encoding: 'utf8' }).status === 0;

test('secret-scan: finds a key in a commit and in a commit message, not on a gitleaks:allow line', { skip: !hasBetterleaks && 'betterleaks not installed' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-repo-'));
  try {
    const sh = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } });
    execFileSync('git', ['init', '-q', dir]);
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(SCRIPT, join(dir, 'scripts', 'secret-scan.mjs'));
    const scan = () => spawnSync(process.execPath, [join(dir, 'scripts', 'secret-scan.mjs')], { encoding: 'utf8' });
    // A GitHub token made at run time, so no scanner flags this file.
    const token = ['gh', 'p_'].join('') + 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5';
    writeFileSync(join(dir, 'ok.txt'), 'nothing here\n');
    sh('add', '.');
    sh('commit', '-q', '-m', 'first');
    const clean = scan();
    assert.equal(clean.status, 0, clean.stderr);
    assert.match(clean.stdout, /커밋 1개에서 찾은 것이 없습니다/);

    writeFileSync(join(dir, 'config.txt'), `token = ${token}\n`);
    sh('add', 'config.txt');
    sh('commit', '-q', '-m', 'add config');
    const found = scan();
    assert.equal(found.status, 1, found.stderr);
    assert.match(found.stderr, /config\.txt:1/);
    assert.ok(!found.stderr.includes(token) && !found.stdout.includes(token), 'the value is never printed');
    // Nor its SHA-256 (a weak value can be guessed back from it) for a commit not pushed, --all too.
    const sha = createHash('sha256').update(token).digest('hex');
    assert.ok(!found.stderr.includes(sha) && !found.stderr.includes('지문'), 'no fingerprint on a push');
    const all = () => spawnSync(process.execPath, [join(dir, 'scripts', 'secret-scan.mjs'), '--all'], { encoding: 'utf8' });
    const before = all();
    assert.equal(before.status, 1, before.stderr);
    assert.ok(!before.stderr.includes(sha) && !before.stderr.includes('지문'), 'no fingerprint with --all for a commit not pushed');
    sh('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const after = all();
    assert.equal(after.status, 1, after.stderr);
    assert.ok(after.stderr.includes(sha), '--all shows the fingerprint of a pushed commit for .betterleaksignore');
    assert.match(after.stderr, /지문을 \.betterleaksignore에 더하세요/);
    sh('update-ref', '-d', 'refs/remotes/origin/main');

    writeFileSync(join(dir, 'config.txt'), `token = ${token} # gitleaks:allow\n`);
    sh('add', 'config.txt');
    sh('commit', '-q', '--amend', '-m', 'add config');
    assert.equal(scan().status, 0);

    sh('commit', '-q', '--allow-empty', '-m', `note\n\ntoken ${token}`);
    const message = scan();
    assert.equal(message.status, 1, message.stderr);
    assert.match(message.stderr, /커밋 메시지/);
    sh('commit', '-q', '--amend', '--allow-empty', '-m', `note\n\ntoken ${token} gitleaks:allow`);
    assert.equal(scan().status, 0, 'gitleaks:allow on the message line');
    sh('commit', '-q', '--amend', '--allow-empty', '-m', `note\n\ntoken ${token}`);

    // Once pushed, a push that scans all history (a bare URL) finds it again; its fingerprint in
    // .betterleaksignore lets that push through, and never hides the value in a commit not pushed.
    sh('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const head = sh('rev-parse', 'HEAD').trim();
    const push = (stdin: string) =>
      spawnSync(process.execPath, [join(dir, 'scripts', 'secret-scan.mjs'), '--pre-push', 'https://example.test/r.git', '--hook-version', String(HOOK_VERSION)], { cwd: dir, input: stdin, encoding: 'utf8' });
    const widened = push(`refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n`);
    assert.equal(widened.status, 1, widened.stderr);
    assert.ok(widened.stderr.includes(sha), 'a pushed commit shows the fingerprint');
    writeFileSync(join(dir, '.betterleaksignore'), `# fake\n${sha}\n`);
    assert.equal(push(`refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n`).status, 0);
    sh('commit', '-q', '--allow-empty', '-m', `again\n\ntoken ${token}`);
    const next = push(`refs/heads/main ${sh('rev-parse', 'HEAD').trim()} refs/heads/main ${'0'.repeat(40)}\n`);
    assert.equal(next.status, 1, next.stderr);
    assert.ok(!next.stderr.includes(sha), 'no fingerprint for a commit not pushed');
    sh('reset', '-q', '--hard', 'HEAD~1');
    rmSync(join(dir, '.betterleaksignore'));
    sh('update-ref', '-d', 'refs/remotes/origin/main');

    // A blob it cannot read (a partial clone): the scan ends incomplete, and the check fails.
    sh('reset', '-q', '--hard', 'HEAD~1');
    writeFileSync(join(dir, 'more.txt'), 'two words\n');
    sh('add', 'more.txt');
    sh('commit', '-q', '-m', 'more');
    const blob = sh('rev-parse', 'HEAD:more.txt').trim();
    rmSync(join(dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
    const broken = scan();
    assert.equal(broken.status, 2, broken.stderr);
    assert.match(broken.stderr, /다 읽지 못했습니다/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
