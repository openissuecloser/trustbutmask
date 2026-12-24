// Korean rules: 주민·외국인등록번호, 운전면허·여권·사업자·건강보험증·계좌·통신판매업신고번호, 차량 번호, Korean
// phone numbers and Korean password notes. detect.ts spreads each array at its place in RULES:
// the first rule to report a value gives its kind, so the order is part of the behavior.

import type { Rule } from './detect.ts';
import { afterDecimalPoint, ci, inHexRun, nearKeyword, notPlaceholder, secretValue, word } from './rule-util.ts';

// Korean password notes: "비번: <pw>", "새 비밀번호는 <pw> 입니다", "아이디/비번: bob / <pw>".
// \w has no Hangul, so SECRET_KEY never sees these. Any word may come before the keyword
// (임시비밀번호, 관리자 비번). The value is a printable ASCII run without quotes or spaces, minus
// up to 8 trailing punctuation marks (bounded so a long run of dots stays cheap).
export const KO_PW = String.raw`(?:비밀[ \t　]*번호|비번|패스워드)`;
const KO_ID = String.raw`(?:아이디|ID|id)`;
const KO_SP = String.raw`[ \t　]`;
const KO_VAL = String.raw`["'\x60]?([!#-&(-_a-~]{5,127}?[!#-&(-_a-~])(?=[.,;:)\]}"'\x60]{0,8}(?:[^!-~]|$))`;
// ":", "=", a full-width colon or an arrow, with an optional particle before it (비번은: x), and
// markdown bold around the name or after the colon (**비밀번호:** x, **비밀번호**: x); stars after the
// colon only before a space (비번:**x… keeps them as the value's).
const KO_COLON = String.raw`(?:은|는|이|가|도)?\*{0,2}${KO_SP}*(?:[:=：]|->|=>|→|-(?=${KO_SP}))(?:\*\*?(?=${KO_SP}))?${KO_SP}*`;
// Not the password half of "아이디/비번: <id> / <pw>" (the id would be taken as the password).
const KO_NOT_PAIR = String.raw`(?<!${KO_ID}${KO_SP}*[/,]${KO_SP}*)`;

/**
 * Technical words that follow 비밀번호 in docs and commits: hash and cipher names, sizes,
 * dates, times, versions, issue keys, validation rule lists, code. Learned as a SECRET they
 * would be masked everywhere and block every Bash command that names them.
 */
