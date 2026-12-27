// UK rules: National Insurance numbers (NINO), NHS numbers, VAT registration numbers, mobile numbers
// written without +44 (with it they are the international PHONE rule in detect.ts) and bank account
// numbers next to a sort code, driving licence numbers (Great Britain) and Unique Taxpayer References.
// A UK passport number (9 digits) is us.ts's passport rule, next to a passport word: HM Passport
// Office, "Basic Passport Checks" (2025), gives 9 digits for every design; the letters and digits on
// the film below the photo (2010 and 2015 designs) are a laminate serial, not the passport number.
// detect.ts spreads the array at its place in RULES.
//
// Sources for the checks (CONTRIBUTING: the issuer's text, not another library's):
// - NINO: HMRC National Insurance Manual NIM39110: two prefix letters, six digits and a suffix A, B,
//   C or D; D, F, I, Q, U and V not used as either prefix letter, O not as the second; prefixes BG,
//   GB, KN, NK, NT, TN and ZZ not used; administrative prefixes OO, FY, NC, PZ and PY not valid
//   NINOs. Its example (QQ 12 34 56 A) has Q, so is not taken.
// - NHS number: NHS Data Dictionary, "NHS NUMBER" (May 2024 release): 10 digits, the tenth a modulus
//   11 check digit (weights 10 to 2; 11 gives 0, 10 is never issued). Scotland's CHI and Northern
//   Ireland's H&C numbers use the same 10 digits and check: the same rule finds them, next to an NHS
//   word only (CHI alone is the Greek letter as often). The 3-3-4 spacing is how forms print it.
// - VAT: HMRC publishes no check for the number (VAT guides and developer write-ups: weights 8 to 2
//   on the first 7 digits plus the last two a multiple of 97, or with 55 added for numbers issued
//   since about 2010; a 12-digit branch number checks its first 9). A weak source, as the GSTIN's
//   in india.ts. GB before it, or XI for a Northern Ireland trader (GOV.UK, "Selling or moving goods
//   between Northern Ireland and the EU": XI before the usual number); with neither, next to a VAT
//   word only. The government department and health
//   authority forms (GBGD, GBHA and three digits) name public bodies: not looked for.
// - Mobile: Ofcom, National Telephone Numbering Plan: 071-075 and 077-079 are mobile (076 pagers,
//   070 personal numbers, not taken). 07700 900000 to 900999 are reserved for TV and radio drama
//   (Ofcom, "Telephone numbers for use in TV and radio drama programmes"): examples, not taken, as
//   us.ts leaves the 555-01 numbers.
// - Bank account: Pay.UK's modulus checking specification (Vocalink, "Validating Account Numbers",
//   v9.10, 5 September 2026): a 6-digit sort code and an 8-digit account number. Its weight tables
//   are not used (published as data files, changed several times a year): 8 digits on the line of a
//   sort code (written 12-34-56) or next to a sort code word. The sort code names a bank branch,
//   published in the industry's directory: not masked, used only as a hint, as an ABA routing
//   number is in us.ts and an IFSC in india.ts.
// - Driving licence: DVLA leaflet INS57P, "Information on driving licences" (7/25), field 5: the
//   first 5 letters of the surname (padded with 9: MAN99), the date of birth as decade digit, month
//   (5 added to its first digit for a woman), day and year digit, the first 2 initials (9 for a
//   missing second), and computer check characters (its example: MORGA657054SM9IJ). The two-digit
//   issue number after it is not part of the driver number. No check to compute; the date is checked.
//   Northern Ireland's DVA numbers (8 digits) are not looked for.
// - UTR: HMRC's design system, "Unique Taxpayer Reference": 10 digits (or 13), with or without
//   spaces, a k before or after allowed. HMRC publishes no check digit (third-party validators use a
//   modulus 11 on the first digit, not used): next to a UTR word only. The 13-digit form is not
//   looked for (no published shape).

import type { Rule } from './detect.ts';
import { afterDecimalPoint, ci, inHexRun, nearKeyword, word } from './rule-util.ts';

// Prefixes HMRC does not use, or uses for administrative numbers that are no NINO.
const NINO_NOT_PREFIX = new Set(['BG', 'GB', 'KN', 'NK', 'NT', 'TN', 'ZZ', 'NC', 'PY', 'PZ']);
// An Open Library author key with six digits (OL123456A: Wikipedia's {{OL author}} links, English
// corpus), bare: the spaced form is still a NINO.
const OPEN_LIBRARY = /^OL\d{6}A$/;

/** An NHS number's modulus 11 check digit (separators dropped). */
export function nhsCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  if (d.length !== 10) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * (10 - i);
  const check = 11 - (sum % 11);
  return check !== 10 && (check === 11 ? 0 : check) === Number(d[9]);
}

