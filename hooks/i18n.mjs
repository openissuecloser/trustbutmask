// @ts-check
// Screen text by key (docs/i18n.md "문구 표"): the hooks, the commands and the server ask t() for the
// text of a place instead of writing it there. Plain JS with only old syntax, like scripts/term.mjs:
// hooks cannot import .ts, and check-node.mjs loads its imports on any Node to say that Node is too old.
// The dashboard page has its own tables (src/dashboard/text-*.js): the page's scripts are not modules.
//
// The language (docs/i18n.md "언어 설정"): the state folder's language file, else Korean when that
// folder has install records (installed before there was a choice), else the OS language. Install,
// `trustbutmask language` and the dashboard write the file (writeLanguage); a test sets
// TRUSTBUTMASK_TEST_LANGUAGE in place of the OS language.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import en from './text-en.mjs';
import ko from './text-ko.mjs';

/** @typedef {string | ((...args: any[]) => string)} Text */
/** @typedef {'ko' | 'en'} Language */

/** @type {Record<Language, Record<string, Text>>} */
const TABLES = { ko, en };

/**
 * @param {unknown} v
 * @returns {v is Language}
 */
const isLanguage = (v) => v === 'ko' || v === 'en';

/**
 * Where the language comes from: the state folder (its language file and install records; null: none)
 * and the language when neither says (the OS language, docs/i18n.md rule 3). Tests swap it
 * (useLanguageSource) so they never read the real home or OS.
 * @typedef {{ stateDir?: string | null, fallback: () => Language }} LanguageSource
 */

/**
 * macOS's first preferred language (System Settings → Language & Region), as `defaults` prints the
 * list: one entry per line, quoted when it holds a dash ("ko-KR"). Undefined when it cannot be read.
 * By full path: hooks run in the project folder, and an empty PATH entry would run a `defaults` there.
 * @returns {string | undefined}
 */
function appleLanguage() {
  const r = spawnSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
  if (r.status !== 0 || typeof r.stdout !== 'string') return undefined;
  const first = r.stdout.split('\n').map((l) => l.trim().replace(/^"|",?$|,$/g, '')).find((l) => l !== '' && l !== '(' && l !== ')');
  return first;
}

/**
 * The OS language (docs/i18n.md "OS 언어"): macOS's first preferred language, else (and on Linux and
 * WSL) the first of LC_ALL, LC_MESSAGES, LANG that is set. Korean when it starts with ko, else English
 * (C, POSIX and nothing set too: no way to tell). Windows's own language is not read under WSL.
 * @param {{ platform?: string, env?: Record<string, string | undefined>, apple?: () => string | undefined }} [from]
 * @returns {Language}
 */
export function osLanguage({ platform = process.platform, env = process.env, apple = appleLanguage } = {}) {
  let v = platform === 'darwin' ? apple() : undefined;
  if (!v) v = [env.LC_ALL, env.LC_MESSAGES, env.LANG].find((x) => x !== undefined && x !== '');
  return v && /^ko(?:[-_.@]|$)/i.test(v) ? 'ko' : 'en';
}

/** Rule 3: a test's choice (TRUSTBUTMASK_TEST_LANGUAGE, never in a user's setup), else the OS language. */
const testOrOs = () => {
  const v = process.env.TRUSTBUTMASK_TEST_LANGUAGE;
  return isLanguage(v) ? v : osLanguage();
};

/** @type {LanguageSource} */
let source = { fallback: testOrOs }; // no stateDir: the default one under the home (stateDirNow)

/**
 * The state folder to read: the default one under the home, worked out on each ask and not at import,
 * so importing this module never throws (homedir() can, with no HOME and no passwd entry). Undefined: no
 * home to find it in, so it cannot tell.
 * @returns {string | null | undefined}
 */
