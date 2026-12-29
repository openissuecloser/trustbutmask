// US rules: Social Security numbers (SSN), Individual Taxpayer Identification Numbers (ITIN),
// Employer Identification Numbers (EIN), passport numbers, Medicare numbers (MBI), bank account numbers and NANP phone
// numbers written without +1
// (with +1 they are the international PHONE rule in detect.ts). detect.ts spreads each array at its
// place in RULES.
//
// Sources for the checks (CONTRIBUTING: the issuer's text, not another library's):
// - SSN: SSA, "Social Security Number Randomization" (ssa.gov/employer/randomization.html): since
//   June 2011 any area number is assigned except 000, 666 and 900-999. Group 00 and serial 0000,
//   which validators also reject, are taken: that text does not exclude them.
// - ITIN: IRS, Internal Revenue Manual 3.21.263: "An ITIN begins with a 9 and the 4th and 5th digits
//   are 50-65, 70-88, 90-92 and 94-99." The other numbers starting with 9 (IRSN, ATIN: 4th and 5th
//   digits 93 and others) are not looked for.
// - EIN: IRS, "How EINs are assigned and valid EIN prefixes": the two-digit prefixes listed there.
// - Phone: NANPA, "About the NANP": NXX-NXX-XXXX, N any digit 2-9. 555-0100 through 555-0199 are
//   reserved as fictitious numbers for entertainment and advertising: examples, not taken. The
//   rest of exchange 555 is taken (it is assigned so rarely that the tests use it as fake numbers).
//   Area codes with 9 in the middle (N9X) are not taken: NANPA's NPA exhaust analysis (October
//   2025) counts 80 area codes "reserved for NANP expansion" (ATIS-0300055, NPA Allocation Plan and
//   Assignment Guidelines, 4.3 and 11.0); the report does not list them, the 80 are the 8 x 10 N9X
//   codes (Wikipedia, "North American Numbering Plan expansion"). This drops an input mask written
//   as (999) 999-9999 (CredData).
// - Passport: State Department, "Next Generation Passport" (FAQ, 2024): the number in the book issued
//   since 2021 "begins with a letter, followed by eight numbers". Books before it carry 9 digits: no
//   issuer text found (passport guides only), so this is a weak source; taken next to a passport word
//   only, as other bare 9-digit numbers are.
// - Bank account: no issuer sets a format; Nacha's ACH file format gives the DFI Account Number field
//   17 characters, so 8 to 17 digits, next to an account word only. ABA routing numbers (a routing
//   word next to the account number) are not masked: they name a bank, published in the Federal
//   Reserve's directory. Their check (first two digits 00-12, 21-32, 61-72 or 80; weights 3, 7, 1
//   summing to a multiple of 10) is from developer write-ups and the Treasury's Fiscal Service
//   schemas, not ABA's own policy text (not public): a weak source, used only to leave a routing
//   number out.
// - Medicare: CMS, "Understanding the Medicare Beneficiary Identifier (MBI) Format": 11 characters,
//   position 1 a digit 1-9, 2, 5, 8 and 9 a letter, 4, 7, 10 and 11 a digit, 3 and 6 either; letters
//   A-Z but S, L, O, I, B and Z. Printed with dashes (4-3-4) on the card, which systems drop. The
//   characters are random, with no check digit. CMS's own example (1EG4-TE5-MK73) is not taken.

import type { Kind, Rule } from './detect.ts';
import { afterDecimalPoint, ci, inHexRun, nearKeyword, word } from './rule-util.ts';
import { PASSPORT_KEY } from './korea.ts';

const ITIN_GROUP = /^(?:5\d|6[0-5]|7\d|8[0-8]|9[0-24-9])$/;
// Printed as examples where an SSN is explained: 078-05-1120 (the Woolworth wallet card number, voided
// by SSA) and 123-45-6789.
const SSN_EXAMPLES = new Set(['078051120', '123456789']);

