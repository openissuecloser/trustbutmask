// Stats report for the dashboard: hit counts per kind, the most-hit labels, and config entries
// that never hit. Values come from the vault: a part of each always (`partOf`), whole only when asked.

import { guarded } from './deadline.ts';
import { composeJamo, decodedForms, decodeText, isFoldChar, mayDecode } from './decode.ts';
import { base64KeyBody, IP_KINDS, KEY_TYPE, secretFormat, type Kind } from './detect.ts';
import { compileWholeRegex, domainForms, domainVariants, hasLookaround, isRegexEntry, literal, termVariants, type Pattern } from './patterns.ts';
import { UPI_HANDLES } from './india.ts';
import { mnemonicWords } from './mnemonic.ts';
import { validBinary, validExposed, validFiles, type StatsData } from './stats.ts';
import type { Vault } from './vault.ts';
import { t } from '../hooks/i18n.mjs';

// Kinds whose part (`hintOf`) is shaped for the kind: a card's last numbers, an RRN's birth year and month, a
// key's format marker and tail. Shown with values hidden, as is a part of every other kind (`partOf`).
export const SHORT_KINDS: ReadonlySet<string> = new Set(['SECRET', 'CARD', 'RRN', 'SSN', 'ITIN', 'MBI', 'AADHAAR', 'PAN', 'EPIC', 'NINO', 'NHS', 'UTR', 'TFN', 'MEDICARE', 'IHI', 'SIN', 'HCN', 'DRIVER_LICENSE', 'PASSPORT', 'HEALTH_INS', 'BANK_ACCOUNT']);

export interface TopRow {
  label: string;
  kind: string;
  count: number;
  /** The whole value: withValues only. Absent with `missing` (not in the vault). */
  value?: string;
  /** The value's length in characters, always unless `missing`. */
  length?: number;
  /** With `length`: the part of the value shown (`partOf`). Absent when none can be shown. */
  hint?: string;
  missing?: boolean;
  /**
   * Why it was masked when first remembered (vault.ts Entry.basis), not a value: with values hidden
   * too. A name this version does not know is passed on; the dashboard shows only those it knows.
   */
  basis?: string;
  /**
   * With the variant basis, the kind of the value it is another spelling of, when not its own (a
   * base64, hex or dump form, kept as SECRET: Entry.from[0], the kind it was found to hold).
   */
  variantOf?: string;
}

/** A secret that went out before it was remembered: the key needs replacing. Value fields as in TopRow. */
export interface ExposedRow {
  label: string;
  /** When the proxy first saw it resent. */
  at: string;
  value?: string;
  length?: number;
  hint?: string;
  /** Not in the vault (forgotten one by one). */
  missing?: boolean;
}

export interface Report {
  since: string;
  total: number;
  distinct: number;
  /** Hits by kind, most first. */
  byKind: { kind: string; count: number }[];
  /** Distinct values masked (labels with a hit) by kind, most first: the overview's 마스킹한 값 card. */
  valuesByKind: { kind: string; count: number }[];
  top: TopRow[];
  binary: { type: string; count: number; bytes: number }[];
  /** What became of the images/PDFs, in FILE_OUTCOMES order, none with a zero count. */
  files: FileRow[];
  /** Newest first. Value fields as in TopRow. */
  exposed: ExposedRow[];
  /** `entry` (a dictionary term or listed domain, itself confidential) only with withValues. */
  unused: { key: 'dictionary' | 'domains'; entry?: string }[];
}

/**
 * One outcome of the images/PDFs (stats.ts FileOutcome). earlier: sent before outcomes were counted
 * (the byte counts know of them, the outcomes do not). kinds: what their text showed, by file;
 * reasons: why it could not be read; types: by media type (for earlier, from the byte counts).
 */
export interface FileRow {
  outcome: 'sent' | 'unchecked' | 'covered' | 'earlier' | 'shown' | 'unread' | 'blocked';
  count: number;
  kinds?: { kind: string; count: number }[];
  reasons?: { reason: string; count: number }[];
  types?: { type: string; count: number }[];
}

const FILE_OUTCOMES = ['sent', 'unchecked', 'covered', 'earlier', 'shown', 'unread', 'blocked'] as const;
const KIND_NAME = /^[A-Z][A-Z0-9_]*$/;

