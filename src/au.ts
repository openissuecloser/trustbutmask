// Australian rules: Tax File Numbers (TFN), Australian Business Numbers (ABN), Medicare card
// numbers, Individual Healthcare Identifiers (IHI), mobile numbers written without +61 (with it they
// are the international PHONE rule in detect.ts) and bank account numbers next to a BSB.
// detect.ts spreads AU_IHI_RULES before the card rules and AU_RULES before the US rules.
//
// Sources for the checks (CONTRIBUTING: the issuer's text, not another library's):
// - TFN: the ATO gives the length ("usually 9 digits"; older ones 8) and keeps the check digit
//   algorithm for registered developers (softwaredevelopers.ato.gov.au, "Obtain the TFN
//   algorithm"). The weights 1, 4, 3, 7, 5, 8, 6, 9, 10 with a sum divisible by 11 are what
//   developer write-ups give (the ANAO calls the algorithm widely known): a weak source, as the
//   GSTIN's in india.ts, so next to a TFN word only. The 8-digit numbers are not looked for (their
//   weights differ between sources).
// - ABN: Australian Business Register, "Format of the ABN" (abr.business.gov.au/Help/AbnFormat):
//   11 digits, 1 taken from the first, weights 10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, the sum a
//   multiple of 89; written 2-3-3-3. Its example (51 824 753 556) is not taken. Anyone may look an
//   ABN up, but a sole trader's names the person: next to an ABN word only, as the EIN in us.ts.
// - Medicare card number: Services Australia ("enter all 11 digits without spaces": the card number
//   and the individual reference number) and the Queensland Health data dictionary, citing METeOR
//   270101 (8 digits, a check digit, an issue number); the card prints 4-5-1. The check (first
//   digit 2 to 6, weights 1, 3, 7, 9, 1, 3, 7, 9 over the first 8, the sum mod 10 the ninth) is
//   from third-party write-ups. The Digital Health Agency's HI Service Conformance Profile v5.1
//   (requirement 005807) points to a check algorithm in its Appendix E, but the file could not be
//   fetched to compare. The HL7 AU Base example number passes it. Next to a Medicare word only.
// - IHI: Australian Digital Health Agency and HL7 AU: 16 digits starting 800360 (800361 and 800362
//   are healthcare providers and organisations, not looked for), a Luhn check digit. No word: the
//   prefix and the check are enough.
// - Mobile: ACMA, Telecommunications Numbering Plan 2025: 04 and 10 digits (05 not yet issued, not
//   taken). ACMA, "Phone numbers for use in TV shows, films and creative works" (updated 3 September
//   2026), lists 30 mobile numbers for fiction (MOBILE_FICTION): examples, not taken, as uk.ts
//   leaves Ofcom's drama range.
// - Bank account: AusPayNet, BSB: a 6-digit bank-state-branch number (written 123-456), published in
//   its directory, no check digit: not masked, used only as a hint, as a sort code is in uk.ts. The
//   account number is up to 9 digits (banks' BECS guides; no published shape from AusPayNet): 6 to 9
//   digits next to a BSB word.

import type { Rule } from './detect.ts';
import { afterDecimalPoint, ci, inHexRun, nearKeyword, word } from './rule-util.ts';
import { ssnExample } from './us.ts';

/** A TFN's weighted check (9 digits, separators dropped). */
export function tfnCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  if (d.length !== 9 || !/[1-9]/.test(d)) return false;
  const w = [1, 4, 3, 7, 5, 8, 6, 9, 10];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * w[i];
  return sum % 11 === 0;
}

/** An ABN's mod-89 check (11 digits, separators dropped). */
export function abnCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  if (d.length !== 11 || d[0] === '0') return false;
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  let sum = (Number(d[0]) - 1) * w[0];
  for (let i = 1; i < 11; i++) sum += Number(d[i]) * w[i];
  return sum % 89 === 0;
}