/** A printed SSN example (digits only): other countries' account rules leave it too, as the US one does. */
export function ssnExample(digits: string): boolean {
  return SSN_EXAMPLES.has(digits);
}

/** SSN or ITIN by the digits (separators allowed), or null for a number neither can be. */
export function tinKind(v: string): 'SSN' | 'ITIN' | null {
  const d = v.replace(/\D/g, '');
  if (d.length !== 9 || SSN_EXAMPLES.has(d)) return null;
  const area = Number(d.slice(0, 3));
  if (area >= 900) return ITIN_GROUP.test(d.slice(3, 5)) ? 'ITIN' : null;
  return area === 0 || area === 666 ? null : 'SSN';
}

// CMS's example MBI, printed wherever the format is explained.
const MBI_EXAMPLES = new Set(['1EG4TE5MK73']);

const EIN_PREFIX = /^(?:0[1-6]|1[0-6]|2[0-7]|3\d|4[0-8]|5\d|6[0-8]|7[1-7]|8[0-8]|9[0-5]|9[89])/;
const einValid = (v: string) => EIN_PREFIX.test(v.replace(/\D/g, ''));

// ssn, user_ssn, userSsn, customerSSN; social security (number, no, #), socialSecurityNumber;
// ITIN in any of these forms.
const SSN_KEY = new RegExp(
  String.raw`(?:${word('ssn')}|${word('itin')})(?![a-z])\w*` + String.raw`|(?:${word('social')})[ _-]?${ci('security')}\w*`,
  'g',
);
// EIN and FEIN in capitals: "ein" is also German ("ein 12-…" in a German text). Lower case as a
// key only: ein: / ein= (a column or field name), einNumber, ein_no. Employer identification
// (number), employer ID.
const EIN_KEY = new RegExp(
  String.raw`(?<![A-Za-z0-9])F?EINs?(?![a-z])\w*|(?<![A-Za-z0-9])f?ein(?=[ \t]*[:=]|[_-]?(?:no|num|number|id)\b|(?:No|Num|Number|Id)\b)\w*` +
    String.raw`|(?:${word('employer')})[ _-]?(?:${ci('identification')}|${ci('id')})\w*`,
  'g',
);
// Either number: tax ID, taxpayer identification, TIN in capitals (tin is a metal and a can).
const TAX_KEY = new RegExp(
  String.raw`(?:${word('tax')})[ _-]?(?:${ci('payer')}[ _-]?)?(?:${ci('identification')}|${ci('id')})\w*|(?<![A-Za-z0-9])(?:${ci('taxpayer')}[ _-]?)?TINs?(?![a-z])`,
  'g',
);
// Bank account words: account number / no / num / # (accountNumber, account_no, Account No.), acct as
// a word (acctNo, acct#), checking / savings / deposit / bank account. Not account alone (a user,
// Stripe or AWS account in code) nor checking, savings or deposit alone (an amount next to them).
const US_ACCOUNT_KEY = new RegExp(
  String.raw`(?:${word('account')})[ _-]?(?:${ci('number')}|${ci('num')}|${ci('no')}(?![a-z])|#)\w*|(?:${word('acct')})(?![a-z])\w*` +
    String.raw`|(?:${word('checking')}|${word('savings')}|${word('deposit')}|${word('bank')})[ _-]?${ci('account')}\w*`,
  'g',
);
// Routing words: routing (number), ABA and RTN in capitals as words of their own (not ABANDON),
// transit number. Not an account word by itself (routing_http_… in a load balancer config): an
// ABA-valid routing number next to one is (see nearRouting).
const US_ROUTING_WORDS = String.raw`(?:${word('routing')})(?![a-z])\w*|(?<![A-Za-z0-9])(?:ABA|RTN)(?![A-Za-z0-9])`;
const ROUTING_KEY = new RegExp(String.raw`${US_ROUTING_WORDS}|(?:${word('transit')})[ _-]?(?:${ci('number')}|${ci('no')}(?![a-z]))`, 'g');
const NINE_DIGITS = /(?<!\d)\d{9}(?!\d)/g;
/** An ABA routing number with a routing word next to it, within 40 characters of the match on its line. */
function nearRouting(m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  const from = Math.max(0, m.index - 40);
  const window = m.input.slice(from, end + 40);
  const lo = window.lastIndexOf('\n', m.index - from) + 1;
  const hi = window.indexOf('\n', end - from);
  const line = window.slice(lo, hi < 0 ? undefined : hi);
  for (const r of line.matchAll(NINE_DIGITS)) {
    const at = from + lo + r.index;
    if (at === m.index || !aba(r[0])) continue;
    const near = Object.assign([r[0]], { index: at, input: m.input }) as RegExpExecArray;
    if (nearKeyword(ROUTING_KEY, near)) return true;
  }
  return false;
}