/** A UK VAT number's mod-97 check (or its 9755 form) over its first nine digits. */
export function vatCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  if (d.length !== 9 && d.length !== 12) return false;
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(d[i]) * (8 - i);
  sum += Number(d.slice(7, 9));
  return sum % 97 === 0 || (sum + 55) % 97 === 0;
}

// NHS words: NHS (NHS number, NHS No., nhsNumber, nhs_no) as a word or identifier part.
const NHS_KEY = new RegExp(String.raw`(?:${word('nhs')})\w*`, 'g');
// VAT words: VAT (VAT No, VAT reg, vatNumber, vat_number).
const VAT_KEY = new RegExp(String.raw`(?:${word('vat')})\w*`, 'g');
// Phone words: as india.ts's (mob and call as words of their own).
const UK_PHONE_WORDS = ['phone', 'telephone', 'tel', 'mobile', 'cell', 'cellphone', 'contact', 'contacted', 'sms', 'whatsapp'];
const UK_PHONE_KEY = new RegExp(
  String.raw`(?:${UK_PHONE_WORDS.map(word).join('|')}|WhatsApp)s?(?![a-z])\w*|(?<![\w.$])(?:${ci('mob')}|${ci('call')})(?![\w(])`,
  'g',
);
// Sort code words: sort code, sortcode, sort_code, sortCode.
const SORT_KEY = new RegExp(String.raw`(?:${word('sort')})[ _-]?${ci('code')}\w*`, 'g');
// Not inside a longer token (a DOI's mbc.E09-12-0995, Wikipedia citations in the English corpus).
const SORT_CODE = /(?<![\w-])\d{2}-\d{2}-\d{2}(?![\w-])/g;
/**
 * A sort code (12-34-56) on the match's line, within 40 characters of it. The slice reaches one
 * character further each side, so a longer token cut at 40 (2026-12-25 as 26-12-25) still shows
 * what it is glued to; a code found in that extra character is past 40 and does not count.
 */
function nearSortCode(m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  const from = Math.max(0, m.index - 41);
  const window = m.input.slice(from, end + 41);
  const lo = window.lastIndexOf('\n', m.index - from) + 1;
  const hi = window.indexOf('\n', end - from);
  for (const s of window.slice(lo, hi < 0 ? undefined : hi).matchAll(SORT_CODE)) {
    const at = from + lo + s.index;
    if (at >= m.index - 40 && at + s[0].length <= end + 40) return true;
  }
  return false;
}

// UTR words: UTR (UTR, utr_number, saUtr) or (unique) taxpayer reference, as HMRC names it.
const UTR_KEY = new RegExp(String.raw`(?:${word('utr')})\w*|(?:${ci('unique')}[ _-]?)?${ci('taxpayer')}[ _-]?${ci('reference')}`, 'g');

/** A DVLA driver number's date of birth: month 01-12 (51-62 for a woman), day 01-31. */
function dvlaDate(v: string): boolean {
  const month = Number(v.slice(6, 8)) % 50;
  const day = Number(v.slice(8, 10));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

const bare = (v: string, m: RegExpExecArray) => /^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m));
/** Ofcom's drama range, 07700 900000 to 900999 (with 0044 or not). */
const drama = (v: string) => /7700900\d{3}$/.test(v.replace(/\D/g, ''));

