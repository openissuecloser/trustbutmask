// Config entries (dictionary, allow, domains): checking them, compiling user regexes, and the
// spelling variants a listed term or domain is also matched in.

import { domainToASCII, domainToUnicode } from 'node:url';
import { DEFANG_DOT } from './defang.ts';
import { ConfigError } from './error-text.ts';

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Config entry: a literal string, or { pattern, regex: true } for a regular expression. */
export type Pattern = string | { pattern: string; regex?: boolean };

export function isRegexEntry(e: Pattern): e is { pattern: string; regex: true } {
  return typeof e === 'object' && e !== null && e.regex === true;
}

export function literal(e: Pattern): string {
  return typeof e === 'string' ? e : e.pattern;
}

/** Reject malformed entries at startup: {"regex": "true"} silently matching as a literal would leak. */
export function checkEntries(entries: unknown, where: string): Pattern[] {
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) throw new ConfigError(`${where}에는 배열을 써야 합니다.`);
  for (const e of entries) {
    if (typeof e === 'string') continue;
    const ok =
      e !== null && typeof e === 'object' && !Array.isArray(e) && typeof e.pattern === 'string' &&
      (e.regex === undefined || typeof e.regex === 'boolean') &&
      Object.keys(e).every((k) => k === 'pattern' || k === 'regex');
    if (!ok) throw new ConfigError(`${where} 항목이 잘못됐습니다: ${JSON.stringify(e)}. 문자열이나 { "pattern": 문자열, "regex": true }여야 합니다.`);
  }
  return entries;
}

/** Compile a user regex (flags u + extra); case-insensitive parts use inline (?i:...). */
export function compileUserRegex(e: { pattern: string }, flags: string, where: string): RegExp {
  if (typeof e.pattern !== 'string' || e.pattern === '') throw new ConfigError(`${where} 정규식이 잘못됐습니다: ${JSON.stringify(e)}.`);
  try {
    return new RegExp(e.pattern, `u${flags}`);
  } catch (err) {
    throw new ConfigError(`${where} 정규식 ${JSON.stringify(e.pattern)}이(가) 잘못됐습니다: ${(err as Error).message}`);
  }
}

/**
 * (?=, (?!, (?<=, (?<! outside escapes (a "[(?=]" class counts too). Tested against the value
 * alone, a lookaround sees only the value's inside: (?!test)\w+ works, (?<=ID:)\d+ never does.
 */