function stateDirNow() {
  if (source.stateDir !== undefined) return source.stateDir;
  try {
    const home = homedir();
    // An empty HOME gives '': a folder under the working one is no state folder.
    return isAbsolute(home) ? join(home, '.local', 'state', 'trustbutmask') : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The language and why: 'file' (the language file), 'installed' (no file, install records: Korean),
 * 'os' (neither: the OS language), 'unread' (the folder or file could not be read this time, or there
 * is no home: Korean, not remembered). Writers go by `why`: an 'unread' Korean is no choice to write.
 * @typedef {{ language: Language, why: 'file' | 'installed' | 'os' | 'unread' }} Chosen
 */

/** What the file said at the time it was last read (its stamp), and what the folder said without it. */
/** @type {{ stamp: string, value: Language | undefined } | undefined} */
let fileSeen;
/** @type {Chosen | undefined} */
let withoutFile;
/** Set by inLanguage for the length of a call. @type {Language | undefined} */
let forced;
const UNREAD = /** @type {Chosen} */ ({ language: 'ko', why: 'unread' });

/**
 * Sets where the language comes from (tests: test/language.ts), forgetting what was read before.
 * @param {Partial<LanguageSource>} next
 */
export function useLanguageSource(next) {
  source = { ...source, ...next };
  fileSeen = undefined;
  withoutFile = undefined;
}

/**
 * The language file's value: read again only when it changed (the server reads it on every text, and
 * the dashboard or a command may change it while the server runs). Undefined: no file, or not ko/en
 * (or not a plain file). 'unread': it is there but could not be read this time (a transient error).
 * @param {string} dir
 * @returns {Language | undefined | 'unread'}
 */
function fromFile(dir) {
  const file = join(dir, 'language');
  let st;
  try {
    st = statSync(file, { throwIfNoEntry: false });
  } catch (e) {
    // Old Node without throwIfNoEntry throws for a missing file: that is no file, not an error.
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') st = undefined;
    else return 'unread';
  }
  if (!st) {
    fileSeen = undefined;
    return undefined;
  }
  // More than the mtime, whose tick can be 1 s: the inode changes with a write through a new file and
  // rename (how the writers are to write it, docs/i18n.md), the ctime when the mtime is set back on purpose
  // (touch -d, cp -p), the size with a half-written file. ko and en are the same size, so an in-place
  // rewrite within one tick can still be missed until the next change.
  const stamp = `${st.ino}:${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
  if (fileSeen && fileSeen.stamp === stamp) return fileSeen.value;
  // Not a plain file, or longer than any value it may hold: as if there were none, without reading it.
  if (!st.isFile() || st.size > 16) {
    fileSeen = { stamp, value: undefined };
    return undefined;
  }
  let v;
  try {
    v = readFileSync(file, 'utf8').trim();
  } catch {
    return 'unread';
  }
  const value = isLanguage(v) ? v : undefined;
  fileSeen = { stamp, value };
  return value;
}

/**
 * Whether the state folder has install records: a user of a version before the choice (docs/i18n.md
 * rule 2). Undefined: the folder could not be read (other than missing), so it cannot tell.
 * @param {string} dir
 * @returns {boolean | undefined}
 */
function installedBefore(dir) {
  try {
    return readdirSync(dir).some((n) => n.startsWith('installed-'));
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT' ? false : undefined;
  }
}

/**
 * The language and why (Chosen), by the rules, without inLanguage's override. A state folder or
 * language file that cannot be read this time (or no home to find the folder in) gives Korean, the
 * language of every user from before the choice, and is not remembered (the next text asks again).
 * @returns {Chosen}
 */
export function chosenLanguage() {
  const dir = stateDirNow();
  if (dir === undefined) return UNREAD;
  const file = dir === null ? undefined : fromFile(dir);
  if (file === 'unread') return UNREAD;
  if (file) return { language: file, why: 'file' };
  // Without the file: decided once per process (writeLanguage forgets it).
  if (withoutFile === undefined) {
    const records = dir === null ? false : installedBefore(dir);
    if (records === undefined) return UNREAD;
    withoutFile = records ? { language: 'ko', why: 'installed' } : { language: source.fallback(), why: 'os' };
  }
  return withoutFile;
}

/**
 * The language text is made in.
 * @returns {Language}
 */
export function language() {
  return forced || chosenLanguage().language;
}

/**
 * Runs `fn` (synchronous) with the text in `lang`: for output in both languages, such as
 * check-node.mjs's fatal error, which comes before any choice can be trusted.
 * @template T
 * @param {Language} lang
 * @param {() => T} fn
 * @returns {T}
 */
export function inLanguage(lang, fn) {
  const before = forced;
  forced = lang;
  try {
    return fn();
  } finally {
    forced = before;
  }
}

/**
 * The line install and the server show when the language came from the OS (docs/i18n.md "OS 언어로
 * 정해졌다는 알림"), in both languages: the OS language can be other than the user's (WSL's C.UTF-8, a
 * Korean user's English macOS), so the way to the other is said in the other.
 * @param {Language} lang the language the OS gave
 * @param {string} command `trustbutmask language`, or the npm form
 * @returns {string}
 */
export function languageNote(lang, command) {
  return `${inLanguage(lang, () => t('lang.fromOs'))} ${inLanguage(lang === 'ko' ? 'en' : 'ko', () => t('lang.useThis', command))}`;
}

/**
 * Writes the language file: through a new file renamed over it, so a reader never sees half of it and
 * its cached stamp changes with the inode. Makes the state folder the user's alone if it is not there,
 * like src/switch.ts makeStateDir. Throws when it cannot (no home, a folder it cannot write).
 * @param {Language} lang
 */
export function writeLanguage(lang) {
  if (!isLanguage(lang)) throw new Error(`not a language: ${lang}`);
  const dir = stateDirNow();
  if (!dir) throw new Error('no state folder to write the language to');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'language');
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${lang}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  fileSeen = undefined;
  withoutFile = undefined;
}

/**
 * The text of `key` in the current language, made from `args` when it is a function. A key that is
 * not in the table throws: test/i18n.test.ts checks that every t('…') in the code names one.
 * @param {string} key
 * @param {...any} args
 * @returns {string}
 */
export function t(key, ...args) {
  const v = TABLES[language()][key];
  if (v === undefined) throw new Error(`no text for ${key}`);
  return typeof v === 'function' ? v(...args) : v;
}
