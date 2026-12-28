// Variant check for `npm run verify -- --variants`: the leak-test fixture's values come back in
// other forms (encoded, colored, split, re-grouped, ...), and the fake upstream's body is searched
// for each value by checks written here and in leak-test, sharing no code with the masking.
// Two situations: first sight (the files with each value in the variant form) and after learning
// (the plain files first, then a later message listing the values in the variant form, with no
// key names around them: what needs context is then masked only through what the vault remembers). Every (variant,
// situation, kind) is expected to be masked unless KNOWN lists it with the docs/detection.md item
// that says it is not caught. A leak not in KNOWN fails; so does a KNOWN entry any of whose
// listed names (or, with no names, all of whose values) no longer leaks (the gap was fixed: drop
// the entry and the doc item). Not reported: a fix for some values of a listed kind, for some
// values of an entry with no names, or for a `maybe` value. An entry with `when` is checked only
// on seeds where some value meets it (none of npm test's seeds, for the hex DB password).

import { createProxy } from '../src/proxy.ts';
import { hintOf, makeFixture, needles, partialMatchers, type Fixture, type Planted } from './leak-test.ts';

export const SITUATIONS = ['처음 봄', '기억한 뒤'] as const;
export type Situation = (typeof SITUATIONS)[number];
export const VARIANT_PLACES = ['메시지', '도구 결과'] as const;
export type VariantPlace = (typeof VARIANT_PLACES)[number];

export interface Variant {
  name: string;
  /** The value in this form (value variants), or */
  value?: (v: string) => string;
  /** the whole text in this form (text variants). */
  text?: (t: string) => string;
  /** Kinds it applies to (all by default): a re-grouped secret or an upper-cased key is another value. */
  kinds?: readonly string[];
  /** Undoes the variant in a sent string, so a part of the value can be found. */
  undo?: (s: string) => string;
}

const NUMBER_KINDS = ['RRN', 'PHONE', 'CARD', 'BANK_ACCOUNT', 'SSN', 'ITIN', 'EIN'];
/** Kinds written with separators: the numbers, the Medicare number (4-3-4 on the card) and the Aadhaar (4-4-4). */
const SPLIT_KINDS = [...NUMBER_KINDS, 'MBI', 'AADHAAR'];
const CASELESS_KINDS = ['DICT', 'DOMAIN', 'EMAIL'];

const ESC = String.fromCharCode(27);
const ZWSP = String.fromCharCode(0x200b);
const C1_CSI = String.fromCharCode(0x9b);
/** HTML entities for every character but ASCII letters and digits. */
const htmlSymbols = (v: string) => [...v].map((c) => (/[A-Za-z0-9]/.test(c) ? c : `&#${c.codePointAt(0)};`)).join('');
const unHtml = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const hex2 = (b: number) => b.toString(16).padStart(2, '0');
const bytes = (s: string) => [...Buffer.from(s, 'utf8')];

const percentDecode = (s: string) =>
  s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