function fileRows(stats: StatsData): FileRow[] {
  const c = validFiles(stats.files) ?? {};
  const bin = validBinary(stats.binary) ?? {};
  const sentBytes = Object.values(bin).reduce((t, v) => t + v.count, 0);
  const counts: Record<string, number> = { ...c, earlier: Math.max(0, sentBytes - (c.sent ?? 0) - (c.unchecked ?? 0) - (c.covered ?? 0)) };
  return FILE_OUTCOMES.filter((o) => counts[o] > 0).map((outcome) => {
    const kinds: FileRow['kinds'] = [];
    const reasons: FileRow['reasons'] = [];
    const types: FileRow['types'] = [];
    for (const [k, count] of Object.entries(c)) {
      if (k.startsWith(`${outcome}@`)) types.push({ type: k.slice(outcome.length + 1), count });
      if (!k.startsWith(`${outcome}.`)) continue;
      const rest = k.slice(outcome.length + 1);
      if (KIND_NAME.test(rest)) kinds.push({ kind: rest, count });
      else reasons.push({ reason: rest, count });
    }
    kinds.sort((a, b) => b.count - a.count);
    reasons.sort((a, b) => b.count - a.count);
    // Before formats were counted by outcome: what the byte counts hold beyond the ones that were.
    if (outcome === 'earlier') {
      for (const [type, v] of Object.entries(bin)) {
        const n = v.count - (c[`sent@${type}`] ?? 0) - (c[`unchecked@${type}`] ?? 0) - (c[`covered@${type}`] ?? 0);
        if (n > 0) types.push({ type, count: n });
      }
      // Files sent while outcomes but not formats were counted would land here twice: said not at all.
      if (types.reduce((t, x) => t + x.count, 0) !== counts.earlier) types.length = 0;
    }
    types.sort((a, b) => b.count - a.count);
    return { outcome, count: counts[outcome], ...(kinds.length && { kinds }), ...(reasons.length && { reasons }), ...(types.length && { types }) };
  });
}

/** Spaces in a value kept nowhere else: a dot each, never shown (a passphrase's words stay uncounted). */
const SPACE = /\s/u;
// Kept as they are and never counted, so a value keeps its shape: a card's groups, a name's words,
// an address's dots and slashes, a phone's brackets.
const NUMBER_SEPARATOR = /[\s-]/u;
const PHONE_SEPARATOR = /[\s\-.()+]/u;
const SEPARATOR = /[\s\-.@/:_]/u;

/** A part longer than this is cut in the middle: its length is shown beside it anyway. */
const PART_MAX = 40;

/**
 * A value with the first `fixed` characters as they are (a key's format marker), then `head` more
 * from its start and `tail` from its end, counting neither separators (`keep`, shown as they are)
 * nor spaces; a dot for every other character. Cut to about PART_MAX in the middle when long,
 * keeping every shown character and two dots beside each end so a cut reads as one.
 */
function part(value: string, head: number, tail: number, keep?: RegExp, fixed = 0): string {
  const chars = [...value];
  const shown = chars.map((_, i) => i < fixed);
  const counts = (c: string) => !SPACE.test(c) && !keep?.test(c);
  let headEnd = Math.min(fixed, chars.length);
  for (let i = fixed; i < chars.length && head > 0; i++) if (counts(chars[i])) (shown[i] = true), head--, (headEnd = i + 1);
  let tailStart = chars.length;
  for (let i = chars.length - 1; i >= headEnd && tail > 0; i--) if (counts(chars[i])) (shown[i] = true), tail--, (tailStart = i);
  const out = chars.map((c, i) => (shown[i] || keep?.test(c) ? c : '•'));
  if (out.length <= PART_MAX) return out.join('');
  const front = Math.max(Math.floor((PART_MAX - 1) / 2), headEnd + 2);
  const back = Math.max(PART_MAX - 1 - front, out.length - tailStart + 2);
  if (front + back + 1 >= out.length) return out.join('');
  return `${out.slice(0, front).join('')}…${out.slice(-back).join('')}`;
}

/** Characters a part could show: neither separators nor spaces. */
const countable = (value: string, keep?: RegExp): number => [...value].filter((c) => !SPACE.test(c) && !keep?.test(c)).length;

