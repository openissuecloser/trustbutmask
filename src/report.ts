// Stats report for the dashboard: hit counts per kind, the most-hit labels, and config entries
// that never hit. Values come from the vault: a part of each always (`partOf`), whole only when asked.

import { decodedForms, decodeText } from './decode.ts';
import { base64KeyBody, IP_KINDS, KEY_TYPE, secretFormat, type Kind } from './detect.ts';
import { compileWholeRegex, domainForms, domainVariants, hasLookaround, isRegexEntry, literal, termVariants, type Pattern } from './patterns.ts';
import { mnemonicWords } from './mnemonic.ts';
import { validBinary, validExposed, validFiles, type StatsData } from './stats.ts';
import type { Vault } from './vault.ts';

// Kinds whose part (`hintOf`) is shaped for the kind: a card's last numbers, an RRN's birth year, a
// key's format marker and tail. Shown with values hidden, as is a part of every other kind (`partOf`).
export const SHORT_KINDS: ReadonlySet<string> = new Set(['SECRET', 'CARD', 'RRN', 'DRIVER_LICENSE', 'PASSPORT', 'HEALTH_INS', 'BANK_ACCOUNT']);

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
  byKind: { kind: string; count: number }[];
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
  outcome: 'sent' | 'unchecked' | 'earlier' | 'shown' | 'unread' | 'blocked';
  count: number;
  kinds?: { kind: string; count: number }[];
  reasons?: { reason: string; count: number }[];
  types?: { type: string; count: number }[];
}

const FILE_OUTCOMES = ['sent', 'unchecked', 'earlier', 'shown', 'unread', 'blocked'] as const;
const KIND_NAME = /^[A-Z][A-Z0-9_]*$/;

function fileRows(stats: StatsData): FileRow[] {
  const c = validFiles(stats.files) ?? {};
  const bin = validBinary(stats.binary) ?? {};
  const sentBytes = Object.values(bin).reduce((t, v) => t + v.count, 0);
  const counts: Record<string, number> = { ...c, earlier: Math.max(0, sentBytes - (c.sent ?? 0) - (c.unchecked ?? 0)) };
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
        const n = v.count - (c[`sent@${type}`] ?? 0) - (c[`unchecked@${type}`] ?? 0);
        if (n > 0) types.push({ type, count: n });
      }
      // Files sent while outcomes but not formats were counted would land here twice: said not at all.
      if (types.reduce((t, x) => t + x.count, 0) !== counts.earlier) types.length = 0;
    }
    types.sort((a, b) => b.count - a.count);
    return { outcome, count: counts[outcome], ...(kinds.length && { kinds }), ...(reasons.length && { reasons }), ...(types.length && { types }) };
  });
}

const SEPARATOR = /[\s-]/u;

/** Few enough to give little away: at most `max` characters and at most a quarter of them. */
const shown = (n: number, max = 4): number => Math.min(max, Math.floor(n / 4));

/** Keeps separators (`-`, spaces) so a card or RRN keeps its shape; covers the rest but `show` from one end. */
function shaped(value: string, from: 'start' | 'end', separator = SEPARATOR, max = 4): string {
  const chars = [...value];
  let show = shown(chars.filter((c) => !separator.test(c)).length, max);
  const order = chars.map((_, i) => (from === 'end' ? chars.length - 1 - i : i));
  for (const i of order) {
    if (separator.test(chars[i])) continue;
    if (show > 0) show--;
    else chars[i] = '•';
  }
  return chars.join('');
}

/** A part longer than this is cut in the middle: its length is shown beside it anyway. */
const PART_MAX = 40;

/**
 * Cuts a long part to about PART_MAX characters in the middle, keeping the characters shown at
 * either end (`start`, `end`: how many) and two covered ones beside each, so a cut is seen as one.
 */
