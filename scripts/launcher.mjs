// The `trustbutmask` command: a small sh file in ~/.local/bin that install.mjs writes, so the
// dashboard, the connection switch and updates run from any folder (scripts/cli.mjs).
//
// The node and the repo are written into it as absolute paths, the same node the service runs
// (install.mjs nodePath): `#!/usr/bin/env node` would take whichever node PATH holds at the time,
// with nvm an older one that cannot run the .ts sources. A rerun of install rewrites it.
// ~/.local/bin: where the Claude Code installer puts `claude`, so usually on PATH already. Shell rc
// files are never edited; when it is not on PATH install says what to add.
// A file there that this module did not write (no MARK line) is left alone, a symlink included.
// Plain JS: hooks/session-status.mjs and scripts/switch.ts read whether it is there for their hints.

import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

export const NAME = 'trustbutmask';
/** The second line of every file this module writes: how ours is told from someone else's. */
export const MARK = '# trustbutmask launcher: written by TrustButMask install.mjs (run it again to update this file)';

export const launcherDir = (home = homedir()) => join(home, '.local', 'bin');
export const launcherPath = (home = homedir()) => join(launcherDir(home), NAME);

const sq = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

/** The file's text: runs scripts/cli.mjs of `repo` with `node`, arguments passed on as they are. */
export function launcherScript(node, repo) {
  return `#!/bin/sh\n${MARK}\nexec ${sq(node)} ${sq(join(repo, 'scripts', 'cli.mjs'))} "$@"\n`;
}

/** 'ours' | 'foreign' (a file or link someone else put there) | 'none'. */
export function launcherState(home = homedir()) {
  const p = launcherPath(home);
  try {
    if (!lstatSync(p).isFile()) return 'foreign';
  } catch {
    return 'none';
  }
  try {
    return readFileSync(p, 'utf8').split('\n')[1] === MARK ? 'ours' : 'foreign';
  } catch {
    return 'foreign';
  }
}

/**
 * Writes the launcher (a temporary file renamed over it, 0755). Returns 'written', 'same' (already
 * this text), or 'foreign' (someone else's file there: untouched).
 */
export function writeLauncher({ home = homedir(), node, repo }) {
  const p = launcherPath(home);
  const state = launcherState(home);
  if (state === 'foreign') return 'foreign';
  const text = launcherScript(node, repo);
  if (state === 'ours' && readFileSync(p, 'utf8') === text) return 'same';
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, { mode: 0o755 });
    chmodSync(tmp, 0o755); // the umask may have taken bits off
    renameSync(tmp, p);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  return 'written';
}

/** Removes the launcher when it is ours. True when one was removed. */
export function removeLauncher(home = homedir()) {
  if (launcherState(home) !== 'ours') return false;
  rmSync(launcherPath(home));
  return true;
}

/** Whether `dir` is on this PATH (as given or resolved). */
export function onPath(dir, path = process.env.PATH ?? '') {
  const want = resolve(dir);
  return path.split(delimiter).some((d) => d && resolve(d) === want);
}

/**
 * A command to show the user: `trustbutmask <sub>` once the launcher is installed (its full path
 * when its folder is not on this PATH), `fallback` (the npm form, run in the repo folder) before.
 * Any failure reading it gives the fallback.
 */
export function hint(sub, fallback, home = homedir(), path = process.env.PATH) {
  try {
    if (launcherState(home) !== 'ours') return fallback;
    const p = launcherPath(home);
    const cmd = onPath(launcherDir(home), path) ? NAME : /^[\w@%+=:,./-]+$/.test(p) ? p : sq(p);
    return `${cmd} ${sub}`;
  } catch {
    return fallback;
  }
}
