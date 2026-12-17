// @ts-check
// Screen text by key (docs/i18n.md "문구 표"): the hooks, the commands and the server ask t() for the
// text of a place instead of writing it there. Plain JS with only old syntax, like scripts/term.mjs:
// hooks cannot import .ts, and check-node.mjs loads its imports on any Node to say that Node is too old.
// The dashboard page has its own tables (src/dashboard/text-*.js): the page's scripts are not modules.
//
// The language (docs/i18n.md "언어 설정"): the state folder's language file, else Korean when that
// folder has install records (installed before there was a choice), else the OS language. Nothing writes
// the file yet and the OS language is not read yet (docs/i18n.md 단계 4·6): it is Korean unless a test
// sets TRUSTBUTMASK_TEST_LANGUAGE.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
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

/** The fallback for now: a test's choice, else Korean (docs/i18n.md 단계 4; 단계 6 reads the OS here). */
const testOrKorean = () => {
  const v = process.env.TRUSTBUTMASK_TEST_LANGUAGE;
  return isLanguage(v) ? v : 'ko';
};

/** @type {LanguageSource} */
let source = { fallback: testOrKorean }; // no stateDir: the default one under the home (stateDirNow)

/**
 * The state folder to read: the default one under the home, worked out on each ask and not at import,
 * so importing this module never throws (homedir() can, with no HOME and no passwd entry). Undefined: no
 * home to find it in, so it cannot tell.
 * @returns {string | null | undefined}
 */
function stateDirNow() {
  if (source.stateDir !== undefined) return source.stateDir;
  try {
    return join(homedir(), '.local', 'state', 'trustbutmask');
  } catch {
    return undefined;
  }
}

/** What the file said at the time it was last read (its stamp), and what the folder said without it. */
/** @type {{ stamp: string, value: Language | undefined } | undefined} */
let fileSeen;
/** @type {Language | undefined} */
let withoutFile;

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
 * The language text is made in. A state folder or language file that cannot be read this time (or no
 * home to find the folder in) gives Korean, the language of every user from before the choice, and is not remembered (the next text asks again).
 * @returns {Language}
 */
export function language() {
  const dir = stateDirNow();
  if (dir === undefined) return 'ko';
  const file = dir === null ? undefined : fromFile(dir);
  if (file === 'unread') return 'ko';
  if (file) return file;
  // Without the file: decided once per process (an install that adds records also writes the file).
  if (withoutFile === undefined) {
    const records = dir === null ? false : installedBefore(dir);
    if (records === undefined) return 'ko';
    withoutFile = records ? 'ko' : source.fallback();
  }
  return withoutFile;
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