// Each rule that will not start after a letter still starts right after a JSON escape (\n, \r, \t:
// a line or a TSV cell inside a JSON string), as the US and Indian rules do.
export const UK_RULES: Rule[] = [
  // NINO: by shape, in capitals, bare or 2-2-2 with single spaces (as HMRC writes it), with no word.
  // Not part of a longer token or hyphenated run.
  {
    kind: 'NINO',
    basis: 'shape',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]( ?)\d{2}\1\d{2}\1\d{2}\1[A-D](?![\w-])/g,
    check: (v) => !NINO_NOT_PREFIX.has(v.slice(0, 2)) && !OPEN_LIBRARY.test(v),
  },
  // NHS number: 10 digits, bare or 3-3-4 with one space or hyphen throughout, by its check digit next
  // to an NHS word (a random 10 digits pass one time in eleven; 3-3-4 is a phone number's shape).
  // Before the US rules: a hyphenated 3-3-4 they would take as a phone number is an NHS number here.
  {
    kind: 'NHS',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{3}([ -]?)\d{3}\1\d{4}(?![\w-]|[ .-]\d)/g,
    check: (v, m) => nhsCheck(v) && !bare(v, m) && nearKeyword(NHS_KEY, m),
    gate: /nhs/i,
    keyed: true,
  },
  // VAT with GB or XI before it: 9 digits (3-4-2 or 3-3-3 with single spaces, or bare) or a
  // 12-digit branch number, by the check, with no word. 3-3-3: five of the 39 published numbers in
  // python-stdnum's tests are so grouped.
  {
    kind: 'VAT',
    basis: 'checksum',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))(?:GB|XI) ?(?:\d{3}( ?)\d{4}\1\d{2}(?:\1\d{3})?|\d{3} \d{3} \d{3})(?![\w-]|[ .]\d)/g,
    check: (v) => vatCheck(v.slice(2)),
    gate: /GB|XI/,
  },
  // Without it: next to a VAT word (not the digits of a prefixed one the rule above left).
  {
    kind: 'VAT',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .]|(?:GB|XI) )|(?<=\\[nrt]))(?:\d{3}( ?)\d{4}\1\d{2}|\d{3} \d{3} \d{3})(?![\w-]|[ .]\d)/g,
    check: (v, m) => vatCheck(v) && !bare(v, m) && nearKeyword(VAT_KEY, m),
    gate: /vat/i,
    keyed: true,
  },
  // Mobile: 07 then 1-5 or 7-9 and 8 digits (0044 before the 7 instead of 0), 5-6, 5-3-3 or 4-3-4
  // with one space or hyphen each: no word (a row of numbers is rarely grouped so). Not the drama
  // range. Not before a file extension, as us.ts.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?:(?<![\w+/-]|\d[ .-])|(?<=\\[nrt]))(?:0|0044[ -]?)7[1-57-9](?:\d{2}[ -]\d{6}|\d{2}[ -]\d{3}[ -]\d{3}|\d[ -]\d{3}[ -]\d{4})(?![\w-]|[ .-]\d|\)?\.[A-Za-z])/g,
    check: (v) => !drama(v),
  },
  // Bare (11 digits from 07, or 0044 and 10): an ID or a count has the shape, so next to a phone word.
  {
    kind: 'PHONE',
    basis: 'keyword',
    re: /(?:(?<![\w+/-]|\d[ .-])|(?<=\\[nrt]))(?:0|0044)7[1-57-9]\d{8}(?![\w-]|[ .-]\d|\)?\.[A-Za-z])/g,
    check: (v, m) => !drama(v) && !bare(v, m) && nearKeyword(UK_PHONE_KEY, m),
    gate: /phone|tel|mobile|mob|cell|contact|call|sms|whatsapp/i,
    keyed: true,
  },
  // Bank account: 8 digits on the line of a sort code or next to a sort code word (next to account
  // number it is us.ts's too, the same kind), also right after the sort code and a space. Not zeros
  // only, not after $ or /, not part of a longer run or a decimal. Not taken (no real case, a rule
  // not widened): an account spaced right after a sort code written without its hyphens, or on
  // another line.
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?:(?<![\w$/-]|\d[ .])|(?<=\\[nrt])|(?<=(?<![\d-])\d\d-\d\d-\d\d ))\d{8}(?![\w-]|[ .]\d)/g,
    check: (v, m) => /[1-9]/.test(v) && !afterDecimalPoint(m) && !inHexRun(m) && (nearSortCode(m) || nearKeyword(SORT_KEY, m)),
    gate: /\d\d-\d\d-\d\d|[Ss]ort|SORT/,
    keyed: true,
  },
  // Driving licence (DVLA, Great Britain): 16 characters in capitals, by shape with no word. Not
  // part of a longer token; the issue number after a space is left.
  {
    kind: 'DRIVER_LICENSE',
    basis: 'shape',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))(?:[A-Z]{5}|[A-Z]{4}9|[A-Z]{3}99|[A-Z]{2}999|[A-Z]9{4})\d[0156]\d[0-3]\d{2}[A-Z][A-Z9][A-Z0-9]{3}(?![\w-])/g,
    check: (v) => dvlaDate(v),
  },
  // UTR: 10 digits, bare or 5-5 with one space, a k before or after as HMRC's forms take it, next to
  // a UTR word (any 10 digits have the shape; India's bank UTR is 12 or more characters). The k is
  // in the match (its bounds and the word's distance count from it) but not the value: the digits are
  // what is remembered, so the bare number is masked after (not when a name-value pair finds it:
  // table.ts keyedValue takes the whole match, the k with it).
  // Left as they are (no source): a word starting utr counts as a UTR word (Utrecht: taken); camelCase
  // taxPayerReference and 5-5 with a hyphen are missed.
  {
    kind: 'UTR',
    basis: 'keyword',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))(?:[Kk]\d{5} ?\d{5}|\d{5} ?\d{5}[Kk]?)(?![\w-]|[ .-]\d)/g,
    value: (m) => m[0].replace(/[Kk]/, ''),
    check: (v, m) => !bare(v, m) && nearKeyword(UTR_KEY, m),
    gate: /utr|taxpayer/i,
    keyed: true,
  },
];
