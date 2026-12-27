// The shell command a hook of ours runs, shared by install.mjs (Claude Code settings) and
// cowork-plugin.mjs (the Cowork plugin). Plain JS like check-node.mjs.
import { execFileSync, execSync } from 'node:child_process';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tooOld } from './check-node.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The PATH symlink (e.g. /opt/homebrew/bin/node) survives upgrades; execPath points into a versioned
// dir. Use the symlink only if it is a node new enough to run .ts and not a per-shell path (fnm).
export function nodePath() {
  try {
    const p = execSync('command -v node', { encoding: 'utf8' }).trim();
    // Absolute only: a relative PATH entry (./node_modules/.bin) gives a path that works in this folder alone,
    // and a hook that finds no node exits 127 (Claude Code then runs the tool unguarded).
    if (isAbsolute(p) && !p.includes('multishells') && !tooOld(execFileSync(p, ['-v'], { encoding: 'utf8' }).trim())) return p;
  } catch {
    /* fall through */
  }
  return process.execPath;
}

export const shellQuote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

// Claude Code runs hooks through a shell with its own PATH, which may hold no node (an IDE or GUI
// launch, nvm): the hook would exit 127 and Claude Code would run the tool unguarded. So the hook
// gets the same absolute node as the service, and the vault path the service was given (the hook
// finds the dashboard token next to it).
export const hookRun = (file, exec = '') =>
  [
    process.env.TRUSTBUTMASK_VAULT_FILE ? `TRUSTBUTMASK_VAULT_FILE=${shellQuote(process.env.TRUSTBUTMASK_VAULT_FILE)}` : '',
    exec,
    shellQuote(nodePath()),
    shellQuote(join(repo, 'hooks', file)),
  ].filter(Boolean).join(' ');
