// Stops with a plain message on a Node that cannot run the .ts sources correctly, before any of
// them load: older Node fails on the .ts extension, and Node 22 on regex modifiers in
// src/detect.ts, both with errors that do not say "update Node". Worse, the V8 in Node 23,
// 24.0-24.11 and 25.0-25.3 parses modifiers but partly drops the flag when the group holds an
// alternation ((?i:name|url) does not match "NAME", nor (?i:pub(?:lic)?) "PUBLIC"), so detection
// rules silently miss values there. A Node past that floor whose V8 still has the rest of the modifier
// bug (fixed in 26.14.0, regexModifiersFixed) gets a warning only: the built-in rules avoid it.
// Plain JS on purpose (no .ts, no modern syntax).
// Run as `node scripts/check-node.mjs` (npm pre-scripts) or import checkNode().
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report, runRecords, shellArg, tilde } from './term.mjs';
import { inLanguage, language, t } from '../hooks/i18n.mjs';

export const MIN_NODE = [24, 12];

/** True for a version string (with or without a leading v) below 24.12, or 25.0-25.3 (same V8 bug). */
export function tooOld(version) {
  const [major, minor] = String(version).replace(/^v/, '').split('.').map(Number);
  if (major === 25) return minor < 4;
  return major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1]);
}

/** True when this Node's regex engine applies a modifier across an alternation (built at run time: older Node cannot parse it). */
export function regexModifiersWork() {
  try {
    const hit = (re, s) => new RegExp(re).test(s);
    return hit('^(?i:name|url)$', 'NAME') && hit('^(?i:name|url)$', 'URL') && hit('^(?i:pub(?:lic|lishable)?)$', 'PUBLIC');
  } catch {
    return false;
  }
}

/**
 * False on a Node whose V8 has the modifier bug fixed in Node 26.14.0 (nodejs/node#66277, still in
 * the 24.12+ the floor lets through): a modifier group can get the wrong case, in a fresh process
 * for some shapes ((?i:x|[a]) misses "A"), and for any modifier group compiled once the process has
 * made enough regex code. The built-in rules keep "|" out of modifier groups, the shape seen to go
 * wrong in a long run (test/regex-modifiers.test.ts); a user's dictionary or allow regex is as
 * written (dictionary can miss a value; allow only exempts less), so install and the server warn (checkNode's warnModifiers). Not every script: Node 24 has
 * no fixed release yet, and a warning on every command would be read past.
 */
export function regexModifiersFixed() {
  try {
    const m = (re, flags, s) => {
      const r = new RegExp(re, flags).exec(s);
      return r ? r[0] : null;
    };
    return (
      m('(?i:x|[a])', '', 'A') === 'A' &&
      m('(?-i:x|[a])', 'i', 'A') === null &&
      m('(?i:[a]??)x', '', 'Ax') === 'Ax' &&
      // Over 20 KB of source, V8 compiles without regexp optimization: the path every modifier group
      // compiled later takes once a long-running process has made enough regex code.
      m(`x?(?i:a?)${'(?:)'.repeat(5118)}`, '', 'A') === 'A'
    );
  } catch {
    return false;
  }
}

/**
 * The Node install commands to show: only those of the version managers found here (nvm, fnm,
 * Homebrew), so nobody is handed a command they do not have. None found: an empty list, and the
 * message points at nodejs.org instead.
 */
export function nodeInstallCommands({ env = process.env, home = homedir() } = {}) {
  const onPath = (name) => String(env.PATH || '').split(delimiter).some((d) => d && existsSync(join(d, name)));
  const cmds = [];
  // nvm is a shell function, not a file on PATH.
  if (env.NVM_DIR || existsSync(join(home, '.nvm', 'nvm.sh'))) cmds.push('nvm install --lts');
  if (onPath('fnm')) cmds.push('fnm install --lts');
  if (onPath('brew')) cmds.push('brew install node');
  return cmds;
}

// Also lands in the service log (src/server.ts runs this at startup): unstyled there, still readable.
// warnModifiers: also warn on the rest of the modifier bug (regexModifiersFixed; modifiersFixed for tests).
export function checkNode(version = process.versions.node, { env = process.env, platform = process.platform, home = homedir(), warnModifiers = false, modifiersFixed = undefined } = {}) {
  const old = tooOld(version);
  if (!old && regexModifiersWork()) {
    if (warnModifiers && !(modifiersFixed ?? regexModifiersFixed())) {
      report(process.stderr).warn(
        t('node.modifierBug', version),
        t('node.path', tilde(process.execPath)),
        t('node.fixedIn'),
        ...installLines(nodeInstallCommands({ env, home }), platform),
        ...rerunLines(home),
      );
    }
    return;
  }
  const lines = () => [
    old ? t('node.tooOld', MIN_NODE.join('.'), version) : t('node.modifiers', version),
    t('node.path', tilde(process.execPath)),
    ...(old ? [t('node.olderMiss')] : []),
    ...installLines(nodeInstallCommands({ env, home }), platform),
    ...rerunLines(home),
  ];
  // In both languages, the chosen one first (docs/i18n.md "표면마다 언어를 아는 길"): an error seen once
  // and fixed, before which the language may not be set yet (a first run of install).
  const first = language();
  const [text, ...more] = inLanguage(first, lines);
  report(process.stderr).fail(text, ...more, '', ...inLanguage(first === 'ko' ? 'en' : 'ko', lines));
}

/** The install rerun that moves the service onto the new Node. */
function rerunLines(home) {
  return [
    // install.mjs picks the node the service runs (nodePath): an upgrade alone leaves it on the old one.
    t('node.rerunService'),
    // A rerun without the env the install was given moves the service to the default vault and profile;
    // without its flags it adds the service (--no-service) or guards the repo folder again (--dev).
    // This check knows no profile: the run records hold both, for installs since they were added.
    t('node.rerunAsInstalled', runRecords(home)),
    [`node ${shellArg(fileURLToPath(new URL('./install.mjs', import.meta.url)))}`],
  ];
}

function installLines(cmds, platform) {
  if (cmds.length) return [t('node.installWith', cmds.length > 1), ...cmds.map((c) => [c])];
  return [
    t('node.installFromSite'),
    // Ubuntu 24.04 and Debian 12 ship Node 18: the obvious apt install gives one that stops here again.
    ...(platform === 'linux' ? [t('node.aptTooOld')] : []),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) checkNode();