const fromBytes = (re: RegExp, s: string) => s.replace(re, (m) => Buffer.from((m.match(/[0-9A-Fa-f]{2}(?![0-9A-Fa-f])/g) ?? []).map((h) => parseInt(h, 16))).toString('utf8'));
const jsonUnescape = (s: string) =>
  s.replace(/\\(?:u([0-9A-Fa-f]{4})|(["\\/bfnrt]))/g, (_, u: string, c: string) =>
    u ? String.fromCharCode(parseInt(u, 16)) : ({ b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' } as Record<string, string>)[c] ?? c,
  );
/**
 * A run decoded from each of its first `step` characters, one decoding per line: the proxy may
 * mask a piece inside an encoded value, and what is left on each side starts anywhere.
 */
const atOffsets = (run: string, step: number, decode: (s: string) => Buffer) =>
  Array.from({ length: step }, (_, i) => decode(run.slice(i, i + Math.floor((run.length - i) / step) * step)).toString('utf8')).join('\n');
const unBase64 = (s: string) => s.replace(/[A-Za-z0-9+/]{8,}={0,2}/g, (m) => atOffsets(m, 4, (x) => Buffer.from(x, 'base64')));
/** A cut at or before `at`, never inside a %XX escape (a character there is its own variant below). */
const cutAt = (v: string, at: number) => {
  while (at > 0 && /%[0-9A-Fa-f]?$/.test(v.slice(0, at))) at--;
  return at;
};
const zeroWidth = (v: string) => {
  const at = cutAt(v, Math.min(3, v.length - 1));
  return v.slice(0, at) + ZWSP + v.slice(at);
};
/**
 * The value URL-encoded, with `ins` after the first hex digit of its first %XX escape. Values
 * already written with escapes and values the encoding leaves alone stay as they are.
 */
const insideEscape = (ins: string) => (v: string) => {
  if (/%[0-9A-Fa-f]{2}/.test(v)) return v;
  const e = encodeURIComponent(v);
  const i = e.indexOf('%');
  return i < 0 ? v : e.slice(0, i + 2) + ins + e.slice(i + 2);
};
/** What `grep --color` writes when the search matched the middle of the value. */
const grepColor = (v: string) => {
  if (v.length <= 8) return v;
  const a = cutAt(v, 4);
  const b = Math.max(a + 1, cutAt(v, 10));
  return `${v.slice(0, a)}${ESC}[01;31m${ESC}[K${v.slice(a, b)}${ESC}[m${ESC}[K${v.slice(b)}`;
};

export const VARIANTS: readonly Variant[] = [
  { name: 'URL 인코딩', value: encodeURIComponent, undo: percentDecode },
  { name: '영숫자 밖 전부 %XX', value: (v) => v.replace(/[^A-Za-z0-9]/g, (c) => bytes(c).map((b) => '%' + hex2(b).toUpperCase()).join('')), undo: percentDecode },
  { name: 'URL 두 번 인코딩', value: (v) => encodeURIComponent(encodeURIComponent(v)), undo: (s) => percentDecode(percentDecode(s)) },
  { name: 'HTML &#NN; 글자마다', value: (v) => [...v].map((c) => `&#${c.codePointAt(0)};`).join(''), undo: unHtml },
  { name: '\\xNN 글자마다', value: (v) => bytes(v).map((b) => '\\x' + hex2(b)).join(''), undo: (s) => fromBytes(/(?:\\x[0-9A-Fa-f]{2})+/g, s) },
  { name: '8진 \\NNN 글자마다', value: (v) => bytes(v).map((b) => '\\' + b.toString(8).padStart(3, '0')).join(''), undo: (s) => s.replace(/(?:\\[0-3][0-7]{2})+/g, (m) => Buffer.from(m.slice(1).split('\\').map((o) => parseInt(o, 8))).toString('utf8')) },
  // `sed -n l` folds a long line with a backslash at the end of each piece.
  { name: 'sed -n l 줄 이음', value: (v) => (v.length < 8 ? v : `${v.slice(0, cutAt(v, Math.floor(v.length / 2)))}\\\n${v.slice(cutAt(v, Math.floor(v.length / 2)))}`), undo: (s) => s.replace(/\\\n/g, '') },
  // The same fold inside a JSON string (shell code in JSON, jq without -r): \\ then \n, as written.
  { name: 'JSON 문자열 속 줄 이음', value: (v) => (v.length < 8 ? v : `${v.slice(0, cutAt(v, Math.floor(v.length / 2)))}\\\\\\n${v.slice(cutAt(v, Math.floor(v.length / 2)))}`), undo: (s) => s.replace(/\\\\\\n/g, '') },
  { name: '\\uXXXX 글자마다', value: (v) => [...v].map((c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join(''), undo: jsonUnescape },
  { name: '전각 영숫자', value: (v) => v.replace(/[A-Za-z0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)), undo: (s) => s.normalize('NFKC') },
  { name: '색 코드로 감쌈', value: (v) => `${ESC}[32m${v}${ESC}[0m`, undo: (s) => s.replace(/\x1b\[[0-9;]*[mK]/g, '') },
  { name: 'grep 색 코드가 값 중간에', value: grepColor, undo: (s) => s.replace(/\x1b\[[0-9;]*[mK]/g, '') },
  { name: '보이지 않는 글자 끼움', value: zeroWidth, undo: (s) => s.split(ZWSP).join('') },
  { name: 'URL 인코딩의 %XX 가운데에 보이지 않는 글자', value: insideEscape(ZWSP), undo: (s) => percentDecode(s.split(ZWSP).join('')) },
  { name: 'URL 인코딩의 %XX 가운데에 색 코드', value: insideEscape(`${ESC}[m${ESC}[K`), undo: (s) => percentDecode(s.replace(/\x1b\[[0-9;]*[mK]/g, '')) },
  // An unfinished terminal code right before an encoded value: once the value is known, its
  // encoded form must be masked whatever comes before it.
  { name: 'ESC( 바로 뒤 HTML 인코딩', value: (v) => `${ESC}(${htmlSymbols(v)}`, undo: unHtml },
  { name: '\\u001b[ 바로 뒤 URL 인코딩', value: (v) => `\\u001b[${encodeURIComponent(v)}`, undo: percentDecode },
  { name: 'C1 바로 뒤 HTML 인코딩', value: (v) => `${C1_CSI}${htmlSymbols(v)}`, undo: unHtml },
  // A bare JSON string starting with the column names (`jq` without -r) and a JSON log line
  // holding a JSON object are two gaps; each has its own variant so a fix for one is reported on
  // its own. The doubly escaped text starts with a line of its own, so its tables do not start
  // right after the escaped object head (a separate gap: a table after another key).
  { name: '파일 전체를 맨 JSON 문자열로', text: (t) => JSON.stringify(t), undo: jsonUnescape },
  { name: '파일 전체를 JSON 객체 안에 두 번 이스케이프', text: (t) => JSON.stringify({ log: JSON.stringify({ content: 'export\n' + t }) }), undo: (s) => jsonUnescape(jsonUnescape(s)) },
  { name: '구분자 뺌', value: (v) => v.replace(/[- ]/g, ''), kinds: SPLIT_KINDS },
  { name: '하이픈을 공백으로', value: (v) => v.replace(/-/g, ' '), kinds: SPLIT_KINDS },
  { name: '하이픈을 점으로', value: (v) => v.replace(/-/g, '.'), kinds: SPLIT_KINDS },
  { name: '대문자', value: (v) => v.toUpperCase(), kinds: CASELESS_KINDS },
  { name: '16자마다 줄바꿈', value: (v) => v.replace(/(.{16})(?=.)/g, '$1\n'), undo: (s) => s.replace(/\n/g, '') },
  { name: 'base64', value: (v) => Buffer.from(v).toString('base64'), undo: unBase64 },
  { name: '16진', value: (v) => Buffer.from(v).toString('hex'), undo: (s) => s.replace(/[0-9a-f]{8,}/g, (m) => atOffsets(m, 2, (x) => Buffer.from(x, 'hex'))) },
  // The whole file in base64 (`base64 .env`, a data: URI): each value starts at whatever byte offset
  // the file puts it, so its base64 does not line up with the groups of four.
  { name: '파일 전체를 base64로', text: (t) => Buffer.from(t).toString('base64'), undo: unBase64 },
  { name: '파일 전체를 data:text URI로', text: (t) => `data:text/plain;base64,${Buffer.from(t).toString('base64')}`, undo: unBase64 },
];

/** A known gap: these values leak in this variant (and situation), as the docs/detection.md item says. */
export interface Known {
  variant: string;
  situation?: Situation;
  /**
   * Which values: a kind (`CARD`) or one fixture value (`SECRET/DB 비밀번호`); all by default.
   * Each name listed must still leak at least once in the row, so a fix for one name is reported
   * while others still leak (a fix for some values of one kind is not).
   */
  values?: readonly string[];
  /** Values that may leak or not depending on how they start (covered, but not required to leak). */
  maybe?: readonly string[];
  /** With no `values`: names the entry does not cover (they are masked today, so a leak is a defect). */
  except?: readonly string[];
  /** Only values for which this holds are covered (and, if listed in `values`, must leak). */
  when?: (p: Planted) => boolean;
  /** Text of the docs/detection.md "잡지 않는 것" item (a test checks it is there). */
  doc: string;
}

const TABLE_KINDS = ['PASSPORT', 'BANK_ACCOUNT', 'HEALTH_INS', 'DRIVER_LICENSE'];
/**
 * Values found only with something before them (a column name, a host, `sig=`) that an
 * unfinished terminal code cuts off. Format keys and seed phrases are found alone, so they are
 * not here: a leak of one is a defect.
 */
const CONTEXT = ['AWS_ACCOUNT', 'LINK_ID', 'PASSPORT', 'HEALTH_INS', 'DRIVER_LICENSE', 'SECRET/Azure SAS 서명'];

/**
 * Values the variant changes whose URL encoding has an escape (the SAS signature is already
 * written with escapes, so the variant leaves it alone), but the AWS secret, found by its key at
 * first sight. The US office phone's parentheses and space are escapes, as the spaces of the Indian
 * Aadhaar (4-4-4) and mobile (5-5) and of the UK NINO (2-2-2-1), NHS number (3-3-4), VAT number,
 * mobile (5-6) and UTR (5-5), the Australian TFN (3-3-3), ABN (2-3-3-3), Medicare number (4-5-1),
 * IHI (4-4-4-4) and mobile (4-3-3), the Canadian SIN (3-3-3) and health number (4-3-3), and the @ of
 * the Indian UPI ID as an email's.
 */
const SPLIT_ESCAPE = ['DICT', 'EMAIL', 'HANDLE', 'PHONE/미국 사무실 전화', 'AADHAAR', 'PHONE/인도 휴대전화', 'UPI', 'NINO', 'NHS', 'VAT', 'PHONE/영국 휴대전화', 'UTR', 'TFN', 'ABN', 'MEDICARE', 'IHI', 'PHONE/호주 휴대전화', 'SIN', 'HCN', 'SECRET/시드 문구(24단어)'];

/** A remembered seed phrase is found by its words in order whatever stands between them (mask.ts learnKnownPhrases). */
const notSeed = (names: readonly string[]) => names.filter((n) => n !== 'SECRET/시드 문구(24단어)');
/** Values longer than 16 characters, cut by the line breaks (the Instagram account only at the line break inside its name). */
const WRAPPED = ['DOMAIN', 'EMAIL', 'WALLET', 'SECRET/AWS 비밀 액세스 키', 'SECRET/AWS 액세스 키 ID', 'SECRET/Anthropic API 키', 'SECRET/Azure SAS 서명', 'SECRET/GitHub 토큰', 'SECRET/WIF 개인키', 'SECRET/시드 문구(24단어)', 'SECRET/로그 속 API 키(따옴표)', 'SECRET/JSON 로그 속 토큰', 'SECRET/로그에 찍힌 Bearer 토큰'];

export const KNOWN: readonly Known[] = [
  { variant: '파일 전체를 맨 JSON 문자열로', situation: '처음 봄', values: TABLE_KINDS, doc: '열 이름 줄로 시작하는 맨 JSON 문자열 속의 표' },
  { variant: '파일 전체를 JSON 객체 안에 두 번 이스케이프', situation: '처음 봄', values: TABLE_KINDS, doc: '두 번 이스케이프한 JSON 문자열 속의 표' },
  { variant: 'URL 인코딩의 %XX 가운데에 보이지 않는 글자', situation: '처음 봄', values: SPLIT_ESCAPE, doc: '이스케이프 가운데에 보이지 않는 글자나 색 코드가 끼어든 값' },
  // A remembered Australian ABN (2-3-3-3) whose first two digits are 20: the split escape's own hex
  // digits (2 and 0 of %20) and the groups after it spell its digits, so that run is masked as it.
  { variant: 'URL 인코딩의 %XX 가운데에 보이지 않는 글자', situation: '기억한 뒤', values: [...notSeed(SPLIT_ESCAPE), 'SECRET/AWS 비밀 액세스 키'], maybe: ['ABN'], doc: '이스케이프 가운데에 보이지 않는 글자나 색 코드가 끼어든 값' },
  { variant: 'URL 인코딩의 %XX 가운데에 색 코드', situation: '처음 봄', values: SPLIT_ESCAPE, doc: '이스케이프 가운데에 보이지 않는 글자나 색 코드가 끼어든 값' },
  { variant: 'URL 인코딩의 %XX 가운데에 색 코드', situation: '기억한 뒤', values: [...notSeed(SPLIT_ESCAPE), 'SECRET/AWS 비밀 액세스 키'], maybe: ['ABN'], doc: '이스케이프 가운데에 보이지 않는 글자나 색 코드가 끼어든 값' },
  // The AWS account after ESC( is masked on a few seeds (2 of the first 400), so it may go either way.
  // The US office phone is found by its opening parenthesis, which the unfinished code takes.
  // The code takes the Bearer token's first character; the rest, under 40 characters, can read as
  // words (detect.ts wordShare) and go out whole (1 seed of the first 400).
  // The Canadian account (7 digits) loses its first digit to the code: 6 are too few for an account.
  { variant: 'ESC( 바로 뒤 HTML 인코딩', situation: '처음 봄', values: [...CONTEXT.filter((n) => n !== 'AWS_ACCOUNT'), 'PHONE/미국 사무실 전화', 'BANK_ACCOUNT/캐나다 계좌번호'], maybe: ['AWS_ACCOUNT', 'SECRET/로그에 찍힌 Bearer 토큰'], doc: '끝 글자 없이 끝난 터미널 코드' },
  // A value starting with m or K, after any digits, ends the code as a color, so only that start
  // goes out (the log password and Bearer token on 18 seeds of the first 400).
  { variant: '\\u001b[ 바로 뒤 URL 인코딩', situation: '처음 봄', values: [...CONTEXT, 'BANK_ACCOUNT'], maybe: ['SECRET/AWS 비밀 액세스 키', 'SECRET/DB 비밀번호', 'SECRET/로그 속 DB 비밀번호', 'SECRET/로그에 찍힌 Bearer 토큰'], doc: '끝 글자 없이 끝난 터미널 코드' },
  { variant: 'C1 바로 뒤 HTML 인코딩', situation: '처음 봄', values: [...CONTEXT, 'BANK_ACCOUNT', 'SECRET/로그에 찍힌 Bearer 토큰'], doc: '끝 글자 없이 끝난 터미널 코드' },
  // An EIN is found with a hyphen or bare only; remembered, its other spellings are masked.
  { variant: '하이픈을 공백으로', situation: '처음 봄', values: ['EIN'], doc: '공백이나 점으로 나눈 EIN' },
  { variant: '하이픈을 점으로', situation: '처음 봄', values: ['EIN'], doc: '공백이나 점으로 나눈 EIN' },
  // A Medicare number is found bare or with dashes only; remembered, other spellings are not learned
  // (mask.ts learnKnownNumbers takes digits only).
  { variant: '하이픈을 공백으로', values: ['MBI'], doc: '공백이나 점으로 나눈 Medicare 번호' },
  { variant: '하이픈을 점으로', values: ['MBI'], doc: '공백이나 점으로 나눈 Medicare 번호' },
  // (415)5552671: the area code's parentheses stay, the rest runs together.
  { variant: '구분자 뺌', values: ['PHONE/미국 사무실 전화'], doc: '지역번호 괄호 뒤를 모두 붙여 쓴 번호' },
  // A card is masked when its first 13 digits (before the break after 16 characters) pass the check
  // digit as a 4-4-4-1 card; its last 3 digits then go out but read as masked. So is an Australian
  // IHI (4-4-4-4, 19 characters) when its first 13 digits pass the card rule's check.
  { variant: '16자마다 줄바꿈', situation: '처음 봄', values: [...WRAPPED, 'HANDLE/인스타그램 계정'], maybe: ['CARD', 'IHI'], doc: '줄바꿈으로 나뉜 값' },
  { variant: '16자마다 줄바꿈', situation: '처음 봄', values: TABLE_KINDS, doc: '한 칸이 줄바꿈으로 나뉜 표' },
  { variant: '16자마다 줄바꿈', situation: '기억한 뒤', values: [...WRAPPED, 'HANDLE/인스타그램 계정'], maybe: ['CARD', 'IHI'], doc: '줄바꿈으로 나뉜 값' },
];

export type Outcome = 'masked' | 'leaked' | 'partial';

export interface VariantRow {
  variant: string;
  situation: Situation;
  place: VariantPlace;
  /** Values the variant changed, and values searched (all but NONE). */
  changed: number;
  checked: number;
  masked: number;
  /** Leaks not in KNOWN, as hints. */
  leaked: string[];
  partial: string[];
  /** Leaks KNOWN expects, as hints. */
  known: string[];
  /** KNOWN entries for this row found fixed: a listed name that no longer leaks, or (no names) no value leaking. */
  fixed: string[];
  /** Set when the proxy refused the request (it failed closed: nothing was sent). */
  blocked?: string;
}

const applies = (v: Variant, p: Planted) => p.kind !== 'NONE' && (!v.kinds || v.kinds.includes(p.kind));
const formOf = (v: Variant, p: Planted) => (v.value && applies(v, p) ? v.value(p.value) : p.value);

const inRow = (k: Known, variant: string, situation: Situation) => k.variant === variant && (!k.situation || k.situation === situation);
/** The entry of `values` that names this value, '' when the entry covers every value, undefined when it does not cover it. */
const keyOf = (k: Known, p: Planted): string | undefined => {
  if (k.when && !k.when(p)) return undefined;
  const names = [`${p.kind}/${p.what}`, p.kind];
  if (!k.values) return names.some((n) => k.except?.includes(n)) ? undefined : '';
  return names.find((n) => k.values!.includes(n) || k.maybe?.includes(n));
};

/** Every string in a parsed body. */
function strings(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) for (const v of node) strings(v, out);
  else if (node && typeof node === 'object') for (const v of Object.values(node)) strings(v, out);
  return out;
}

/**
 * Runs of a value that still identify it, for kinds leak-test's partialMatchers checks only whole
 * (an account name, an email's local part, a word) or not at all (an IP, a wallet, a link ID):
 * values cut by codes or line breaks are often masked only in part.
 */
function pieces(p: Planted): RegExp[] {
  const runs = (s: string, n: number, flags = '') => {
    const out = new Set<string>();
    for (let i = 0; i + n <= s.length; i++) out.add(s.slice(i, i + n));
    return [...out].map((w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags));
  };
  const v = p.value;
  switch (p.kind) {
    case 'PRIVATE_IP':
      return runs(v.replace(/^\d+\./, ''), 7);
    case 'WALLET':
    case 'LINK_ID':
      return runs(v, 7);
    case 'HANDLE':
      return runs(v.slice(v.lastIndexOf('/') + 1), 6, 'i');
    case 'EMAIL':
      return runs(v.split('@')[0], 6, 'i');
    case 'DICT':
    case 'DOMAIN':
      return (v.match(/[A-Za-z0-9]{6,}/g) ?? []).filter((w) => !/^(project|example|intra)$/i.test(w)).flatMap((w) => runs(w, 6, 'i'));
    default:
      return [];
  }
}

/** The value found whole or in part in the sent strings (as sent, and with the variant undone). */
export function outcomeOf(variant: Variant, p: Planted, sent: string[]): Outcome {
  const caseless = CASELESS_KINDS.includes(p.kind);
  const fold = (s: string) => (caseless ? s.toLowerCase() : s);
  const form = fold(formOf(variant, p));
  const forms = new Set([form, fold(JSON.stringify(form).slice(1, -1)), ...needles(p)]);
  const all = [...sent, ...(variant.undo ? sent.map(variant.undo) : [])];
  if (all.some((s) => [...forms].some((n) => fold(s).includes(n)))) return 'leaked';
  const parts = [...partialMatchers(p), ...pieces(p)];
  return all.some((s) => parts.some((re) => re.test(s))) ? 'partial' : 'masked';
}

const TOOL_ID = 'toolu_variants_1';

function requestFor(place: VariantPlace, texts: string[]): Record<string, unknown> {
  const base = { model: 'claude-verify', max_tokens: 16 };
  const content = texts.join('\n\n');
  if (place === '메시지') return { ...base, messages: [{ role: 'user', content }] };
  return {
    ...base,
    messages: [
      { role: 'user', content: '파일을 읽어 주세요.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: TOOL_ID, name: 'Read', input: { file_path: '/tmp/variants/all.txt' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: TOOL_ID, content }] },
    ],
  };
}

/** The files with each value in the variant form (value variants), or the files in the variant form (text variants). */
function variantFiles(fx: Fixture, variant: Variant): string[] {
  return Object.values(fx.files).map((file) => {
    if (variant.text) return variant.text(file);
    let out = file;
    // Longest first, so a value inside another (a domain inside a host name) does not cut it.
    for (const p of [...fx.values].sort((a, b) => b.value.length - a.value.length)) if (applies(variant, p)) out = out.split(p.value).join(formOf(variant, p));
    return out;
  });
}

/** The values in the variant form, one per line, with nothing around them. */
function variantList(fx: Fixture, variant: Variant): string {
  const list = fx.values.filter((p) => applies(variant, p)).map((p) => `- ${formOf(variant, p)}`).join('\n');
  return variant.text ? variant.text(list) : list;
}

export async function checkVariant(fx: Fixture, variant: Variant, situation: Situation, place: VariantPlace, known: readonly Known[] = KNOWN): Promise<VariantRow> {
  const sent: string[] = [];
  const proxy = createProxy({
    upstream: 'https://verify.invalid',
    dictionary: fx.config.dictionary,
    domains: fx.config.domains,
    log: () => {},
    fetch: (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return Response.json({ id: 'msg_variants', type: 'message', role: 'assistant', model: 'claude-verify', content: [{ type: 'text', text: '확인했습니다.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
    }) as typeof fetch,
  });
  const post = async (body: unknown) => {
    const res = await proxy.handle(new Request('http://localhost/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    await res.text();
    return res.status;
  };
  // Every value is searched, not only those the variant changed: a variant can also cut the
  // context of a value next to it (a table row split by a line break).
  const values = fx.values.filter((p) => p.kind !== 'NONE');
  const changed = values.filter((p) => variant.text || formOf(variant, p) !== p.value).length;
  const row: VariantRow = { variant: variant.name, situation, place, changed, checked: values.length, masked: 0, leaked: [], partial: [], known: [], fixed: [] };
  let status: number;
  if (situation === '처음 봄') status = await post(requestFor(place, variantFiles(fx, variant)));
  else {
    const first = requestFor(place, Object.values(fx.files));
    status = await post(first);
    if (status === 200) {
      // The list goes in the same place as the files: a message, or the result of a second tool call.
      const list = variantList(fx, variant);
      const next =
        place === '메시지'
          ? [{ role: 'assistant', content: '확인했습니다.' }, { role: 'user', content: list }]
          : [
              { role: 'assistant', content: [{ type: 'tool_use', id: `${TOOL_ID}_2`, name: 'Read', input: { file_path: '/tmp/variants/list.txt' } }] },
              { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${TOOL_ID}_2`, content: list }] },
            ];
      const messages = [...(first.messages as unknown[]), ...next];
      status = await post({ ...first, messages });
    }
  }
  if (status !== 200) return { ...row, blocked: `HTTP ${status}` };
  const body = strings(JSON.parse(sent.at(-1)!));
  const leakedKeys = new Map<Known, Set<string>>();
  const rowKnown = known.filter((k) => inRow(k, variant.name, situation));
  for (const p of values) {
    const outcome = outcomeOf(variant, p, body);
    // A changed value sent in its original form is a leak no entry describes (the entries are
    // about the variant form, or about values the variant left alone).
    const form = formOf(variant, p);
    const fold = (t: string) => (CASELESS_KINDS.includes(p.kind) ? t.toLowerCase() : t);
    const original = !variant.text && form !== p.value && !fold(form).includes(fold(p.value)) && body.some((t) => fold(t).includes(fold(p.value)));
    const covering = rowKnown.filter((k) => keyOf(k, p) !== undefined);
    if (outcome === 'masked') row.masked++;
    else {
      // Still leaking, so no entry covering it was fixed, even when the leak is not the entry's.
      for (const k of covering) leakedKeys.set(k, (leakedKeys.get(k) ?? new Set()).add(keyOf(k, p)!));
      if (covering.length && !original) row.known.push(hintOf(p));
      else row[outcome].push(hintOf(p));
    }
  }
  // Every value a known entry names (or the entry as a whole) must still leak where the row has it.
  for (const k of rowKnown) {
    const present = new Set(values.map((p) => keyOf(k, p)).filter((n): n is string => n !== undefined));
    for (const n of present) if (!k.maybe?.includes(n) && !leakedKeys.get(k)?.has(n)) row.fixed.push(n ? `${k.doc} (${n})` : k.doc);
  }
  return row;
}

export async function variants(seed = 1): Promise<VariantRow[]> {
  const fx = makeFixture(seed);
  const rows: VariantRow[] = [];
  for (const variant of VARIANTS) for (const situation of SITUATIONS) for (const place of VARIANT_PLACES) rows.push(await checkVariant(fx, variant, situation, place));
  return rows;
}

/** A leak outside KNOWN, a KNOWN gap that no longer leaks, a refused request (it must be looked at, as in plain verify), or a variant that changed nothing. */
export const variantFailed = (r: VariantRow): boolean => !!r.blocked || r.changed === 0 || r.leaked.length > 0 || r.partial.length > 0 || r.fixed.length > 0;

/** As verify's report: one summary line when every row is as expected, else the rows that are not and the command to rerun. */
export function formatVariants(rows: VariantRow[], seed = 1): string {
  const bad = rows.filter(variantFailed);
  const known = rows.filter((r) => r.known.length).length;
  if (!bad.length) return `✓ ${rows.length}개 모두 예상대로입니다(알려진 한계 ${known}개, 그 밖에서는 새지 않음, seed ${seed}). 줄마다 보려면 --json을 붙이세요.`;
  const out = ['변형 · 상황 · 자리 → 결과'];
  for (const r of bad) {
    const what = [
      r.blocked ? `차단(${r.blocked})` : '',
      r.leaked.length ? `유출 ${r.leaked.length}: ${r.leaked.join(', ')}` : '',
      r.partial.length ? `일부 유출 ${r.partial.length}: ${r.partial.join(', ')}` : '',
      r.known.length ? `알려진 한계 ${r.known.length}` : '',
      r.fixed.length ? `이제 마스킹됨(KNOWN과 문서에서 빼야 함): ${r.fixed.join(' / ')}` : '',
      !r.blocked ? `마스킹 ${r.masked}/${r.checked}(바꾼 값 ${r.changed})` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    out.push(`✗ ${r.variant} · ${r.situation} · ${r.place} → ${what}`);
  }
  out.push(`${rows.length}개 중 ${bad.length}개가 예상과 다릅니다(seed ${seed}).`, `같은 값으로 다시 확인: npm run verify -- --variants --seed ${seed}`);
  return out.join('\n');
}
