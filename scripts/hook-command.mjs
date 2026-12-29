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

/** Every hook file install.mjs adds to settings.json. */
export const OUR_HOOKS = ['label-guard.mjs', 'session-status.mjs', 'prompt-notice.mjs'];

// One shell word as shellQuote writes it: a quote inside is '\''.
const WORD = `'(?:[^']|'\\\\'')*'`;

// What every version has written, v0.1.0 on: the node and then an absolute path ending in
// /hooks/<file>, both quoted, with the vault path in front when one was given. That is the whole
// command. session-status alone has it, later, as the last branch of the sh lines that say the
// folder or the node is gone (install.mjs statusCommand). Anything else around it (an argument
// after, another command before, another variable) is not ours.
const written = (file) => {
  const run = `(?:TRUSTBUTMASK_VAULT_FILE=${WORD} )?(?:exec )?${WORD} '/(?:[^']|'\\\\'')*/hooks/${file.replace('.', '\\.')}'`;
  const gone = `if \\[ ! -f ${WORD} \\]; then [\\s\\S]*; elif \\[ ! -x ${WORD} \\]; then [\\s\\S]*; else ${run}; fi`;
  return new RegExp(`^(?:${run}${file === 'session-status.mjs' ? `|${gone}` : ''})$`);
};
const WRITTEN = new Map(OUR_HOOKS.map((f) => [f, written(f)]));

// This clone's hook file named in a command, as a whole path: not one that goes on (….mjs.bak) or
// that only ends the same (/backup/<this clone>/hooks/…).
const named = (f) => {
  const file = join(repo, 'hooks', f);
  const re = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w.~/-])(?:${re(file)}|${re(shellQuote(file))})(?![\\w.~/-])`);
};
const NAMED = new Map(OUR_HOOKS.map((f) => [f, named(f)]));

/**
 * Whether a hook command found in settings.json is one install.mjs put there, so a rerun replaces it
 * and uninstall takes it out. By shape, not by the file name alone: the name anywhere in the command
 * took the user's own hooks too (my-label-guard.mjs, another tool's session-status.mjs). The shape
 * still finds what an older version wrote and a clone since moved or renamed. A command holding the
 * absolute path of this clone's hook file is ours as well, whatever stands around it: the one
 * docs/operations.md has the user add by hand, and ours changed by hand (left, it would run next to
 * the one put in). `files` narrows it to some of the hooks (src/switch.ts asks for label-guard alone).
 */
export function isOurHook(command, files = OUR_HOOKS) {
  if (typeof command !== 'string') return false;
  const c = command.trim();
  return files.some((f) => WRITTEN.get(f).test(c) || NAMED.get(f).test(c));
}

/**
 * Ours by this clone's path alone, not in the shape install.mjs writes: put in or changed by hand.
 * Replacing it (or taking it out) can lose what the user had around it, so install.mjs keeps a copy
 * of the file first.
 */
export function isHandWritten(command) {
  if (typeof command !== 'string') return false;
  const c = command.trim();
  return OUR_HOOKS.some((f) => NAMED.get(f).test(c)) && !OUR_HOOKS.some((f) => WRITTEN.get(f).test(c));
}
