// Which code is on disk: the package.json version and, in a git checkout, the commit it is at. The
// server reads it at start and again later; when they differ the code was updated (git pull) or edited
// and committed without a restart, so the running proxy is not what is on disk (proxy.ts restartNeeded).
// Reads the files git keeps instead of running git: no process per dashboard refresh, and the service's
// PATH may not have git. Never throws; a part it cannot read is left out.

import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const read = (p: string): string | undefined => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return undefined;
  }
};

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** The commit HEAD is at, or undefined outside a git checkout or when it cannot be read. */
export function gitCommit(root: string): string | undefined {
  const dotGit = join(root, '.git');
  let gitDir: string;
  try {
    // A linked worktree (and a submodule) has a .git file pointing at its own git folder.
    if (statSync(dotGit).isDirectory()) gitDir = dotGit;
    else {
      const m = /^gitdir: (.+)$/m.exec(read(dotGit) ?? '');
      if (!m) return undefined;
      gitDir = resolve(root, m[1].trim());
    }
  } catch {
    return undefined;
  }
  const head = read(join(gitDir, 'HEAD'))?.trim();
  if (!head) return undefined;
  if (SHA.test(head)) return head; // detached
  // A reftable repository (HEAD names refs/heads/.invalid) finds no ref below: version only, never a false alert.
  const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
  if (!ref || ref.split('/').includes('..')) return undefined;
  // Branch refs of a linked worktree live in the main git folder (named by its commondir file).
  const common = read(join(gitDir, 'commondir'))?.trim();
  const dirs = common ? [gitDir, resolve(gitDir, common)] : [gitDir];
  for (const d of dirs) {
    const loose = read(join(d, ref))?.trim();
    if (loose && SHA.test(loose)) return loose;
  }
  for (const d of dirs) {
    for (const line of (read(join(d, 'packed-refs')) ?? '').split('\n')) {
      const [sha, name] = line.split(' ');
      if (name === ref && SHA.test(sha)) return sha;
    }
  }
  return undefined;
}

/** "0.3.0+cd75f08" in a git checkout, "0.3.0" without one, "?" when not even package.json reads. */
export function codeVersion(root = join(import.meta.dirname, '..')): string {
  let version = '?';
  try {
    const v = String(JSON.parse(read(join(root, 'package.json')) ?? '').version ?? '?');
    // Goes into a header (proxy.ts health): plain version characters only.
    if (/^[0-9A-Za-z.-]{1,40}$/.test(v)) version = v;
  } catch {
    // left as ?
  }
  const commit = gitCommit(root);
  return commit ? `${version}+${commit.slice(0, 7)}` : version;
}