// Format markers every key of its kind starts with (the rules in detect.ts): public, not part of
// the secret, and they say which service the key is for. Shown only when the whole value has that
// format (`secretFormat`): a password that happens to start with `eyJ` keeps its start covered.
const SECRET_PREFIX = new RegExp(
  '^(?:-----BEGIN ' + KEY_TYPE + '-----|---- BEGIN SSH2 (?:ENCRYPTED )?PRIVATE KEY ----|PuTTY-User-Key-File-[1-3]:' +
    '|https://hooks\\.slack\\.com/(?:services|workflows|triggers)/' +
    '|https://[a-z0-9-]+\\.webhook\\.office\\.com/webhookb2/' +
    '|https://(?:(?:ptb|canary)\\.)?discord(?:app)?\\.com/api/(?:v\\d+/)?webhooks/' +
    '|github_pat_|gh[pousr]_|gl(?:pat|dt|ft|ffct|soat|rt|cbt|imt|agent|oas|ptt)-|GR1348941|xoxe(?:\\.xox[bp])?-|xox[abposr]-|xapp-|[sr]k_(?:live|test)_|(?:live|test)_g?sk_' +
    '|sk-ant-[a-z]{2,6}\\d{0,2}-|sk-(?:proj|svcacct|admin)-|AKIA|ASIA|AIza|npm_|SG\\.|hf_|api_org_' +
    '|shp(?:at|ss|ca|pa)_|pypi-|dckr_(?:pat|oat)_|hv[sb]\\.|do[opr]_v1_|A3T[A-Z0-9]|ABIA|ACCA|ABSK|bedrock-api-key-|lin_api_|ntn_|sntry[us]_' +
    '|glc_|glsa_|eyJrIjoi|dp\\.(?:pt|st|sa|ct|scim|audit)\\.|PMAK-|pplx-|pscale_(?:tkn|oauth|pw)_|pul-|ops_|A3-|dapi|HRKU-' +
    '|v1\\.0-|fo1_|fm1[ar]_|fm2_|rubygems_|LTAI|EAA[MC]|EAAA|sq0atp-|sq0csp-|AGE-SECRET-KEY-1|NRAK-|xkeysib-|pnu_|rdme_|sgp_' +
    '|dt0c01\\.|EZ[AT]K|shippo_(?:live|test)_|duffel_(?:test|live)_|AKCp' +
    '|ya29\\.|gsk_|xai-|sk-or-v1-|tskey-(?:(?:api|auth|client|webhook|scim)-)?|sbp_(?:oauth_|v0_)?|sb_secret_|lsv2_(?:pt|sk)_|r8_|re_|vc[pikar]_|ATATT3|pat|sha256~|eyJhdXRocyI6|LS0tLS1CRUdJTi|eyJ' +
    '|SWMTKN-1-|SWMKEY-1-|BBDC-|bkua_|bk(?:aa|ar|ct|pat|ps|pt|aj)_|CCIPAT_|cf[ua]t_|ddp_|figd_|AQ\\.Ab8RN6|sk-lf-|sk\\.eyJ1Ijoi' +
    '|napi_|oy2|pcsk_|polar_(?:at|oat|pat)_|phx_|rnd_|rootly_|rpa_|tvly-|nvapi-|sk-api-|CLOJARS_|p8e-|ico-|API-|cmVmdGtuOjAxO|ncp_iam_' +
    // Crypto wallet keys whose first characters come from fixed version bytes.
    '|[xyzYZtuvUV]prv|Ltpv|Mtpv|dgpv|6P|nsec1|edesk|spesk|p2esk|BLesk|edsk|spsk|p2sk|BLsk|sEd|(?:[a-z0-9]+_)+x?sk1)',
);
const PEM_END = new RegExp(`(?:-----END ${KEY_TYPE}-----|---- END SSH2 (?:ENCRYPTED )?PRIVATE KEY ----)\\s*$`);

/**
 * A key or password. A format marker shows whole, then two characters if enough follow, and the
 * tail: a quarter of the rest at most 4. A key block or presigned URL dots its body or signature
 * instead (their own head and tail are the same in every key), always long enough to be cut. One
 * without a format shows both ends, up to 3 each: one end alone is often a common `2024` or `!!`.
 */
