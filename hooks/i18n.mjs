// @ts-check
// Screen text by key (docs/i18n.md "문구 표"): the hooks, the commands and the server ask t() for the
// text of a place instead of writing it there. Plain JS with only old syntax, like scripts/term.mjs:
// hooks cannot import .ts, and check-node.mjs loads its imports on any Node to say that Node is too old.
// The dashboard is to have its own table (docs/i18n.md "문구 표"): the page's scripts are not modules.
//
// Only Korean for now: the language is fixed until the English table is filled (docs/i18n.md 단계 4).

import ko from './text-ko.mjs';

/** @typedef {string | ((...args: any[]) => string)} Text */

/** @type {Record<string, Record<string, Text>>} */
const TABLES = { ko };

/** The language text is made in. */
export function language() {
  return 'ko';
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
