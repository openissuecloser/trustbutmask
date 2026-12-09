// Where the check scripts keep the tools they install on demand (recheck, the TypeScript compiler):
// .cache in the main working folder (git ignores it). Work happens in worktrees, each with its own
// empty .cache, so a tool installed once is found from every worktree of the clone.

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * The main working folder: the first of `git worktree list` (as CLAUDE.md and the secret-scan hook
 * call it), or this folder outside git or when the clone's first entry is a bare repository.
 */
export function mainRoot(root = ROOT): string {
  try {
    const list = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const first = list.split('\n\n')[0];
    const path = first.match(/^worktree (.+)$/m)?.[1];
    return path && !/^bare$/m.test(first) ? path : root;
  } catch {
    return root;
  }
}

/** `.cache/<name>` in the main working folder. */
export function cacheDir(name: string, root = ROOT): string {
  return join(mainRoot(root), '.cache', name);
}

/** A path as one shell word, for a command printed to be copied (a clone in "My Projects"). */
export function shellWord(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`;
}
