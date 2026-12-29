// Canadian rules: Social Insurance Numbers (SIN), Business Numbers (BN, with or without a program
// account), provincial health card numbers (HCN: Ontario, British Columbia, Quebec), passport
// numbers and bank account numbers next to a transit or institution number. Phone numbers are the
// NANP rules in us.ts. detect.ts spreads CA_RULES before the US rules.
//
// Sources for the checks (CONTRIBUTING: the issuer's text, not another library's):
// - SIN: 9 digits (ESDC, "Social Insurance Number": "a 9-digit number"). The check digit is the
//   CRA's: T4028 (Computer Specifications for Data Filed on Magnetic Media, Rev. 03) gives "the
//   formula we use to validate this number", the Luhn steps (every second digit doubled, digits
//   cross-added) with 999 999 998 as its example; the CRA's rejected-record guides today name it
//   "the Modulus 10 (Mod 10) check digit formula". A SIN starting with 9 is a temporary resident's
//   (ESDC, "Social Insurance Number that begins with a '9'"): taken. None starts with 0 or 8 (ESDC,
//   Canada Education Savings Grant bulletin 2008-282, appendix C: "SIN cannot begin with "0" or
//   "8""): not taken. A random 9 digits pass the check one time in ten and 3-3-3 is no rare shape,
//   so next to a SIN word only, as the TFN in au.ts.
// - BN: the CRA's 9-digit Business Number; a program account adds two letters and 4 digits (GST/HST
//   Memorandum 2-1, "Required registration": RT for GST/HST, RC, RP, written as the 9 digits, RT and 0001). T4028 notes
//   that the SIN formula validates "the first nine digits of the Business Number (BN)". Only the 9
//   digits are masked: remembered, they are masked again wherever they stand, with or without the
//   program account after them. With the program account (R and a capital, 4 digits) the shape and
//   the check are enough; the 9 digits alone (common) next to a BN word only. A sole proprietor's BN
//   names the person: masked, as the EIN in us.ts and the ABN in au.ts.
// - HCN, Ontario: Ministry of Health, "Interface to Health Care Systems Technical Specifications"
//   (2023), 4.14: a 10-digit health number with a Mod 10 check digit (Luhn: the 1st, 3rd, 5th, 7th
//   and 9th digits doubled; its example 9876543217). The card prints 4-3-3 and a version code of
//   one or two letters after it, not part of the number (left unmasked).
// - HCN, British Columbia: Ministry of Health, Professional and Software Conformance Standards,
//   volume 4B, 3.0 "PHN Check Digit Number Validation Routine", and Teleplan's "MOD-11 Check Digit
//   Routine - PHN": 10 digits, the first always 9; digits 2 to 9 weighted 2, 4, 8, 5, 10, 9, 7, 3,
//   each product taken mod 11, the sum mod 11 taken from 11 is the 10th digit (10 or 11: invalid).
// - HCN, Quebec: RAMQ, "Guide des transactions Autres assureurs" (2026): the health insurance number
//   is "4 lettres suivies de 8 chiffres"; the Ministry of Health's X marker leaflet: the letters come
//   from the names, the first six digits are the birth year, month (plus 50 for a woman) and day. No
//   check digit is published; the date must be one.
//   The three provinces' numbers share one kind (one Canadian system, provincially run), next to a
//   health card word only: 10 digits are common, a check digit passes one time in ten or eleven.
//   Alberta's 9-digit number and the other provinces' are not looked for (no issuer text for their
//   check found).
// - Passport: IRCC Help Centre ("Where is my status in Canada document number?"): since 10 May 2023
//   a passport number "begins with a letter, the next 6 characters are numbers, ends in 2 letters".
//   Books before it (valid to 2033) carry 2 letters and 6 digits: no issuer text found (Microsoft
//   Purview's definition and passport guides only), a weak source as the US 9-digit book in us.ts.
//   Next to a passport word only (no check digit).
// - Bank account: Payments Canada Standard 006: the cheque's transit field holds a 5-digit branch
//   transit number and a 3-digit institution number (12345-003); Standard 005 gives the account
//   number field 12 characters. The transit and institution numbers name a branch, published: not
//   masked, used only as a hint, as a sort code is in uk.ts. 7 to 12 digits (banks' guides; no
//   lower bound from Payments Canada) next to a transit or institution word, or right after a
//   transit and institution number (12345-003 1234567, 12345-003-1234567).
//   Not a US routing number (9 digits, ABA check) next to routing, ABA or RTN unless right after a
//   transit and institution number: us.ts's routing words, the same public number.
// Not looked for: Alberta and other provinces' health numbers, driver's licences (one format per
// province), IRCC client numbers (no check digit, client ID is a word in code), CRA individual tax
// numbers (09 and 9 digits), Quebec sales tax numbers, postal codes (an address part), corporation
// numbers (public registers).