/** A Medicare card number's check digit (10 digits, or 11 with the reference number). */
export function medicareCheck(v: string): boolean {
  const d = v.replace(/\D/g, '');
  if ((d.length !== 10 && d.length !== 11) || d[0] < '2' || d[0] > '6') return false;
  const w = [1, 3, 7, 9, 1, 3, 7, 9];
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(d[i]) * w[i];
  return sum % 10 === Number(d[8]);
}

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

// The ABR's example ABN.
const ABN_EXAMPLE = '51824753556';
// ACMA's mobile numbers for fiction, after 0491.
const MOBILE_FICTION = new Set([
  '570006', '570110', '570156', '570157', '570158', '570159', '570313', '570737', '571266', '571491',
  '571804', '572549', '572665', '572983', '573087', '573770', '574118', '574632', '575254', '575789',
  '576398', '576801', '577426', '577644', '578148', '578888', '578957', '579212', '579455', '579760',
]);
const fiction = (v: string) => {
  const d = v.replace(/\D/g, '');
  return d.startsWith('0491') && MOBILE_FICTION.has(d.slice(4));
};

// TFN words: TFN (TFN, tfn_number, tfnNo) or tax file number.
const TFN_KEY = new RegExp(String.raw`(?:${word('tfn')})(?![a-z])\w*|${ci('tax')}[ _-]?${ci('file')}[ _-]?(?:${ci('number')}|${ci('no')})`, 'g');
// ABN words: ABN (not abnormal) or Australian Business Number.
const ABN_KEY = new RegExp(String.raw`(?:${word('abn')})(?![a-z])\w*|${ci('australian')}[ _-]?${ci('business')}[ _-]?${ci('number')}`, 'g');
// Medicare words: Medicare (Medicare No, medicare_number, medicareCard).
const MEDICARE_KEY = new RegExp(String.raw`(?:${word('medicare')})\w*`, 'g');
// BSB words: BSB (BSB, bsb_number, bsbNo), not followed by digits (a digitised book's bsb and 8 digits,
// Bavarian State Library links in the English corpus).
const BSB_KEY = new RegExp(String.raw`(?:${word('bsb')})(?![a-z\d])\w*`, 'g');
// Phone words: as uk.ts's (mob and call as words of their own).
const AU_PHONE_WORDS = ['phone', 'telephone', 'tel', 'mobile', 'cell', 'cellphone', 'contact', 'contacted', 'sms', 'whatsapp'];
const AU_PHONE_KEY = new RegExp(
  String.raw`(?:${AU_PHONE_WORDS.map(word).join('|')}|WhatsApp)s?(?![a-z])\w*|(?<![\w.$])(?:${ci('mob')}|${ci('call')})(?![\w(])`,
  'g',
);
// A BSB word (BSB, BSB no., BSB code), then nothing but punctuation, spaces and HTML tags right
// before the match: the 6 digits there are the BSB (BSB: …, **BSB:** …, | BSB | … |, <td>BSB</td><td>…).
const BSB_BEFORE = /(?<![A-Za-z0-9])(?:bsb|Bsb|BSB)(?:[ _-]?(?:no|No|NO|number|Number|NUMBER|code|Code|CODE))?[^A-Za-z0-9]*$/;
/** The 6 digits of the match are a BSB: a BSB word and only punctuation or tags between (40 characters back). */
const isBsb = (m: RegExpExecArray) => BSB_BEFORE.test(m.input.slice(Math.max(0, m.index - 40), m.index).replace(/<[^<>]*>/g, ''));

const bare = (v: string, m: RegExpExecArray) => /^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m));

// IHI: before the card rules, which take a Luhn-valid 4-4-4-4 (spreading them is detect.ts's).
export const AU_IHI_RULES: Rule[] = [
  // 800360 and 10 digits, bare or 4-4-4-4 with one space or hyphen throughout, by its check digit.
  // Not part of a longer run of digits or a token.
  {
    kind: 'IHI',
    basis: 'checksum',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))8003([ -]?)60\d\d\1\d{4}\1\d{4}(?![\w-]|[ .-]\d)/g,
    check: (v) => luhn(v.replace(/\D/g, '')),
    gate: /8003/,
  },
];