function secretPart(value: string): string {
  const prefix = (secretFormat(value) && SECRET_PREFIX.exec(value)?.[0]) || '';
  const fixed = [...prefix].length;
  if (prefix.startsWith('-') || prefix.startsWith('PuTTY')) {
    // A key block body: lines broken by real or escaped newlines, maybe with Read's `  12→` line
    // numbers; without the footer and padding, which are the same in every key.
    const body = value
      .slice(prefix.length)
      .split(/\r?\n|\\r\\n|\\n/)
      .map((line) => line.replace(/^\s*\d+[→\t]/, ''))
      .join('')
      .replace(PEM_END, '')
      .replace(/[^A-Za-z0-9+/]/g, '');
    return part(prefix + body, 0, Math.min(4, Math.floor(body.length / 4)), undefined, fixed);
  }
  if (prefix === 'LS0tLS1CRUdJTi') {
    // Base64 of a key block: its own tail is the encoded footer, the same in every key.
    const body = base64KeyBody(value);
    return part(prefix + body, 0, Math.min(4, Math.floor(body.length / 4)), undefined, fixed);
  }
  if (prefix === 'bedrock-api-key-') {
    // Base64 of a presigned URL whose own tail is fixed (`&Version=1`, after the signature in
    // botocore's order, after `X-Amz-SignedHeaders=host` in the JS generator's sorted order): show
    // the end of the signature. Without one, the base64 tail as for any key.
    const sig = /[?&]X-Amz-Signature=([0-9a-f]+)/.exec(Buffer.from(value.slice(prefix.length), 'base64').toString('latin1'));
    if (sig) return part(prefix + sig[1], 0, 4, undefined, fixed);
  }
  if (prefix) {
    const rest = countable(value.slice(prefix.length));
    return part(value, rest >= 12 ? 2 : 0, Math.min(4, Math.floor(rest / 4)), undefined, fixed);
  }
  // Sides from the length spaces included: the dots and the length beside them give nothing more.
  const n = [...value].length;
  const side = n < 6 ? 0 : Math.min(3, Math.floor(n / 4));
  return part(value, side, side);
}

/**
 * The part of a SHORT_KINDS value. Cards and the other numbers show their end (the last digits, as
 * cards are shown everywhere; the BIN stays covered); an RRN its birth year and month, which its
 * owner knows. A seed phrase its word count only: any of its characters would be part of a word.
 */
export function hintOf(value: string, kind: string): string {
  // Korean: the page's language.
  // As decoded when called directly (partOf shows an encoded form by its length only).
  const words = kind === 'SECRET' ? mnemonicWords(value) || mnemonicWords(decodeText(value)) : 0;
  if (words) return t('report.words', words);
  if (kind === 'SECRET') return secretPart(value);
  if (kind === 'RRN') return part(value, 4, 0, NUMBER_SEPARATOR);
  return part(value, 0, Math.min(4, Math.floor(countable(value, NUMBER_SEPARATOR) / 4)), NUMBER_SEPARATOR);
}

// INTERNAL_ID: a customer or employee number shows its last characters only, as other numbers do.
const END_KINDS: ReadonlySet<string> = new Set(['BRN', 'ECOM_REG', 'EIN', 'GSTIN', 'VAT', 'ABN', 'BN', 'AWS_ACCOUNT', 'INTERNAL_ID']);
const UPI_HANDLE_SET: ReadonlySet<string> = new Set(UPI_HANDLES);
const GROUP_KINDS: ReadonlySet<string> = new Set<string>([...IP_KINDS, 'MAC'] satisfies Kind[]);

/**
 * A domain: two characters of its first label, its last label (`com`, `kr`) whole, the rest dots.
 * Public mail domains too: the user chose that (gmail, naver alike).
 */
function domainPart(domain: string): string {
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some((l) => !l)) return part(domain, Math.min(2, Math.floor(countable(domain, SEPARATOR) / 3)), 0, SEPARATOR);
  const first = labels[0];
  const len = countable(first, SEPARATOR);
  const head = len >= 4 ? 2 : len >= 2 ? 1 : 0;
  const last = labels[labels.length - 1];
  const tld = [...last].length <= 6 && /^\p{L}+$/u.test(last) ? last : '';
  return part(domain, head, [...tld].length, SEPARATOR);
}

/**
 * An address: its last group, and for an IP its first too (10.•.•.5: the last alone named no network,
 * so a 10. and a 192. address ending alike looked one), the others a dot each. The first shows only
 * while two groups between stay covered: with none between it would show the whole value, with one
 * all but (a compressed IPv6 of three groups). 192's first group all but names its second
 * (192.168): shown by decision.
 * A MAC shows its last only: its first groups name the maker.
 */
function groupPart(value: string, kind: string): string {
  if (!/^[0-9A-Fa-f.:-]+$/.test(value)) return '';
  const groups = value.split(/([.:-])/);
  // One group (an IPv4 address written as one integer in a URL): it is the whole address.
  if (groups.length === 1) return '';
  const last = groups.length - 1;
  const between = groups.filter((g, i) => i % 2 === 0 && i > 0 && i < last && g !== '').length;
  const first = IP_KINDS.has(kind as Kind) && between >= 2;
  return groups.map((g, i) => (i % 2 === 1 || i === last || (i === 0 && first) || g === '' ? g : '•')).join('');
}