import type { Rule } from './detect.ts';
import { PASSPORT_EN_KEY } from './korea.ts';
import { afterDecimalPoint, ci, inHexRun, nearKeyword, word } from './rule-util.ts';
import { ssnExample, usRouting } from './us.ts';

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

/** A SIN's check (9 digits, separators dropped): Luhn, not starting with 0 or 8. */
export function sinCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  return d.length === 9 && d[0] !== '0' && d[0] !== '8' && luhn(d);
}

/** A BN's check (the 9 digits): Luhn, not zeros only. */
export function bnCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  return d.length === 9 && /[1-9]/.test(d) && luhn(d);
}

/** A British Columbia PHN's check (10 digits from 9, separators dropped). */
export function bcPhnCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  if (d.length !== 10 || d[0] !== '9') return false;
  const w = [2, 4, 8, 5, 10, 9, 7, 3];
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += (Number(d[i + 1]) * w[i]) % 11;
  const c = 11 - (sum % 11);
  return c < 10 && c === Number(d[9]);
}

/** An Ontario health number's check (10 digits, separators dropped): Luhn, not zeros only. */
export function ontarioCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  return d.length === 10 && /[1-9]/.test(d) && luhn(d);
}

/** Days in each month; February 29 always (the two-digit year leaves the century open). */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** A Quebec health insurance number's date: month 01-12 or 51-62 and a day that month has, as the
 *  canpii, csvpath and nam-redactor checks (separators dropped). */
export function ramqDate(v: string): boolean {
  const d = v.replace(/[^0-9]/g, '');
  if (d.length !== 8) return false;
  const raw = Number(d.slice(2, 4));
  const month = raw > 50 ? raw - 50 : raw;
  const day = Number(d.slice(4, 6));
  return month >= 1 && month <= 12 && day >= 1 && day <= MONTH_DAYS[month - 1];
}

// SIN words: SIN in capitals (sin is also the sine function in code); lower case as a key only (sin:,
// sin=, sin_no, sinNumber), as EIN in us.ts. Social insurance (number, no).
const SIN_KEY = new RegExp(
  String.raw`(?<![A-Za-z0-9])SINs?(?![A-Za-z])\w*|(?<![A-Za-z0-9])sin(?=["']?[ \t]*[:=]|[_-]?(?:no|num|number)\b|(?:No|Num|Number)\b)\w*` +
    String.raw`|(?:${word('social')})[ _-]?${ci('insurance')}\w*`,
  'g',
);
// BN words: BN in capitals (BN, BN9, BN15), business number (businessNumber, business_no), GST and HST
// in capitals (GST/HST, GST number, HST registration).
const BN_KEY = new RegExp(
  String.raw`(?<![A-Za-z0-9])BN(?![A-Za-z])\w*|(?:${word('business')})[ _-]?(?:${ci('number')}|${ci('no')}(?![a-z]))\w*|(?<![A-Za-z0-9])(?:GST|HST)(?![A-Za-z])\w*`,
  'g',
);
// Health card words: OHIP, PHN, HCN and RAMQ in capitals as words of their own (phn is also short for
// phone), health card (number), health number, health insurance (number), personal health number,
// care card (British Columbia's old card).
const HCN_KEY = new RegExp(
  String.raw`(?<![A-Za-z0-9])(?:OHIP|PHN|HCN|RAMQ)(?![A-Za-z])\w*` +
    String.raw`|(?:${word('health')})[ _-]?(?:${ci('card')}|${ci('number')}|${ci('insurance')})\w*|(?:${word('care')})[ _-]?${ci('card')}\w*`,
  'g',
);
// Bank words: transit (number, no), institution number / no / code / #, as Canadian banks write the
// two numbers before an account. Transit as a word of its own or with a number word after it
// (transitNumber, TRANSIT_NO), not the head of a longer word (TRANSITION, TransitGateway in code in
// CredData), nor in a URL path (after - or /: an article's .../best-public-transit/Content?oid=
// and 7 digits in the English corpus). Before / it still is (Transit/Branch No.).
const CA_BANK_KEY = new RegExp(
  String.raw`(?<![-/])(?:${word('transit')})(?=(?:[ _-]?(?:${ci('number')}|${ci('num')}|${ci('no')}|#))?(?![A-Za-z]))\w*|(?:${word('institution')})[ _-]?(?:${ci('number')}|${ci('no')}(?![a-z])|${ci('code')}|#)\w*`,
  'g',
);

// Issuers' examples, printed where the format is explained: the CRA's SIN (T4028), Ontario's health
// number (4.14) and British Columbia's PHNs (volume 4B, Teleplan).
const EXAMPLES = new Set(['999999998', '9876543217', '9698658215', '9012372173']);
const example = (v: string) => EXAMPLES.has(v.replace(/\D/g, ''));

const bare = (v: string, m: RegExpExecArray) => /^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m));