function shrink(part: string, start = 0, end = 0): string {
  const chars = [...part];
  if (chars.length <= PART_MAX) return part;
  const head = Math.max(Math.floor((PART_MAX - 1) / 2), start + 2);
  const tail = Math.max(PART_MAX - 1 - head, end + 2);
  if (head + tail + 1 >= chars.length) return part;
  return `${chars.slice(0, head).join('')}…${chars.slice(-tail).join('')}`;
}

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

/** `ghp_••••a1b2`: the format marker if it has one, the rest covered but its tail, cut when long (a PEM key is ~1700 characters). */
function compact(value: string): string {
  const prefix = (secretFormat(value) && SECRET_PREFIX.exec(value)?.[0]) || '';
  let rest = value.slice(prefix.length);
  // Covered characters to dot: the value's own, spaces included (a dot count short by the spaces
  // would give a passphrase's word count away beside the length). A key block or a presigned URL
  // dots its body or signature instead: always long enough to be cut in the middle.
  let covered = 0;
  if (prefix.startsWith('-') || prefix.startsWith('PuTTY')) {
    // A key block body: lines broken by real or escaped newlines, maybe with Read's `  12→` line
    // numbers; without the footer and padding, which are the same in every key.
    rest = rest
      .split(/\r?\n|\\r\\n|\\n/)
      .map((line) => line.replace(/^\s*\d+[→\t]/, ''))
      .join('')
      .replace(PEM_END, '')
      .replace(/[^A-Za-z0-9+/]/g, '');
  } else if (prefix === 'LS0tLS1CRUdJTi') {
    // Base64 of a key block: its own tail is the encoded footer, the same in every key.
    rest = base64KeyBody(value);
  } else if (prefix === 'bedrock-api-key-') {
    // Base64 of a presigned URL whose own tail is fixed (`&Version=1`, after the signature in
    // botocore's order, after `X-Amz-SignedHeaders=host` in the JS generator's sorted order): show
    // the end of the signature. Without one, the base64 tail as for any key.
    const sig = /[?&]X-Amz-Signature=([0-9a-f]+)/.exec(Buffer.from(rest, 'base64').toString('latin1'));
    rest = sig ? sig[1] : rest.replace(/\s/g, '');
  } else {
    covered = [...rest].length;
    rest = rest.replace(/\s/g, '');
  }
  const chars = [...rest];
  const show = shown(chars.length);
  const dots = Math.max(0, (covered || chars.length) - show);
  return shrink(`${prefix}${'•'.repeat(dots)}${chars.slice(chars.length - show).join('')}`, [...prefix].length, show);
}

/**
 * Cards show the end (the last digits, as cards are shown everywhere; the BIN stays covered). RRN
 * shows the start, the birth year and the first digit of the month: its owner knows them, and the
 * tail is a serial and a check digit nobody remembers. Secrets show their format marker and tail
 * (`compact`). Every one covers the rest with a dot per character, cut in the middle when long.
 */
export function hintOf(value: string, kind: string): string {
  // A seed phrase: its word count only (the tail would be part of a word). Korean: the page's language.
  const words = kind === 'SECRET' ? mnemonicWords(value) : 0;
  if (words) return `${words}단어`;
  if (kind === 'SECRET') return compact(value);
  const from = kind === 'RRN' ? 'start' : 'end';
  return cut(shaped(value, from), value, from, SEPARATOR, 4);
}

/** shrink for a `shaped` part: keeps the characters it shows at its end. */
function cut(part: string, value: string, from: 'start' | 'end', separator: RegExp, max: number): string {
  const show = shown([...value].filter((c) => !separator.test(c)).length, max);
  // Separators among the shown characters count too: keep up to the last one shown.
  const chars = [...part];
  const order = from === 'start' ? chars : chars.toReversed();
  let n = 0;
  let kept = 0;
  for (const c of order) {
    if (n >= show) break;
    kept++;
    if (!separator.test(c)) n++;
  }
  return from === 'start' ? shrink(part, kept, 0) : shrink(part, 0, kept);
}