/**
 * The part of a value the dashboard shows with values hidden, enough to tell one from another.
 * Numbers by their end, names by both ends (a third of them, up to 10), an email by the start of
 * its local part and its domain as above (one without its `@`, defanged, nothing), an address by
 * its last group (an IP by its first too). Empty when nothing can be shown.
 */
export function partOf(value: string, kind: string): string {
  // A form remembered encoded: its length only. Its escapes make its characters a poor count of the
  // value's (`ac%6De` is `acme`, a `%2E` in a domain is a dot), and every way of counting them as
  // decoded has missed one encoding or another; the plain form has a row of its own to tell it by.
  // Judged by decode.ts itself, so an escape it learns to read is covered here too. Fullwidth
  // characters and dashes between digits are read one for one, so they keep their count: such a
  // form shows the part its plain form shows, in its own characters where it lies over them
  // (`０１０－••••－５６７８`).
  // Hangul written as conjoining jamo (NFD) alone is no escape: such a form is shown in its own
  // characters, as before decode.ts read it. Mixed with fullwidth characters, its syllables are
  // composed first so the rest still reads one for one.
  const composed = composeJamo(value);
  if (mayDecode(value) && mayDecode(composed)) {
    const plain = foldedOneToOne(composed);
    return plain === undefined ? '' : inOwnCharacters(partOf(plain, kind), composed, plain);
  }
  // A quoted-printable soft line break (`Fal=` then `con` on the next line) counts its `=` as a
  // character and can show one more than the plain value. A key block's body padded with `=` ends
  // its lines that way too: it keeps its header and tail, a fixed count however its lines break.
  if (/=\r?\n/.test(value) && !(kind === 'SECRET' && keyBlock(value))) return '';
  if (SHORT_KINDS.has(kind)) return hintOf(value, kind);
  if (GROUP_KINDS.has(kind)) return groupPart(value, kind);
  if (kind === 'EMAIL') {
    const at = value.lastIndexOf('@');
    if (at <= 0 || at === value.length - 1) return '';
    const local = value.slice(0, at);
    const n = countable(local, SEPARATOR);
    const domain = value.slice(at + 1);
    // An address literal (an IPv4 address in brackets) would show its groups' digit counts: dots alone.
    const literal = domain.startsWith('[') || /^[\d.]+$/.test(domain);
    return `${part(local, Math.min(3, third(n)), 0, SEPARATOR)}@${literal ? '•' : domainPart(domain)}`;
  }
  if (kind === 'DOMAIN') return domainPart(value);
  // An Indian UPI ID: the name's first characters (a third, at most 2) and a listed handle whole,
  // which names the payment app and bank (public, as an email's common domain is shown). A handle off
  // the list (one found next to a UPI word, possibly a host's name) its first two only, as a domain's.
  if (kind === 'UPI') {
    const at = value.lastIndexOf('@');
    if (at <= 0 || at === value.length - 1) return '';
    const name = value.slice(0, at);
    const handle = value.slice(at + 1);
    const shown = UPI_HANDLE_SET.has(handle.toLowerCase()) ? handle : domainPart(handle);
    return `${part(name, Math.min(2, third(countable(name, SEPARATOR))), 0, SEPARATOR)}@${shown}`;
  }
  if (kind === 'PHONE') {
    // A Korean mobile as 010-••••-5678: the carrier prefix and the last four, as phones are shown.
    // Seoul's area code is two digits (02): its exchange stays covered.
    // Other countries' numbers (`(415) 555-…`, `+44 20 …`) their last four only: their first digits
    // are an area code, which names where one lives; with seven of ten digits shown, little was left.
    const n = countable(value, PHONE_SEPARATOR);
    const korean = /^(?:\+82|82[\s\-.(]|\(?0)/.test(value);
    const seoul = korean && /^(?:\+?82[\s\-.]*\(?0?\)?|\(?0)2\D/.test(value);
    const head = !korean ? 0 : seoul ? (/^\+/.test(value) ? 3 : 2) : n >= 10 ? 3 : n >= 9 ? 2 : 0;
    return part(value, head, n >= 9 ? 4 : Math.floor(n / 3), PHONE_SEPARATOR);
  }
  if (END_KINDS.has(kind)) return part(value, 0, Math.min(4, Math.floor(countable(value, SEPARATOR) / 3)), SEPARATOR);
  const show = Math.min(10, third(countable(value, SEPARATOR)));
  return part(value, Math.ceil(show / 2), Math.floor(show / 2), SEPARATOR);
}

/** What decode.ts reads value as, when it reads it one character for one (fullwidth, dashes between digits) and nothing else. */
function foldedOneToOne(value: string): string | undefined {
  const plain = decodeText(value);
  const from = [...value];
  const to = [...plain];
  if (from.length !== to.length || mayDecode(plain)) return undefined;
  return from.every((c, i) => c === to[i] || isFoldChar(c)) ? plain : undefined;
}

/**
 * A part of plain (partOf) with each shown character put back as value writes it, so a form told
 * by its characters stays told apart from the plain one. A part cut in the middle maps by its ends.
 * A part not laid over the value character by character (a seed phrase's word count, an IP's groups
 * a dot each) as it is: it says no more than the plain form's row, and looks like it.
 */
function inOwnCharacters(hint: string, value: string, plain: string): string {
  const h = [...hint];
  const v = [...value];
  const p = [...plain];
  if (h.length === p.length) return laid(h, v, p, -1) ?? hint;
  // Cut in the middle: the cut is a `…` with the head laid over the plain value's start and the tail
  // over its end. The value may hold `…` of its own; when more than one place fits, which characters
  // lie where is a guess, so the plain form's part as it is.
  const fits = h.flatMap((c, i) => (c === '…' ? [laid(h, v, p, i)] : [])).filter((o) => o !== undefined);
  return fits.length === 1 ? fits[0] : hint;
}

/** h laid over p with the cut at cut (-1: none), each shown character as v writes it; undefined when it does not lie. */
function laid(h: string[], v: string[], p: string[], cut: number): string | undefined {
  const at = (i: number) => (cut < 0 || i < cut ? i : p.length - (h.length - i));
  const out = h.map((c, i) => (i === cut || c === '•' ? c : c === p[at(i)] ? v[at(i)] : undefined));
  return out.includes(undefined) ? undefined : out.join('');
}

/** A PEM, OpenSSH, PGP or PuTTY key block: shown by its format header and tail (secretPart). */
const keyBlock = (value: string): boolean => {
  const prefix = (secretFormat(value) && SECRET_PREFIX.exec(value)?.[0]) || '';
  return prefix.startsWith('-') || prefix.startsWith('PuTTY');
};

/** A third of n characters: rounded up, but down for 4 or fewer (`abcd` shows one, not half). */
const third = (n: number): number => (n <= 4 ? Math.floor(n / 3) : Math.ceil(n / 3));

export const kindOf = (label: string): string => label.slice(1, label.lastIndexOf('_'));

export function buildReport(
  stats: StatsData,
  vault: Vault,
  opts: { dictionary?: Pattern[]; domains?: string[]; top: number; withValues: boolean },
): Report {
  const rows = Object.entries(stats.hits).sort((a, b) => b[1] - a[1]);
  const byKind = new Map<string, number>();
  const values = new Map<string, number>();
  for (const [l, n] of rows) {
    byKind.set(kindOf(l), (byKind.get(kindOf(l)) ?? 0) + n);
    values.set(kindOf(l), (values.get(kindOf(l)) ?? 0) + 1);
  }
  const ranked = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count }));

  /** Its length and part, and with withValues the whole value. */
  const withValue = <R extends { label: string } & Pick<TopRow, 'value' | 'length' | 'hint' | 'missing'>>(row: R): R => {
    const e = vault.get(row.label);
    if (!e) {
      row.missing = true;
      return row;
    }
    row.length = [...e.value].length;
    const hint = partOf(e.value, e.kind);
    if (hint) row.hint = hint;
    if (opts.withValues) row.value = e.value;
    return row;
  };
  const top = rows.slice(0, opts.top).map(([label, count]) => {
    const row = withValue<TopRow>({ label, kind: kindOf(label), count });
    const e = vault.get(label);
    if (e?.basis !== undefined) row.basis = e.basis;
    // from[0] is the original value's kind (add, hitKinds, derivedFrom, standsFor keep it first): a
    // kind other than the row's is what an encoded form held. The same kind: a spelling of a value of
    // the row's own kind. Only with the variant basis: an older encoded form has a from but no basis.
    if (e?.basis === 'variant' && e.from && e.from[0] !== e.kind) row.variantOf = e.from[0];
    return row;
  });

  return {
    since: stats.since,
    total: rows.reduce((t, [, n]) => t + n, 0),
    distinct: rows.length,
    byKind: ranked(byKind),
    valuesByKind: ranked(values),
    top,
    binary: Object.entries(validBinary(stats.binary) ?? {})
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .map(([type, v]) => ({ type, ...v })),
    files: fileRows(stats),
    exposed: Object.entries(validExposed(stats.exposed) ?? {})
      .sort((a, b) => b[1].localeCompare(a[1]))
      .map(([label, at]) => withValue<ExposedRow>({ label, at })),
    unused: entryCounts(stats.hits, vault, opts.dictionary ?? [], opts.domains ?? [])
      .filter((c) => c.count === 0)
      .map(({ key, entry }) => (opts.withValues ? { key, entry } : { key })),
  };
}