// Each rule that will not start after a letter still starts right after a JSON escape (\n, \r, \t:
// a line or a TSV cell inside a JSON string), as the UK, US and Indian rules do.
export const AU_RULES: Rule[] = [
  // TFN: 9 digits, bare or 3-3-3 with one space or hyphen throughout, by its check next to a TFN
  // word (a random 9 digits pass one time in eleven).
  {
    kind: 'TFN',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{3}([ -]?)\d{3}\1\d{3}(?![\w-]|[ .-]\d)/g,
    check: (v, m) => tfnCheck(v) && !bare(v, m) && nearKeyword(TFN_KEY, m),
    gate: /tfn|tax[ _-]?file/i,
    keyed: true,
  },
  // ABN: 11 digits, bare or 2-3-3-3 with single spaces, by its check next to an ABN word.
  {
    kind: 'ABN',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))\d{2}( ?)\d{3}\1\d{3}\1\d{3}(?![\w-]|[ .-]\d)/g,
    check: (v, m) => abnCheck(v) && v.replace(/\D/g, '') !== ABN_EXAMPLE && !bare(v, m) && nearKeyword(ABN_KEY, m),
    gate: /abn|business[ _-]?number/i,
    keyed: true,
  },
  // Medicare card number: 10 digits, 4-5-1 with single spaces or bare, or 11 bare (with the
  // individual reference number), by its check next to a Medicare word.
  {
    kind: 'MEDICARE',
    basis: 'both',
    re: /(?:(?<![\w.-]|\d[ .-])|(?<=\\[nrt]))(?:\d{4} \d{5} \d|\d{10,11})(?![\w-]|[ .-]\d)/g,
    check: (v, m) => medicareCheck(v) && !bare(v, m) && nearKeyword(MEDICARE_KEY, m),
    gate: /medicare/i,
    keyed: true,
  },
  // Mobile: 04 and 8 digits, 4-3-3 with one space or hyphen throughout: no word (a row of numbers
  // is rarely grouped so). Not ACMA's numbers for fiction. Not before a file extension, as uk.ts.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?:(?<![\w+/-]|\d[ .-])|(?<=\\[nrt]))04\d\d([ -])\d{3}\1\d{3}(?![\w-]|[ .-]\d|\)?\.[A-Za-z])/g,
    check: (v) => !fiction(v),
  },
  // Bare (10 digits from 04): an ID or a count has the shape, so next to a phone word.
  {
    kind: 'PHONE',
    basis: 'keyword',
    re: /(?:(?<![\w+/-]|\d[ .-])|(?<=\\[nrt]))04\d{8}(?![\w-]|[ .-]\d|\)?\.[A-Za-z])/g,
    check: (v, m) => !fiction(v) && !bare(v, m) && nearKeyword(AU_PHONE_KEY, m),
    gate: /phone|tel|mobile|mob|cell|contact|call|sms|whatsapp/i,
    keyed: true,
  },
  // Bank account: 6 to 9 digits next to a BSB word, also right after a BSB written 123-456 and a
  // space. The 6 digits right after the BSB word are the BSB. Not zeros only nor a printed SSN example
  // (us.ts ssnExample: remembered, it would be masked inside later IDs), not after $ or /, not part of
  // a longer run or a decimal. Not taken (no real case, a rule not widened, as the sort code
  // rule in uk.ts): an account spaced right after a BSB written without its hyphen, or on another line.
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?:(?<![\w$/-]|\d[ .])|(?<=\\[nrt])|(?<=(?<![\d-])\d{3}-\d{3} ))\d{6,9}(?![\w-]|[ .]\d)/g,
    check: (v, m) =>
      /[1-9]/.test(v) &&
      !ssnExample(v) &&
      !afterDecimalPoint(m) &&
      !inHexRun(m) &&
      !(v.length === 6 && isBsb(m)) &&
      nearKeyword(BSB_KEY, m),
    gate: /bsb/i,
    keyed: true,
  },
];