export function hasLookaround(pattern: string): boolean {
  return /\(\?<?[=!]/.test(pattern.replace(/\\[\s\S]/g, ''));
}

/**
 * A lookbehind at the start or a lookahead closing at the end: it looks at text outside the
 * value, which a whole-value test never has, so it always fails (or, negated, does nothing).
 */
export function contextLookaround(pattern: string): boolean {
  const p = pattern.replace(/\\[\s\S]/g, '__'); // escapes neutralized, same length
  if (/^\(\?<[=!]/.test(p)) return true;
  // find the group that closes at the last character, skipping character classes
  const open: number[] = [];
  let cls = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (cls) cls = c !== ']';
    else if (c === '[') cls = true;
    else if (c === '(') open.push(i);
    else if (c === ')') {
      const start = open.pop();
      if (i === p.length - 1 && start !== undefined) return /^\(\?[=!]/.test(p.slice(start));
    }
  }
  return false;
}

/** A domains entry as written plus its other IDN form (한글.kr ↔ xn--…); throws if it is not a domain. */
export function domainForms(dn: string): string[] {
  // Checked as written first: domainToASCII drops whatever follows a "/" (acme.net/x → acme.net).
  const ascii = /^[\p{L}\p{M}\p{N}.-]+$/u.test(dn) ? domainToASCII(dn) : '';
  // Not longer than DNS allows, as written too (marks IDNA drops): one far longer failed every request.
  if (ascii.length > 253 || dn.length > 253 || !/^(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i.test(ascii)) throw new ConfigError(`domains 항목이 도메인 모양이 아닙니다: ${dn.length > 253 ? `${dn.slice(0, 20)}…(${dn.length}자)` : dn}.`);
  // Both Unicode forms too, like dictionary terms: macOS file names are often decomposed (NFD).
  return [...new Set([dn, ascii, domainToUnicode(ascii)].flatMap((f) => [f.normalize('NFC'), f.normalize('NFD')]))];
}

/**
 * Whole-value match. The pattern is compiled alone first: wrapped unchecked, an unbalanced
 * "x)|(.*" would become the valid ^(?:x)|(.*)$ and match everything.
 */
export function compileWholeRegex(e: { pattern: string }, where: string): RegExp {
  compileUserRegex(e, '', where);
  return compileUserRegex({ pattern: `^(?:${e.pattern})$` }, '', where);
}

/**
 * Extra rules for literal dictionary terms of two or more words (each of two letters or more),
 * as code writes them: zentrox_labs, zentrox-labs, Zentrox.Labs, Zentrox+Labs (a space in a URL
 * query or form body), extra spaces (one to three of space, tab, NBSP, _ . - + between the words,
 * not a line break), and glued: ZentroxLabs, zentroxlabs.
 * The words stay the words. A glued form is a word of its own, so it must stand alone: camel case
 * at case changes (myZentroxLabsClient), lower or upper case between non-letters (zentroxlabs_api),
 * so New York does not match inside newyorker. Matched after the exact forms; each spelling is its
 * own value (and label), restored as written. Also used by the dashboard to credit an entry.
 */
export function termVariants(dictionary: Pattern[]): RegExp[] {
  const words = [
    ...new Map(
      dictionary
        .filter((e) => !isRegexEntry(e))
        .map((e) => literal(e).trim().split(/[\s_.\-]+/u).filter(Boolean))
        .filter((w) => w.length >= 2 && w.every((x) => x.length >= 2))
        .flatMap((w) => [w.map((x) => x.normalize('NFC')), w.map((x) => x.normalize('NFD'))])
        .map((w) => [w.join('\u0000'), w] as const),
    ).values(),
  ];
  if (!words.length) return [];
  const sep = String.raw`[ \t\u00a0_.\-+]{1,3}`;
  const apart = words.map((w) => w.map(escapeRe).join(sep)).sort((a, b) => b.length - a.length);
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
  // One case (stands alone) or camel case (stands alone at case changes). A spelling that is both
  // (one term's camel case is another's one case, as Greek final sigma can make it) keeps the
  // camel-case boundary, which matches wherever the other does and more.
  const glued = new Map<string, boolean>();
  for (const w of words) {
    const flat = [w.join('').toLowerCase(), w.join('').toUpperCase()];
    for (const f of flat) if (!glued.has(f)) glued.set(f, true);
    for (const c of new Set([w.map(cap).join(''), w.join('')])) if (!flat.includes(c)) glued.set(c, false);
  }
  // Longest first, so a longer term wins over one it starts with (acmecorp'sPortal over acmecorp).
  // The boundary checks go around each run of one kind once, not around every form: a lookbehind
  // and a lookahead per form made V8 compile for seconds (1000 terms: 3 s on two-byte text) and,
  // on Apple Silicon, abort the process (Check failed: is_int26) at 1500 to 2000 terms. Two forms of
  // one length never both match at one place (they differ), so their order within a length is free
  // and a length's forms are grouped by kind: about two runs per length.
  const forms = [...glued].sort(([a, af], [b, bf]) => b.length - a.length || Number(bf) - Number(af));
  const runs: string[] = [];
  for (let i = 0; i < forms.length; ) {
    const flat = forms[i][1];
    let j = i;
    while (j < forms.length && forms[j][1] === flat) j++;
    const alt = forms.slice(i, j).map(([f]) => escapeRe(f)).join('|');
    runs.push(flat ? String.raw`(?<![\p{L}\p{N}])(?:${alt})(?![\p{L}\p{N}])` : String.raw`(?<![\p{Lu}\p{N}])(?:${alt})(?![\p{Ll}\p{N}])`);
    i = j;
  }
  return [new RegExp(apart.join('|'), 'giu'), new RegExp(runs.join('|'), 'gu')];
}

/**
 * Listed domains with other dots, as people and code write them: defanged in reports and mail
 * (testdomain[.]com, (dot), {dot}, <dot>, " dot "), dots IDNA also takes (。 ｡ ．), and _ or - in
 * file and resource names (STAR_testdomain_com.crt, testdomain-com-tls). Each dot on its own, so
 * testdomain[.]co.kr matches too; the labels stay the labels, any case. Unlike the exact form,
 * matched first, nothing may follow the last label as a letter or digit (testdomain_comments is
 * not testdomain_com) on first sight; once remembered, the vault masks it as a substring anyway.
 * After an ASCII last label only ASCII counts, so a Korean particle (testdomain[.]com에) does not
 * hide it. Each spelling is its own value (and label), restored as written. Also used by the
 * dashboard to credit an entry.
 */
export function domainVariants(domains: string[]): RegExp | undefined {
  const forms = [...new Set(domains.flatMap(domainForms))];
  if (!forms.length) return undefined;
  const sep = String.raw`(?:${DEFANG_DOT}|[_\-])`;
  const end = (f: string) => (/[a-z0-9]$/i.test(f) ? '(?![a-z0-9])' : String.raw`(?![\p{L}\p{M}\p{N}])`);
  const alt = forms.map((f) => f.split('.').map(escapeRe).join(sep) + end(f)).sort((a, b) => b.length - a.length);
  return new RegExp(alt.join('|'), 'giu');
}

// One host label and the dot after it, read back from a place: a letter or digit first (a DNS
// label never starts with -), up to 63 characters, the whole label (nothing of a name glued on
// before it). Not across _ (_dmarc.corp.example stays as it was: restored into a network command,
// a host holding _ is not one restore takes).
const LABEL_BEFORE = new RegExp(String.raw`(?<=(?<![\p{L}\p{M}\p{N}_-])(?<label>[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}-]{0,62})(?<sep>${DEFANG_DOT}))`, 'iuy');
const DOTS = new RegExp(DEFANG_DOT, 'giu');

/**
 * The subdomain labels written before a listed domain found at text[start, end), as one host with
 * it (agerhhesujtfgjyt.corp.example), or none. A rare label left beside the domain's label finds
 * the domain again in certificate logs, which list every host with a certificate. Read back across
 * dots and their other spellings ([.], (dot)), not across _ or -: a match spelled with those
 * (CORP_EXAMPLE_TOKEN) is a code name, and what stands before it a word of its own. No longer
 * than DNS allows in all (253). Code walking back, label by label: the domain is found by its
 * fixed letters, as before (a leading run in the regex would be tried at every place).
 */
export function subhost(text: string, start: number, end: number, forms: RegExp): string[] {
  if (!forms.test(text.slice(start, end).replace(DOTS, '.'))) return [];
  let at = start;
  for (;;) {
    LABEL_BEFORE.lastIndex = at;
    const g = LABEL_BEFORE.exec(text)?.groups;
    if (!g) break;
    const from = at - g.sep.length - g.label.length;
    if (end - from > 253) break;
    at = from;
  }
  return at < start ? [text.slice(at, end)] : [];
}

/**
 * The forms subhost() takes a match in: each written form whole, in any case as the domain rules
 * fold it ('iu': a final sigma, ſ for s), which toLowerCase does not (ΕΤΑΙΡΕΙΣ.EXAMPLE).
 */
export const subhostForms = (domains: string[]): RegExp => new RegExp(`^(?:${[...new Set(domains.flatMap(domainForms))].map(escapeRe).join('|')})$`, 'iu');