/** An entry the config check already accepted; as written if it no longer parses. */
function safeDomainForms(d: string): string[] {
  try {
    return domainForms(d);
  } catch {
    return [d];
  }
}

/**
 * A dictionary term or listed domain and how many times what it masked was counted since the
 * stats started (the summed hits of the labels whose values it explains). No count: it cannot be
 * judged from the values alone (a term under two characters, which detection skips; a regex with
 * a lookaround that matched none, as it may look outside the value), or none counted would wrongly
 * say it never came up (a regex whose every match another rule, a domain or a literal term took
 * first). `entry` as written (a pattern object without regex: true too), a regex one as /pattern/.
 */
export interface EntryCount {
  key: 'dictionary' | 'domains';
  entry: string;
  count?: number;
}

const entryName = (e: Pattern): string => (isRegexEntry(e) ? `/${e.pattern}/` : literal(e));

/** One dictionary regex's count over the remembered values: a normal one takes milliseconds. */
const COUNT_MS = 1000;

/**
 * Each label is credited once to an entry however many of its forms match. A value goes to the
 * entry that made it: a regex entry gets only DICT values no literal term explains, as detection
 * tries the built-in rules, the domains and the literal terms (with their code spellings) first.
 * A term or domain as written counts in any kind: one first remembered as another kind (the
 * machine's user name, a learned value) keeps that kind. A domain inside an email counts, as a
 * listed domain is often seen only there; a term masked inside another longer value (a repository
 * URL, an overlap) does not, it goes by that value's label. Runs on every snapshot: the spellings
 * are looked up by key, the patterns tried only on the kinds they make.
 */
