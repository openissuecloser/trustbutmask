// Indian rules: Aadhaar numbers, PANs (Permanent Account Numbers), GSTINs, voter ID (EPIC) numbers,
// UPI IDs, passport numbers, mobile numbers written without +91 (with it they are the international
// PHONE rule in detect.ts) and bank account numbers. detect.ts spreads the array at its place in RULES.
//
// Sources for the checks (CONTRIBUTING: the issuer's text, not another library's). The Indian
// government sites that hold most of them refuse automated access (incometaxindia.gov.in,
// cbic-gst.gov.in, dot.gov.in: 403 or connection refused, 2026-12-24), so most are weak sources:
// - Aadhaar: UIDAI working paper "A UID Numbering Scheme" (Kanakia, Nadhamuni, Sarma, May 2010;
//   archive.org/details/A_UID_Numbering_Scheme): 11 digits and a Verhoeff check digit; numbers
//   starting with 0 kept for a later, longer form and 1 for entities, so a person's starts with
//   2-9. UIDAI's site today says only "a 12-digit random number". A proposal by the issuer, not a
//   specification: a middling source. The 16-digit Virtual ID is not looked for (temporary, and
//   shaped like a card number); nor a masked Aadhaar (xxxx-xxxx-1234), already hidden.
// - PAN: AAAAA9999A; the 4th letter the holder's status (A, B, C, F, G, H, J, L, P, T), the last a
//   check letter whose computation is not published. From tax guides and Protean (the PAN service
//   provider) only: the Income Tax Department's tutorial did not open. A weak source.
// - GSTIN: CGST Rules 2017, rule 10(1), as quoted by GST guides (the CBIC text did not open): a
//   two-digit state code, the holder's PAN (or TAN), an entity code of two characters (the second Z
//   so far) and a check character, mod-36 over the first 14 (from developer write-ups only). State
//   codes 01-38 (the 2011 census list, and 38 Ladakh), 97 (other territory), 99 (centre). A weak
//   source.
// - Passport: a letter and 7 digits, from passport guides only (no Ministry of External Affairs
//   text found): a weak source; next to a passport word only.
// - Mobile: TRAI consultation paper on the revision of the National Numbering Plan (6 June 2024,
//   trai.gov.in): 10-digit national numbers; mobile numbers in the 9 series and parts of 6, 7 and 8,
//   their first five digits the MSC code (so written 5-5), dialled with a leading 0 from a fixed
//   line. Next to a phone word only: 10 digits are an ID or a count as often.
// - Bank account: no issuer sets a format (9 to 18 digits is what banks use, from bank and payment
//   provider pages: a weak source); next to an account word or an IFSC only. The IFSC (RBI, FAQ
//   "NEFT", rbi.org.in/Scripts/FAQView.aspx?Id=60: 11 characters, 4 letters for the bank, 0, 6 for
//   the branch) names a branch, published by RBI: not masked, used only as a hint, as an ABA routing
//   number is in us.ts.
// - Voter ID (EPIC, Electors Photo Identity Card): three letters (the series of an assembly
//   constituency) and 7 digits, as the Election Commission's Manual on Electoral Rolls is quoted in
//   news reports and guides (eci.gov.in did not open; ECI's statement of March 2025 on duplicate
//   numbers names the series). A check digit in the 7 is claimed by one guide only: not used. Older
//   state formats (with slashes) are not looked for. Next to a voter or EPIC word only: three
//   letters and 7 digits are an order or a part number as often. A weak source.
// - UPI ID (VPA): name@handle, the handle naming the app and its bank. The handles of the apps SEBI
//   lists for UPI in public issues (sebi.gov.in, "Registered intermediaries as on Mar 07, 2025", the
//   first 25 of 42 rows; the rest did not load) and of the bank app and third-party app tables of
//   Wikipedia's "List of Unified Payments Interface applications" (citing NPCI's member and
//   third-party app pages and SEBI's list; NPCI's pages did not load; retrieved 2026-12-22): found
//   with no word. Any other handle next to a UPI or VPA word only. A middling source for the
//   handles; the name part's characters (letters, digits, . _ -) from guides. The test-mode IDs that
//   payment gateways publish (Razorpay's success@razorpay and failure@razorpay, Cashfree's
//   testsuccess@gocash and testfailure@gocash) are skipped, as example.com emails are: they are in
//   gateways' docs and in payment code, and a network command with one masked would be blocked.

