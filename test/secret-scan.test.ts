import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hookScript, prePushTips, rangeFor, scanFailed, textCommits } from '../scripts/secret-scan.mjs';

test('secret-scan: the installed hook refuses the push when the script is gone, quotes included', () => {
  const dir = mkdtempSync(join(tmpdir(), "secret-scan-hook-it's "));
  try {
    const hook = join(dir, 'pre-push');
    writeFileSync(hook, hookScript(join(dir, 'gone')));
    chmodSync(hook, 0o755);
    const r = spawnSync(hook, ['origin'], { input: '', encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /secret-scan\.mjs/);
    assert.ok(r.stderr.includes(join(dir, 'gone', 'scripts')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

// gitleaks 8.30 log lines as it writes them to a pipe: colored, and exit 0 even when git failed.
const line = (level: string, color: number, text: string) => `\x1b[90m6:04PM\x1b[0m \x1b[${color}m${level}\x1b[0m \x1b[1m${text}\x1b[0m\n`;

test('secret-scan: a git error inside gitleaks fails the check even with exit 0 and commits scanned', () => {
  const ok = line('INF', 32, '3 commits scanned.') + line('INF', 32, 'no leaks found');
  assert.equal(scanFailed(0, ok, 3), false);
  assert.equal(scanFailed(1, ok + line('WRN', 33, 'leaks found: 1'), 3), false);
  assert.equal(scanFailed(0, line('ERR', 31, '[git] fatal: missing blob') + ok, 3), true);
  assert.equal(scanFailed(0, '', 3), true, 'no count at all');
  assert.equal(scanFailed(126, ok, 3), true);
  // git log killed partway, with nothing on stderr: gitleaks reports fewer commits and exits 0.
  assert.equal(scanFailed(0, line('INF', 32, '1 commits scanned.'), 3), true);
  assert.equal(scanFailed(0, line('INF', 32, '0 commits scanned.'), 3), true);
});

test('secret-scan: only commits that add a text line count, as gitleaks counts them', () => {
  const log = [
    '@a', '', '3\t0\tsrc/x.ts', '1\t2\tREADME.md', // text: counted once
    '@b', '', '0\t5\told.ts', // deletion only
    '@c', '', '-\t-\ticon.png', // binary only
    '@d', '', '0\t0\t{a => b}.ts', // pure rename
    '@e', // empty commit
    '@f', '', '-\t-\tlogo.ico', '2\t0\tpackage-lock.json', // binary and a lockfile line: counted
  ].join('\n');
  assert.equal(textCommits(log), 2);
  assert.equal(textCommits(''), 0);
});