export function koTechnical(v: string): boolean {
  return (
    /[()[\]{}<>]/.test(v) ||
    /^(?:sha-?\d+|sha\d?-\d+|md\d|argon2(?:id|i|d)?|pbkdf2(?:-\w+)?|s?crypt|bcrypt|aes-?\d+(?:-\w+)*|rsa-?\d+|hmac-?\w+|base\d+(?:url)?|utf-?\d+|oauth-?\d(?:\.\d)?|rfc-?\d+|iso-?\d+|\d+-?(?:bits?|bytes?|자|글자|chars?))$/i.test(v) ||
    /^\d{2,4}[-./]\d{1,2}[-./]\d{1,4}$/.test(v) || // date
    /^\d{1,2}:\d{2}(?::\d{2})?$/.test(v) || // time
    /^v?\d+(?:\.\d+)+$/i.test(v) || // version
    (/^#?\d+$/.test(v) && !/^\d{6,}$/.test(v)) || // counts, #issue
    /^[A-Z][A-Z0-9]*-\d+$/.test(v) || // issue key: PROJ-4521, ISO-27001
    /^[a-z_]+(?::[\w.]+)?(?:,[a-z_]+(?::[\w.]+)?)+$/i.test(v) // rule list: required,min:8
  );
}

/** Upper, lower, digit, symbol: at least three kinds. */
function strongValue(v: string): boolean {
  return [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length >= 3;
}

// After a separator, a password may have no digit (secretValue wants one) if it is letters and
// the symbols ! @ # $ % & * only, with two kinds of symbol or one symbol and both cases. Any
// other character means code or a note: CSS selectors, %VAR%, @var, YAML anchors, cipher lists
// (":"), query strings, paths, emails ("."), choice lists ("/"). A single symbol in a one-case
// word is a selector or a variable. A leading symbol is code like $var (@Annotation, #elementId,
// %VarName%, !Important, &entity); a lone symbol at the end is a sentence or a required-field
// mark (Password*, Hello!); "**" is a display hidden with stars.
function koLetterSymbol(v: string): boolean {
  if (v.length < 6 || !/^[A-Za-z!@#$%&*]+$/.test(v) || !/^[A-Za-z]/.test(v)) return false;
  if (v.includes('**')) return false;
  const symbols = new Set(v.replace(/[A-Za-z]/g, '')).size;
  if (symbols === 1) return /[a-z]/.test(v) && /[A-Z]/.test(v) && /[A-Za-z]$/.test(v) && notPlaceholder(v);
  return symbols >= 2 && notPlaceholder(v);
}
const koColonValue = (v: string) => !koTechnical(v) && (secretValue(v) || (/^\d{6,}$/.test(v) && notPlaceholder(v)));
// 암호 is also "cipher": it keeps the digit rule, so a cipher list never counts.
const koPwValue = (v: string, m: RegExpExecArray) => koColonValue(v) || (!m[0].startsWith('암호') && !koTechnical(v) && koLetterSymbol(v));

export const KOREAN_PASSWORD_RULES: Rule[] = [
  // "비번: x", "비밀번호 = x", "비번은: x", "비번 -> x"; 암호 (also "cipher") only in this form.
  // Digits only count here (비번: 6+ digits) since the separator says a value follows.
  { kind: 'SECRET', basis: 'keyword', re: new RegExp(`${KO_NOT_PAIR}(?:${KO_PW}|암호)${KO_COLON}${KO_VAL}`, 'g'), group: 1, check: koPwValue, keyed: true },
  // "새 비밀번호는 x 입니다", "패스워드 x": only a strong value (three kinds of characters),
  // since "비밀번호 sha256으로" is prose.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(`${KO_NOT_PAIR}${KO_PW}(?:은|는|이|가|도)?${KO_SP}+${KO_VAL}`, 'g'),
    group: 1,
    check: (v) => strongValue(v) && !koTechnical(v) && secretValue(v),
    keyed: true,
  },
  // "아이디/비번: bob / x", "ID/PW: bob x", "아이디 비번 bob x": the second token.
  {
    kind: 'SECRET',
    basis: 'keyword',
    // Each run of spaces is one run (a separator inside it, not between two runs): `[ ]*[/,]?[ ]*` split a long run every possible way (quadratic).
    re: new RegExp(`(?<![A-Za-z0-9])${KO_ID}${KO_SP}*(?:[/,]${KO_SP}*)?(?:${KO_PW}|PW|pw|Pw)${KO_SP}*(?:[:=\\uFF1A]${KO_SP}*)?[^\\s/]{1,64}?(?:${KO_SP}*\/${KO_SP}*|${KO_SP}+)${KO_VAL}`, 'g'),
    group: 1,
    check: koPwValue,
  },
];

// 주민등록번호 check digit is (11 - sum mod 11) mod 10; 외국인등록번호 (gender digit 5-8) uses 13
// instead of 11. Numbers issued since October 2020 have no check digit.
function rrnChecksum(d: string): boolean {
  const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * w[i];
  const check = Number(d[12]);
  return ((d[6] >= '5' ? 13 : 11) - (sum % 11)) % 10 === check;
}

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** The YYMMDD part is a real day (0230 and 0431 are not; any year may be a leap year). */
const realDay = (d: string) => Number(d.slice(4, 6)) <= MONTH_DAYS[Number(d.slice(2, 4)) - 1];
/** Gender digit 3, 4, 7 or 8 means born in the 2000s: not after today (2090-01-01 is no one yet). */
function bornByToday(d: string): boolean {
  if (!'3478'.includes(d[6])) return true;
  const now = new Date();
  const today = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  return 20000000 + Number(d.slice(0, 6)) <= today;
}
/** The birthday of a registration number (separators allowed) is a real day, not in the future. */
const rrnDay = (v: string) => {
  const d = v.replace(/\D/g, '');
  return realDay(d) && bornByToday(d);
};

// All zeros passes the sum but no tax office is 000: it is a zero run (a UUID segment, a PDF
// xref line), and learning it spreads zero variants that match inside every such run.
function brnChecksum(d: string): boolean {
  if (!/[1-9]/.test(d)) return false;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * w[i];
  sum += Math.floor((Number(d[8]) * 5) / 10);
  return (10 - (sum % 10)) % 10 === Number(d[9]);
}

// 통신판매업신고번호: year-region-serial. Regions are free-form (서울강남, 성남분당A, 서울 강남), so
// the shape alone also fits build tags and 공문 numbers (제 <year>-총무과-0012 호); require the
// 통신판매 keyword.
export const ECOM_KEY = /통신\s*판매[가-힣]*/g;
const ecomContext = (_v: string, m: RegExpExecArray): boolean => nearKeyword(ECOM_KEY, m);

// 운전면허번호: region code (11-26, 28), issue year, serial, check digits. Licenses issued before
// 2020 print a region name instead of the code (서울 12-…). Hyphenated, the 2-2-6-2 shape is rare
// enough alone; 12 bare digits (an AWS account, an order number) only next to 면허.
const LICENSE_CODE = '(?:1[1-9]|2[0-68])';
const LICENSE_REGION = '(?:서울|부산|경기(?:북부|남부)?|강원|충북|충남|전북|전남|경북|경남|제주|대구|인천|광주|대전|울산|세종)';
export const LICENSE_KEY = /(?<![가-힣])[가-힣]*면허[가-힣]*|driv(?:er'?s?|ing)[ _-]?licen[cs]e\w*/gi;

// 여권번호: M, S, R, O, D or G, then 8 digits (before 2021) or 3 digits, a letter and 4 digits.
// The shape fits plenty of other IDs (order and model numbers), so only next to 여권/passport.
// Not the Node auth library (passport.use(, passport-local); passport-number, userPassport count.
const PASSPORT_LIB = String.raw`\.(?:use|authenticate|initialize|session|serializeUser|deserializeUser|authorize)\b|-(?:local|jwt|http|oauth2?|google\w*|facebook|github\d*|kakao|naver|apple|saml|bearer|custom|strategy)\b`;
export const PASSPORT_KEY = new RegExp(String.raw`(?<![가-힣])[가-힣]*여권[가-힣]*|(?<!\w)\w*passport(?!${PASSPORT_LIB})\w*`, 'gi');
// The English word alone, for an Indian passport (india.ts): 여권 M1234567 is a Korean number cut short.
export const PASSPORT_EN_KEY = new RegExp(String.raw`(?<!\w)\w*passport(?!${PASSPORT_LIB})\w*`, 'gi');

// 사업자등록번호 without hyphens: 사업자(등록증)번호, biz_no, bizNo, "businessNumber", BRN. Not 사업자
// alone (사업자 회원 주문번호) nor "business now". Each part starts at a word start only, so a long
// word in the 400-character window is scanned once.
// Case is spelled out (biz, Biz, BIZ) instead of the i flag, so the lookahead after no and brn
// sees lower case only: bizNoList and brnNo count, bizNotice does not. (?-i:) would do the same
// but V8 misses matches with it in this pattern (businessNumber).
export const BRN_KEY = new RegExp(
  String.raw`(?<![가-힣])[가-힣]*사업자(?:\s*등록증?)?\s*번호[가-힣]*` +
    String.raw`|(?<!\w)\w*(?:${ci('biz')}|${ci('business')}|${ci('corp')})[ _-]?(?:${ci('reg')}(?:istration|ISTRATION)?[ _-]?)?` +
    String.raw`(?:${ci('no')}(?![a-z])|${ci('nos')}\b|${ci('num')}(?:ber|BER)?)\w*` +
    String.raw`|(?<![A-Za-z0-9])${ci('brn')}(?![a-z])\w*`,
  'g',
);
// A plain search before nearKeyword, over the same span (40 after: a keyword starting within 15 may
// run past it): most 10-digit numbers (timestamps) have no keyword nearby.
const BRN_HINT = /사업자|biz|business|corp|brn/i;
const brnHint = (m: RegExpExecArray) => BRN_HINT.test(m.input.slice(Math.max(0, m.index - 400), m.index + m[0].length + 40));

// 주민(등록)번호, 외국인등록(증)번호, 고객주민번호; not 입주민·거주민·이주민·원주민 번호. Identifiers:
// rrn, user_rrn, userRrn, customerRRN, jumin_no, juminNo, residentNo, resident registration,
// alien registration; not corrn or currnt (a lower-case rrn inside a word).
export const RRN_KEY = new RegExp(
  String.raw`(?:(?<![입거이원선])주민|외국인)(?:\s*등록증?)?\s*번호[가-힣]*` +
    String.raw`|(?:${word('rrn')}|${word('jumin')})(?![a-z])\w*` +
    String.raw`|(?:${word('resident')}|${word('alien')})[ _-]?(?:${ci('registration')}|${ci('reg')}|${ci('no')}|${ci('num')}(?:ber|BER)?|${ci('id')})(?![a-z])\w*`,
  'g',
);

// 건강보험증번호: 11 digits, or a type digit and 10 digits (N-NNNNNNNNNN). The shape is any order or
// phone-like number, so only next to 건강보험(증), 의료보험, 보험증, 건보 or health insurance.
// 보험증 and 건보 only at the start of a word: 조건보다, 사건보고, 보험증권 are not about it.
export const HEALTH_INS_KEY =
  /(?<![가-힣])[가-힣]*(?:건강\s*보험|의료\s*보험)[가-힣]*|(?<![가-힣])(?:보험증(?!권)[가-힣]*|건보(?:험|료|공단|번호)?(?![가-힣]))|health[ _-]?insurance\w*/gi;

// 계좌번호: 10-14 digits, bare or in 2-4 hyphenated groups; each bank has its own grouping
// (3-3-6, 4-3-6, 6-2-6, 3-4-4-2, 새마을금고 4-4-4-1, ...), and every one of them also fits order and
// phone-like numbers, so only next to an account word or a bank name. Bank names that are everyday
// words (우리 "we", 하나 "one", 기업 "company", 국민 "nation", 토스, 카카오) count only with 은행 or
// 뱅크 (any word with 은행, 뱅크 or 뱅킹 does: 토스뱅킹, 카카오뱅크; 카뱅 is the short form), 국민 also
// right after KB (KB국민, KB 국민, KB - 국민, KB    국민 or a tab when aligned in a column: up to 8
// spaces or tabs on each side of one separator, bounded so a long run stays linear; not KB국민카드,
// the card company; a spaced unit, 512 KB     국민연금 next to a number, is taken too), and IBK,
// SC제일 (IBK and SC in capitals), not inside a word or base64 (IBKR, lib_ibk, 512KB, …9IbK…),
// SC제일 unspaced (SC 제일 잘하는). KB, NH, KDB alone are units and other things too (512 KB),
// 씨티·부산·대구 places.
const ACCOUNT_KEY = /(?<![가-힣])[가-힣]*(?:계좌|입금|송금|예금주|은행|뱅크|뱅킹|카뱅|신한|농협|우체국|새마을금고|신협|수협)[가-힣]*|(?<![\w+/])(?:KB[ \t]{0,8}(?:[._/-][ \t]{0,8})?국민(?!카드)|(?-i:IBK)(?![\w+/])|(?-i:SC)제일)[가-힣]*|bank[ _-]?account\w*/gi;
// Zeros only is no one's account (a blank in a form or a fixture), and remembered it would spread
// zero runs (mask.ts learnKnownNumbers, vault.ts learnRuns) masked inside every UUID.
function accountDigits(v: string): boolean {
  const n = v.replace(/\D/g, '').length;
  return n >= 10 && n <= 14 && /[1-9]/.test(v);
}

export const KR_ID_RULES: Rule[] = [
  // 주민·외국인등록번호: valid date + gender digit; without hyphen the checksum must also match,
  // or 주민번호/RRN must be near (numbers issued since October 2020 have no check digit).
  {
    kind: 'RRN',
    basis: 'shape', // unused: the check returns the basis of each match
    re: /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-?[1-8]\d{6}(?!\d)/g,
    // Hyphenated: by its date and gender digits (shape, no checksum taken: detection.md says so).
    check: (v, m) => {
      if (!rrnDay(v)) return false;
      if (v.includes('-')) return 'shape';
      const basis = rrnChecksum(v) ? 'checksum' : nearKeyword(RRN_KEY, m) ? 'keyword' : false;
      return basis && !afterDecimalPoint(m) ? basis : false;
    },
    keyed: true,
  },
  // Other separators (a space, a dot, a slash, a hyphen with spaces around it) are as weak as
  // none: a row of numbers, a decimal or a path can line up this way, so the same condition as
  // bare digits. Not part of a longer run of numbers (1.900101.1234567, /900101/1234567/).
  {
    kind: 'RRN',
    basis: 'checksum', // unused: the check returns the basis of each match
    re: /(?<![\w./-])(?<!\d[ \t./-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[ \t]-[ \t]?|-[ \t]|[ \t]?[./][ \t]?|[ \t])[1-8]\d{6}(?![\w-]|[ \t]?[./-]?\d|[./]\w)/g,
    check: (v, m) => {
      const d = v.replace(/\D/g, '');
      if (!rrnDay(d)) return false;
      return rrnChecksum(d) ? 'checksum' : nearKeyword(RRN_KEY, m) ? 'keyword' : false;
    },
    keyed: true,
  },
  { kind: 'DRIVER_LICENSE', basis: 'shape', re: new RegExp(String.raw`(?<![\d-])${LICENSE_CODE}-\d{2}-\d{6}-\d{2}(?![\d-])`, 'g') },
  { kind: 'DRIVER_LICENSE', basis: 'shape', re: new RegExp(String.raw`(?<![가-힣])${LICENSE_REGION}[ \t]?\d{2}-\d{6}-\d{2}(?![\d-])`, 'g') },
  { kind: 'DRIVER_LICENSE', basis: 'keyword', re: new RegExp(String.raw`(?<!\d)${LICENSE_CODE}\d{10}(?!\d)`, 'g'), check: (_v, m) => nearKeyword(LICENSE_KEY, m), keyed: true },
  // Spaced (11 19 023456 78), also only next to 면허: a row of numbers can line up this way.
  { kind: 'DRIVER_LICENSE', basis: 'keyword', re: new RegExp(String.raw`(?<![\d-][ \t]?)${LICENSE_CODE} \d{2} \d{6} \d{2}(?![ \t]?[\d-])`, 'g'), check: (_v, m) => nearKeyword(LICENSE_KEY, m), keyed: true },
  // Dotted (11.19.023456.78), also only next to 면허: not part of a longer dotted run (a version).
  // Skipped where no license word is in the text at all.
  { kind: 'DRIVER_LICENSE', basis: 'keyword', re: new RegExp(String.raw`(?<!\d|\d\.|\.\.)${LICENSE_CODE}\.\d{2}\.\d{6}\.\d{2}(?!\d|\.\d)`, 'g'), check: (_v, m) => nearKeyword(LICENSE_KEY, m), keyed: true, gate: /면허|licen[cs]e/i },
  // Either case: typed into a form or a chat in lower case (m123a4567).
  // Zeros after the letter are taken too (no source of one masked; it starts with a letter, so no
  // zero run spreads from it as from the all-digit numbers below).
  { kind: 'PASSPORT', basis: 'keyword', re: /(?<![A-Za-z0-9])[MSRODG](?:\d{8}|\d{3}[A-Z]\d{4})(?![A-Za-z0-9])/gi, check: (_v, m) => nearKeyword(PASSPORT_KEY, m), keyed: true },
  { kind: 'BRN', basis: 'checksum', re: /(?<!\d)\d{3}-\d{2}-\d{5}(?!\d)/g, check: (v) => brnChecksum(v.replace(/-/g, '')) },
  // 10 bare digits pass the checksum one time in ten (timestamps, IDs): only next to 사업자번호,
  // and not inside a hash or an ID (INV-…).
  { kind: 'BRN', basis: 'both', re: /(?<![\w-])\d{10}(?![\w-])/g, check: (v, m) => brnChecksum(v) && brnHint(m) && nearKeyword(BRN_KEY, m), keyed: true },
  // 3-2-5 with dots or spaces (one separator throughout), as weak as bare digits: the same
  // condition. Not part of a longer row of the same separator (1.123.45.67890, 9 123 45 67890),
  // but after a label and a dot it is (No.123.45.67890, No.123 45 67890), a spaced one after an
  // ellipsis too (번호...123 45 67890: no dotted row goes on in spaces), and a dotted one also before
  // or after a space and a digit.
  {
    kind: 'BRN',
    basis: 'both',
    re: /(?<![\w-]|\d\.|\.\.)\d{3}\.\d{2}\.\d{5}(?![\w-]|\.\d)|(?<![\w-]|\d\.|\d )\d{3} \d{2} \d{5}(?![\w-]|[. ]\d)/g,
    check: (v, m) => brnChecksum(v.replace(/\D/g, '')) && brnHint(m) && nearKeyword(BRN_KEY, m),
    keyed: true,
    gate: BRN_HINT,
  },
  { kind: 'ECOM_REG', basis: 'keyword', re: /(?<![\d-])(?:19|20)\d{2}-[가-힣]{1,10}(?: [가-힣]{1,8})?[A-Za-z]{0,2}-\d{3,6}(?![\d-])/g, check: ecomContext, keyed: true },
  // A bare run right after "<digit>." is the fraction of a decimal (afterDecimalPoint), and one
  // inside a longer hex string is part of a hash (inHexRun).
  { kind: 'PHONE', basis: 'shape', re: /(?<![\d+])(?:\+82[-\s]?1[016789]|01[016789])[-\s.]?\d{3,4}[-\s.]?\d{4}(?!\d)/g, check: (v, m) => !(/^\d+$/.test(v) && (afterDecimalPoint(m) || inHexRun(m))) },
  { kind: 'PHONE', basis: 'shape', re: /(?<!\d)0(?:2|[3-6][1-5]|70)-\d{3,4}-\d{4}(?!\d)/g },
  // Digits only, where no other number has the shape: 070 or an area code of three digits with 8
  // more (11 digits, like 010… which the mobile rule takes bare), the 11-digit 050X personal numbers
  // (not 12: an AWS account ID can be 0502… to 0508… too), and 02
  // with 7 more (9 digits). Not 02 + 8 or a three-digit area code + 7 (10 digits): an ISBN-10 written
  // without hyphens has that shape (0201…, 0321…, 0521…; docs/detection.md). Not after a digit and
  // a dot (a decimal: 0.03112345678); after a label and a dot it is (Tel.03112345678).
  { kind: 'PHONE', basis: 'shape', re: /(?<![\w+-]|\d\.)(?:0(?:[3-6][1-5]|70)\d{8}|050[2-8]\d{7}|02\d{7})(?![\w-])/g },
  // A hyphen with spaces around it (02 - 1234 - 5678, 010 -1234- 5678, +82 - 10 - …, (02) - …), the
  // other separator a space or a dot too (02 - 1234 5678), a
  // rule of its own so the ones above keep what they take (inside their regexes the spaced hyphen
  // took a number's first part after "02 - " and cut it).
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?<![\d+])(?:\(?\+82\)?[ \t]{0,3}(?:-[ \t]{0,3})?(?:1[016789]|2|[3-6][1-5]|70)|\(?0(?:1[016789]|2|[3-6][1-5]|70|50[2-8])\)?)(?:[ \t]{0,3}-[ \t]{0,3}|[ .\t\u00a0])?\d{3,4}(?:[ \t]{0,3}-[ \t]{0,3}|[ .\t\u00a0])\d{4}(?!\d)/g,
    check: (v) => /[ \t]-|-[ \t]/.test(v),
  },
  // The other ways a number is written: a dot, a space (a no-break space or a tab too) or a hyphen
  // after each part, mixed (02.1234.5678, 031 123-4567), the 050X personal numbers (0505-123-4567),
  // and the area code or a mobile prefix in parentheses, or closed only: (02) 1234-5678,
  // (02)-1234-5678, (010) 1234-5678, 02)1234-5678, 010)1234-5678. Not after or before a digit; the closed-only form not after （ (the rule below takes （02)…).
  // Written with dots only, not after a digit and a dot nor before a dot and a digit either (a
  // version or an IP: 1.02.1234.5678); other separators are no version (1.02 1234 5678 is caught).
  // Also caught, not filtered: a spaced number inside a longer row of numbers (1 02 1234 5678 9),
  // not seen in real text, and three groups of an xxd/hexdump line that read as one (about one line
  // in 300 of xxd output; the mobile rule above already does the same in hexdump output, and a
  // filter would drop Phone02 1234 5678).
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?:(?<!\d)0(?:2|[3-6][1-5]|70|50[2-8])[-. \t\u00a0]\d{3,4}[-. \t\u00a0]|(?:\(0(?:2|[3-6][1-5]|70|50[2-8]|1[016789])|(?<![\d(（])0(?:2|[3-6][1-5]|70|50[2-8]|1[016789]))\)[- \t\u00a0]?\d{3,4}[-. \t\u00a0]?)\d{4}(?!\d)/g,
    check: (v, m) => /[^\d.]/.test(v) || (!/\d\.$/.test(m.input.slice(Math.max(0, m.index - 2), m.index)) && !/^\.\d/.test(m.input.slice(m.index + v.length, m.index + v.length + 2))),
  },
  // The same with fullwidth parentheses, as Korean and Japanese input methods and HWP write them
  // (（02）…, 02）…, one of them ASCII: （02)…, (02）…), and an ideographic space after them.
  // decode.ts does not fold （） (everyday CJK punctuation: nearly every Chinese or Japanese string
  // would be decoded), so a rule of its own, gated on either.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?:（0(?:2|[3-6][1-5]|70|50[2-8]|1[016789])[)）]|(?<![\d（])0(?:2|[3-6][1-5]|70|50[2-8]|1[016789])）)[- \t\u00a0\u3000]?\d{3,4}[-. \t\u00a0\u3000]?\d{4}(?!\d)/g,
    gate: /[（）]/,
  },
];

export const KR_HEALTH_INS_RULES: Rule[] = [
  // After PHONE: an 11-digit mobile number next to 건강보험 stays a PHONE.
  // Zeros only is no one's, and remembered it would spread zero runs (see accountDigits).
  { kind: 'HEALTH_INS', basis: 'keyword', re: /(?<![\w-]|\d\.)(?:\d-\d{10}|\d{11})(?![\w-])/g, check: (v, m) => /[1-9]/.test(v) && nearKeyword(HEALTH_INS_KEY, m), keyed: true },
];

// A spaced run of numbers is weaker evidence than a hyphenated one: rows of years, counts and
// amounts line up the same way next to 은행 (시중은행 연도별 2022 2023 2024). So only 3-4 groups of
// unequal lengths, not thousands (12 345 678), not a date (2024 12 01 …), and a one-digit group
// only as the last of 새마을금고's 4-4-4-1. A spaced 4-4-4 number (some 토스뱅크 accounts) is
// given up for that. A date written day or month first (01 12 2024 …) is no account either.
function spacedAccount(v: string): boolean {
  const g = v.split(' ');
  if (g.every((x) => x.length === g[0].length)) return false;
  if (g.slice(1).every((x) => x.length === 3)) return false;
  if (g[g.length - 1].length === 1 && g.map((x) => x.length).join('-') !== '4-4-4-1') return false;
  if (/^(?:19|20)\d\d$/.test(g[0]) && /^(?:0[1-9]|1[0-2])/.test(g[1])) return false;
  if (/^(?:0[1-9]|[12]\d|3[01])$/.test(g[0]) && /^(?:0[1-9]|[12]\d|3[01])$/.test(g[1]) && /^(?:19|20)\d\d$/.test(g[2])) return false;
  return true;
}

// A unit after the run makes it an amount or a count (카카오뱅크 NNNNNN NNNN억원, NNNN NN NNNNNN건,
// NNN NNNNN NNNN명). Written right after the digits, a unit letter is a unit whatever follows
// (원이요, 만큼, 년간), except 건데·건가 (것인데, 것인가). After a space, only 원·개·년(도)·명, with or
// without a 만·억·천… prefix, on their own or with one particle or ending count, so a word or name
// that starts with those letters may follow an account (원래, 조만간, 조회, 개인, 조은비, 원도윤);
// 명의 is the account holder, and a spaced 건 is "the matter" (… 건 확인 부탁드립니다). Endings that
// make other words with 원 are left out (원가, 원대, 원당, 원로). The list is closed: an ending not
// on it (원이라고) keeps the run an account, failing toward masking.
const PARTICLE =
  '(?:이|을|를|은|는|의|에|에서|에게|도|만|과|와|으로|씩|까지|부터|정도|가량|어치|짜리|만큼|간|째|이다|이고|이며|이면|이나|이라|이요|요|임|입니다|이에요|예요)?';
const UNIT_AFTER = new RegExp(
  `^(?:[만억조천백십]*[원개년명]|[만억조천백십]|건(?![데가]))` +
    `|^ {1,8}(?:[만억조천백십]*(?:원|개|년도|년)${PARTICLE}|[만억조천백십]*명${PARTICLE.replace('|의|', '|')})(?![가-힣])` +
    `|^ {0,8}(?:[%$]|(?:달러|USD|KRW|EUR|bp|ms)(?![A-Za-z가-힣]))`,
);
function unitAfter(m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  return UNIT_AFTER.test(m.input.slice(end, end + 20));
}

export const KR_ACCOUNT_RULES: Rule[] = [
  // After PHONE, BRN and CARD: a number that is one of those keeps that kind.
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    // not inside a hash or address; a one-digit last group only in 새마을금고's 4-4-4-1
    re: /(?<![\w-])(?:\d{2,6}(?:-\d{2,7}){1,3}|\d{4}-\d{4}-\d{4}-\d)(?![\w-])|(?<![\w-])\d{10,14}(?![\w-])/g,
    check: (v, m) => accountDigits(v) && nearKeyword(ACCOUNT_KEY, m),
    keyed: true,
  },
  // The same groups with dots (110.123.456789, 새마을금고 4.4.4.1), next to an account word too, after
  // a label and a dot too (계좌번호.110…). Not part of a longer dotted run (a version), not a date (2024.12.01.1530: year then month, as the spaced rule), and
  // not four parts of 255 or less (an address: the IP rule keeps it, and its kind restores to
  // network commands).
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?<![\w-]|\d\.|\.\.)(?:\d{2,6}(?:\.\d{2,7}){1,3}|\d{4}\.\d{4}\.\d{4}\.\d)(?![\w-]|\.\d)/g,
    check: (v, m) => {
      const g = v.split('.');
      if (/^(?:19|20)\d\d$/.test(g[0]) && /^(?:0?[1-9]|1[0-2])$/.test(g[1])) return false;
      if (g.length === 4 && g.every((x) => x.length <= 3 && Number(x) <= 255)) return false;
      return accountDigits(v) && nearKeyword(ACCOUNT_KEY, m);
    },
    keyed: true,
  },
  // The same groups one space apart, as typed in a chat or read aloud (NNN NNNNNN NN NNN 기업은행):
  // the whole run of numbers or nothing: not right after or before another number, across up to 8
  // spaces (bounded, so a long run of spaces stays linear) with at most one - or ~ between (a
  // range), or right next to a slash, decimal point, comma or colon; not before brackets holding
  // one number, date or amount and nothing else (12.5%), (3건), (2024.12.01). A spaced slash
  // separates items (계좌 … / 연락처 …). Not after + (+82 10 … is a PHONE), $ or ₩ (an amount). A
  // tab is a column, not part of the run (계좌<TAB>날짜), and a list number "1. " or a dash before a
  // name is no number. No unit after it (unitAfter).
  {
    kind: 'BANK_ACCOUNT',
    basis: 'keyword',
    re: /(?<![\w+$₩-])(?<!\d[.,:/])(?<!\d(?: {0,8}[-~])? {0,8})\d{2,6}(?: \d{2,7}){1,2} \d{1,7}(?![\w-])(?![.,:/]\d)(?!(?: {0,8}[-~])? {0,8}\d)(?! {0,8}\( {0,8}(?:약 ?|[+₩$~-])?\d[\d.,:/%]{0,16}(?:[만억조천백십]*(?:원|건|개|명|년)|[만억조천백십]+|%p)? {0,8}\))/g,
    check: (v, m) => accountDigits(v) && spacedAccount(v) && !unitAfter(m) && nearKeyword(ACCOUNT_KEY, m),
    keyed: true,
  },
];