// The other kinds, shown with values hidden: their shape (`.`, `@`, `/` and the like kept) and at
// most 3 characters. Numbers by their end (a phone's area code and a prefix are shared by many),
// the rest by their start: a name or an address reads from its start. An email by its own local
// part only: the domain is often the user's company, and a quarter of the whole address could be
// all of a short local part; one without its `@` (remembered encoded, `%40`, or defanged, `[at]`)
// nothing. Addresses nothing: their shape alone (how many numbers per part, a private range's
// start) all but names one.
const END_KINDS: ReadonlySet<string> = new Set(['PHONE', 'BRN', 'ECOM_REG', 'AWS_ACCOUNT']);
const NO_PART_KINDS: ReadonlySet<string> = new Set<string>([...IP_KINDS, 'MAC'] satisfies Kind[]);
const PART_SEPARATOR = /[\s\-.@/:_]/u;

/** The part of a value the dashboard shows with values hidden. Empty when nothing can be shown. */
export function partOf(value: string, kind: string): string {
  if (SHORT_KINDS.has(kind)) return hintOf(value, kind);
  if (NO_PART_KINDS.has(kind)) return '';
  if (kind === 'EMAIL') {
    const at = value.lastIndexOf('@');
    if (at <= 0) return '';
    const local = value.slice(0, at);
    return cut(`${shaped(local, 'start', PART_SEPARATOR, 3)}@${shaped(value.slice(at + 1), 'start', PART_SEPARATOR, 0)}`, local, 'start', PART_SEPARATOR, 3);
  }
  const from = END_KINDS.has(kind) ? 'end' : 'start';
  return cut(shaped(value, from, PART_SEPARATOR, 3), value, from, PART_SEPARATOR, 3);
}

export const kindOf = (label: string): string => label.slice(1, label.lastIndexOf('_'));

export function buildReport(
  stats: StatsData,
  vault: Vault,
  opts: { dictionary?: Pattern[]; domains?: string[]; top: number; withValues: boolean },
): Report {
  const rows = Object.entries(stats.hits).sort((a, b) => b[1] - a[1]);
  const byKind = new Map<string, number>();
  for (const [l, n] of rows) byKind.set(kindOf(l), (byKind.get(kindOf(l)) ?? 0) + n);

  /** Its length and part, and with withValues the whole value. */
  const withValue = <R extends { label: string } & Pick<TopRow, 'value' | 'length' | 'hint' | 'missing'>>(row: R): R => {
    const e = vault.get(row.label);
    if (!e) {
      row.missing = true;
      return row;
    }
    row.length = e.value.length;
    const hint = partOf(e.value, e.kind);
    if (hint) row.hint = hint;
    if (opts.withValues) row.value = e.value;
    return row;
  };
  const top = rows.slice(0, opts.top).map(([label, count]) => withValue<TopRow>({ label, kind: kindOf(label), count }));

  return {
    since: stats.since,
    total: rows.reduce((t, [, n]) => t + n, 0),
    distinct: rows.length,
    byKind: [...byKind].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count })),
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
    const n = total(new Set(dict.filter((v) => !byLiteral.has(v) && matches(v))));
    // None counted says nothing when a lookaround may look outside the value, which a whole-value
    // test never has ((?<=ID:)\d+, inside a group or one alternative too), or when what it matches
    // was taken first by a literal term (zentrox[_-]labs next to "Zentrox Labs"), a domain or a
    // built-in rule: it did come up.
    return n === 0 && (hasLookaround(e.pattern) || all.some(matches)) ? undefined : n;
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
      const tail = new RegExp(String.raw`(?<![A-Za-z0-9_-])(?:${re.source})$`, re.flags.replace('g', ''));
      for (const v of pool) if (v.forms.some((f) => whole(re, f) || (v.kind === 'EMAIL' && tail.test(f)))) found.add(v);
    }
    return total(found);
  };

  return [
    ...dictionary.map((e) => ({ key: 'dictionary' as const, entry: entryName(e), count: dictCount(e) })),
    ...domains.map((d) => ({ key: 'domains' as const, entry: d, count: domainCount(d) })),
  ];
}
