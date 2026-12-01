import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { codeVersion, gitCommit } from '../src/code-version.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

/** A folder "repo" in a fresh temporary folder, with these files (paths relative to it, ../ allowed). */
function checkout(files: Record<string, string>): string {
  const root = join(mkdtempSync(join(tmpdir(), 'tbm-code-')), 'repo');
  mkdirSync(root);
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

test('code version: package.json version and the commit, read from the git folder without git', () => {
  const pkg = { 'package.json': '{"version":"0.3.0"}' };
  // a branch with a loose ref
  assert.equal(codeVersion(checkout({ ...pkg, '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': `${A}\n` })), '0.3.0+aaaaaaa');
  // a branch only in packed-refs
  const packed = checkout({ ...pkg, '.git/HEAD': 'ref: refs/heads/main\n', '.git/packed-refs': `# pack-refs with: peeled\n${B} refs/heads/other\n${A} refs/heads/main\n` });
  assert.equal(gitCommit(packed), A);
  // detached HEAD
  assert.equal(gitCommit(checkout({ '.git/HEAD': `${B}\n` })), B);
  // a linked worktree: .git is a file, the branch ref is in the main git folder (commondir)
  const wt = checkout({
    ...pkg,
    '.git': 'gitdir: ../main/.git/worktrees/wt\n',
    '../main/.git/worktrees/wt/HEAD': 'ref: refs/heads/wt\n',
    '../main/.git/worktrees/wt/commondir': '../..\n',
    '../main/.git/refs/heads/wt': `${B}\n`,
  });
  assert.equal(codeVersion(wt), '0.3.0+bbbbbbb');
  // no git folder, an unborn branch, a ref going outside
  assert.equal(codeVersion(checkout(pkg)), '0.3.0');
  assert.equal(gitCommit(checkout({ '.git/HEAD': 'ref: refs/heads/main\n' })), undefined);
  assert.equal(gitCommit(checkout({ '.git/HEAD': 'ref: refs/../../x\n' })), undefined);
  // package.json missing, broken, or with a version unfit for a header
  assert.equal(codeVersion(checkout({})), '?');
  assert.equal(codeVersion(checkout({ 'package.json': '{' })), '?');
  assert.equal(codeVersion(checkout({ 'package.json': '{"version":"1.0 \\n x"}' })), '?');
});

test('code version: this repository reads as its package.json version', () => {
  assert.match(codeVersion(), /^\d+\.\d+\.\d+(?:\+[0-9a-f]{7})?$/);
});