// Each rule that will not start after a letter still starts right after a JSON escape (\n, \r, \t:
// a line or a TSV cell inside a JSON string), as the UK, US, Indian and Australian rules do.
export const CA_RULES: Rule[] = [
  // SIN: 9 digits, bare or 3-3-3 with one space or hyphen throughout, by its check next to a SIN word.
  {
    kind: 'SIN',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{3}([ -]?)\d{3}\1\d{3}(?![\w-]|[ .-]\d)/g,
    check: (v, m) => sinCheck(v) && !example(v) && !bare(v, m) && nearKeyword(SIN_KEY, m),
    gate: /sin|social[ _-]?insurance/i,
    keyed: true,
  },
  // BN with its program account: 9 digits, R and a capital, 4 digits (one space or none between
  // the parts), by the check of the 9 digits, which alone are the value. No word.
  {
    kind: 'BN',
    basis: 'checksum',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{9}(?= ?R[A-Z] ?\d{4}(?![\w-]|[ .-]\d))/g,
    check: (v) => bnCheck(v),
  },
  // BN alone: 9 bare digits by the check next to a BN word.
  {
    kind: 'BN',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{9}(?![\w-]|[ .-]\d)/g,
    check: (v, m) => bnCheck(v) && !bare(v, m) && nearKeyword(BN_KEY, m),
    gate: /bn|business[ _-]?n|gst|hst/i,
    keyed: true,
  },
  // Ontario or British Columbia health number: 10 digits, bare or 4-3-3 with one space or hyphen
  // throughout, by either check next to a health card word. Ontario's version code may follow,
  // glued or after a space or hyphen: left out of the value.
  {
    kind: 'HCN',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{4}([ -]?)\d{3}\1\d{3}(?:(?=[ -]?[A-Z]{1,2}(?![\w-]))|(?![\w-]|[ .-]\d))/g,
    check: (v, m) => (ontarioCheck(v) || bcPhnCheck(v)) && !example(v) && !bare(v, m) && nearKeyword(HCN_KEY, m),
    gate: /ohip|phn|hcn|ramq|health|care[ _-]?card/i,
    keyed: true,
  },
  // Quebec health insurance number: 4 capitals and 8 digits, bare or 4-4-4 with single spaces, with
  // a birth date in the digits, next to a health card word.
  {
    kind: 'HCN',
    basis: 'keyword',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))[A-Z]{4}( ?)\d{4}\1\d{4}(?![\w-])/g,
    check: (v, m) => ramqDate(v) && nearKeyword(HCN_KEY, m),
    gate: /ohip|phn|hcn|ramq|health|care[ _-]?card/i,
    keyed: true,
  },
  // Passport: a letter, 6 digits and 2 letters (since 2023) or 2 letters and 6 digits (before), next
  // to passport (korea.ts PASSPORT_EN_KEY). Either case, as the US and Indian rules. Not the letter of
  // a JSON escape (\n…), not zeros only.
  {
    kind: 'PASSPORT',
    basis: 'keyword',
    re: /(?:(?<![\w\\-]|\d[ .])|(?<=\\[nrt]))(?:[A-Za-z]\d{6}[A-Za-z]{2}|[A-Za-z]{2}\d{6})(?![\w-]|[ .]\d)/g,
    check: (v, m) => /[1-9]/.test(v) && nearKeyword(PASSPORT_EN_KEY, m),
    gate: /passport/i,
    keyed: true,
  },
  // Bank account: 7 to 12 digits next to a transit or institution word, also right after a transit
  // and institution number (12345-003) and a space or hyphen. Not zeros only nor a printed SSN example
  // (us.ts ssnExample: remembered, it would be masked inside later IDs), not after $ or /, not part of
  // a longer run or a decimal. Away from a transit and institution number, not a US routing
  // number next to routing, ABA or RTN (routing transit number: us.ts leaves it, a bank's public
  // number); an account of 9 digits there that passes the ABA check (about 1 in 26) is missed.
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?:(?<![\w$/-]|\d[ .])|(?<=\\[nrt])|(?<=(?<![\d-])\d{5}-\d{3}[ -]))\d{7,12}(?![\w-]|[ .]\d)/g,
    check: (v, m) =>
      /[1-9]/.test(v) &&
      !ssnExample(v) &&
      !afterDecimalPoint(m) &&
      !inHexRun(m) &&
      (afterTransit(m) || (nearKeyword(CA_BANK_KEY, m) && !usRouting(v, m))),
    gate: /\d{5}-\d{3}[ -]\d|transit|institution/i,
    keyed: true,
  },
];

/** Right after a transit and institution number (12345-003 and a space or hyphen). */
function afterTransit(m: RegExpExecArray): boolean {
  return /(?<![\d-])\d{5}-\d{3}[ -]$/.test(m.input.slice(Math.max(0, m.index - 10), m.index));
}