export function entryCounts(hits: Record<string, number>, vault: Vault, dictionary: Pattern[], domains: string[]): EntryCount[] {
  // Decoded too: a value remembered as written encoded (acme%2Enet) is a hit for its entry.
  // Domains match any case and dictionary terms either Unicode form, so compare normalized.
  const fold = (s: string) => s.normalize('NFC').toLowerCase();
  const norm = (s: string) => fold(decodeText(s));
  type Value = { kind: string; n: number; forms: string[] };
  const push = (m: Map<string, Value[]>, k: string, v: Value) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  const byKey = new Map<string, Value[]>();
  // Domains and emails by the host and each host it is under, with - and _ read as dots
  // (bob@mail-corp.example: mail.corp.example, corp.example, example): the candidates a listed
  // domain's patterns then decide on, so they run on a few values, not all. The rest (defanged
  // dots, brackets) are tried on the patterns one by one.
  const byHost = new Map<string, Value[]>();
  const all: Value[] = [];
  const dict: Value[] = [];
  const odd: Value[] = [];
  const HOST = /^[\p{L}\p{M}\p{N}._-]+$/u;
  // Wider than the patterns' case folding (ſ as s, ϐ as β, ß as ss), so no host they take is
  // missed; the patterns then decide. Lowercased first, or ẞ and ß would part.
  const dotted = (h: string) => h.toLowerCase().toUpperCase().toLowerCase().replace(/[_-]/g, '.');
  // Hosts as long as a listed domain at most: what a lookup can ask for (a long host costs no more).
  const maxLabels = Math.max(0, ...domains.flatMap((d) => safeDomainForms(d).map((f) => dotted(norm(f)).split('.').length)));
  for (const [label, n] of Object.entries(hits)) {
    const e = vault.get(label);
    if (!e) continue;
    const decoded = decodeText(e.value);
    // Every decoded form: one split by terminal color codes is a hit for its entry too.
    const v = { kind: e.kind, n, forms: decodedForms(e.value) };
    const key = fold(decoded);
    // Under each decoded form (not the written one): plain, and with color codes taken out.
    for (const k of new Set([key, ...v.forms.filter((f) => f !== e.value).map(fold)])) push(byKey, k, v);
    all.push(v);
    if (e.kind === 'DICT') dict.push(v);
    else if (e.kind === 'DOMAIN' || e.kind === 'EMAIL') {
      const host = e.kind === 'DOMAIN' ? key : key.slice(key.lastIndexOf('@') + 1);
      // An email without a plain @ (bob[at]corp.example) has no host to read.
      if (!host || (e.kind === 'EMAIL' && host === key) || !HOST.test(host)) odd.push(v);
      else {
        const parts = dotted(host).split('.');
        for (let i = Math.max(0, parts.length - maxLabels); i < parts.length; i++) push(byHost, parts.slice(i).join('.'), v);
      }
    }
  }
  const whole = (re: RegExp, s: string) => ((re.lastIndex = 0), re.exec(s)?.[0] === s);
  const total = (vs: Set<Value>) => [...vs].reduce((t, v) => t + v.n, 0);
  /** The values remembered as one of these written forms, compared normalized. */
  const written = (forms: Iterable<string>) => new Set([...new Set([...forms].map(norm))].flatMap((k) => byKey.get(k) ?? []));

  // Every case form detection tries (ß → SS, Turkish ı/İ), and a term of several words in its
  // code spellings (zentrox_labs).
  const literalValues = (t: string): Set<Value> => {
    const found = written([t, t.toUpperCase(), t.toLocaleUpperCase('tr'), t.toLocaleLowerCase('tr')]);
    const res = termVariants([t]);
    if (res.length) for (const v of dict) if (res.some((re) => v.forms.some((f) => whole(re, f)))) found.add(v);
    return found;
  };
  const literals = new Map(dictionary.filter((e) => !isRegexEntry(e)).map(literal).filter((t) => t.length >= 2).map((t) => [t, literalValues(t)]));
  const byLiteral = new Set([...literals.values()].flatMap((vs) => [...vs]));
  const dictCount = (e: Pattern): number | undefined => {
    if (!isRegexEntry(e)) {
      const found = literals.get(literal(e));
      return found && total(found);
    }
    const re = compileWholeRegex(e, 'dictionary');
    const matches = (v: Value) => v.forms.some((f) => re.test(f));
    // A regex slow on the remembered values is cut (src/deadline.ts): its count is unknown.
    const r = guarded(COUNT_MS, () => {
      const n = total(new Set(dict.filter((v) => !byLiteral.has(v) && matches(v))));
      // None counted says nothing when a lookaround may look outside the value, which a whole-value
      // test never has ((?<=ID:)\d+, inside a group or one alternative too), or when what it matches
      // was taken first by a literal term (zentrox[_-]labs next to "Zentrox Labs"), a domain or a
      // built-in rule: it did come up.
      return n === 0 && (hasLookaround(e.pattern) || all.some(matches)) ? undefined : n;
    });
    return r.done ? r.value : undefined;
  };

  const domainCount = (d: string): number => {
    // Each written form counts (회사.example.com is also masked as its xn-- form) in any kind.
    const forms = safeDomainForms(d);
    const found = written(forms);
    // Or another spelling of its dots (testdomain[.]com, testdomain_com), as a domain or at the
    // end of an email: tried on the candidates by host, then on the values with no host to read.
    let re: RegExp | undefined;
    try {
      re = domainVariants([d]);
    } catch {
      re = undefined;
    }
    if (re) {
      const candidates = new Set([...new Set(forms.map((f) => dotted(norm(f))))].flatMap((h) => byHost.get(h) ?? []));
      const pool = odd.length ? [...candidates, ...odd] : candidates;
      // A domain seen only inside emails is masked as part of the EMAIL label, never on its own: at
      // the end of one, plain (bob@mail.acme.net) or defanged (john[at]testdomain[.]com), after a non-word character.
      // So is one seen only under a subdomain, inside the host (detect.ts subhost: admin.corp.example).
      const tail = new RegExp(String.raw`(?<![A-Za-z0-9_-])(?:${re.source})$`, re.flags.replace('g', ''));
      for (const v of pool) if (v.forms.some((f) => whole(re, f) || ((v.kind === 'EMAIL' || v.kind === 'DOMAIN') && tail.test(f)))) found.add(v);
    }
    return total(found);
  };

  return [
    ...dictionary.map((e) => ({ key: 'dictionary' as const, entry: entryName(e), count: dictCount(e) })),
    ...domains.map((d) => ({ key: 'domains' as const, entry: d, count: domainCount(d) })),
  ];
}