// Vehicle plates (자동차 등록번호판): 2 or 3 digits, the use letter, 4 digits (12가 3456, 123가 4567),
// or the older form with the region (서울 12 가 3456). Spaces between the parts as said in a chat
// (KDPII writes them that way). The use letters are the private, commercial, delivery and rental
// ones; military plates, diplomatic ones (외교 123-456) and plates of other countries are not
// taken. What a news corpus and Korean Wikipedia held in this shape, left out:
// - after a letter, digit, dot, dash or slash (part of a longer token), or glued to a Hangul word
//   (코로나19로 2000여 명, 제98호 1895: an issue number then a year). The region form is the one
//   glued plate. Right after an escaped \n, \r or \t (a line or cell of a JSON string) it is a
//   start, as for the secret rules (detect.ts after RULES);
// - before a dash (516로 3041-24, a road address) or, glued and past a 여, before 억·만·원 (14조
//   8000억원, 17조 8000여억, 15조3758원: 조 is a use letter), 년 (204주 2012년) or 패 (65무 1138패,
//   a record). A word after a space stays (12가 3456 원래). Left in: 284호 3310두 (head of
//   cattle), once in 29M characters of news;
// - glued, near a court word: a case number (대법원 … 선고 96도3376 판결, 도·다·노·누 are use
//   letters). A case number is never spaced, so a spaced plate near those words stays a plate;
// - ending in 0000 (00가0000, the blank in a form).
const PLATE_USE = '가나다라마거너더러머버서어저고노도로모보소오조구누두루무부수우주아바사자배하허호';
const PLATE_REGION = '서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주';
const COURT_KEY = /판결|선고|법원|대판|판례|사건번호|전원합의체|원심/g;
export const KR_PLATE_RULES: Rule[] = [
  {
    kind: 'PLATE',
    basis: 'shape',
    re: new RegExp(String.raw`(?:(?<![\w.\-/가-힣])|(?<=\\[nrt]))(?:(?:${PLATE_REGION})[ \t]?\d{1,2}|\d{2,3})[ \t]?[${PLATE_USE}][ \t]?\d{4}(?![\d-]|여?[억만원년패])`, 'g'),
    check: (v, m) => !v.endsWith('0000') && (/[ \t]/.test(v) || !nearKeyword(COURT_KEY, m)),
  },
];