// The routing words other than transit number (Canada's banks write transit for a branch number).
const US_ROUTING_KEY = new RegExp(US_ROUTING_WORDS, 'g');
/** A 9-digit ABA routing number next to routing, ABA or RTN: a bank's public number, for ca.ts. */
export function usRouting(v: string, m: RegExpExecArray): boolean {
  return v.length === 9 && aba(v) && nearKeyword(US_ROUTING_KEY, m);
}

/** An ABA routing number: a Federal Reserve prefix and the 3-7-1 check digit. */
export function aba(d: string): boolean {
  if (!/^(?:0\d|1[0-2]|2[1-9]|3[0-2]|6[1-9]|7[0-2]|80)\d{7}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * [3, 7, 1][i % 3];
  return sum % 10 === 0;
}
// 8 digits that read as a date (YYYYMMDD, 1900-2099): a statement or due date next to the account.
const DATE8 = /^(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
// A hyphenated date (year first, month first or day first) or a range of years.
const HYPHEN_DATE =
  /^(?:(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])-(?:0[1-9]|[12]\d|3[01])-(?:19|20)\d\d|(?:19|20)\d\d-(?:19|20)\d\d)$/;

const SSN_OR_TAX = new RegExp(`${SSN_KEY.source}|${TAX_KEY.source}`, 'g');
const EIN_OR_TAX = new RegExp(`${EIN_KEY.source}|${TAX_KEY.source}`, 'g');

// phone(s), phoneNumber, phone_no, telephone, tel (tel: URI, Tel.), mobile, cell(phone), fax,
// contact(ed), sms, WhatsApp, each a whole word or identifier part (not telemetry, cellular,
// contactless); call as a word of its own only (not JS fn.call(, Python check_call, callback);
// "reached at" (mail, AESLC: can be reached at <number>). No Korean words: near them a
// 10-digit number is mostly an order or date number (2024121801), not a US phone number.
const PHONE_WORDS = ['phone', 'telephone', 'tel', 'mobile', 'cell', 'cellphone', 'fax', 'contact', 'contacted', 'sms', 'whatsapp'];
const US_PHONE_KEY = new RegExp(
  String.raw`(?<![\u00c0-\u024f])(?:${PHONE_WORDS.map(word).join('|')}|WhatsApp)s?(?![a-z])\w*|(?<![\w.$])${ci('call')}(?![\w(])|(?<![\w.$])${ci('reached')}[ \t]+at(?!\w)`,
  'g',
);

/** The reserved fictitious numbers 555-0100 to 555-0199 (any area code). */
const fictitious = (v: string) => /^55501\d\d$/.test(v.replace(/\D/g, '').slice(-7));
// A NANP number: area code and exchange each N (2-9) then two digits, and a leading 1 at most. Not
// an area code reserved for expansion (N9X).
function nanp(v: string): boolean {
  const d = v.replace(/\D/g, '');
  const ten = d.length === 11 ? (d[0] === '1' ? d.slice(1) : '') : d;
  return ten.length === 10 && /^[2-9][0-8]\d[2-9]/.test(ten) && !fictitious(ten);
}

// Each rule that will not start after a letter still starts right after a JSON escape (\n, \r, \t:
// a line or a TSV cell inside a JSON string, as cat of a .json shows it), as the SECRET rules do.
export const US_RULES: Rule[] = [
  // SSN and ITIN with hyphens (219-09-9999, 912-70-1234): the 3-2-4 shape with a valid area, group
  // and serial is the number itself, as a hyphenated 주민번호 is. Not part of a longer hyphenated or
  // dotted run (an ISBN, a version).
  {
    kind: 'SSN',
    basis: 'shape',
    re: /(?:(?<![\w%-]|\d\.)|(?<=\\[nrt]))\d{3}-\d{2}-\d{4}(?![\w-]|\.\d)/g,
    classify: (v): Kind | null => tinKind(v),
  },
  // Bare (219099999), spaced (219 09 9999) or dotted: a row of numbers or an order number has these
  // shapes, so only next to SSN, ITIN, Social Security, tax ID or TIN.
  {
    kind: 'SSN',
    basis: 'keyword',
    re: /(?:(?<![\w.-]|\d[ .])|(?<=\\[nrt]))\d{3}([ .]?)\d{2}\1\d{4}(?![\w-]|[ .]\d)/g,
    check: (v, m) => !(/^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m))) && nearKeyword(SSN_OR_TAX, m),
    classify: (v): Kind | null => tinKind(v),
    // The keys' cases only (ssn, Ssn, SSN; TIN in capitals): with /i, TIN opened on continue and setting.
    gate: /[Ss]sn|SSN|[Ii]tin|ITIN|[Ss]ocial|SOCIAL|[Tt]ax|TAX|(?<![A-Za-z0-9])TIN/,
    keyed: true,
  },
  // EIN: 12-3456789 or bare, with a valid prefix; next to EIN, employer identification, tax ID or TIN
  // (the 2-7 shape is also a part or case number). Not a printed SSN example (remembered, it would be
  // masked inside later IDs and character tables).
  {
    kind: 'EIN',
    basis: 'keyword',
    re: /(?:(?<![\w.-]|\d[ .])|(?<=\\[nrt]))\d{2}-?\d{7}(?![\w-]|[ .]\d)/g,
    check: (v, m) => einValid(v) && !SSN_EXAMPLES.has(v.replace('-', '')) && !(/^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m))) && nearKeyword(EIN_OR_TAX, m),
    // EIN or ein at a word start only (not being, protein), employer, tax, TIN in capitals.
    gate: /(?<![A-Za-z0-9])[Ff]?(?:EIN|ein)|[Ee]mployer|EMPLOYER|[Tt]ax|TAX|(?<![A-Za-z0-9])TIN/,
    keyed: true,
  },
  // Passport: a letter and 8 digits (the book since 2021) or 9 digits (books before it), next to
  // 여권 or passport (korea.ts PASSPORT_KEY, its word list and distance as for a Korean passport; the
  // Korean M/S/R/O/D/G numbers are korea.ts's rule, earlier in RULES). Either case of the letter
  // (typed into a form), but not the letter of a JSON escape (\n12345678 is the 8 digits after a line
  // break). After a label's dot (No.) but not after a digit and a dot (a version); not
  // part of a longer hyphenated run or a decimal. Not 9 zeros nor a printed SSN example (SSN_EXAMPLES,
  // 1 to 9 among them, is a passport example too): remembered, either would be masked inside longer
  // numbers, IDs and hashes (a letter first keeps that from spreading). After the SSN rules: a bare
  // number between an SSN word and a passport word keeps the SSN kind it had.
  {
    kind: 'PASSPORT',
    basis: 'keyword',
    re: /(?:(?<![\w\\-]|\d[ .])|(?<=\\[nrt]))(?:[A-Za-z]\d{8}|\d{9})(?![\w-]|[ .]\d)/g,
    check: (v, m) =>
      !(/^\d+$/.test(v) && (!/[1-9]/.test(v) || SSN_EXAMPLES.has(v) || afterDecimalPoint(m) || inHexRun(m))) &&
      nearKeyword(PASSPORT_KEY, m),
    gate: /passport|여권/i,
    keyed: true,
  },
  // Medicare number (MBI): the CMS shape, bare or as the card prints it (4-3-4 dashes, both or
  // neither), in capitals only (systems store it so; a lower-case run is more often a word or an ID
  // part). By shape, with no word: its fixed letter and digit places hold an 11-character token of
  // capitals and digits by chance about once in 10,000, and none of 871 such tokens in English
  // Wikipedia and mail nor 7 in CredData had it. Not part of a longer token or hyphenated run.
  {
    kind: 'MBI',
    basis: 'shape',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y\d]\d(-?)[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y\d]\d\1[AC-HJKMNP-RT-Y]{2}\d{2}(?![\w-])/g,
    check: (v) => !MBI_EXAMPLES.has(v.replace(/-/g, '')),
  },
  // Phone with the area code in parentheses: (415) 555-2671, (415)555-2671, 1 (415) 555 2671, and as
  // people type it in mail (Enron mail, AESLC): (415)  555-2681, (415) 555 - 2682, (415)-555-2692,
  // glued to a word (Wk(415)555-2697, (415) 555-2698FAX, an extension x12). Not after a digit, a
  // digit and a dot, or a +CC (the international rule's).
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?<![\d_+(-]|\d\.|\+\d{1,3}[ \t.-]?)(?:1[ .-]?)?\([2-9]\d{2}\)(?:-|[ \t\u00a0]{0,3})[2-9]\d{2}(?:[ \t\u00a0]{0,3}[-.][ \t\u00a0]{0,3}|[ \t\u00a0]{1,3})\d{4}(?![\d_-]|\.\d)/g,
    check: (v) => nanp(v),
  },
  // The area code closed only, as typed in mail signatures (AESLC: 415) 555-2683): with a hyphen
  // before the last four digits. Not after "(", which the rule above takes whole.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?:(?<![\w(+.-])|(?<=\\[nrt]))[2-9]\d{2}\)[ \t\u00a0]{0,3}[2-9]\d{2}[ \t]{0,3}-[ \t]{0,3}\d{4}(?![\w-]|\.\d)/g,
    check: (v) => nanp(v),
  },
  // Phone with dots: 415.555.2671, 1.415.555.2671. Not part of a longer dotted run (a version).
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?:(?<![\w+.-]|\d[ .-])|(?<=\\[nrt]))(?:1\.)?[2-9]\d{2}\.[2-9]\d{2}\.\d{4}(?![\w-]|\.\d)/g,
    check: (v) => nanp(v),
  },
  // Phone with a hyphen before the last four digits: 415-555-2671, 1-415-555-2704, and as typed in
  // mail (AESLC): 415 555-2684, 415- 555-2685, 1- 415 - 555 - 2686, 1 415 555-2695, after a dash,
  // dots or another number (ASAP - 415-555-2693, a "- " list item, cell...415-555-2694, Hwy 290
  // 415-555-2696) or glued to a word (415-555-2698FAX). Not part of a longer hyphenated or dotted
  // run of digits (12 - 415-…, 1.415-…), nor after a +CC. Spaces only is the keyword rule below.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?<![\d_+-]|\d\.|\d[ \t]{0,3}-[ \t]{1,3}|\+\d{1,3}[ \t]{1,3})(?:1[ \t]{0,3}-[ \t]{0,3}|1[ \t]{1,3})?[2-9]\d{2}(?:[ \t]{0,3}-[ \t]{0,3}|[ \t]{1,3})[2-9]\d{2}[ \t]{0,3}-[ \t]{0,3}\d{4}(?![\d_-]|\.\d)/g,
    check: (v) => nanp(v),
  },
  // Spaced (415 555 2671, 415 555  2687) or bare (4155552671; a leading 1 only with a space after it):
  // a row of numbers or an ID has the same shape, so only next to a phone word (also after dots:
  // call me....415 555 2699).
  {
    kind: 'PHONE',
    basis: 'keyword',
    re: /(?:(?<![\w+/-]|\d[ .])|(?<=\\[nrt]))(?:1[ \t]{1,3})?[2-9]\d{2}[ \t]{0,3}[2-9]\d{2}[ \t]{0,3}\d{4}(?![\w-]|[ .]\d|\)?\.[A-Za-z])/g,
    check: (v, m) => nanp(v) && !(/^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m))) && nearKeyword(US_PHONE_KEY, m),
    gate: /phone|tel|mobile|cell|fax|contact|call|sms|whatsapp|reached/i,
    keyed: true,
  },
  // Bank account: 8 to 17 digits next to an account word, after the other US rules (only its hyphenated
  // form follows) so a number another rule took keeps its kind (a Luhn-valid card, an SSN, a phone number; 10 to 14 digits next to
  // bank account are the Korean rule's, the same kind). Not zeros only nor a printed SSN example
  // (remembered, either would be masked inside later IDs and hashes), not a date, not a routing number next to a routing word,
  // not after $ (an amount) or / (a path: /story/<date>/<id>, /acme/acct/<id>), not part of a longer
  // run or a decimal. Next to an account word, or on the line of a routing number (nearRouting).
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?:(?<![\w$/-]|\d[ .])|(?<=\\[nrt]))\d{8,17}(?![\w-]|[ .]\d)/g,
    check: (v, m) =>
      /[1-9]/.test(v) &&
      !SSN_EXAMPLES.has(v) &&
      !DATE8.test(v) &&
      !afterDecimalPoint(m) &&
      !inHexRun(m) &&
      (nearKeyword(US_ACCOUNT_KEY, m) || nearRouting(m)) &&
      !(v.length === 9 && aba(v) && nearKeyword(ROUTING_KEY, m)),
    gate: /[Aa]ccount|ACCOUNT|[Aa]cct|ACCT|[Rr]outing|ROUTING|ABA|RTN|[Tt]ransit|TRANSIT/,
    keyed: true,
  },
  // The same number in hyphenated groups (3-10 or 6-6 digits and the like; Nemotron-PII,
  // docs/i18n.md "미국 탐지 점검"): 2 to 5 groups of 2 or more digits, 8 to 17 digits in all, next to
  // an account word only (a routing number is written bare). A rule of its own, after the bare one,
  // so it adds matches and takes none from it; a 3-2-4 SSN, a 3-3-4 phone number or a Luhn-valid
  // card is an earlier rule's, except in a table or name-value pair under an account column (keyed:
  // the column name sets the kind, the earlier one stays in kinds). Not a date (2026-12-23, 12-23-2026, 23-12-2026), a range of years
  // (2019-2024), the printed SSN example or zeros only.
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?:(?<![\w$/-]|\d[ .])|(?<=\\[nrt]))\d{2,17}(?:-\d{2,17}){1,4}(?![\w-]|[ .]\d)/g,
    check: (v, m) => {
      const d = v.replace(/-/g, '');
      return (
        d.length >= 8 &&
        d.length <= 17 &&
        /[1-9]/.test(d) &&
        !SSN_EXAMPLES.has(d) &&
        !HYPHEN_DATE.test(v) &&
        !afterDecimalPoint(m) &&
        nearKeyword(US_ACCOUNT_KEY, m)
      );
    },
    gate: /[Aa]ccount|ACCOUNT|[Aa]cct|ACCT/,
    keyed: true,
  },
];