import type { Rule } from './detect.ts';
import { afterDecimalPoint, ci, inHexRun, nearKeyword, word } from './rule-util.ts';
import { PASSPORT_EN_KEY } from './korea.ts';
import { ssnExample } from './us.ts';

// Verhoeff's dihedral group D5: multiplication, the permutation applied by position, and the check.
const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** The digits (separators dropped) end in their Verhoeff check digit. */
export function verhoeff(v: string): boolean {
  const d = v.replace(/\D/g, '');
  let c = 0;
  for (let i = 0; i < d.length; i++) c = VD[c][VP[i % 8][Number(d[d.length - 1 - i])]];
  return c === 0;
}

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GST_STATE = /^(?:0[1-9]|[12]\d|3[0-8]|97|99)/;
/** A GSTIN's state code and its mod-36 check character. */
export function gstin(v: string): boolean {
  if (!GST_STATE.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GST_CHARS.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === v[14];
}

// aadhaar, Aadhaar, AADHAAR, aadhaarNo, user_aadhaar; the common misspelling aadhar; UIDAI. Not uid
// (a Unix user ID or any unique ID in code).
const AADHAAR_KEY = new RegExp(String.raw`(?:${word('aadhaar')}|${word('aadhar')}|${word('uidai')})\w*`, 'g');

// Phone words: as us.ts's, and mob (Mob:, Mob. No.) as a word of its own; call as a word only (not
// JS fn.call(, Python check_call). A list of its own: us.ts's is one not to widen.
const IN_PHONE_WORDS = ['phone', 'telephone', 'tel', 'mobile', 'cell', 'cellphone', 'contact', 'contacted', 'sms', 'whatsapp'];
const IN_PHONE_KEY = new RegExp(
  String.raw`(?:${IN_PHONE_WORDS.map(word).join('|')}|WhatsApp)s?(?![a-z])\w*|(?<![\w.$])(?:${ci('mob')}|${ci('call')})(?![\w(])`,
  'g',
);

// Voter ID words: voter (Voter ID, voterId, voter_card), EPIC as a word (not epic, an epic fail),
// elector (Electors Photo Identity Card).
const EPIC_KEY = new RegExp(String.raw`(?:${word('voter')}|(?<![A-Za-z0-9])EPIC|${word('elector')})\w*`, 'g');

// UPI words: UPI (UPI ID, upiId, upi_id), VPA.
const UPI_KEY = new RegExp(String.raw`(?:${word('upi')}|${word('vpa')})\w*`, 'g');
// The handles SEBI and NPCI list (see the top): lower case here, matched in any case (@BARODAMPAY).
export const UPI_HANDLES: readonly string[] = [
  'abfspay', 'allbank', 'apl', 'aubank', 'axisbank', 'axl', 'bandhan', 'barodampay', 'boi', 'citi', 'citigold', 'cnrb',
  'csbpay', 'dbs', 'dlb', 'federal', 'fifederal', 'freecharge', 'hdfcbank', 'hfaxis', 'hsbc', 'ibl', 'icici', 'idbi',
  'indianbank', 'indie', 'indus', 'inhdfc', 'kbl', 'kotak', 'okaxis', 'okhdfcbank', 'okicici', 'oksbi', 'oneyes',
  'paytm', 'pnb', 'ptaxis', 'pthdfc', 'ptsbi', 'ptyes', 'rapl', 'sbi', 'seyes', 'superyes', 'uco', 'unionbank', 'upi',
  'ybl', 'yapl', 'yescred', 'yesfam', 'yesg', 'yespop', 'yestp',
];
// The name part: starts with a letter or digit; not after a character an email's name could hold,
// so a match starts at the run's start (linear on long runs with no @). The handle is not followed
// by a word character, - or @, nor by a dot and a word character (an email's domain: name@upi.example).
const UPI_NAME = String.raw`(?:(?<![\w.%+@\\-])|(?<=\\[nrt]))[A-Za-z0-9][\w.-]{1,99}@`;
const UPI_END = String.raw`(?![\w@-]|\.\w)`;
/** The payment gateways' published test-mode IDs (see the top), whole only: another name at the same handle is a real ID. */
const UPI_TEST = /^(?:(?:success|failure)@razorpay|test(?:success|failure)@gocash)$/i;
/** The password of scheme://user:password@host, as the email rule skips it (detect.ts): a secret, not a UPI ID. */
const inUrlLogin = (m: RegExpExecArray) => /[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:$/i.test(m.input.slice(Math.max(0, m.index - 200), m.index));

// Indian account words: A/c (A/c No, SB A/c), Acc No / Acc. No. / Acc Number, current account. Not
// acc alone (an accumulator in code), not a/c before an operator or a bracket (a division in minified
// JavaScript: ]=a/c|, asciinema-player.js in CredData): A/c is followed by a space, a stop or the end.
const IN_ACCOUNT_KEY = new RegExp(
  String.raw`(?<![A-Za-z0-9/])[Aa]/[Cc](?=[\s.:#_\\-]|$)|(?<![A-Za-z0-9])(?:[Aa]cc|ACC)\.?[ _-]?(?:[Nn]o|NO|[Nn]umber|NUMBER)(?![a-z])` +
    String.raw`|(?:${word('current')})[ _-]?${ci('account')}`,
  'g',
);
const IFSC = /(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/;
/** An IFSC on the match's line, within 40 characters of it. */
function nearIfsc(m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  const from = Math.max(0, m.index - 40);
  const window = m.input.slice(from, end + 40);
  const lo = window.lastIndexOf('\n', m.index - from) + 1;
  const hi = window.indexOf('\n', end - from);
  return IFSC.test(window.slice(lo, hi < 0 ? undefined : hi));
}

const bare = (v: string, m: RegExpExecArray) => /^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m));
/** Ports after a Dockerfile EXPOSE (EXPOSE 2181 2888 3888, ZooKeeper's, in CredData): 4-4-4 by chance. */
const afterExpose = (m: RegExpExecArray) => /\bEXPOSE[ \t]+$/.test(m.input.slice(Math.max(0, m.index - 20), m.index));
/**
 * Hex groups of an xxd or hexdump line (00000010: 2f2f 205a …, 0000010 2f2f 205a …): only the offset
 * (8 hex digits and a colon, or 7 hex digits) and groups before it on the line. A value right after 7
 * hex characters starting a line goes too (after 7 digits the rule never starts anyway). xxd's
 * ASCII column, after two spaces, is still text.
 */
function inHexDump(m: RegExpExecArray): boolean {
  // Only the 51 characters before it: a line start further back is no xxd line, and looking back to
  // it for each value of a long line (one-line JSON) would be quadratic.
  const from = Math.max(0, m.index - 51);
  const head = m.input.slice(from, m.index);
  const nl = head.lastIndexOf('\n');
  if (nl < 0 && from > 0) return false;
  return /^(?:[0-9a-f]{8}:|[0-9a-f]{7}) (?:[0-9a-f]{4} )*$/.test(head.slice(nl + 1));
}

// Each rule that will not start after a letter still starts right after a JSON escape (\n, \r, \t:
// a line or a TSV cell inside a JSON string), as the US rules do.
export const IN_RULES: Rule[] = [
  // Aadhaar as the card prints it, 4-4-4 with one space or hyphen throughout: by its first digit
  // and check digit, with no word (a random group run passes one time in ten). Not part
  // of a longer run of groups (a card number, a row of numbers).
  {
    kind: 'AADHAAR',
    basis: 'checksum',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))[2-9]\d{3}([ -])\d{4}\1\d{4}(?![\w-]|[ .-]\d)/g,
    check: (v, m) => verhoeff(v) && !afterExpose(m) && !inHexDump(m),
  },
  // Bare, or dotted or spaced with one separator throughout: an ID or a count has the shape, so next
  // to an Aadhaar word.
  {
    kind: 'AADHAAR',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .])|(?<=\\[nrt]))[2-9]\d{3}([ .]?)\d{4}\1\d{4}(?![\w-]|[ .]\d)/g,
    check: (v, m) => verhoeff(v) && !bare(v, m) && !afterExpose(m) && !inHexDump(m) && nearKeyword(AADHAAR_KEY, m),
    gate: /[Aa]adhaa?r|AADHAA?R|[Uu]idai|UIDAI/,
    keyed: true,
  },
  // GSTIN: state code, a PAN or TAN, entity code and check character, in capitals. Before the PAN
  // rule; the PAN inside it is not one of its own (a digit before it).
  {
    kind: 'GSTIN',
    basis: 'checksum',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))\d{2}(?:[A-Z]{5}\d{4}|[A-Z]{4}\d{5})[A-Z][1-9A-Z][A-Z\d]{2}(?![\w-])/g,
    check: (v) => gstin(v),
  },
  // PAN: by shape, in capitals, with no word (a token of capitals and digits has its letter and
  // digit places and a status letter in the 4th by chance rarely). Not part of a longer token or
  // hyphenated run; not 0000 (the digits run from 0001).
  {
    kind: 'PAN',
    basis: 'shape',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z](?![\w-])/g,
    check: (v) => v.slice(5, 9) !== '0000',
  },
  // Passport: a letter and 7 digits, next to passport (korea.ts PASSPORT_EN_KEY; not 여권, where M and 7
  // digits is a Korean number cut short). Not the letter of a JSON escape (\n1234567), not zeros only.
  {
    kind: 'PASSPORT',
    basis: 'keyword',
    re: /(?:(?<![\w\\-]|\d[ .])|(?<=\\[nrt]))[A-Za-z]\d{7}(?![\w-]|[ .]\d)/g,
    check: (v, m) => /[1-9]/.test(v) && nearKeyword(PASSPORT_EN_KEY, m),
    gate: /passport/i,
    keyed: true,
  },
  // Voter ID (EPIC): three capitals and 7 digits next to a voter or EPIC word; not zeros only.
  {
    kind: 'EPIC',
    basis: 'keyword',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))[A-Z]{3}\d{7}(?![\w-])/g,
    check: (v, m) => /[1-9]/.test(v) && nearKeyword(EPIC_KEY, m),
    gate: /voter|elector|EPIC/i,
    keyed: true,
  },
  // UPI ID with a listed handle: no word needed (pay to name@okicici). Before the mobile rule: a
  // mobile number as the name part (98765xxxxx@ybl) is found on its own too, next to a phone word.
  {
    kind: 'UPI',
    basis: 'shape',
    re: new RegExp(`${UPI_NAME}(?:${UPI_HANDLES.join('|')})${UPI_END}`, 'gi'),
    check: (v, m) => !UPI_TEST.test(v) && !inUrlLogin(m),
    gate: /@/,
  },
  // Any other handle (a letter, then letters or digits) next to a UPI or VPA word.
  {
    kind: 'UPI',
    basis: 'keyword',
    re: new RegExp(`${UPI_NAME}[A-Za-z][A-Za-z0-9]{1,29}${UPI_END}`, 'g'),
    check: (v, m) => !UPI_TEST.test(v) && !inUrlLogin(m) && nearKeyword(UPI_KEY, m),
    gate: /upi|vpa/i,
    keyed: true,
  },
  // Mobile: 10 digits from 6 to 9, bare or 5-5 (a space or hyphen), with 0, 91 or 0091 before it;
  // next to a phone word (a number the US rules take as a NANP number stays theirs, the same kind).
  // Not before a file extension (Solar Cells (<10 digits>).jpg, English Wikipedia), as us.ts.
  {
    kind: 'PHONE',
    basis: 'keyword',
    re: /(?:(?<![\w+/-]|\d[ .-])|(?<=\\[nrt]))(?:0|(?:00)?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?![\w-]|[ .-]\d|\)?\.[A-Za-z])/g,
    check: (v, m) => !bare(v, m) && nearKeyword(IN_PHONE_KEY, m),
    gate: /phone|tel|mobile|mob|cell|contact|call|sms|whatsapp/i,
    keyed: true,
  },
  // Bank account: 9 to 18 digits next to an Indian account word or on the line of an IFSC (next to a
  // US account word it is us.ts's, 8 to 17 digits). After the US rules, so a number another rule took
  // keeps its kind. Not zeros only nor a printed SSN example (us.ts ssnExample: remembered, it would be
  // masked inside later IDs), not after $ or /, not part of a longer run or a decimal.
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?:(?<![\w$/-]|\d[ .])|(?<=\\[nrt]))\d{9,18}(?![\w-]|[ .]\d)/g,
    check: (v, m) =>
      /[1-9]/.test(v) &&
      !ssnExample(v) &&
      !afterDecimalPoint(m) &&
      !inHexRun(m) &&
      (nearKeyword(IN_ACCOUNT_KEY, m) || nearIfsc(m)),
    gate: /[Aa]\/[Cc]|[Aa]cc|ACC|[Cc]urrent|CURRENT|[A-Z]{4}0[A-Z0-9]{6}/,
    keyed: true,
  },
];
