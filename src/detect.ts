// L1 rules + L2 dictionary. Returns raw values; the vault assigns labels.

import { DEFANGED_EMAIL_RE, mayBeDefanged, PLAIN_EMAIL, refang } from './defang.ts';
import { dottedKind, integerKind, notSlice, notVersion, URL_INT_RE, V6_RE, v4Kind, v6Kind } from './ip.ts';
import {
  BRN_KEY,
  ECOM_KEY,
  HEALTH_INS_KEY,
  KO_PW,
  KOREAN_PASSWORD_RULES,
  KR_ACCOUNT_RULES,
  KR_HEALTH_INS_RULES,
  KR_ID_RULES,
  KR_PLATE_RULES,
  LICENSE_KEY,
  PASSPORT_KEY,
  RRN_KEY,
} from './korea.ts';
import { budget, guarded, type Guarded } from './deadline.ts';
import { ConfigError } from './error-text.ts';
import { mnemonicHits, phraseText } from './mnemonic.ts';
import {
  checkEntries,
  compileUserRegex,
  compileWholeRegex,
  domainForms,
  domainVariants,
  escapeRe,
  isRegexEntry,
  literal,
  subhost,
  subhostForms,
  termVariants,
  type Pattern,
} from './patterns.ts';
import { afterDecimalPoint, inHexRun, LINE_NUMBER, notPlaceholder, pastChar, SECRET_NAME, secretValue, word } from './rule-util.ts';
import { commonPassword } from './strength.ts';
import { addressTail, SOCIAL_PHONE_RULES, SOCIAL_RULES } from './social.ts';
import { US_RULES } from './us.ts';
import { IN_RULES } from './india.ts';
import { UK_RULES } from './uk.ts';
import { AU_IHI_RULES, AU_RULES } from './au.ts';
import { CA_RULES } from './ca.ts';
import { KR_ADDRESS_RULES } from './kr-address.ts';
import { IBAN_RULES } from './iban.ts';
import { type KeyedRules, PAIR_FIELD, pairHits, tableHits, YAML_FIELD, YAML_KEY } from './table.ts';
import { base32Kind, base58Kind, bech32Kind, cashaddrValid, tonValid } from './wallets.ts';
import { skippedKinds } from './protect.ts';
import type { Entry } from './vault.ts';
import { t } from '../hooks/i18n.mjs';

// ADDRESS: Korean street and lot addresses (kr-address.ts); entries from an older, removed rule load too.
// NAME: a person's name no rule finds: git's user.name when it reads as one (machine.ts), and a
// shadow-mode candidate the user chose to mask (src/shadow-watch.ts).
export type Kind = 'SECRET' | 'RRN' | 'DRIVER_LICENSE' | 'PASSPORT' | 'HEALTH_INS' | 'BANK_ACCOUNT' | 'BRN' | 'PHONE' | 'EMAIL' | 'CARD' | 'DICT' | 'DOMAIN' | 'IP' | 'PRIVATE_IP' | 'PUBLIC_IP' | 'ECOM_REG' | 'SSN' | 'ITIN' | 'EIN' | 'MBI' | 'AADHAAR' | 'PAN' | 'GSTIN' | 'EPIC' | 'UPI' | 'NINO' | 'NHS' | 'VAT' | 'UTR' | 'TFN' | 'ABN' | 'MEDICARE' | 'IHI' | 'SIN' | 'BN' | 'HCN' | 'WALLET' | 'AWS_ACCOUNT' | 'MAC' | 'USERNAME' | 'HOSTNAME' | 'HANDLE' | 'LINK_ID' | 'ADDRESS' | 'NAME' | 'ORG' | 'PLATE' | 'INTERNAL_ID' | 'LITERAL'

/** IP label kinds. 'IP' is legacy: vault entries learned before the private/public split. */
export const IP_KINDS: ReadonlySet<Kind> = new Set<Kind>(['IP', 'PRIVATE_IP', 'PUBLIC_IP']);

/**
 * Why a value was masked when it was first remembered (vault.ts Entry.basis), shown when its row
 * is opened on the dashboard. A fact the detection checked, never a judgment of how likely the
 * value is real (no rule's precision was ever measured):
 * - both: a check digit or checksum and words around the value, both required (a bare business
 *   number; a seed phrase of 12 to 21 words passed by a marker word).
 * - checksum: a check digit, checksum or checksum word computed and matched (a date or gender digit
 *   checked alone is not one), wherever it is computed (check, value(), classify). A short seed
 *   phrase passed by its numbering (1. 2. …) too: numbering is no words around it.
 * - format: a key format, a SECRET rule with no group or value() and no wallet rule (keyFormat(r) &&
 *   !r.keys), set per rule: never worked out per value (secretFormat makes regexes each call).
 * - keyword: words around the value required: a key word near it, a key or column name, a
 *   question, or characters the regex requires outside the value (arn:aws:…:, Bearer, sig=, ://).
 * - shape: a match by shape, none of the above.
 * - From outside the rules: dictionary and domain (the user's lists), literal (label-shaped text),
 *   learned (Import from files), candidate (a missed-value candidate the user masked), machine
 *   (this computer's user and host names, git's name), variant (another spelling of a remembered
 *   value: the original value's basis is not inherited, as the kind may differ), run
 *   (overlapping values masked as one).
 * A rule's basis, in this order: (1) a checksum is computed: checksum, or both when words are
 * required too. (2) Characters outside the value are required (a lookbehind, a lookahead, the match
 * outside its group or value()): keyword. Not counted: what only separates or quotes the value,
 * its boundaries (a particle, punctuation, the line end, no letter or digit beside it), a seed
 * phrase's numbering, and words that only rule a value out (COURT_KEY, isLogin: a value found is
 * found without them). (3) keyFormat(r) && !r.keys: format. (4) shape.
 * Settled cases: a lookbehind alternative that only widens the front boundary (an IBAN glued to
 * the word IBAN, a MAC after `eth0:`) is a boundary, not (2). Words inside the value (a region name
 * in a licence number, a platform host in a handle or webhook URL) are not outside it: shape or
 * format. A check that decodes the value to look at its structure (a Discord bot token's ID part,
 * a docker config, a base64 key) computes no check digit: not (1). A match that passed by its
 * checksum before `||` looked at the words is checksum, not both: both is for words always required.
 * Every rule names its basis (Rule.basis); a check that tells per match returns it (Rule.check).
 * The names are stored (vault.bin), like Kind names: renamed, an older entry's basis would drop off
 * the dashboard unseen, so move the old name to the new one in Vault.reset's inner path.
 */
export const BASES = ['both', 'checksum', 'format', 'keyword', 'shape', 'dictionary', 'domain', 'literal', 'learned', 'candidate', 'machine', 'variant', 'run'] as const;
export type Basis = (typeof BASES)[number];

export interface Hit {
  value: string;
  kind: Kind;
  /** Why it was found (Basis): the rule's, or its check's for this match; a form's is its value's first match's. */
  basis: Basis;
  /** Another form of the hit before it (Rule.also): remembered, not counted as a value of its own. */
  form?: true;
  /**
   * The other kinds the same value was found as, when `kind` is one the user left unprotected
   * (Detector.skipped): a password that is a phone number is still a phone number. Not looked for
   * otherwise (the first kind found names the value), except for a value a US or Indian rule found
   * first: a table column or a name-value pair names it then, and that kind is kept here. See hitKinds.
   */
  kinds?: Kind[];
}

/** Every kind a hit was found as (Hit.kinds), for Detector.protects and the vault's `from`. */
export const hitKinds = (h: Hit): Kind[] => (h.kinds ? [h.kind, ...h.kinds] : [h.kind]);

export interface Rule {
  kind: Kind;
  /**
   * Why a value it finds is found (Basis), in the order the Basis comment gives. When `check`
   * returns a basis for the match, that one: then this is for a check that returns true only.
   */
  basis: Basis;
  re: RegExp; // must be global
  group?: number;
  /** The value from the match, when neither the whole match nor one group is (social.ts). */
  value?: (m: RegExpExecArray) => string | undefined;
  /**
   * Where to look again after this match (past m.index), given its value: a match that took words
   * around the value may hold the start of another one (iban.ts). Default: the end of the match.
   */
  next?: (m: RegExpExecArray, value: string | undefined) => number;
  /**
   * Other forms of a value that passed, found as the same kind in the same pass (a Wi-Fi password
   * unescaped, percent-decoded; an address with the building name glued after it, read from the
   * text past the match): a rule of its own would run the regex again. Asked again at each later
   * match of a value this rule found first that passes `check`, as those can bring other forms.
   */
  also?: (value: string, m: RegExpExecArray) => string[];
  /** Skip the rule when this (non-global) pattern is not in the text: one fast scan for a group of rules. */
  gate?: RegExp;
  /**
   * Whether the value passes; a Basis when it passes and the basis differs per match (a resident
   * number by its checksum or by a word near it): the check knows which, nothing is looked at twice.
   * Wrapped below (formatFiller, AWS zeros) as `a && check(v, m)`, so the basis passes through:
   * never as Boolean(check(v, m)).
   */
  check?: (value: string, m: RegExpExecArray) => boolean | Basis;
  /** Picks the kind per value (null = skip); overrides `kind`. */
  classify?: (value: string) => Kind | null;
  /**
   * The values `classify` calls SECRET are key formats, like a group-less SECRET rule's (see
   * secretFormat): crypto wallet keys found in the same pass as the addresses.
   */
  keys?: boolean;
  /**
   * A listed term may start inside another hit ("Project Blue" / "Blue Falcon" in "Project Blue
   * Falcon"): look again one unit after each hit's start, not at its end, so both are found
   * and the overlap is masked whole (vault.ts mask). Literal lists only.
   */
  overlapping?: boolean;
  /**
   * When the check fails, look again from the start of the value: a rejected key (token_url=)
   * may hold an assignment that is not (…?token=<secret>). Only for values up to RESCAN_MAX, so a
   * long run of rejected keys stays linear.
   */
  rescan?: boolean;
  /** A user's dictionary regex: its place in the dictionary list given to the Detector, to name it when detection is cut. */
  entry?: number;
  /** Made from the settings with no entry to name (listed domains, literal terms): not a built-in rule, so never named as one. */
  user?: true;
  /**
   * Needs a key word next to the value (a key name, 여권, 계좌...). Also run on each cell of a
   * table column whose header is such a word (tableHits): there the word is on the first line only.
   */
  keyed?: boolean;
}

const RESCAN_MAX = 512;

export const LABEL_RE = /⟦[A-Z]+(?:_[A-Z]+)*_\d+⟧/g;

// Tool names must match ^[a-zA-Z0-9_-]{1,128}$ (an MCP server name can hold a dictionary term):
// a label there is sent as -KIND_N- and turned back only for labels sent in that request.
// The closing '-' is a lookahead: in get-V_2-DICT_1- the '-' after V_2 also opens DICT_1.
export const TOOL_NAME_LABEL_RE = /-([A-Z]+(?:_[A-Z]+)*_\d+)(?=-)/g;
export const toolNameLabels = (name: string): string => name.replace(LABEL_RE, (l) => `-${l.slice(1, -1)}-`);

// user:password pairs that only appear in documentation.
const EXAMPLE_BASIC = /^(?:user(?:name)?|admin|foo|test):(?:pass(?:word)?|secret|bar|test)$/i;

/** True when base64 v (maybe wrapped) is a JSON object with a registry login (auth, password or identity token). */
function dockerConfigLogin(v: string): boolean {
  const json = Buffer.from(unwrapBase64(v), 'base64').toString('latin1');
  return /"(?:auth|password|identitytoken|registrytoken)"\s*:\s*"[^"\s]{4,}"/.test(json);
}

/** True when base64 v (maybe wrapped) is a private key block with a key in it, not a certificate or a doc example. */
function base64PrivateKey(v: string): boolean {
  return base64KeyBody(v).length >= 40;
}

/**
 * The base64 body of the private key in base64 v: '' when there is none. The key need not come
 * first: a bundle (HAProxy, MongoDB, a chart's tls.pem) puts the certificate before it.
 */
export function base64KeyBody(v: string): string {
  const text = Buffer.from(unwrapBase64(v), 'base64').toString('latin1');
  const begin = new RegExp(`-{5}BEGIN ${KEY_TYPE}-{5}`).exec(text);
  if (!begin) return '';
  const block = text.slice(begin.index + begin[0].length).replace(/-{5}END[\s\S]*/, '');
  return block.replace(KEY_HEADER_STRIP, '').replace(/[^A-Za-z0-9+/]/g, '');
}

// A line break inside wrapped base64: real or JSON-escaped, maybe with Read's `  12→` or cat -n's
// `  12<tab>` line number, then the YAML block's indent.
const B64_NL = String.raw`(?:\r?\n|(?:\\r)?\\n)(?:[ \t]*\d+[→\t])?[ \t]*`;

/** Wrapped base64 as one run: line breaks, line numbers and indents out (digits are base64, so the numbers must go first). */
function unwrapBase64(v: string): string {
  return v
    .split(/\r?\n|(?:\\r)?\\n/)
    .map((line) => line.replace(/^[ \t]*\d+[→\t]/, '').replace(/\s/g, ''))
    .join('');
}

/** True when v is canonical base64 of printable text "user:password" whose password is not a placeholder. */
export function basicCredential(v: string): boolean {
  const bytes = Buffer.from(v, 'base64');
  if (bytes.toString('base64').replace(/=+$/, '') !== v.replace(/=+$/, '')) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  const colon = text.indexOf(':');
  if (colon < 0 || /[\x00-\x1f\x7f]/.test(text) || EXAMPLE_BASIC.test(text)) return false;
  const password = text.slice(colon + 1);
  if (password.length > 0) return notPlaceholder(password);
  // Empty password: APIs that take the key as the user name (curl -u sk_live_...:).
  const user = text.slice(0, colon);
  return user.length >= 16 && secretValue(user);
}

// Names for something about a secret, not the secret itself: token_url, credentials.url,
// LLM_SECRET_NAME, api_key_id, credentialsId, secret_length, PASSWORD_TYPE. Vault's
// secret_id is a secret, and a GCP private_key_id stays masked with its key.
// One (?i:) a word, not one around the alternation: V8 before Node 26.14 can compile a modifier group
// that holds an alternation with the wrong case, for the rest of the process, once it has made
// enough regex code (nodejs/node#66277; seen here: AWS_ACCESS_KEY_ID stopped counting as about a
// secret). test/regex-modifiers.test.ts keeps "|" out of modifier groups.
const ABOUT_SECRET =
  /(?:[_.-](?:(?i:url)|(?i:uri)|(?i:endpoint)|(?i:host)|(?i:name)|(?i:id)|(?i:length)|(?i:size)|(?i:type)|(?i:version)|(?i:alias)|(?i:selector)|(?i:fingerprint))|(?<=[a-z])(?:Url|Uri|Endpoint|Host|Name|Id|Length|Size|Type|Version|Alias|Selector|Fingerprint))s?$/;
// Keys that are public by design (public_key, publishableKey, pub_key: asymmetric public halves,
// Stripe/Clerk publishable keys). Not *public_token: Plaid's is exchanged for an access token. Only when "public" is right before
// the key word: NEXT_PUBLIC_STRIPE_SECRET or NEXT_PUBLIC_API_KEY is still a secret name. A real key
// format inside such a value is still found by the format rules (rescan).
const PUBLIC_NAME = /(?:(?:^|[_.-])(?i:pub)(?:(?i:lic)|(?i:lishable))?[_.-]?(?i:key)|(?<=[a-z])Pub(?:lic|lishable)?Key)s?$/;

function secretName(name: string): boolean {
  if (PUBLIC_NAME.test(name)) return false;
  return !ABOUT_SECRET.test(name) || /(?:secret|private[_.-]?key)[_.-]?ids?$/i.test(name);
}

// groupId = "artifact:version" (Maven: io.jsonwebtoken:<artifact>:<version>): the key is a lower-case
// package whose last part only contains a secret word, the value a name and a version with at
// most a short tag (-SNAPSHOT, .RELEASE, -rc2). spring.datasource.password=a:1.2 is still a password.
const COORDINATE_VALUE = /^[a-z][\w.-]*:v?\d+(?:\.\d+)+(?:[-.][A-Za-z]{1,12}\d{0,3})?$/i;
const SECRET_WORD = /^(?:password|passwd|pwd|pw|pass|passphrase|passcode|secret|token|credentials?|[a-z]*key)$/;

function coordinate(key: string, v: string): boolean {
  if (!/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*)+$/.test(key) || !COORDINATE_VALUE.test(v)) return false;
  return !SECRET_WORD.test(key.slice(key.lastIndexOf('.') + 1));
}

const KEY_FILE_EXT = /\.(?:pem|key|crt|cer|p12|pfx|jks|json|ya?ml|txt)$/i;

/**
 * A private key's name, not the key: the key itself, a PEM block, starts on the next line.
 * OpenSSL's test data (evppkey_*.txt, in CredData) names each key so (PrivateKey=KAS-ECC-CDH_P-192_C0,
 * PrivateKey = ALICE_cf_secp112r1, then -----BEGIN PRIVATE KEY-----) and names it again in
 * PublicKey=, PeerKey= and Derive= lines: remembered, the name was masked on every line that held
 * it (most of the false positives CredData showed). Only the very next line, as written or as Read
 * and cat -n number it, and only a private key's PEM header; the PEM block is masked by its own
 * rule. A value with no PEM after it is looked at as before.
 */
const PRIVATE_KEY_NAME = /private[_-]?key$/i;
const PEM_NEXT = new RegExp(String.raw`[^\n]{0,200}\r?\n(?:${LINE_NUMBER})?[ \t]*-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----`, 'y');
const namesPemBelow = (m: RegExpExecArray) => {
  PEM_NEXT.lastIndex = m.index + m[0].length;
  return PEM_NEXT.test(m.input);
};

/**
 * Extra checks for "<key> = value": not a key/cert file named under a secret key
 * (client_key: certs/client2.key, APP_KEY_FILE=...). Only a relative path (a "/" in it) or a
 * key named *file / *path counts here (a dotted identifier such as "Pw2024.txt" is already
 * dropped by secretValue).
 */
function assignedSecret(v: string, m: RegExpExecArray): boolean {
  // A spaced name (API Key) is looked at as one (API_Key).
  const key = (/^[\w.-]+(?: key(?![\w-]))?/i.exec(m[0])?.[0] ?? '').replace(' ', '_');
  return keyedSecret(v, key) && !testResult(v, m) && !(PRIVATE_KEY_NAME.test(key) && namesPemBelow(m));
}

/**
 * Value checks under a secret-named key (an assignment, an XML element or attribute pair). A
 * value that is the key name itself is code passing on a variable of the same name (a Python
 * keyword argument, a dict entry with the name quoted as the key), not a secret: only exactly the
 * same text, so a value that only starts with the name or differs in case is still looked at.
 * The key is the whole name as the caller found it, so a CLI flag (two dashes before the name)
 * or a name right after an escaped line break in a JSON string does not compare equal.
 */
function keyedSecret(v: string, key: string): boolean {
  // A key format filled with filler (sk_live_0000…) is the doc example the format rule skips; it has
  // digits, so secretValue alone took it under a secret name.
  if (v === key || !secretValue(v) || !secretName(key) || coordinate(key, v) || keyExample(v)) return false;
  if (!KEY_FILE_EXT.test(v)) return true;
  return !(/^[\w.-]+(?:\/[\w.-]+)+$/.test(v) || /(?:file|path)$/i.test(key));
}

/** An XML element's value; a JSX expression child ({user.secrets[1]}, Prettier puts it on its own line) is code. */
function xmlSecret(v: string, m: RegExpExecArray): boolean {
  return !/^\{.*\}$/.test(v) && keyedSecret(v, m[1].replace(/^[\w.-]+:/, ''));
}

// curl's user option: -u (alone or last in a group of short flags: -su) or --user, at the start
// of a word, then the value attached (-uuser:pw), after spaces, or after "=". The proxy's
// account (-U, --proxy-user) is a password the same way. Only flags that take no value may come
// first in the group: in -HUser-Agent:… or -oUsers:… the rest is the -H/-o value. A line
// continuation (real, or escaped in a JSON string) may sit between the option and its value.
const CURL_GAP = String.raw`(?:[ \t]|\\\r?\n|\\\\\\n)`;
// Not followed by a backslash: the user part may not start inside a line continuation, or each way
// of splitting a run of continuations between the gap and the user part is tried (quadratic).
const CURL_USER = String.raw`(?<![^\s])(?:-[0-46aBfgGhIijJklLMnNOpqRsSvVZ#:]{0,5}[uU]${CURL_GAP}*|--(?:proxy-)?user(?:=|${CURL_GAP}+))(?!\\)`;

/**
 * True when a curl starts the shell command that m is in (not past && || ; | or a line break,
 * nor inside an unclosed $( or backtick: curl … $(psql -U a:b)). A closed $(…) before m is skipped.
 */
function inCurl(m: RegExpExecArray): boolean {
  const before = m.input
    .slice(Math.max(0, m.index - 1000), m.index)
    // A line continuation (real, or escaped in a JSON string) joins; an escaped \n breaks.
    .replace(/\\(?:\\)?(?:\r?\n|n)/g, (s) => (s.endsWith('n') && !s.endsWith('\n') && s.length === 2 ? '\n' : ' '))
    .replace(/\$\([^()]*\)|\x60[^\x60]*\x60/g, ' ')
    .split(/&&|\|\||[;|&\n\x60]|\$\(/)
    .pop()!;
  return /(?<![\w.-])curl(?:\.exe)?(?![\w.-])/.test(before);
}

function curlPassword(v: string, m: RegExpExecArray): boolean {
  return (/\d/.test(v) ? v.length >= 6 : v.length >= 12) && notPlaceholder(v) && !EXAMPLE_BASIC.test(`${m[2]}:${v}`) && inCurl(m);
}

// Go, autotools and TAP runners print "PASS: <test name>" (upper case, bare key): masking the
// name as a secret would get "go test -run <name>" blocked. Only when the value is shaped like a
// test (Go TestX/BenchmarkX/ExampleX/FuzzX with optional /subtest, a test script) or a timing
// follows (" (0.01s)"); "PASS: <pw>" in YAML or notes, and lower-case "pass:", still count.
function testResult(v: string, m: RegExpExecArray): boolean {
  if (!/^PASS[ \t]*:/.test(m[0])) return false;
  const after = m.input.slice(m.index + m[0].length, m.index + m[0].length + 30);
  return (
    /^(?:Test|Benchmark|Example|Fuzz)\w*(?:\/\S*)?$/.test(v) ||
    /^[\w./-]+\.(?:sh|test|t|py|exe|log|trs)$/.test(v) ||
    /^[ \t]*\(\d+(?:\.\d+)?m?s\)/.test(after)
  );
}

/**
 * The share of a value in words: letter runs split at a lower-to-upper change, counting those with
 * three lower-case letters in a row (Access, Token, OAuth) or starting with a capital and two
 * lower-case letters (Api, Git, For). Random 20-character mixed-case tokens with a digit reach 3/4
 * about 1.3% of the time (0.6% without the capitalized three-letter words, which let identifiers
 * made of short words through), 32 characters about 0.3%, a 32-character hex key practically never.
 */
function wordShare(v: string): number {
  const words = v.split(/[^A-Za-z]+/).flatMap((p) => p.split(/(?<=[a-z])(?=[A-Z])/));
  return words.reduce((n, w) => n + (/[a-z]{3}|^[A-Z][a-z]{2}/.test(w) ? w.length : 0), 0) / v.length;
}

/**
 * Whether a one-case value is a name made of parts (user_profile_cache_v2, ci-runner-token-2024):
 * split at _ - . into two or more parts, each letters only, digits only, letters with up to three
 * digits after them (v2, env2, tests1) or a short version (2b), one of them a word of three or more
 * letters. Not three or more parts of one length (4 or more): a key printed in groups (base32,
 * license keys), whose letter groups read like name parts.
 */
function namedParts(v: string): boolean {
  const parts = v.split(/[_.-]+/).filter(Boolean);
  if (parts.length >= 3 && parts[0].length >= 4 && parts.every((p) => p.length === parts[0].length)) return false;
  return parts.length >= 2 && parts.some((p) => /^[a-z]{3,}$/i.test(p)) && parts.every((p) => /^(?:[a-z]+\d{0,3}|\d+|\d{1,3}[a-z]{1,2})$/i.test(p));
}

/**
 * A Bearer value that can be a token (secretValue), or one secretValue reads as a dotted identifier
 * or a path that is no name: an opaque token in dotted parts (Ab3xK9.Qw7…) or base64 starting with /
 * (/aB3+…==). Taken when it does not read as a name, with the case kept: parts split at . _ - /
 * that are each one case and letters, numbers or short versions (config.db.password,
 * settings.API_ACCESS_TOKEN, /opt/app/v2/token), or 3/4 or more in words (this.accessToken,
 * com.example.app2.TokenProvider). A mixed-case random part (QwErTy7) is no name part. A URL stays
 * out, and the digit or mixed-case floor of secretValue stays. Not fixed (no source): an identifier
 * of acronyms and CamelCase parts (MyApp.Config.ApiKeyV2, AWS.SDK.S3.GetObjectRequest.v3) is taken.
 */
function bearerValue(v: string): boolean {
  if (secretValue(v)) return true;
  const mixed = /[a-z]/.test(v) && /[A-Z]/.test(v);
  if (!notPlaceholder(v) || !(/\d/.test(v) || (v.length >= 20 && mixed)) || /^\d+$/.test(v) || v.includes('://')) return false;
  const parts = v.split(/[_./-]+/).filter(Boolean);
  const oneCase = parts.every((p) => p === p.toLowerCase() || p === p.toUpperCase());
  return !(oneCase && namedParts(v.replace(/\//g, '.'))) && wordShare(v) < 0.75;
}

// := is Go's (and Python's) declaring assignment and make's: `apiKey := "…"` in real Go code. make's
// ?= and ::= are not taken (no real case seen).
// A name written in words, as a label in prose or a document (API Key: …, Secret Key: …): the
// SECRET_NAME key words and secret with a space before key. Not SECRET_NAME itself: the table header check
// (table.ts) uses that and is not widened. Markdown bold around the name or after the colon
// (**Password:** …, **API Key**: …), as documents and generated notes write a label (Nemotron-PII,
// docs/i18n.md "미국 탐지 점검"). Stars after the colon only before a space: in password=*x… they are
// the value's.
const SPACED_KEY_NAME = String.raw`(?<![\w.-])(?:api|secret|private|app|account|access|signing|encryption|master|client|auth|admin|hmac|aes|cipher) key(?![\w-])`;
const SECRET_KEY = `(?:${SECRET_NAME}|${SPACED_KEY_NAME})` + String.raw`\*{0,2}(?:\\?["'])?[ \t]*(?::=|[=:]>?)(?:\*\*?(?=[ \t]))?[ \t]*`;

/**
 * The digits of a number written in groups (9 digits or more, single -, ., space, no-break space or
 * + (a space in a form-encoded query, acct=110+123+…) between groups),
 * as one key for its other spellings; null for anything else. Not an IPv4 address (four dotted parts
 * of up to three digits, 255 or less): moving its dots makes another address, not another spelling.
 */
export function numberDigits(v: string): string | null {
  if (v.length > 40 || !/^\d+(?:[-. \u00a0+]\d+)*$/.test(v)) return null;
  const parts = v.split('.');
  if (parts.length === 4 && parts.every((x) => x.length <= 3 && Number(x) <= 255)) return null;
  const d = v.replace(/\D/g, '');
  return d.length >= 9 ? d : null;
}

// A Python f-string or str.format field, or a C# string.Format one, as a whole value: a name
// (dotted, one [key] subscript) or a position number, a !r/!s/!a conversion, a format spec of up
// to 20 characters. Only in the URL password place, where code builds the URL from variables.
const URL_FORMAT_FIELD = /^\{(?:[A-Za-z_][\w.]*(?:\[\w*\])?|\d*)(?:![rsa])?(?::[\w<>^=+ ,.%#-]{0,20})?\}$/;

/**
 * A card-shaped match (the check digit passes one time in ten) whose surroundings show a number
 * of another kind, seen in public Python packages and Korean news. Each looks at a few characters
 * next to the match, so the work per match is constant:
 * - After a phone sign (☎ ℡): a phone number written in groups.
 * - Spaced or hyphenated groups with a group of exactly 4 digits on both sides: one stretch of a
 *   row of 4-digit groups. A longer field next to it (a date, an order number, an amount) is not:
 *   a payment log writes those beside a card.
 * - A bare run: the fraction digits of a decimal (afterDecimalPoint), digits inside a hex hash
 *   (inHexRun), the integer part before a fraction of 8+ digits with a non-zero one and no dot or
 *   slash after it (a float printed as 4111….0 is a card number in a CSV, and a dot may stand
 *   for a separator before a CVC, an expiry or an amount), a term multiplied by a one-letter
 *   lowercase name (123…*x, not *x2), a numerator in a function call divided by a power or by a
 *   parenthesis that starts a product (mpf(123…)/10**15, S(123…)/(15*…)), or the mantissa of an
 *   mpmath tuple (mpf((0, 123…, -50, 53))).
 * A slash alone is no division: a card number may be followed by /MM/YY, also in parentheses.
 */
function notCard(v: string, d: string, m: RegExpExecArray): boolean {
  const s = m.input;
  const i = m.index;
  const e = i + v.length;
  if (/[☎℡][ \t]?$/.test(s.slice(Math.max(0, i - 2), i))) return true;
  if (d !== v) {
    const sep = v[4];
    return s[i - 1] === sep && s[e] === sep && /(?:^|\D)\d{4}$/.test(s.slice(Math.max(0, i - 6), i - 1)) && /^\d{4}(?!\d)/.test(s.slice(e + 1, e + 6));
  }
  if (afterDecimalPoint(m) || inHexRun(m)) return true;
  const after = s.slice(e, e + 24);
  if (/^\.\d{8,}(?![\d./])/.test(after) && /[1-9]/.test(after.slice(1, 9)) || /^\*[a-z](?![A-Za-z0-9])/.test(after)) return true;
  const before = s.slice(Math.max(0, i - 12), i);
  if (/^\)\/(?:\(\d+\*|\d+\*\*)/.test(after) && /(?:^|[^\w])[A-Za-z_]\w*\($/.test(before)) return true;
  return /mpf\(\([ \t]*[01],[ \t]*$/.test(before);
}

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

const EMAIL_ALLOW =/(?:@(?:example\.(?:com|org|net)|[\w.-]+\.(?:invalid|test|example))$|^(?:git@github\.com|git@gitlab\.com|noreply@anthropic\.com)$)/i;
// Well-known public DNS resolvers: the same for everyone, so masking hides nothing and only
// keeps the model from recognizing them (dig @8.8.8.8, resolv.conf). Exact value only, so
// zero-padded or embedded forms are still masked.
const PUBLIC_DNS: ReadonlySet<string> = new Set([
  '8.8.8.8', '8.8.4.4', '2001:4860:4860::8888', '2001:4860:4860::8844', // Google
  '1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001', // Cloudflare
  '9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9', // Quad9
  '208.67.222.222', '208.67.220.220', '2620:119:35::35', '2620:119:53::53', // OpenDNS
]);
const FILE_EXT = /\.(?:png|jpe?g|gif|svg|webp|ico|js|mjs|ts|tsx|css|json|md)$/i;

// A random key body of up to n+1 characters has a digit and both cases; a snake_case or kebab-case
// name of the same length does not. Bounded, so a run of prefixes (phx_-phx_-…) stays linear.
const MIXED = (n: number) => String.raw`(?=[\w-]{0,${n}}\d)(?=[\w-]{0,${n}}[A-Z])(?=[\w-]{0,${n}}[a-z])`;

// More fixed formats from gitleaks: a service prefix, then a fixed charset and length. One
// regex, so a big body is scanned once for all of them.
const SERVICE_TOKENS = [
  String.raw`(?<![+/-])ABSK[A-Za-z0-9+/]{109,269}={0,2}(?![A-Za-z0-9+/=])`, // Amazon Bedrock API key
  // Amazon Bedrock short-term API key: base64 of a presigned bedrock.amazonaws.com URL, so the start
  // after the marker is fixed. The URL's fixed query start alone is 108 base64 characters (a docs
  // example cut there holds no secret); with a key ID, date and signature a real one passes 400.
  String.raw`bedrock-api-key-YmVkcm9jay5hbWF6b25hd3MuY29t[A-Za-z0-9+/]{300,}={0,2}(?![A-Za-z0-9+/=])`,
  String.raw`GR1348941[\w-]{20}(?![\w-])`, // GitLab runner registration token
  String.raw`xoxe(?:\.xox[bp])?-\d-[A-Za-z0-9]{140,}`, // Slack configuration tokens
  String.raw`xapp-\d-[A-Z0-9]+-\d+-[a-z0-9]{32,}`, // Slack app-level token
  String.raw`lin_api_[A-Za-z0-9]{40}(?!\w)`, // Linear
  String.raw`ntn_\d{11}[A-Za-z0-9]{35}(?!\w)`, // Notion
  String.raw`sntryu_[a-f0-9]{64}(?!\w)`, // Sentry user token
  String.raw`sntrys_eyJ[A-Za-z0-9+/]{20,}={0,2}_[A-Za-z0-9+/]{43}(?![A-Za-z0-9+/])`, // Sentry org token
  String.raw`glc_[A-Za-z0-9+/]{32,400}={0,3}(?![A-Za-z0-9+/=])`, // Grafana Cloud
  String.raw`glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}(?!\w)`, // Grafana service account
  String.raw`eyJrIjoi[A-Za-z0-9]{70,400}={0,3}(?![A-Za-z0-9=])`, // Grafana API key
  String.raw`dp\.(?:pt|st|sa|ct|scim|audit)\.[A-Za-z0-9]{40,44}(?!\w)`, // Doppler
  String.raw`PMAK-[a-fA-F0-9]{24}-[a-fA-F0-9]{34}(?!\w)`, // Postman
  String.raw`pplx-[A-Za-z0-9]{48}(?!\w)`, // Perplexity
  String.raw`pscale_(?:tkn|oauth|pw)_[\w=.-]{31,63}[\w=]`, // PlanetScale (not a trailing . or -)
  String.raw`pul-[a-f0-9]{40}(?!\w)`, // Pulumi
  String.raw`ops_eyJ[A-Za-z0-9+/]{250,}={0,3}`, // 1Password service account
  String.raw`A3-[A-Z0-9]{6}-(?:[A-Z0-9]{11}|[A-Z0-9]{6}-[A-Z0-9]{5})-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}(?!\w)`, // 1Password secret key
  String.raw`dapi[a-f0-9]{32}(?:-\d)?(?!\w)`, // Databricks
  String.raw`HRKU-AA[A-Za-z0-9_-]{58}(?![\w-])`, // Heroku
  String.raw`v1\.0-[a-f0-9]{24}-[a-f0-9]{146}(?!\w)`, // Cloudflare Origin CA key
  String.raw`fo1_[\w-]{43}(?![\w-])|(?:fm1[ar]|fm2)_[A-Za-z0-9+/]{100,}={0,3}`, // Fly.io
  String.raw`rubygems_[a-f0-9]{48}(?!\w)`, // RubyGems
  String.raw`LTAI[A-Za-z0-9]{20}(?!\w)`, // Alibaba Cloud access key ID
  // EAA… after + / -: a base64 run of a binary (EAAAAAA…), not a token.
  String.raw`(?<![+/-])EAA[MC][A-Za-z0-9]{100,}`, // Facebook page token
  String.raw`(?<![+/-])(?:EAAA|sq0atp-)[\w-]{22,60}(?![\w+/=-])|sq0csp-[\w-]{43}(?![\w-])`, // Square
  String.raw`AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}(?!\w)`, // age
  String.raw`NRAK-[A-Z0-9]{27}(?!\w)`, // New Relic user API key
  String.raw`xkeysib-[a-f0-9]{64}-[A-Za-z0-9]{16}(?!\w)`, // Brevo (Sendinblue)
  String.raw`pnu_[A-Za-z0-9]{36}(?!\w)`, // Prefect
  String.raw`rdme_[a-z0-9]{70}(?!\w)`, // ReadMe
  String.raw`sgp_(?:[a-fA-F0-9]{16}_|local_)?[a-fA-F0-9]{40}(?!\w)`, // Sourcegraph
  String.raw`dt0c01\.[A-Za-z0-9]{24}\.[A-Za-z0-9]{64}(?!\w)`, // Dynatrace
  String.raw`EZ[AT]K[A-Za-z0-9]{54}(?!\w)`, // EasyPost
  String.raw`shippo_(?:live|test)_[a-fA-F0-9]{40}(?!\w)`, // Shippo
  String.raw`duffel_(?:test|live)_[A-Za-z0-9_=-]{43}(?![\w=-])`, // Duffel
  String.raw`AKCp[A-Za-z0-9]{69}(?!\w)`, // JFrog Artifactory
  String.raw`pat[A-Za-z0-9]{14}\.[a-f0-9]{64}(?!\w)`, // Airtable
  String.raw`sha256~[\w-]{43}(?![\w-])`, // OpenShift
  String.raw`GOCSPX-[\w-]{24,64}(?![\w-])`, // Google OAuth client secret
  // From betterleaks rules. Short prefixes (r8_, re_) need the exact length and charset.
  String.raw`(?<![+/.-])ya29\.[\w-]{30,}`, // Google OAuth access token (not inside base64 or a dotted name)
  String.raw`(?<![\w-])gsk_[A-Za-z0-9]{52}(?![\w-])`, // Groq
  String.raw`(?<![\w-])xai-[\w-]{70,120}(?![\w-])`, // xAI
  String.raw`sk-or-v1-[a-f0-9]{64}(?![\w-])`, // OpenRouter
  String.raw`tskey-(?:(?:api|auth|client|webhook)-)?k[A-Za-z0-9]{4,16}CNTRL-[A-Za-z0-9]{20,40}(?![\w-])|tskey-scim-[A-Za-z0-9]{8,24}-[A-Za-z0-9]{28,40}(?![\w-])`, // Tailscale
  String.raw`(?<![\w-])sbp_(?:oauth_|v0_)?[a-f0-9]{40}(?![\w-])|sb_secret_[\w-]{31}(?![\w-])`, // Supabase access token, secret key
  String.raw`lsv2_(?:pt|sk)_[a-f0-9]{32}_[a-f0-9]{10}(?!\w)`, // LangSmith
  String.raw`(?<![\w-])r8_[A-Za-z0-9]{37}(?![\w-])`, // Replicate
  String.raw`(?<![\w-])re_[1-9A-HJ-NP-Za-km-z]{8}_[1-9A-HJ-NP-Za-km-z]{24}(?![\w-])`, // Resend (base58)
  String.raw`(?<![\w-])vc[pikar]_[\w-]{56}(?![\w-])`, // Vercel
  String.raw`(?<![+/-])ATATT3[\w-]{100,250}=[A-F0-9]{8}(?![\w=-])`, // Atlassian API token
  String.raw`https://[a-z0-9-]+\.webhook\.office\.com/webhookb2/[A-Za-z0-9@/_-]*[A-Za-z0-9]`, // Microsoft Teams webhook
  // Listed by GitHub secret scanning; formats from betterleaks (gitleaks too where it has them).
  // A body that a name could fill needs a digit (and both cases where it may hold _ or -): random
  // keys have them, camelCase or snake_case names, CSS classes and paths mostly do not.
  String.raw`SWMTKN-1-[a-z0-9]{50,60}-[a-z0-9]{24,30}(?!\w)|SWMKEY-1-[A-Za-z0-9+/]{40,50}(?![A-Za-z0-9+/=])`, // Docker Swarm join token, unlock key
  String.raw`BBDC-(?=[A-Za-z0-9+/]{0,59}\d)(?=[A-Za-z0-9+/]{0,59}[A-Z])(?=[A-Za-z0-9+/]{0,59}[a-z])[A-Za-z0-9+/]{32,60}={0,2}(?![A-Za-z0-9+/=])`, // Bitbucket Data Center (BBDC is also a Jira project key)
  String.raw`bkua_(?:[a-z0-9]{40}|[a-z0-9]{53})(?!\w)|bk(?:aa_[\w-]{75}|ar_[\w-]{73}|ct_[\w-]{73}|pat_[\w-]{54}|ps_[\w-]{64}|pt_[\w-]{199}|aj_[\w-]{333})(?![\w-])`, // Buildkite
  String.raw`CCIPAT_[A-Za-z0-9]{22}_[a-z0-9]{40}(?!\w)`, // CircleCI personal token
  String.raw`cf[ua]t_[A-Za-z0-9]{40}[a-f0-9]{8}(?!\w)`, // Cloudflare user/account API token
  String.raw`ddp_(?=[A-Za-z0-9]{0,35}\d)[A-Za-z0-9]{36}(?!\w)`, // Deno
  String.raw`figd_${MIXED(41)}[\w-]{38,42}(?![\w-])`, // Figma
  String.raw`AQ\.Ab8RN6[\w-]{44}(?![\w-])`, // Google Gemini API key
  String.raw`sk-lf-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(?![\w-])`, // Langfuse secret key (pk-lf- is public)
  String.raw`sk\.eyJ1Ijoi[\w-]{15,300}\.[\w-]{21}[AQgw](?![\w-])`, // Mapbox secret token (pk. is public)
  String.raw`napi_[A-Za-z0-9]{64}(?!\w)`, // Neon
  String.raw`oy2[a-p][a-z2-7]{15}[aq][a-z2-7]{25}[aeimquy4](?!\w)`, // NuGet
  String.raw`pcsk_[A-Za-z0-9]{5,6}_[A-Za-z0-9]{63}(?!\w)`, // Pinecone
  String.raw`polar_(?:at|oat|pat)_${MIXED(99)}[\w-]{20,100}(?![\w-])`, // Polar
  String.raw`phx_${MIXED(48)}[\w-]{41,49}(?![\w-])`, // PostHog personal API key
  String.raw`rnd_(?=[A-Za-z0-9]{0,27}\d)[A-Za-z0-9]{28}(?!\w)`, // Render
  String.raw`rootly_[a-f0-9]{64}(?!\w)`, // Rootly
  String.raw`rpa_[A-Z0-9]{40}[A-Za-z0-9]{6}(?!\w)`, // RunPod
  String.raw`tvly-(?:[A-Za-z0-9]{32}|[A-Za-z0-9]{6}-[A-Za-z0-9]{42})(?![\w-])`, // Tavily
  String.raw`nvapi-${MIXED(69)}[\w-]{60,70}(?![\w-])`, // NVIDIA
  String.raw`sk-api-[\w-]{119}(?![\w-])`, // MiniMax
  String.raw`CLOJARS_[A-Za-z0-9]{60}(?!\w)`, // Clojars
  String.raw`p8e-[A-Za-z0-9]{32}(?!\w)`, // Adobe client secret
  String.raw`ico-(?=[A-Za-z]*\d)[A-Za-z0-9]{32}(?!\w)`, // Infracost
  String.raw`API-(?=[A-Z]*\d)[A-Z0-9]{26}(?!\w)`, // Octopus Deploy
  String.raw`(?<![+/])cmVmdGtuOjAxO[A-Za-z0-9]{51}(?![\w+/=])`, // JFrog reference token (base64 of "reftkn:01:")
  // NAVER Cloud sub account (IAM) access key and secret key. Its length is not published: a range,
  // with a digit and an upper-case letter, so a name (ncp_iam_access_key, ncp_iam_role2forsa) is not taken.
  String.raw`ncp_iam_(?=[A-Za-z0-9]{0,79}\d)(?=[a-z0-9]{0,79}[A-Z])[A-Za-z0-9]{16,80}(?!\w)`,
].join('|');

// Line breaks inside a key block: real or JSON-escaped newlines, maybe with Read's `  12→` or
// cat -n's `  12<tab>` line numbers.
const KEY_NL = String.raw`(?:\s|\\[rn]|\d+[→\t])+`;
// One line of base64, taken whole (nothing after it that could continue it, nor a line number's →),
// at least 4 characters (a base64 group) and not a line number: with one way only to read a line,
// the line loops below cannot backtrack (cat -n's `12<tab>` read as a line of its own was 2^n).
const KEY_LINE = String.raw`(?!\d+[→\t])[A-Za-z0-9+/=]{4,}(?![A-Za-z0-9+/=→])`;
// What may wrap each line of a key inside BEGIN…END, none of it base64 (so a line still reads one
// way): a diff's removed line (-), a comment (#, ;), a quote (>), grep -n/-A's `file:12:` or
// `file-12-`, a string literal ("…\n" +, '…',). Code naming the marker lines has other text between them.
const KEY_PREFIX = String.raw`(?:[-#>;]+ ?|[\w./-]+[-:]\d+[-:]|["'\x60])`;
// `;` only right after the quote: `" ; ` would otherwise also read as quote, line break, `; ` comment (2^n).
const KEY_SUFFIX = String.raw`(?:(?:\\n)?["'\x60](?:[ \t]*[+,]|;)?)?`;
const KEY_WRAPPED = String.raw`${KEY_PREFIX}?${KEY_LINE}${KEY_SUFFIX}`;
// A header line: PGP Version/Comment, an encrypted PEM's Proc-Type/DEK-Info, an SSH2 Comment
// (quoted, maybe escaped in JSON, maybe continued with a trailing backslash).
// Its value never ends on whitespace, a backslash or →: a value that could end anywhere in a run of
// them let the END-less fallback rescan the run from each point (quadratic).
const KEY_HEADER = String.raw`[A-Za-z][\w-]*: (?:(?:[^\r\n\\]|\\[^rn])*(?:[^\s\\→]|\\[^rn\s\\→]))?`;
// The same, running to the end of its line (capped): in the PuTTY loop, which has no fallback, a
// header that could end at any space would let the words after it read as base64 lines (5^n on prose).
// No marker inside it (maybe after a backslash): each marker in a line would start its own match
// and rescan the lines after it.
const KEY_HEADER_EOL = String.raw`[A-Za-z][\w-]*: (?:(?!\\?PuTTY-User-Key-File-)(?:[^\r\n\\]|\\[^rn])){0,4096}(?![^\r\n\\]|\\[^rn])`;
// Headers, then lines of base64 up to the END line, each maybe wrapped (KEY_PREFIX). No other text:
// source code naming both marker lines (an armor writer) has code between them, and is not a key. Without the END line
// (Read with a limit, head), the headers and the base64 after them: stopping at a header's colon
// would leave a short body that reads as a doc example (`formatFiller`).
const keyBlock = (begin: string, end: string) =>
  String.raw`${begin}${KEY_SUFFIX}(?:${KEY_NL}${KEY_HEADER})*(?:(?:${KEY_NL}${KEY_WRAPPED})*${KEY_NL}${KEY_PREFIX}?${end}|[A-Za-z0-9+/=\s\\→]*[A-Za-z0-9+/=])`;
/** PEM and PGP key types: …PRIVATE KEY, PGP PRIVATE KEY BLOCK, PGP 2's PGP SECRET KEY BLOCK. */
export const KEY_TYPE = String.raw`(?:[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?|PGP SECRET KEY BLOCK)`;

// Hand-picked high-signal formats (subset of gitleaks default rules).
// Wi-Fi QR content up to its password (the rules below): group 1 a password in quotes, group 2 one
// as is. A field holds no unescaped ";", so the fields before P are read one way only.
const WIFI_PASSWORD = String.raw`(?:(?<![\w-])|(?<=\\[nrt]|\x1b\[[\d;]*m))WIFI:(?:[A-Z][A-Z0-9]{0,2}:(?:[^;\\\r\n]|\\.){0,200};){0,10}P:(?:"((?:[^"\\;\r\n]|\\.){1,200})"|((?:[^;\\\r\n]|\\.){1,200}))(?=;)`;

// .netrc pieces (the rule in RULES): what separates tokens, at most 20 units (a space or tab, a
// line break maybe with Read's or cat -n's line number, or one escaped in a JSON string), and a
// token (quoted with \ escapes, or a run of non-space up to an escaped break). Both bounded, so a
// long run of spaces or a long word is not rescanned from each point.
// A comment line between them (# …, read by curl and Python's netrc) counts as a separator too.
const NETRC_SEP = String.raw`(?:[ \t]|(?:\r?\n|\\[nr])(?:${LINE_NUMBER})?(?:[ \t]*#[^\r\n\\]{0,200}(?=\r?\n|\\[nr]))?|\\t){1,20}`;
const NETRC_TOKEN = String.raw`(?:"(?:[^"\\\r\n]|\\.){1,256}"|(?:[^\s"\\]|\\(?![nrt"]))(?:[^\s\\]|\\(?![nrt"])){0,255})`;

// Session cookie names that frameworks set (PHP, Java servlets, ASP.NET, Express, Laravel, GitLab,
// Django, CodeIgniter): a session wherever they appear.
const SESSION_NAMES = String.raw`PHPSESSID|JSESSIONID|ASP\.NET_SessionId|connect\.sid|laravel_session|_gitlab_session|sessionid|ci_session`;
const SESSION_COOKIE = new RegExp(`^(?:${SESSION_NAMES})$`, 'i');
// Analytics cookies with sess or sid in their names (Microsoft UET, Application Insights, Hotjar,
// Adobe Analytics): they count visits and log no one in, and sit in the same Cookie headers.
const ANALYTICS_COOKIE = /^(?:_uetsid|ai_session|_hjSession(?:User)?(?:_\d+)?|s_sess)$/i;
// A line is a Cookie or Set-Cookie header (curl -v's > and <, a JSON or HAR header object), or a
// curl -b / --cookie argument.
const COOKIE_LINE = /(?:^|[^\w-])(?:set-)?cookie\\?["']?[ \t]*:|(?:^|\s)(?:-b|--cookie)(?:[ \t]+|=)|\\?"name\\?"[ \t]*:[ \t]*\\?"(?:set-)?cookie\\?"/i;
// The same without ^: for a piece of the line cut out of its middle (sessionCookieContext's cache).
const COOKIE_LINE_INNER = /[^\w-](?:set-)?cookie\\?["']?[ \t]*:|\s(?:-b|--cookie)(?:[ \t]+|=)|\\?"name\\?"[ \t]*:[ \t]*\\?"(?:set-)?cookie\\?"/i;
// A HAR header's value line, whose name ("cookie") is on the line before.
const HAR_VALUE = new RegExp(String.raw`^(?:${LINE_NUMBER})?(?:[ \t]|\\t)*\\?"value\\?"[ \t]*:`);
const HAR_COOKIE_NAME = /\\?"name\\?"[ \t]*:[ \t]*\\?"(?:set-)?cookie\\?"/i;
const BREAK = /\n|\\n/;
/** Start of the line holding position i (after a real or escaped line break), looking back at most limit characters (-1 past that). */
function lineStartBefore(s: string, i: number, limit: number): number {
  for (let j = i - 1; j >= Math.max(0, i - limit); j--) {
    if (s[j] === '\n') return j + 1;
    if (s[j] === 'n' && s[j - 1] === '\\') return j + 1;
  }
  return i - limit <= 0 ? 0 : -1;
}
// One detect pass sees its candidates in order: what was learned about the line of the last one is
// kept, so a long Cookie header with many candidates is read once (linear), with no cap on its length.
let cookieLine = { input: '', start: -1, upTo: 0, header: false };
const resetCookieLine = () => {
  cookieLine = { input: '', start: -1, upTo: 0, header: false };
};
/** A session cookie value: strong enough (secretValue), or a Flask session (base64 JSON, a timestamp, a signature: the dotted shape secretValue takes for a name). */
const sessionValue = (v: string) => secretValue(v) || /^\.?e[yJ][\w-]{8,}\.[\w-]{4,}\.[\w-]{16,}$/.test(v);
function sessionCookieContext(m: RegExpExecArray): boolean {
  const s = m.input;
  const c = cookieLine;
  if (c.input === s && c.start >= 0 && m.index >= c.upTo) {
    if (!BREAK.test(s.slice(c.upTo, m.index))) {
      // Same line as the last candidate: read only what came since (a little before, for a word cut in two).
      // Only from the line start may the pattern's ^ match: a cut start is not one.
      if (!c.header) {
        const from = Math.max(c.start, c.upTo - 17);
        c.header = (from === c.start ? COOKIE_LINE : COOKIE_LINE_INNER).test(s.slice(from, m.index));
      }
      c.upTo = m.index;
      return c.header;
    }
  }
  const start = lineStartBefore(s, m.index, m.index);
  let header = COOKIE_LINE.test(s.slice(start, m.index));
  if (!header && HAR_VALUE.test(s.slice(start, m.index))) {
    const prev = lineStartBefore(s, Math.max(0, start - 2), 400);
    header = prev >= 0 && HAR_COOKIE_NAME.test(s.slice(prev, start));
  }
  cookieLine = { input: s, start, upTo: m.index, header };
  return header;
}

// The US, Indian, UK, Australian and Canadian rules, which a table column or a name-value pair overrides (Detector.detect).
const US_RULE_SET = new Set<Rule>([...US_RULES, ...IN_RULES, ...UK_RULES, ...AU_IHI_RULES, ...AU_RULES, ...CA_RULES]);
const RULES: Rule[] = [
  // Private key block: PEM, PGP, SSH2 (RFC 4716, four dashes).
  {
    kind: 'SECRET',
    basis: 'format',
    re: new RegExp(
      keyBlock(`-----BEGIN ${KEY_TYPE}-----`, `-----END ${KEY_TYPE}-----`) +
        '|' +
        keyBlock('---- BEGIN SSH2 (?:ENCRYPTED )?PRIVATE KEY ----', '---- END SSH2 (?:ENCRYPTED )?PRIVATE KEY ----'),
      'g',
    ),
  },
  // PuTTY .ppk: the whole file up to the Private-Lines body (the public part and the comment
  // come along). It has no END line; cut before Private-Lines, nothing secret has been shown.
  // Line by line (a header or base64), not a free scan: a run of marker lines costs nothing.
  {
    kind: 'SECRET',
    basis: 'format',
    re: new RegExp(
      String.raw`(?:(?<![\w-])|(?<=\\[rnt]|\x1b\[[\d;]*m))PuTTY-User-Key-File-[1-3]: [\w.@-]+(?:${KEY_NL}(?:(?!PuTTY-User-Key-File-|Private-Lines:)${KEY_HEADER_EOL}|${KEY_LINE})){0,100}${KEY_NL}Private-Lines: \d+(?:${KEY_NL}${KEY_LINE}(?![\w:-]))+`,
      'g',
    ),
  },
  { kind: 'SECRET', basis: 'format', re: /\b(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b/g },
  { kind: 'SECRET', basis: 'keyword', re: /aws.{0,20}?secret.{0,20}?[=:\s"']([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+])/gi, group: 1 },
  { kind: 'SECRET', basis: 'format', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { kind: 'SECRET', basis: 'format', re: /\bgithub_pat_[A-Za-z0-9_]{60,}/g },
  // GitLab: personal, deploy, feed, feature flag, SCIM, runner, CI job, incoming mail, agent, OAuth app, trigger.
  { kind: 'SECRET', basis: 'format', re: /\bgl(?:pat|dt|ft|ffct|soat|rt|cbt|imt|agent|oas|ptt)-[A-Za-z0-9_-]{20,}/g },
  // Not the inner xoxp- of a whole xoxe.xoxp- configuration token (SERVICE_TOKENS takes it).
  { kind: 'SECRET', basis: 'format', re: /(?!(?<=xoxe\.)xox[bp]-\d-[A-Za-z0-9]{140,})(?:\b|(?<=\\[nrt]))xox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: 'SECRET', basis: 'format', re: /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/]+/g },
  // Azure shared access signature: sig= of a Storage SAS URL or token (az … generate-sas prints
  // it with no "?"), a Logic Apps or Power Automate trigger URL, a Service Bus or Event Hubs
  // SharedAccessSignature, also after &amp;. Only the signature: the rest of the URL stays readable.
  // 43 base64 characters (a "/" maybe escaped as \/ in JSON, as PHP writes it) are 32 bytes: an
  // HMAC-SHA256. A JSON-escaped & before it (&sig=) is found in the decoded copy (decode.ts).
  { kind: 'SECRET', basis: 'keyword', re: /(?<![\w.-])sig=((?:[A-Za-z0-9_+-]|\\?\/|%2[BbFf]){43}(?:=|%3[Dd])?)(?![\w+/%=-]|\\\/)/g, group: 1, check: sasSignature },
  // The signature of an S3 or Cloud Storage presigned URL (SigV4: 64 hex; GOOG4-RSA: 512 hex for a
  // 2048-bit key, up to 1024; GOOG4-HMAC: 64): anyone with the URL reads or writes the object
  // until it expires (up to 7 days). Only the signature, like sig= above: the rest stays readable.
  // A session token in the same URL (X-Amz-Security-Token) is caught by its key name. Also an S3
  // POST policy's field (boto3 generate_presigned_post: 'x-amz-signature': '…'; an HTML upload
  // form: name="X-Amz-Signature" value="…"), which lets anyone upload until it expires.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?<![\w.-])X-(Amz|Goog)-Signature(?:=|\\?["']?[ \t]*:[ \t]*\\?["']|"[ \t]+value=")([0-9a-f]{64,1024})(?![0-9A-Za-z])/gi,
    value: (m) => m[2],
    check: (v, m) => m[1].toLowerCase() === 'goog' || v.length === 64,
  },
  // Azure Functions key in a function URL (…azurewebsites.net/api/<name>?code=<key>), a Durable
  // Functions or Event Grid webhook (/runtime/webhooks/…) or an admin URL: an older key has no
  // signature (the identifiable AzFu ones are found anywhere below). Only on those hosts and paths:
  // a code= elsewhere is mostly an OAuth authorization code. The lookbehind runs only at "code=".
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?<=\.(?:azurewebsites\.(?:net|us)|chinacloudsites\.cn)\/(?:api|runtime\/webhooks|admin)\/[^\s?#"'<>]{1,200}\?(?:[^\s#"'<>&;]{0,200}[&;]){0,20})code=((?:[A-Za-z0-9_+/-]|%2[BbFf]){40,100}(?:==?|(?:%3[Dd]){1,2})?)(?![\w+/%=-]|\\\/)/g,
    group: 1,
    check: (v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v) && notPlaceholder(v) && !formatFiller(v.replace(/%../g, '')),
  },
  { kind: 'SECRET', basis: 'format', re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  // A key may end in "-": then \b holds only before a word character, and a key in quotes, before a
  // space or at the end would go. The end is "no key character next" there instead.
  { kind: 'SECRET', basis: 'format', re: /\bAIza[0-9A-Za-z_-]{35}(?:\b|(?<=-)(?![\w-]))/g },
  { kind: 'SECRET', basis: 'format', re: /\bsk-ant-[a-z]{2,6}\d{0,2}-[A-Za-z0-9_-]{20,}/g },
  { kind: 'SECRET', basis: 'format', re: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}/g },
  { kind: 'SECRET', basis: 'format', re: /\bsk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}\b/g },
  { kind: 'SECRET', basis: 'format', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  // Telegram bot token, also inside api.telegram.org/bot<token>/sendMessage.
  { kind: 'SECRET', basis: 'format', re: /(?<!\d)\d{5,16}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g },
  { kind: 'SECRET', basis: 'format', re: /https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9_-]+/g },
  // Discord bot token: the bot's user ID (a 17-20 digit snowflake, so M, N or O first) in base64,
  // a timestamp, an HMAC. Under a key name it would not pass either: its three parts read as a
  // dotted identifier (secretValue). The ID part must decode to the digits.
  {
    kind: 'SECRET',
    basis: 'format',
    // A sentence's period after it is not part of it; a longer dotted name is.
    re: /(?<=^|[^\w.-]|\\[nrt])[MNO][A-Za-z0-9_-]{22,26}\.[\w-]{6}\.[\w-]{27,38}(?![\w-]|\.[\w.-])/g,
    check: (v) => /^[1-9]\d{16,19}$/.test(Buffer.from(v.slice(0, v.indexOf('.')), 'base64url').toString('latin1')),
  },
  { kind: 'SECRET', basis: 'format', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g }, // SendGrid
  // Hugging Face user (hf_) and organization (api_org_) tokens: letters only, so require both cases
  // (not a long hf_ or api_org_ identifier).
  { kind: 'SECRET', basis: 'format', re: /\b(?:hf|api_org)_[A-Za-z0-9]{34}\b/g, check: (v) => /[a-z]/.test(v.slice(-34)) && /[A-Z]/.test(v.slice(-34)) },
  { kind: 'SECRET', basis: 'format', re: /\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g }, // Shopify
  { kind: 'SECRET', basis: 'format', re: /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}/g },
  { kind: 'SECRET', basis: 'format', re: /\bdckr_(?:pat_[A-Za-z0-9_-]{27,}|oat_[A-Za-z0-9_-]{32,})/g }, // Docker Hub personal, organization
  { kind: 'SECRET', basis: 'format', re: /\bhv[sb]\.[A-Za-z0-9_-]{24,}/g }, // HashiCorp Vault
  { kind: 'SECRET', basis: 'format', re: /\bdo[opr]_v1_[a-f0-9]{64}\b/g }, // DigitalOcean
  { kind: 'SECRET', basis: 'format', re: new RegExp(String.raw`\b(?:${SERVICE_TOKENS})`, 'g') },
  // Formats whose fixed part is in the middle or at the end: kept out of SERVICE_TOKENS, where a
  // leading character class would make the one regex try at every word, and skipped unless the
  // fixed part is in the text at all.
  { kind: 'SECRET', basis: 'format', re: /(?<![\w.-])[A-Za-z0-9]{14}\.atlasv1\.[\w=-]{60,70}(?![\w=-])/g, gate: /\.atlasv1\./ }, // Terraform Cloud
  { kind: 'SECRET', basis: 'format', re: /(?<![\w-])(?=[A-Za-z0-9_]{0,35}\d)[A-Za-z0-9]{6}_[A-Za-z0-9]{29}_mmk(?!\w)/g, gate: /_mmk/ }, // MaxMind license key
  // Azure identifiable keys (microsoft/security-utilities, PreciselyClassifiedSecurityKeys): a fixed
  // signature at a fixed place. The common annotated key (JQQJ9…: Azure DevOps PAT, Azure OpenAI, AI
  // services, Maps, Communication Services…), 88-character keys (Storage, Cosmos DB, API Management,
  // Batch, ML), 44-character keys (Event Hubs, Service Bus, Relay, IoT, Redis, Event Grid), Search,
  // Container Registry and Functions keys.
  {
    kind: 'SECRET',
    basis: 'format',
    re: new RegExp(
      [
        String.raw`(?<![A-Za-z0-9])[A-Za-z0-9]{52}JQQJ9[9DH][A-Za-z0-9][A-L][A-Za-z0-9]{16}[A-Za-z][A-Za-z0-9]{7}(?:[A-Za-z0-9]{2}==)?(?![A-Za-z0-9=])`,
        String.raw`(?<![\w+/-])[A-Za-z0-9+/]{76}(?:\+ASt|ACDb|APIM|\+ABa|\+AMC)[A-Za-z0-9+/]{5}[AQgw]==(?![\w+/=-])`,
        String.raw`(?<![\w+/-])[A-Za-z0-9+/]{33}(?:\+AEh|\+ASb|\+ARm|AIoT|AzCa|AZEG)[A-P][A-Za-z0-9+/]{5}=(?![\w+/=-])`,
        String.raw`(?<![\w+/-])[A-Za-z0-9]{42}AzSe[A-D][A-Za-z0-9]{5}(?![\w+/=-])`,
        String.raw`(?<![\w+/-])[A-Za-z0-9+/]{42}\+ACR[A-D][A-Za-z0-9+/]{5}(?![\w+/=-])`,
        String.raw`(?<![\w-])[\w-]{44}AzFu[\w-]{5}[AQgw]==(?![\w-])`,
      ].join('|'),
      'g',
    ),
    // Key characters always come before the signature: the word APIM or AIoT in prose does not open it.
    gate: /[\w+/-](?:JQQJ9|\+AS[tb]|ACDb|APIM|\+ABa|\+AMC|\+AEh|\+ARm|AIoT|AzCa|AZEG|AzSe|\+ACR|AzFu)/,
  },
  // Microsoft Entra ID (Azure AD) client secret. Not in SERVICE_TOKENS: it starts with a character
  // class, which would make the one regex try at every word. Not a sentence's period after it.
  { kind: 'SECRET', basis: 'format', re: /(?<=^|[^\w~.-]|\\[nrt])[\w~.]{3}\dQ~[\w~.-]{31,34}(?![\w~-]|\.[\w~.-])/g },
  // Stripe·Svix webhook signing secret (Svix: base64). Also after "_" (STRIPE_whsec_...) or an escaped \n.
  { kind: 'SECRET', basis: 'format', re: /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))whsec_[A-Za-z0-9+/]{24,}={0,2}(?![A-Za-z0-9+/=])/g },
  // Toss Payments secret keys (the ck client keys are public). A digit rules out test names
  // like test_sk_parsesEveryFieldCorrectly.
  { kind: 'SECRET', basis: 'format', re: /\b(?:live|test)_g?sk_[A-Za-z0-9]{20,}\b/g, check: (v) => /\d/.test(v.slice(8)) },
  // Kakao REST API and admin keys in their header; only the key, so "KakaoAK" stays readable.
  // The JavaScript key (Kakao.init) is public by design.
  { kind: 'SECRET', basis: 'keyword', re: /\bKakaoAK[ \t]+([0-9a-f]{32})\b/g, group: 1 },
  // PortOne V2 API secret in its header (Authorization: PortOne <secret>).
  { kind: 'SECRET', basis: 'keyword', re: /\bPortOne[ \t]+([A-Za-z0-9]{40,})\b/g, group: 1, check: (v) => /\d/.test(v) && /[A-Za-z]/.test(v) },
  { kind: 'SECRET', basis: 'format', re: /\bSK[0-9a-fA-F]{32}\b/g }, // Twilio API key
  // JWT. It starts only where a base64url run starts (not at "-eyJ" inside one, which \b allowed):
  // the first part reads to the end of the run and then needs ".eyJ", so a long run with many
  // "eyJ" in it (base64url of JSON) was read again from each, quadratic. Also after \n, \r, \t,
  // a color code, and one "-" that starts the run itself (a removed line in a diff: -eyJ…).
  { kind: 'SECRET', basis: 'format', re: /(?<=(?:^|[^\w-]|\\[nrt]|\x1b\[[\d;]*m)-?)eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // Opaque bearer token (RFC 6750 charset); only the token, so "Bearer ⟦SECRET_1⟧" stays readable.
  // From 20 characters, as the Authorization rule below (a 32-hex opaque key is common). Under 40
  // it needs a digit or token punctuation and, in mixed case, must not read as words: an identifier
  // or doc text (Base64EncodedCredentialValue, fetchAccessTokenFromCache2) has 3/4 or more of it in
  // words. In one case (most letter runs of a lower-case token look like words) by its parts:
  // a snake_case or kebab-case name (postgres-replica-01-prod) has only letter, number or short
  // version parts (v2, 01), a token has letters and digits mixed in a part.
  { kind: 'SECRET', basis: 'keyword', re: /\bBearer[ \t]+([A-Za-z0-9._~+/-]{20,}=*)/gi, group: 1, check: (v) => bearerValue(v) && (v.length >= 40 || (/[\d~+/=-]/.test(v) && !(/[a-z]/.test(v) && /[A-Z]/.test(v) ? wordShare(v) >= 0.75 : namedParts(v)))) },
  // HTTP Basic credentials and a Docker config "auth": base64 of user:password, a credential
  // as it stands. Decoded only to tell it from a word ("Basic authentication") or a doc example.
  { kind: 'SECRET', basis: 'keyword', re: /\bBasic[ \t]+([A-Za-z0-9+/]{8,}={0,2})(?![\w+/=])/gi, group: 1, check: basicCredential },
  // A Docker config as base64: a Kubernetes image pull secret (.dockerconfigjson: eyJhdXRocyI6…,
  // which is {"auths":…). Its key name says nothing secret, so a base64 JSON object is decoded
  // and taken whole when it holds a registry login. It starts with { then " (eyJ), a space (eyA),
  // a line break (ewo, ew0) or a tab (ewk): ~/.docker/config.json is indented. Also wrapped at
  // 76 or 64 characters (base64, openssl), maybe indented under a YAML block. A config is small:
  // the caps keep a long base64 run from overflowing the regex stack.
  {
    kind: 'SECRET',
    basis: 'format',
    re: new RegExp(String.raw`(?<![A-Za-z0-9+/])e(?:yJ|yA|wo|w0|wk)(?:(?:[A-Za-z0-9+/]{73}|[A-Za-z0-9+/]{61})(?:${B64_NL}(?:[A-Za-z0-9+/]{76}|[A-Za-z0-9+/]{64})){0,300}${B64_NL}[A-Za-z0-9+/]{1,76}={0,2}|[A-Za-z0-9+/]{37,20000}={0,2})(?![A-Za-z0-9+/=:])`, 'g'),
    check: dockerConfigLogin,
  },
  // A private key block as base64 (LS0tLS1CRUdJTi = "-----BEGIN"): a Kubernetes Secret's tls.key
  // or ssh-privatekey, a Helm value. Its key name often says nothing secret, so it is decoded and
  // taken whole only when it holds a private key, also after a certificate in a bundle (a lone
  // certificate, tls.crt, is public). Unwrapped, or wrapped at 76 or 64 characters (GNU base64,
  // openssl) like the Docker config above. The caps leave room for a key with a certificate chain.
  {
    kind: 'SECRET',
    basis: 'format',
    re: new RegExp(String.raw`(?<![A-Za-z0-9+/])LS0tLS1CRUdJTi(?:(?:[A-Za-z0-9+/]{62}|[A-Za-z0-9+/]{50})(?:${B64_NL}(?:[A-Za-z0-9+/]{76}|[A-Za-z0-9+/]{64})){0,1500}${B64_NL}[A-Za-z0-9+/]{1,76}={0,2}|[A-Za-z0-9+/]{40,100000}={0,2})(?![A-Za-z0-9+/=:])`, 'g'),
    check: base64PrivateKey,
  },
  // auth as a JSON key (also escaped inside a string: \"auth\":\"...\") or a YAML key.
  { kind: 'SECRET', basis: 'keyword', re: /(?<![\w.-])\\?["']?auth\\?["']?[ \t]*:[ \t]*\\?["']?([A-Za-z0-9+/]{8,}={0,2})(?![\w+/=])/g, group: 1, check: basicCredential },
  // npm's _auth (base64 of user:password) in an .npmrc, also scoped to a registry
  // (//registry.example/:_auth=…) or as the npm_config__auth environment variable. _authToken and
  // _password are caught by their key names (SECRET_NAME).
  // Also npm config set _auth <value>, and as a JSON or YAML key ("_auth": "…").
  { kind: 'SECRET', basis: 'keyword', re: /(?<![\w.-])\\?["']?(?:npm_config_)?_auth(?:\\?["']?[ \t]*[=:][ \t]*|[ \t]+)\\?["']?([A-Za-z0-9+/]{8,}={0,2})(?![\w+/=])/gi, group: 1, check: basicCredential },
  // A .netrc entry (curl, git, ftp): machine <host> [login <user>] [account <a>] password <value>,
  // or the default entry, on one line or across lines (Read's or cat -n's line numbers and a JSON
  // string's escaped breaks too). A quoted value keeps its quotes out. Weak values are left
  // (secretValue): once learned, a value is masked everywhere.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(String.raw`(?<![\w.-])(?:machine${NETRC_SEP}${NETRC_TOKEN}|default)(?:${NETRC_SEP}(?:login|account)${NETRC_SEP}${NETRC_TOKEN}){0,2}${NETRC_SEP}password${NETRC_SEP}(${NETRC_TOKEN})(?![^\s\\])`, 'g'),
    value: (m) => (m[1].startsWith('"') ? m[1].slice(1, -1) : m[1]),
    check: (v) => secretValue(v),
  },
  // A session cookie: whoever has it is logged in as that user. A well-known session cookie name
  // anywhere (a log, a URL's ;jsessionid=), any name with sess or sid only in a Cookie or
  // Set-Cookie header or after curl -b / --cookie (sessionCookieContext). The name is found as a
  // whole [\w.-] run that contains the word (lookahead), as SECRET_NAME is, so a long run stays linear.
  // The value may be quoted (RFC 6265). Analytics cookies are left (ANALYTICS_COOKIE).
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?<![\w.-])(?=[\w.-]*?(?:sess|sid))([\w.-]+)="?([^\s;,&?#"'()<>\\]{16,4096})/gi,
    value: (m) => m[2],
    check: (v, m) => sessionValue(v) && !ANALYTICS_COOKIE.test(m[1]) && (SESSION_COOKIE.test(m[1]) || sessionCookieContext(m)),
  },
  // A well-known session cookie as a key (Python's cookies={'sessionid': '…'}, JSON), or a HAR
  // cookie entry {"name": "sessionid", "value": "…"} on one line or two.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(String.raw`(?<![\w.-])(?:\\?["'](?:${SESSION_NAMES})\\?["'][ \t]*:[ \t]*|\\?"name\\?"[ \t]*:[ \t]*\\?"(?:${SESSION_NAMES})\\?"[ \t]*,(?:\s|\\[nrt]){0,40}(?:${LINE_NUMBER})?(?:\s|\\[nrt]){0,40}\\?"value\\?"[ \t]*:[ \t]*)\\?["']([^\s;,"'\\]{16,4096})\\?["']`, 'gi'),
    group: 1,
    check: sessionValue,
  },
  // A Netscape cookie file line (curl -c, wget, browser exports): domain, subdomains, path,
  // secure, expiry, name, value, tab-separated; the session ones only. The name is checked for
  // sess or sid in code: in the regex ([\w.-]*(?:sess|sid)[\w.-]*) a long name with many "sid" in
  // it and no tab after was read again from each one, quadratic.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(String.raw`(?<![^\n])(?:${LINE_NUMBER})?(?:#HttpOnly_)?[\w.-]+\t(?:TRUE|FALSE)\t\S*\t(?:TRUE|FALSE)\t\d+\t([\w.-]+)\t([^\s;]{16,4096})`, 'gi'),
    value: (m) => m[2],
    check: (v, m) => /sess|sid/i.test(m[1]) && sessionValue(v) && !ANALYTICS_COOKIE.test(m[1]),
  },
  // scheme://user:PASSWORD@host (user may be empty: redis://:pw@host). Weak defaults
  // (guest, postgres, token) are skipped: once learned they would be masked everywhere,
  // including protocol fields like max_tokens. A whole format field in the password place is the
  // template of a URL built in code (f"s3://{key}:{secret}@…"): URL_FORMAT_FIELD.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:([^\s@/]+)@/gi,
    group: 1,
    check: (v) => notPlaceholder(v) && !URL_FORMAT_FIELD.test(v) && (/\d/.test(v) ? v.length >= 6 : v.length >= 12),
  },
  // curl -u / --user user:PASSWORD (also -su, -uuser:pw, after a line continuation). Only in
  // a curl command: -u is a user:group elsewhere (docker run -u UID:GID). Same length floor as
  // a URL password. Unquoted, the password ends before shell punctuation: in $(curl … -u a:pw)
  // the ")" is not part of it (a lone & inside is: a password written in a note).
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(CURL_USER + String.raw`(["'])([^\s"':]*):([^\s"']+)\1`, 'g'),
    group: 3,
    check: curlPassword,
  },
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(CURL_USER + String.raw`()([^\s"':\;|&()<>\x60]*):((?:[^\s"'\;|&()<>\x60]|&(?![&\s]|$))+)(?=[\s;|&)<>\\]|$)`, 'g'),
    group: 3,
    check: curlPassword,
  },
  // An authenticator app's export (Google Authenticator: otpauth-migration://offline?data=…):
  // every account's key in one base64 protobuf, URL-encoded. Mostly shown as a QR code
  // (inspector.py reads those). The whole data is the value; it must decode to a protobuf that
  // starts with its accounts field, so a doc's "data=…" is not taken.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /otpauth-migration:\/\/offline\?(?:[^\s#&"'<>]{0,200}&){0,5}data=((?:[A-Za-z0-9+/_-]|%[0-9A-Fa-f]{2}){16,8000}={0,2})(?![\w+/%=-])/gi,
    group: 1,
    check: authenticatorExport,
  },
  // A Wi-Fi network shared as a QR code or an NFC tag (WIFI:T:WPA;S:<ssid>;P:<password>;;, the
  // fields in any order, \ escaping ; , : and \, a password that reads as hex put in quotes): the
  // password, as written and, when it holds an escape, unescaped too (typed elsewhere, nmcli … pw
  // "…", it has none), read as a source string when it holds \x3b and the like, and percent-decoded
  // when it holds %XX (wifiForms). Each field ends at an unescaped ";", so the fields before it are
  // read one way only (an HTML entity for ; is missed: &#59; ends the field here, &#59 only in the
  // decoded copy of the text). Also after an escaped line break or a color code (a JSON log, a
  // terminal).
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(WIFI_PASSWORD, 'g'),
    value: (m) => m[1] ?? m[2],
    check: wifiPassword,
    also: wifiMore,
  },
  // An Authorization header with no scheme or a token scheme (DRF/GitHub "Token", Okta "SSWS"):
  // Authorization: <key>. Bearer and Basic have their own rules.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?:(?<![\w-])|(?<=\\[nrt]))\\?["']?(?:Proxy-)?Authorization\\?["']?[ \t]*[:=][ \t]*\\?["']?(?:(?:Token|SSWS)[ \t]+)?([A-Za-z0-9._~+/=-]{20,})(?![\w~+/=(-])/gi,
    group: 1,
    // A digit or token punctuation: a long letters-only value is an identifier (getAuthHeader()).
    check: (v) => secretValue(v) && /[\d~+/=-]/.test(v),
  },
  // XML element named like a secret: <password>…</password>, <db:secretKey>…</db:secretKey>,
  // also with the value or the attributes on their own line (a pretty-printed file).
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(String.raw`<((?:[\w.-]+:)?` + SECRET_NAME + String.raw`)(?:\s[^<>]{0,200})?>\s*([^<>\s]{8,})\s*</\1>`, 'gi'),
    group: 2,
    check: xmlSecret,
  },
  // The same in CDATA, which lets a password hold < > &: <password><![CDATA[…]]></password>.
  // The value stops at the first ]]> (a short first value must not run into the next element)
  // and has a cap, so unclosed openers stay linear.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(String.raw`<((?:[\w.-]+:)?` + SECRET_NAME + String.raw`)(?:\s[^<>]{0,200})?>\s*<!\[CDATA\[\s*((?:(?!\]\]>)\S){8,512})\s*\]\]>\s*</\1>`, 'gi'),
    group: 2,
    check: xmlSecret,
  },
  // A key/value attribute pair: .NET <add key="DbPassword" value="…"/> (NuGet ClearTextPassword),
  // Spring/Ant <property name="password" value="…"/>.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(String.raw`\b(?:key|name)[ \t]*=[ \t]*\\?["'](` + SECRET_NAME + String.raw`)\\?["'][ \t]+value[ \t]*=[ \t]*\\?["']([^"'\s\\]{8,})\\?["']`, 'gi'),
    group: 2,
    check: (v, m) => keyedSecret(v, m[1]),
  },
  // SQL passwords, written with no "=" or ":" so the key rules miss them: PostgreSQL/Snowflake
  // CREATE|ALTER USER|ROLE … [ENCRYPTED] PASSWORD '…' and MySQL/MariaDB/Oracle IDENTIFIED
  // [WITH plugin] BY '…', quoted (also escaped: mysql -e "… BY \"…\""). Up to 255 so a SCRAM
  // verifier fits. Not a bind or substitution variable (:pw, &pw, ?, @pw, $1).
  // Oracle's unquoted IDENTIFIED BY <pw> only after CREATE|ALTER USER|ROLE or GRANT: in prose
  // "identified by sha256" is not a password. A trailing "." "," or ")" is not part of it.
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?:(?<![\w.])|(?<=\\[nrt]))PASSWORD[ \t]+(\\?['"])([^\s'"\\]{6,255})\1/gi,
    group: 2,
    check: (v) => secretValue(v) && !/^[:&?@$]/.test(v),
  },
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /\bIDENTIFIED(?:[ \t]+WITH[ \t]+\w+)?[ \t]+BY[ \t]+(\\?['"])([^\s'"\\]{6,255})\1/gi,
    group: 2,
    check: (v) => secretValue(v) && !/^[:&?@$]/.test(v),
  },
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: /(?<=\b(?:(?:CREATE|ALTER)[ \t]+(?:USER|ROLE)|GRANT)\b[^;\n]{0,200})\bIDENTIFIED[ \t]+BY[ \t]+([^\s'"\;,)]{5,254}[^\s'"\;,).])(?=\.?(?:[\s;,)]|$))/gi,
    group: 1,
    check: (v) => secretValue(v) && !/^[:&?@$]/.test(v),
  },
  // Quoted value: taken whole. The quotes may be escaped (JSON inside a string: \"password\":\"...\").
  { kind: 'SECRET', basis: 'keyword', re: new RegExp(SECRET_KEY + String.raw`\\?["'\x60]([^"'\x60\s\\]{8,})\\?["'\x60]`, 'gi'), group: 1, check: assignedSecret, rescan: true, keyed: true },
  // Unquoted value: up to whitespace, a comma, & or \ (an escaped \n in source); a
  // trailing ; ) ] } is not part of it. In a connection string it also ends before the next
  // ";Name=", which may contain spaces (AccountKey=...;EndpointSuffix=..., ADO.NET
  // Password=...;Persist Security Info=True).
  {
    kind: 'SECRET',
    basis: 'keyword',
    re: new RegExp(SECRET_KEY + String.raw`((?:(?!;[A-Za-z][\w -]{0,40}=)[^\s"'\x60,&\\]){7,}[^\s"'\x60,&\\;)\]}])`, 'gi'),
    group: 1,
    check: (v, m) => assignedSecret(v, m) && !/[()[\]{}<>]/.test(v), // brackets: code, not a value
    rescan: true,
    keyed: true,
  },
  // Korean IDs and phone numbers (korea.ts).
  ...KR_ID_RULES,
  // International (+CC ...): 8-15 digits (E.164) with single separators, the country code in
  // brackets too ((+82) 10-…). The bounded class keeps it linear; the check rejects diff hunks,
  // offsets and signed numbers.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?<![\w+])\+[1-9][\d .()-]{6,22}\d(?!\d)/g,
    check: (v, m) => {
      const digits = v.replace(/\D/g, '').length;
      if (digits < 8 || digits > 15 || /[ .-]{2,}/.test(v) || !/^\+\d{1,3}(?:\)[ .-]?|[ .(-])|^\+\d{8,15}$/.test(v)) return false;
      // A signed decimal with an exponent or an imaginary unit (+1.<8 digits>e-05, +0.5j): +1. with
      // digits is also how WHOIS and EPP write a phone number, so only what follows tells.
      const after = m.input.slice(m.index + v.length, m.index + v.length + 3);
      return !/^(?:[eE][+-]?\d|j(?!\w))/.test(after);
    },
  },
  // Korean numbers written for dialing from abroad without the plus: 0082-10-…, 82-10-… (+82,
  // with or without (0), is the rule above). Bare 82 only with hyphens: 82 10 1234 5678 can be a
  // row of numbers.
  {
    kind: 'PHONE',
    basis: 'shape',
    re: /(?<![\w+-]|\d\.)(?:0082[-. ]?(?:\(0\)[-. ]?)?(?:1[016789]|2|[3-6][1-5]|70)[-. ]\d{3,4}[-. ]|82-(?:\(0\)-?)?(?:1[016789]|2|[3-6][1-5]|70)-\d{3,4}-)\d{4}(?![\w-]|\.\d)/g,
  },
  // After PHONE (korea.ts).
  ...KR_HEALTH_INS_RULES,
  {
    kind: 'EMAIL',
    basis: 'shape',
    // The lookbehind starts a match only at the beginning of a run (otherwise quadratic
    // on long hex/base64 runs with no @).
    re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
    // skip scheme://user:pass@host (handled by the URL credential rule)
    check: (v, m) =>
      !EMAIL_ALLOW.test(v) &&
      !FILE_EXT.test(v) &&
      !/[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:$/i.test(m.input.slice(Math.max(0, m.index - 200), m.index)) &&
      !isLogin(m),
  },
  // A defanged email, any domain: john[at]corp[.]example, john (at) corp (dot) example,
  // john@corp(.)example. Only with a sign that it was written so on purpose (a bracketed at or
  // dot, a dot word, a dot IDNA takes); a plain address is the rule above. A bare " at " is
  // prose. Parts are capped, so a long run of a[.]a[.]a… is not rescanned from each part.
  {
    kind: 'EMAIL',
    basis: 'shape',
    re: DEFANGED_EMAIL_RE,
    check: (v) => {
      if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/.test(v)) return false;
      // Only dots IDNA takes, a plain address before the last one and a capitalized word after
      // it: a sentence ending in 。 with a word glued on (john@corp.io。Thanks), not another spelling.
      // A lower-case or dotted tail (corp。kr, corp。secret.com) stays part of the address.
      if (!/[[({<]|\sdot\s/i.test(v)) {
        const at = Math.max(...[...'。｡．'].map((c) => v.lastIndexOf(c)));
        if (PLAIN_EMAIL.test(v.slice(0, at)) && /^[A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*$/.test(v.slice(at + 1))) return false;
      }
      const email = refang(v);
      return !EMAIL_ALLOW.test(email) && !FILE_EXT.test(email);
    },
  },
  // Crypto wallets (wallets.ts): every format below has a checksum, checked with its version or
  // prefix bytes and payload size, so a random string of the same shape is rejected. Mainnet
  // addresses only (a testnet address is in every tutorial and worth little); keys of any network.
  // One pass per encoding; the classifier picks the format by its first characters and length, and
  // says whether it is an address (WALLET) or a key (SECRET).
  // Base58: Bitcoin, TRON, Litecoin, Dogecoin, XRP (its alphabet has the same characters), Tezos,
  // Monero, SS58; BIP32 extended keys, WIF, BIP38, XRP seeds, Tezos keys.
  { kind: 'WALLET', basis: 'checksum', re: /(?<![A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{25,111}(?![A-Za-z0-9])/g, classify: base58Kind, keys: true },
  // Upper-case base32: Stellar G..., M..., S... (SEP-23), Algorand.
  { kind: 'WALLET', basis: 'checksum', re: /(?<![A-Za-z0-9])[A-Z2-7]{56,69}(?![A-Za-z0-9])/g, classify: base32Kind, keys: true },
  // Bech32: Bitcoin and Litecoin segwit, Cosmos SDK accounts (validator …valoper addresses are
  // public and left out), Cardano addresses (CIP-19, past BIP173's 90 characters), Nostr nsec and
  // Cardano secret keys (CIP-5).
  {
    kind: 'WALLET',
    basis: 'checksum',
    re: /(?<![A-Za-z0-9])(?:(?:bc|ltc|nsec|addr|stake|akash|axelar|band|celestia|cosmos|cro|dydx|dym|evmos|init|inj|juno|kava|kujira|neutron|noble|osmo|persistence|regen|secret|sei|stars|stride|terra|thor|(?:(?:acct|addr|root|stake)(?:_shared)?|cc_cold|cc_hot|cvote|drep|gen|gen_deleg|gen_utxo|kes|policy|pool|vrf|ed25519e?|ed25519_bip32)_x?sk)1[02-9ac-hj-np-z]{8,1200}|(?:BC|LTC)1[02-9AC-HJ-NP-Z]{8,87})(?![A-Za-z0-9])/g,
    classify: bech32Kind,
    keys: true,
  },
  // Bitcoin Cash: the address without its bitcoincash: prefix, which stays readable.
  { kind: 'WALLET', basis: 'checksum', re: /(?<![A-Za-z0-9])(?:bitcoincash:|BITCOINCASH:)?([qp][02-9ac-hj-np-z]{41}|[QP][02-9AC-HJ-NP-Z]{41})(?![A-Za-z0-9])/g, group: 1, check: cashaddrValid },
  // TON user-friendly addresses (either base64 alphabet). A "/" may border it: a URL path.
  { kind: 'WALLET', basis: 'checksum', re: /(?<![A-Za-z0-9+_-])[EU][Qf][A-Za-z0-9+/_-]{46}(?![A-Za-z0-9+=_-])/g, check: tonValid },
  // Ethereum and other EVM chains: no checksum to verify (EIP-55 mixed case is optional), so every
  // 0x + 40 hex value; a 64-hex hash or key is not cut short (\b). The zero address is not specific.
  { kind: 'WALLET', basis: 'shape', re: /\b0x[0-9a-fA-F]{40}\b/g, check: (v) => !/^0x0+$/.test(v) },
  // AWS account ID: in an ARN, an ECR/sign-in host, a CDK environment (aws://<id>/region), an
  // IAM principal ("AWS": "<id>", YAML AWS: '<id>'), after an account/owner/registry id key
  // ("Account" from sts get-caller-identity, OwnerId, registryId, CDK_DEFAULT_ACCOUNT, PHP =>),
  // every quoted item of a list under such a key, AWS or owners (Terraform; multi-line too)
  // or a CLI flag (--owners <id>).
  { kind: 'AWS_ACCOUNT', basis: 'keyword', re: /\barn:aws[\w-]*:[\w-]+:[\w-]*:(\d{12})(?=:)/g, group: 1 },
  { kind: 'AWS_ACCOUNT', basis: 'keyword', re: /(?<![\w-])(\d{12})\.(?:dkr\.ecr|signin\.aws)\./g, group: 1 },
  { kind: 'AWS_ACCOUNT', basis: 'keyword', re: /\baws:\/\/(\d{12})(?=\/|\b)/g, group: 1 },
  { kind: 'AWS_ACCOUNT', basis: 'keyword', re: /(?<![\w-])["']?AWS["']?[ \t]*:[ \t]*["']?(\d{12})(?!\d)/g, group: 1 },
  {
    kind: 'AWS_ACCOUNT',
    basis: 'keyword',
    re: /(?<![\w-])(?:[\w-]*account(?:[_-]?ids?)?|owner[_-]?id|registry[_-]?id)["']?[ \t]*[:=]>?[ \t]*["']?(\d{12})(?!\d)/gi,
    group: 1,
    // Also takes 12 digits under a bank_account key, so a bank account there is labelled AWS_ACCOUNT
    // (masked all the same, and learned from .env as an AWS account). Left so: handing these to the
    // bank account rule lost values it does not match and took them out of learn (2026-12-02).
    keyed: true,
  },
  // List item: the quoted ID first, then a lookbehind (checked only at a candidate, so linear)
  // back to "<key> [:=] [" with no bracket in between.
  {
    kind: 'AWS_ACCOUNT',
    basis: 'keyword',
    re: /["'](\d{12})["'](?<=(?<![\w-])["']?(?:AWS|[\w-]*account(?:[_-]?ids?)?|owner[_-]?ids?|owners|registry[_-]?ids?)["']?\s*[:=]>?\s*\[[^[\]]{0,1000})/gi,
    group: 1,
  },
  { kind: 'AWS_ACCOUNT', basis: 'keyword', re: /--(?:account|account-ids?|owner-ids?|owners|registry-id|source-account)(?:[ \t]+|=)["']?(\d{12})(?!\d)/g, group: 1 },
  // MAC address: six groups with one separator throughout, so certificate fingerprints and hex
  // dumps are skipped. Broadcast/zero are not specific.
  // - Hyphen form: two digits per group; may follow any colon (eth0:AA-BB-...).
  // - Colon form: groups may drop a leading zero (macOS arp -a prints "a4:83:e7:2:..." style)
  //   when at least three keep two digits and a hex letter shows it is not a list of numbers.
  //   It may follow a "name:" (src_mac:, eth0:) whose name has a non-hex letter or "_", but not
  //   "::", a hex group, an IPv4 or a dotted name (the tail of an IPv6 address, host:port text).
  {
    kind: 'MAC',
    basis: 'shape',
    re: /(?<![\w-])[0-9A-Fa-f]{2}(?:-[0-9A-Fa-f]{2}){5}(?![\w:-])|(?:(?<![\w.:-])|(?<=(?<![\w.:-])[\w-]{0,30}[g-zG-Z_][\w-]{0,30}:))[0-9A-Fa-f]{1,2}(?::[0-9A-Fa-f]{1,2}){5}(?![\w:-])/g,
    check: (v) => {
      const g = v.split(/[:-]/);
      const two = g.filter((x) => x.length === 2).length;
      if (two < 3 || (two < 6 && !/[a-f]/i.test(v))) return false;
      return !g.every((x) => /^0+$/.test(x)) && !g.every((x) => /^ff$/i.test(x));
    },
  },
  // IBAN, any country (iban.ts): before CARD and the Korean account rules, which can take a group
  // run inside one.
  ...IBAN_RULES,
  // Australian IHI (au.ts): before CARD, which takes a Luhn-valid 4-4-4-4.
  ...AU_IHI_RULES,
  {
    kind: 'CARD',
    basis: 'checksum',
    // 4-4-4-4 (13-19 digits), Amex 4-6-5 (34, 37), Diners 4-6-4 (30, 36, 38, 39), bare 15-16.
    // The 4-6 groupings are not part of a longer row of numbers (one separator throughout).
    re: /(?<!\d)(?:\d{4}[- ]){3}\d{1,7}(?!\d)|(?<![\d-]|\d )3[47]\d{2}([- ])\d{6}\1\d{5}(?![\d-]| \d)|(?<![\d-]|\d )3[0689]\d{2}([- ])\d{6}\2\d{4}(?![\d-]| \d)|(?<!\d)[3-6]\d{14,15}(?!\d)/g,
    // No card number starts with 0; the surroundings can show a number of another kind (notCard).
    check: (v, m) => {
      const d = v.replace(/\D/g, '');
      return d.length >= 13 && d.length <= 19 && d[0] !== '0' && luhn(d) && !notCard(v, d, m);
    },
  },
  // 19 digits as 4-4-4-4-3: the rule above stops after the fourth group (a 16-digit number may
  // be followed by -123), so this one takes the whole.
  { kind: 'CARD', basis: 'checksum', re: /(?<![\d-]|\d )\d{4}([- ])\d{4}\1\d{4}\1\d{4}\1\d{3}(?![\d-]| \d)/g, check: (v) => v[0] !== '0' && luhn(v.replace(/\D/g, '')) },
  // Groups of four with dots (4111.1111.1111.1111, as some forms and receipts write them), a rule of
  // its own so the ones above keep what they take. The check digit decides; not part of a longer
  // dotted run (a version or an address), but after a label and a dot (Card No.4111…) it is.
  { kind: 'CARD', basis: 'checksum', re: /(?<!\d|\d\.|\.\.)\d{4}\.\d{4}\.\d{4}\.\d{1,7}(?!\d|\.\d)/g, check: (v) => { const d = v.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && d[0] !== '0' && luhn(d); } },
  // The other groupings with dots: Amex 4-6-5 (34, 37), Diners 4-6-4 (30, 36, 38, 39), 19 digits
  // 4-4-4-4-3 (the rule above stops at a fifth group). Same edges and check digit as above.
  { kind: 'CARD', basis: 'checksum', re: /(?<!\d|\d\.|\.\.)(?:3[47]\d{2}\.\d{6}\.\d{5}|3[0689]\d{2}\.\d{6}\.\d{4}|\d{4}\.\d{4}\.\d{4}\.\d{4}\.\d{3})(?!\d|\.\d)/g, check: (v) => v[0] !== '0' && luhn(v.replace(/\D/g, '')) },
  // After PHONE, BRN and CARD (korea.ts).
  ...KR_ACCOUNT_RULES,
  // Korean notes and chat (after the other kinds, so "비번은 010-..." stays a PHONE).
  ...KOREAN_PASSWORD_RULES,
  // UK numbers (uk.ts): before the US rules, so a hyphenated 3-3-4 NHS number next to an NHS word is
  // not taken as a US phone number; an 8-digit account number next to account number is either's.
  ...UK_RULES,
  // Australian numbers (au.ts): before the US rules, as the UK's, so a 9-digit TFN next to a TFN word
  // is not taken by a US rule first.
  ...AU_RULES,
  // Canadian numbers (ca.ts): before the US rules, as the UK's and Australia's, so a 9-digit SIN or BN
  // next to its word is not taken as a US SSN or EIN first.
  ...CA_RULES,
  // US numbers (us.ts): after the +CC rule, which takes +1 numbers, and after the Korean account and
  // password rules, so a 3-3-4 value they took before stays a BANK_ACCOUNT or a SECRET.
  ...US_RULES,
  // Indian numbers (india.ts): after the US rules, so a NANP-valid mobile number or an 8 to 17 digit
  // account number they took stays theirs (the same kinds).
  ...IN_RULES,
  // Korean vehicle plates (korea.ts).
  ...KR_PLATE_RULES,
  // Korean street and lot addresses (kr-address.ts).
  ...KR_ADDRESS_RULES,
  // Messenger and social media accounts and links (social.ts).
  ...SOCIAL_RULES,
  ...SOCIAL_PHONE_RULES,
];

// A secret rule that starts at a word boundary misses a value at the start of a line or cell of a
// JSON string (a list of keys one a line, a tab-separated table: "a\nnpm_…", "x\tBearer …"), where
// the "n" or "t" of the escape is a word character. Such rules (key formats, and the context rules
// Bearer, Basic, IDENTIFIED BY…) also start right after \n, \r or \t, as the Entra ID rule does.
for (const r of RULES) {
  if (r.kind === 'SECRET' && r.re.source.startsWith('\\b')) r.re = new RegExp(String.raw`(?:\b|(?<=\\[nrt]))` + r.re.source.slice(2), r.re.flags);
}

/**
 * A key format filled with filler is a doc example: ghp_xxxx…, sk_live_0000…, xoxb-xxxxxxxxx-…,
 * hooks.slack.com/services/T000/B000/XXXX…, AWS's …EXAMPLE, a PEM block with no key in it.
 * Masked, it blocks every Bash command that greps the docs for it. A random key never has a
 * run of 12 x/0/*\/#, nor one character filling 60% of it. Filler only counts when no part of
 * the value looks random: a real key with filler next to it (an all-zero tenant GUID in a Teams
 * webhook, a key glued to "xxxx") is still a key. A PEM body is only checked for length:
 * OpenSSH keys have long runs of A.
 */
/**
 * Header lines in a key block (Version: GnuPG v2), to leave out of its body. Only from the start of
 * a word or after an escaped line break: started mid-word, a long run of letters (a hex blob after
 * BEGIN) was rescanned from every position (quadratic).
 */
const KEY_HEADER_STRIP = /(?:(?<![\w-])|(?<=\\[rn]))[A-Za-z][\w-]*: [^\r\n\\]*/g;

/** Base64 characters in a key block, not counting its header lines (Version: GnuPG v2). */
function keyBodyLength(block: string): number {
  return block.replace(KEY_HEADER_STRIP, '').match(/[A-Za-z0-9+/]/g)?.length ?? 0;
}

/**
 * The data of an authenticator export (otpauth-migration://): URL-decoded and base64-decoded (also
 * the URL-safe alphabet), a protobuf whose first field is an account (field 1, length-delimited:
 * byte 0x0A) and long enough to hold one: a name and a key.
 */
function authenticatorExport(v: string): boolean {
  let raw: string;
  try {
    raw = decodeURIComponent(v);
  } catch {
    return false;
  }
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) return false;
  const bytes = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return bytes.length >= 16 && bytes[0] === 0x0a;
}

/**
 * The password of a Wi-Fi QR content (WIFI_PASSWORD: group 1 in quotes, group 2 as is), or not:
 * - Code that builds one: a quote at either end next to an operator or a bracket ("WIFI:S:" + ssid
 *   + ";P:" + password + ";H:" reads " + password + " as the password; also , << & .append() and a
 *   spreadsheet's &). Only at the ends: a random password holds quotes and operators anywhere.
 *   A pair of backticks or ${ is a template. Quoted, only a hex-like password is put in quotes, so
 *   a space or an operator at its ends is code.
 * - An interpolation or a variable: {x}, \(x), #{x}, [NAME], $(…), ${{ … }}, %NAME%, @Model.x, a
 *   regex group (?<password>…), [[${x}]], a character class; a call or an index reading one
 *   (getenv("WIFI_PSK"), ENV["PSK"] || "", cfg.get("psk")).
 * - A doc's example (P@ssw0rd, 12345678: commonPassword).
 * The length floor of a URL password, but WPA's 8 with a digit or both cases.
 * A bare name past the length floor (routerPsk, WIFI_PSK_5G, cfg.wifiKey) is taken as a password:
 * telling names from passwords by their shape kept missing people's passwords (docs/detection.md).
 */
function wifiPassword(_v: string, m: RegExpExecArray): boolean {
  const raw = m[1] ?? m[2];
  if (m[1] !== undefined ? /^[\s+.,&|<>()]|[\s+.,&|<>()]$/.test(raw) : /^["'`]\s*[-+.,&|<>()[\]]|[-+.,&|<>()[\]]\s*["'`]$|^`.*`$|\$\{/.test(raw)) return false;
  // What a form says must pass in every form, as written and decoded (wifiForms): p%40ssword123
  // is the example p@ssword123, an encoded <password> a placeholder, %31…%38 the run 12345678. The
  // length floor only as written: a decoded form below it is not remembered (the rule's `also`
  // leaves it out), as the same password written plainly would not be; mostly the % was a literal
  // one (ZXing does not escape it). Read as a source string, only when a code escape was decoded:
  // with none, those forms differ only by a \ taken out of \\ (pass\\word2024), and what such a
  // form says (password2024) is no reason to drop the password; it is left out alone (the rule's
  // `also`).
  const { wifi, string, coded } = wifiForms(raw);
  return wifiLong(wifi[0]) && [...wifi, ...(coded ? string : [])].every((p, i) => wifiSays(i === 0 ? raw : p, p));
}

/** Whether a form of a Wi-Fi password can be one (shape: the form as written, for the interpolations): no interpolation, call, example or placeholder. */
function wifiSays(shape: string, p: string): boolean {
  if (/^(?:\{[^{}]*\}|\\\(.*\)|#\{.*\}|\[[\w.-]+\]|%\w+%|@[A-Za-z_][\w.]*)$|^(?:\$[({]|\(\?|\[\[)|\[\^/.test(shape)) return false;
  return !CODE_CALL.test(p) && !commonPassword(p) && notPlaceholder(p);
}

/** The other forms of a Wi-Fi password to remember (the rule's `also`): past the length floor, a form read as a source string only if it can be a password itself. */
function wifiMore(v: string): string[] {
  const { wifi, string } = wifiForms(v);
  return [...new Set([...wifi, ...string.filter((p) => wifiSays(p, p))])].filter((f) => f !== v && wifiLong(f));
}

/** Long enough for a Wi-Fi password: with a digit or both cases (KxmQrTzw, HappyHome) from 8, one case of letters alone from 12. */
function wifiLong(p: string): boolean {
  const mixed = /\d/.test(p) || (/[a-z]/.test(p) && /[A-Z]/.test(p));
  return mixed ? p.length >= 8 : p.length >= 12;
}

/**
 * A Wi-Fi password's forms, each one read as Wi-Fi content percent-decoded too when it holds %XX
 * (the WPA3 form writes ; as %3B, which the decoded copy of the text cannot find: ; ends the field
 * there; a form with Wi-Fi escapes left in it is not, being what no one types):
 * - Unescaped as Wi-Fi content reads it (\; → ;, \x3b → x3b). The first form, the one the length
 *   floor is put on.
 * - Read as a source string when it holds a code escape (\x3b, \073, \u003b, \u{3b}, \U0000003B
 *   → ;, the escapes decodeView reads): the content in a JavaScript, JSON or Python string, where
 *   the decoded copy of the text ends the field at the decoded ; as well (C reads \x3bcd as one
 *   escape: one form more, that no one types).
 * - Read as a source string, then as Wi-Fi content: the content written by the standard in such a
 *   string (\\, or \\\x3b for \, and \;). \\; is missed: ; ends the field there, as it ends one
 *   after a password ending in \ (docs/detection.md).
 * A run of byte escapes (%XX, or \xXX and \NNN) is decoded on its own; in one that is no UTF-8
 * only the ASCII escapes are, the rest (a literal % in the password) stays as written.
 * Returned apart: the forms read as Wi-Fi content (wifi, the first as written), those read as a
 * source string (string), and whether a code escape was decoded (coded).
 */
function wifiForms(raw: string): { wifi: string[]; string: string[]; coded: boolean } {
  const plain = raw.replace(/\\(.)/g, '$1');
  let coded = false;
  const source = raw.replace(CODE_ESCAPE, (e, bytes?: string, u4?: string, u?: string, u8?: string, c?: string) => {
    if (c !== undefined) return c;
    coded = true;
    if (bytes !== undefined) return byteRun(bytes, /\\x([0-9A-Fa-f]{2})|\\([0-3][0-7]{2})/g, (x, o) => (x !== undefined ? parseInt(x, 16) : parseInt(o!, 8)));
    if (u4 !== undefined) return String.fromCharCode(parseInt(u4, 16));
    const cp = parseInt((u ?? u8)!, 16);
    return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : e.slice(1);
  });
  const pct = (s: string) => s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => byteRun(run, /%([0-9A-Fa-f]{2})/g, (x) => parseInt(x!, 16)));
  const both = source.replace(/\\(.)/g, '$1');
  return { wifi: [...new Set([plain, pct(plain)])], string: [source, both, pct(both)], coded };
}

// A code escape in a Wi-Fi password, left to right so \\x3b is \ then x3b: a run of byte escapes,
// \uXXXX, \u{…}, \UXXXXXXXX, or any other escaped character as itself.
const CODE_ESCAPE = /((?:\\x[0-9A-Fa-f]{2}|\\[0-3][0-7]{2})+)|\\u([0-9A-Fa-f]{4})|\\u\{([0-9A-Fa-f]{1,6})\}|\\U([0-9A-Fa-f]{8})|\\(.)/gs;

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** A run of byte escapes as UTF-8, or (%3B%FF: not UTF-8 as a whole) with only the ASCII ones decoded. */
function byteRun(run: string, each: RegExp, byte: (a?: string, b?: string) => number): string {
  const bytes = [...run.matchAll(each)].map((m) => byte(m[1], m[2]));
  try {
    return UTF8.decode(new Uint8Array(bytes));
  } catch {
    return run.replace(each, (e, a?: string, b?: string) => {
      const v = byte(a, b);
      return v < 0x80 ? String.fromCharCode(v) : e;
    });
  }
}

// Code reading a value: names joined by . :: ->, with a call or an index in it, maybe a ! or ?
// after and a fallback (getenv("WIFI_PSK"), ENV['PSK'] || "", env::var("PSK").unwrap()). A name
// with a fallback alone (cfg.psk || "") is taken as a password like a bare name: told by || or ??
// alone, a password holding them (Me||You2024) would be missed.
const CODE_CALL = /^[A-Za-z_$][\w$]*(?:(?:\.|::|->)[A-Za-z_$][\w$]*)*(?:\([^()]*\)|\[[^[\]]*\])(?:(?:\.|::|->)[A-Za-z_$][\w$]*|\([^()]*\)|\[[^[\]]*\])*[!?]?(?:\s*(?:\|\||\?\?)\s*\S+)?$/;

/**
 * A SAS signature (its length checked by the rule) has both cases like any random key, and is no
 * filler: a group rule gets no filler test of its own (keyFormat). Not a digit: 43 random base64
 * characters have none about once in 1500, and it kept out only a made-up 43-letter word.
 */
function sasSignature(v: string): boolean {
  const raw = v.replace(/%2[Bb]/g, '+').replace(/%2[Ff]|\\\//g, '/').replace(/%3[Dd]/g, '=');
  return /[A-Z]/.test(raw) && /[a-z]/.test(raw) && notPlaceholder(raw) && !formatFiller(raw);
}

function formatFiller(v: string): boolean {
  if (/^-{4,5} ?BEGIN /.test(v)) return keyBodyLength(v.replace(/-{4,5} ?(?:BEGIN|END) [A-Z0-9 ]+?-{4,5}/g, '')) < 40;
  if (v.startsWith('PuTTY-User-Key-File-')) return keyBodyLength(v.slice(v.lastIndexOf('Private-Lines:')).replace(/^Private-Lines: \d+/, '')) < 40;
  if (/EXAMPLE$/.test(v)) return true;
  if (!/([xX0*#])\1{11}/.test(v) && !dominantChar(v)) return false;
  return !v.split(/[^A-Za-z0-9]+/).some(randomPart);
}

/** One character fills 60% of the alphanumerics. */
function dominantChar(v: string): boolean {
  const chars = v.replace(/[^A-Za-z0-9]/g, '');
  const counts = new Map<string, number>();
  let max = 0;
  for (const c of chars) {
    const n = (counts.get(c) ?? 0) + 1;
    counts.set(c, n);
    if (n > max) max = n;
  }
  return max >= chars.length * 0.6;
}

/** 12+ characters outside runs of one character, with a letter and 6 distinct characters. */
function randomPart(part: string): boolean {
  const rest = part.replace(/(.)\1{3,}/g, '');
  return rest.length >= 12 && /[A-Za-z]/.test(rest) && new Set(rest).size >= 6;
}

// The keyed rules and the secret-name check, for the columns of tables and name/value pairs (table.ts).
const KEYED: KeyedRules = { rules: RULES.filter((r) => r.keyed), secret: keyedSecret };

// Group-less SECRET rules, and the SECRET values of `keys` rules, are key formats (see
// secretFormat): skip filler in all of them. Not a rule that picks its value (Rule.value): that is
// a password in a field (Wi-Fi), where 1111111122 is a real one.
const keyFormat = (r: Rule) => r.group === undefined && r.value === undefined && ((r.kind === 'SECRET' && !r.classify) || r.keys === true);
/** Whether the whole value is a key of the rule's format (the checks as they were before the filler test). */
const KEY_FORMATS = RULES.filter(keyFormat).map((r) => {
  const re = new RegExp(r.re.source, r.re.flags.replace('g', ''));
  const { check, classify } = r;
  return (value: string): boolean => {
    const m = re.exec(value);
    if (m === null || m.index !== 0 || m[0].length !== value.length || (check && !check(m[0], m))) return false;
    return !classify || classify(m[0]) === 'SECRET';
  };
});
for (const r of RULES) {
  if (!keyFormat(r)) continue;
  const { check, classify } = r;
  if (classify) {
    r.classify = (v) => {
      const kind = classify(v);
      return kind === 'SECRET' && formatFiller(v) ? null : kind;
    };
  } else r.check = (v, m) => !formatFiller(v) && (!check || check(v, m)); // not Boolean(): a basis passes through
}
// An AWS account of zeros only is no one's (LocalStack's default account), and remembered it
// would spread zero runs (mask.ts learnKnownNumbers, vault.ts learnRuns) masked inside every UUID.
for (const r of RULES) {
  if (r.kind !== 'AWS_ACCOUNT') continue;
  const { check } = r;
  r.check = (v, m) => /[1-9]/.test(v) && (!check || check(v, m)); // not Boolean(): a basis passes through
}

/** True when the whole value has a key format but a filler body: a doc example, not a key (learn skips it). */
export function keyExample(value: string): boolean {
  return formatFiller(value) && KEY_FORMATS.some((isKey) => isKey(value));
}
// user@host as the target of ssh/sftp (after options) or scp/rsync (user@host:path) is a
// login, not a mailbox; masking it as an EMAIL would get the ssh blocked. Anywhere else
// on such a line (a commit message, a remote command) it is still an email.
function isLogin(m: RegExpExecArray): boolean {
  const before = m.input.slice(Math.max(0, m.index - 200), m.index);
  if (/\b(?:ssh|sftp|mosh)(?:\s+-[A-Za-z]+(?:\s+[^-\s]\S*)?)*\s+$/.test(before)) return true;
  return m.input[m.index + m[0].length] === ':' && /\b(?:scp|rsync)\s[^\n|;&]*$/.test(before);
}

// Every IP address that points at a particular host, labeled private or public so the
// model can still tell an internal host from an internet-facing one. Added after the user's
// dictionary and domain rules (Detector's constructor), so those keep the kind where both match.
const IP_RULES: Rule[] = [
  // Dotted, zero-padded too. A run of more parts (1234.a.b.c.d, a.b.c.d.8080, versions) is
  // masked whole if any four consecutive parts form an IP; restored as written. Not when it
  // is written as a version (notVersion).
  { kind: 'PUBLIC_IP', basis: 'shape', re: /(?<!\d)(?<!\d\.)\d+(?:\.\d+){3,}(?!\.?\d)/g, check: notVersion, classify: dottedKind },
  // AWS host names: ip-10-0-1-23.ec2.internal, ec2-13-125-1-2.compute.amazonaws.com
  { kind: 'PUBLIC_IP', basis: 'keyword', re: /(?<![\w-])(?:ip|ec2)-(\d{1,3}(?:-\d{1,3}){3})(?!-?\d)/gi, group: 1, classify: (v) => v4Kind(v.split('-').map(Number)) },
  // Integer/hex host in a URL only: elsewhere it is just a number.
  { kind: 'PUBLIC_IP', basis: 'keyword', re: URL_INT_RE, classify: integerKind },
  { kind: 'PUBLIC_IP', basis: 'shape', re: new RegExp(V6_RE.source, 'gi'), check: notSlice, classify: v6Kind },
];

/** The built-in rules' regexes with a name (the kind, or the table.ts field regex), for scripts/regex-check.ts. */
export function ruleRegexes(): { name: string; re: RegExp }[] {
  return [
    ...RULES.map((r) => ({ name: r.kind, re: r.re })),
    ...IP_RULES.map((r) => ({ name: r.kind, re: r.re })),
    { name: 'PAIR_FIELD', re: PAIR_FIELD },
    { name: 'YAML_FIELD', re: YAML_FIELD },
    { name: 'YAML_KEY', re: YAML_KEY },
  ];
}

/** The built-in rules' regex sources, for scripts/redos-scan.ts (it builds inputs from their literal parts). */
export function ruleSources(): string[] {
  return ruleRegexes().map((r) => r.re.source);
}

/**
 * True when the whole value has a key format (a group-less SECRET rule: a known prefix, a PEM key,
 * a JWT, a webhook URL; or a crypto wallet key), not a password that only happens to start like one.
 */
export function secretFormat(value: string): boolean {
  return RULES.some((r) => {
    if (!keyFormat(r)) return false;
    const m = new RegExp(r.re.source, r.re.flags.replace('g', '')).exec(value);
    if (m === null || m.index !== 0 || m[0].length !== value.length || (r.check && !r.check(m[0], m))) return false;
    return !r.classify || r.classify(m[0]) === 'SECRET';
  });
}

/** Whether a regex runs at all (see the Detector's check). */
function runs(re: RegExp): boolean {
  try {
    for (const text of ['', '\u0100']) {
      re.lastIndex = 0;
      re.exec(text);
    }
    re.lastIndex = 0;
    return true;
  } catch {
    return false;
  }
}

// Set while tooLarge tries entries one by one: a Detector of the one entry that fails then throws
// at once instead of looking for it again (which recursed until the stack ran out).
let naming = false;

/** Which entry made a regex too large to run, by list and place (never its text: it may be a term). */
function tooLarge(opts: { dictionary?: Pattern[]; allow?: Pattern[]; domains?: string[] }): string {
  naming = true;
  try {
    for (const key of ['dictionary', 'allow', 'domains'] as const) {
      const list: Pattern[] = opts[key] ?? [];
      for (const [i, e] of list.entries()) {
        try {
          new Detector({ [key]: [e] });
        } catch {
          return t('config.entryTooLarge', key, i + 1, literal(e).length);
        }
      }
    }
    return t('config.listsTooLarge');
  } finally {
    naming = false;
  }
}

/**
 * What a cut stopped (Detector.detect, DetectTimeout): a user's entry by its place in the list the
 * Detector was given (own entries come first, config.ts withTeam), a built-in rule by its kind (TABLE:
 * the tables and name-value pairs), or nothing when the time ran out over many calls.
 */
export type SlowPlace = { list: 'dictionary' | 'allow'; index: number } | { rule: string } | undefined;

/** Detection cut by the time limit (src/deadline.ts). Never carries text or a pattern. */
export class DetectTimeout extends Error {
  readonly place: SlowPlace;
  constructor(place: SlowPlace) {
    super('detection took too long');
    this.name = 'DetectTimeout';
    this.place = place;
  }
}

/** An allow test's own limit outside a job: whole values are short, a normal test takes microseconds. */
const ALLOW_MS = 500;
/**
 * A rule or allow regex is named as what a cut stopped when it ran half the time its call had, and
 * at least this long (or half the limit, if less): not one that ran when a job's time was running out.
 */
const SLOW_MS = 200;
/**
 * Allow answers kept per Detector (the same remembered values are tested at every request, and all
 * of them at a start or save: prime); no more once full. The vault holds at most 1M characters.
 */
const ALLOW_MEMO = 1 << 18;
/** Values prime() tests in one guarded call: a normal allow test takes about a microsecond. */
const PRIME_CHUNK = 1000;
const TABLE = -2;

export class Detector {
  #rules: Rule[];
  #allow: Set<string>;
  // The digits of allowed numbers written with separators: the same number written otherwise is allowed too.
  #allowDigits: Set<string>;
  #allowRe: RegExp[];
  // Each allow regex's place in the allow list given to the Detector.
  #allowPlace: number[];
  // What runs now, to name what a cut stopped: the rule (its index in #rules; TABLE after them) and
  // since when, and the allow regex testing a value.
  #at = -1;
  #atSince = 0;
  #allowAt = -1;
  #allowSince = 0;
  // Allow regexes cut while testing one value long enough to be the cause (SLOW_MS): skipped from
  // then on, exempting nothing, so a value they would let go is masked and no later call stalls on
  // them again. Until the settings are saved (a new Detector) or the proxy starts again.
  #slowAllow = new Set<number>();
  #toldSlow = new Set<number>();
  // Answers of allows() not cut: each costs a guarded call (src/deadline.ts), about 35 µs.
  #allowMemo = new Map<string, boolean>();
  /** The kinds not protected (config "skipKinds", src/protect.ts): empty unless the user left some out. */
  readonly skipped: ReadonlySet<Kind>;
  /**
   * The remembered values still protected, for the vault's match regexes (vault.ts Keep): undefined
   * when every kind is (the vault's own regexes, built once). One function per Detector, so the
   * vault keeps its regexes for it until the settings are saved.
   */
  readonly keep: ((e: Entry) => boolean) | undefined;
  // The user's lists (dictionary terms and domains, their spellings, regex terms), each matched at
  // the start of a value only (listed): a value they take whole stays protected whatever its kind.
  #listRe: RegExp[] = [];
  #listMemo = new Map<string, boolean>();

  constructor(opts: { dictionary?: Pattern[]; allow?: Pattern[]; domains?: string[]; skipKinds?: readonly string[] } = {}) {
    const allow = checkEntries(opts.allow, 'allow');
    const dictionary = checkEntries(opts.dictionary, 'dictionary');
    this.#allow = new Set(allow.filter((e) => !isRegexEntry(e)).map(literal));
    this.#allowDigits = new Set([...this.#allow].map(numberDigits).filter((d): d is string => d !== null));
    // Whole-value match only: a substring match would let "test" exempt a secret containing it.
    this.#allowRe = allow.filter(isRegexEntry).map((e) => compileWholeRegex(e, 'allow'));
    this.#allowPlace = allow.flatMap((e, i) => (isRegexEntry(e) ? [i] : []));
    this.#rules = [{ kind: 'LITERAL', basis: 'literal', re: new RegExp(LABEL_RE.source, 'g') }, ...RULES];
    // Listed domains: the (base) domain anywhere, any case. No boundary checks: once learned, the
    // vault masks the value as a substring anyway, and boundaries only made first sightings leak
    // (acme.net.conf). The host it ends is a form of it (subhost): admin.acme.net is masked whole
    // (the vault takes the longest value at a place), so a rare subdomain label does not give the
    // domain away. The domain is a value of its own too: allowing one host still masks the domain
    // in it, as allowing an email does.
    // An internationalized domain is matched both as written and in its xn-- form, each with
    // its own label (restored as written).
    const domains = [...new Set((opts.domains ?? []).flatMap(domainForms))];
    if (domains.length) {
      const alt = domains.sort((a, b) => b.length - a.length).map(escapeRe).join('|');
      const forms = subhostForms(opts.domains ?? []);
      const also = (_: string, m: RegExpExecArray) => subhost(m.input, m.index, m.index + m[0].length, forms);
      this.#rules.push({ kind: 'DOMAIN', basis: 'domain', re: new RegExp(alt, 'giu'), overlapping: true, user: true, also });
      this.#rules.push({ kind: 'DOMAIN', basis: 'domain', re: domainVariants(opts.domains ?? [])!, overlapping: true, user: true, also });
    }
    // Dictionary: both Unicode forms (macOS file names are often decomposed, NFD) and any case
    // (a codename shows up as ACME_URL or acme/ too). Each surface form gets its own
    // label, so restoring brings back the exact original casing. The 'iu' flags fold one
    // character to one character; the explicit variants cover the rest: ß → SS, Turkish ı/İ.
    // Domains go first, so a term that is also a domain stays a DOMAIN (restorable for ssh/curl).
    const caseForms = (t: string) => {
      const forms = [t, t.toUpperCase(), t.toLowerCase(), t.toLocaleUpperCase('tr'), t.toLocaleLowerCase('tr')];
      return forms.flatMap((f) => [f, f.replace(/ß/g, 'ẞ')]);
    };
    const terms = [
      ...new Set(
        dictionary
          .filter((e) => !isRegexEntry(e))
          .map(literal)
          .filter((t) => t.length >= 2)
          .flatMap(caseForms)
          .flatMap((t) => [t.normalize('NFC'), t.normalize('NFD')]),
      ),
    ];
    if (terms.length) {
      terms.sort((a, b) => b.length - a.length);
      this.#rules.push({ kind: 'DICT', basis: 'dictionary', re: new RegExp(terms.map(escapeRe).join('|'), 'giu'), overlapping: true, user: true });
    }
    // A term of several words also as code spells it (a one-word term already matches inside
    // such names). See termVariants.
    for (const re of termVariants(dictionary)) this.#rules.push({ kind: 'DICT', basis: 'dictionary', re, overlapping: true, user: true });
    // Regex dictionary entries (CUST-\d{6}): format-only IDs. After literal terms,
    // so a literal hit keeps its exact span. Matched as written; (?i:...) for any case.
    for (const [i, e] of dictionary.entries()) {
      if (isRegexEntry(e)) this.#rules.push({ kind: 'DICT', basis: 'dictionary', re: compileUserRegex(e, 'g', 'dictionary'), entry: i });
    }
    this.#rules.push(...IP_RULES);
    this.skipped = skippedKinds(opts.skipKinds);
    if (this.skipped.size) {
      // The rules made from the settings, as they are (sticky: a match must start the value), but a
      // regex term whole (compileWholeRegex, as allow takes one): its own anchors and context stay its own.
      this.#listRe = this.#rules.slice(RULES.length + 1).filter((r) => r.user).map((r) => new RegExp(r.re.source, r.re.flags.replace('g', '') + 'y'));
      for (const e of dictionary) if (isRegexEntry(e)) this.#listRe.push(compileWholeRegex(e, 'dictionary'));
      this.keep = (e) => this.protects(e.from ?? [e.kind], e.value);
    }
    // A regex made from the settings can compile and still fail every time it runs: a literal run
    // of more than about 32.7k characters (vault.ts MAX_VALUE), or under the u flag far less (a
    // stack overflow while compiling, so the length depends on the CPU: about 1.4k of "." or of a
    // class like \p{L} on Apple Silicon, more on x64; some on two-byte text only). Each is run now on a
    // one-byte and a two-byte text (V8 compiles each on its first run on one), so the settings are
    // refused instead of every request.
    // The code compiled here is the code detection uses (not compiled again on the first request).
    // Not kept across Detectors: a cache of compiled regexes outlived the Detectors that used them
    // and ran the heap out after a few saves of a large dictionary.
    if (![...this.#rules.slice(RULES.length + 1).map((r) => r.re), ...this.#allowRe, ...this.#listRe].every(runs)) throw new ConfigError(naming ? 'too large' : tooLarge(opts));
  }

  /**
   * Each rule this Detector runs, in order (the settings' included): its kind, its basis and whether
   * it is a key format (keyFormat && !keys, the format basis by definition). For the tests (Basis).
   */
  ruleBases(): { kind: Kind; basis: Basis; keyFormat: boolean }[] {
    return this.#rules.map((r) => ({ kind: r.kind, basis: r.basis, keyFormat: keyFormat(r) && !r.keys }));
  }

  /**
   * Whether a value of these kinds is protected: masked, and a file showing it left out or its
   * request refused. Yes unless every kind is one the user left out ("skipKinds"), and then still
   * when the user's own lists take the value whole (listed): a term the user wrote down is masked
   * whatever rule found it first. LITERAL always is (label-shaped text, not a value).
   */
  protects(kinds: Kind | readonly Kind[], value: string): boolean {
    if (!this.skipped.size) return true;
    const all = typeof kinds === 'string' ? [kinds] : kinds;
    if (all.length === 0 || all.some((k) => k === 'LITERAL' || !this.skipped.has(k))) return true;
    return this.listed(value);
  }

  /**
   * The kinds a value derived from a protected one stands for (its other spelling, its decoded twin),
   * for the vault's `from`: the value's own (`from`, or its kind), and DICT when the user's lists
   * alone keep that value protected (listed), as a spelling is no term itself. Undefined: its kind
   * alone, nothing to keep beside it.
   */
  derivedFrom(kind: Kind, from: readonly Kind[] | undefined, value: string): Kind[] | undefined {
    const kinds = from ? [...from] : [kind];
    if (this.skipped.size && kinds.every((k) => k !== 'LITERAL' && this.skipped.has(k)) && this.listed(value)) kinds.push('DICT');
    return kinds.length === 1 && kinds[0] === kind ? undefined : kinds;
  }

  /**
   * Whether the user's dictionary or domains take the whole value (a term in any case or spelling,
   * a domain, a regex term matching it all). A regex term that looks outside the value (context)
   * cannot be judged on the value alone and does not take it. Cut by the time limit: taken (protected).
   */
  listed(value: string): boolean {
    if (!this.#listRe.length) return false;
    const known = this.#listMemo.get(value);
    if (known !== undefined) return known;
    const r = this.#guard(ALLOW_MS, () => this.#listedNow(value));
    if (!r.done) {
      this.#at = -1;
      this.#allowAt = -1;
      // Cut on its own limit: kept as taken for this Detector (asked again at every rebuild of the
      // vault's regexes, a regex term slow on it would hold up each request by the limit). Not when
      // cut by the request's time (not started, or stopped at the request's nearer limit): the next
      // request tries it again.
      if (!r.byJob && this.#listMemo.size < ALLOW_MEMO) this.#listMemo.set(value, true);
      return true;
    }
    if (this.#listMemo.size < ALLOW_MEMO) this.#listMemo.set(value, r.value);
    return r.value;
  }

  #listedNow(value: string): boolean {
    return this.#listRe.some((re) => {
      re.lastIndex = 0;
      const m = re.exec(value);
      return m !== null && m.index === 0 && m[0].length === value.length;
    });
  }

  /**
   * listed() for many values ahead, PRIME_CHUNK to a guarded call (as prime() does for allows): the
   * vault asks keep for each remembered value when it builds its regexes, and one guarded call
   * each would spend a request's time limit on a large vault. Only the values whose kinds are all
   * left unprotected need it. A chunk cut (or past the memo's room) is left to listed() one by one.
   */
  primeListed(entries: Iterable<Entry>): void {
    if (!this.#listRe.length) return;
    const fresh = [...new Set([...entries].filter((e) => (e.from ?? [e.kind]).every((k) => k !== 'LITERAL' && this.skipped.has(k))).map((e) => e.value))].filter((v) => !this.#listMemo.has(v)).slice(0, ALLOW_MEMO - this.#listMemo.size);
    for (let i = 0; i < fresh.length; i += PRIME_CHUNK) {
      const chunk = fresh.slice(i, i + PRIME_CHUNK);
      const r = this.#guard(ALLOW_MS, () => chunk.map((v) => this.#listedNow(v)));
      if (!r.done) {
        this.#at = -1;
        this.#allowAt = -1;
        return;
      }
      chunk.forEach((v, j) => this.#listMemo.set(v, r.value[j]));
    }
  }

  /**
   * Whether the allow list exempts this value (whole value; the same test detection uses). An allow
   * regex cut by the time limit (src/deadline.ts) exempts nothing: the value stays masked.
   */
  allows(value: string): boolean {
    if (!this.#allowRe.length) return this.#allows(value);
    const known = this.#allowMemo.get(value);
    if (known !== undefined) return known;
    const r = this.#guard(ALLOW_MS, () => this.#allows(value));
    if (!r.done) {
      this.#cutPlace(r.given, r.left);
      return false;
    }
    this.#remember(value, r.value);
    return r.value;
  }

  /**
   * Tests many values ahead, PRIME_CHUNK to a guarded call (each costs about 35 µs: a start or save
   * tests every remembered value), so allows() on them answers from memory. A cut chunk is left to
   * allows() one by one (and the chunks after it), as is any value past the memo's room. A chunk
   * cut at its own limit names nothing: its values share one call's time, and one by one each gets
   * its own (a regex slow on one of them is named then). Cut by the job's time, it is named as an
   * allows() call would be: none is left for them.
   */
  prime(values: Iterable<string>): void {
    if (!this.#allowRe.length) return;
    const all = [...new Set(values)];
    let fresh = all.filter((v) => !this.#allowMemo.has(v));
    // Room for them all, else for as many as fit in an empty memo: older answers are dropped for
    // these (#remember keeps no more once it is full, so these are not cleared away after).
    if (fresh.length > ALLOW_MEMO - this.#allowMemo.size) {
      this.#allowMemo.clear();
      fresh = all.slice(0, ALLOW_MEMO);
    }
    for (let i = 0; i < fresh.length; i += PRIME_CHUNK) {
      const chunk = fresh.slice(i, i + PRIME_CHUNK);
      const r = this.#guard(ALLOW_MS, () => chunk.map((v) => this.#allows(v)));
      if (!r.done) {
        if (r.byJob) this.#cutPlace(r.given, r.left);
        this.#at = -1;
        this.#allowAt = -1;
        return;
      }
      chunk.forEach((v, j) => this.#remember(v, r.value[j]));
    }
  }

  /** Kept while there is room: a full memo is not cleared (that would drop what prime just answered). */
  #remember(value: string, allowed: boolean) {
    if (this.#allowMemo.size < ALLOW_MEMO) this.#allowMemo.set(value, allowed);
  }

  /** guarded(), with what runs reset when fn throws (a regex's own error): a later cut must not name it. */
  #guard<T>(ms: number, fn: () => T): Guarded<T> {
    try {
      return guarded(ms, fn);
    } catch (err) {
      this.#at = -1;
      this.#allowAt = -1;
      throw err;
    }
  }

  /** The allow regexes cut as the cause since the last call, by their place in the allow list: to log once. */
  takeSlowAllow(): number[] {
    const fresh = [...this.#slowAllow].filter((i) => !this.#toldSlow.has(i));
    for (const i of fresh) this.#toldSlow.add(i);
    return fresh.map((i) => this.#allowPlace[i]);
  }

  /** An allow regex matches the whole value; the ones found slow are skipped. */
  #allowMatch(value: string): boolean {
    for (let i = 0; i < this.#allowRe.length; i++) {
      if (this.#slowAllow.has(i)) continue;
      this.#allowAt = i;
      this.#allowSince = performance.now();
      const hit = this.#allowRe[i].test(value);
      this.#allowAt = -1;
      if (hit) return true;
    }
    return false;
  }

  /**
   * What the cut stopped, reset for the next call. An allow regex or a rule that ran half the time
   * the call had (`left`), and at least SLOW_MS or half the limit's whole time (`given`), whichever
   * is less, is named (an allow regex is skipped from then on); else the time ran out over many
   * calls or rules, and nothing is named. A rule made from the settings that is no entry (domains,
   * literal terms: linear) is not named either.
   */
  #cutPlace(given: number, left: number): SlowPlace {
    const now = performance.now();
    const slow = Math.max(left / 2, Math.min(SLOW_MS, given / 2));
    const allowAt = this.#allowAt;
    const at = this.#at;
    this.#allowAt = -1;
    this.#at = -1;
    // Not started (the job's time was up): nothing ran.
    if (left < 1) return undefined;
    if (allowAt >= 0) {
      if (now - this.#allowSince < slow) return undefined;
      this.#slowAllow.add(allowAt);
      // An answer kept from before was that regex's: detection skips it now, so allows() does too.
      this.#allowMemo.clear();
      return { list: 'allow', index: this.#allowPlace[allowAt] };
    }
    if (at === -1 || now - this.#atSince < slow) return undefined;
    if (at === TABLE) return { rule: 'TABLE' };
    const rule = this.#rules[at];
    if (rule.entry !== undefined) return { list: 'dictionary', index: rule.entry };
    return rule.user ? undefined : { rule: rule.kind };
  }

  #allows(value: string): boolean {
    if (this.#allow.has(value) || this.#allowMatch(value)) return true;
    // An account or link code remembered with its host (x.com/vitejs) is allowed by its name alone.
    const tail = addressTail(value);
    if (tail && (this.#allow.has(tail) || this.#allowMatch(tail))) return true;
    // A number is allowed however its groups are separated (110-123-456789, 110123456789, 110 123 456789).
    const digits = this.#allowDigits.size ? numberDigits(value) : null;
    if (digits !== null && this.#allowDigits.has(digits)) return true;
    // A seed phrase is allowed in every layout by its words one space apart (mnemonic.ts phraseText):
    // otherwise a layout found here is learned at every request and forgotten at every save
    // (proxy.ts forgetAllowed forgets them all).
    const words = phraseText(value);
    if (words !== null && words !== value && (this.#allow.has(words) || this.#allowMatch(words))) return true;
    // A defanged email is allowed by its plain address written in the allow list.
    if (!mayBeDefanged(value)) return false;
    const plain = refang(value);
    return plain !== value && PLAIN_EMAIL.test(plain) && (this.#allow.has(plain) || this.#allowMatch(plain));
  }

  /**
   * The values in text. keep(start, end), given the span of each match (context included), can
   * refuse it: a value is reported if any of its matches is kept. Throws DetectTimeout when the time
   * limit (src/deadline.ts) cuts it: what it found so far vouches for nothing.
   */
  detect(text: string, keep?: (start: number, end: number) => boolean): Hit[] {
    const r = this.#guard(budget(text.length), () => this.#detect(text, keep));
    if (r.done) return r.value;
    // The cut skipped the code that resets these: a global regex would go on from mid-text elsewhere.
    resetCookieLine();
    for (const rule of this.#rules) rule.re.lastIndex = 0;
    throw new DetectTimeout(this.#cutPlace(r.given, r.left));
  }

  #detect(text: string, keep?: (start: number, end: number) => boolean): Hit[] {
    const hits: Hit[] = [];
    const seen = new Set<string>();
    // The hits whose kinds so far are all left unprotected (config "skipKinds"): a later rule may
    // find the same value as a kind still protected, which then decides (Hit.kinds). Empty unless
    // some kind is skipped, so detection is as before then.
    const unprotected = new Map<string, Hit>();
    const another = (value: string, kind: Kind) => {
      const h = unprotected.get(value)!;
      if (kind === h.kind || h.kinds?.includes(kind)) return;
      (h.kinds ??= []).push(kind);
      if (!this.skipped.has(kind)) unprotected.delete(value);
    };
    const gates = new Map<RegExp, boolean>();
    // Values a US or Indian rule found first: a table column or a name-value pair below names them instead.
    const fromUs = new Map<string, Hit>();
    // A value's forms take its first match's basis, also when a later match brings one.
    const withForms = new Map<string, { rule: Rule; kind: Kind; basis: Basis }>();
    const addForms = (rule: Rule, value: string, m: RegExpExecArray, kind: Kind, basis: Basis) => {
      for (const more of rule.also!(value, m)) {
        if (seen.has(more) || this.#allows(more)) continue;
        seen.add(more);
        const hit: Hit = { value: more, kind, basis, form: true };
        hits.push(hit);
        // A form is a value too: found later as a kind still protected (an unescaped Wi-Fi password
        // that is a phone number), that kind decides, as for any hit.
        if (this.skipped.has(kind)) unprotected.set(more, hit);
      }
    };
    for (const [at, rule] of this.#rules.entries()) {
      this.#at = at;
      this.#atSince = performance.now();
      if (rule.gate) {
        let open = gates.get(rule.gate);
        if (open === undefined) gates.set(rule.gate, (open = rule.gate.test(text)));
        if (!open) continue;
      }
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text))) {
        if (m[0].length === 0) {
          rule.re.lastIndex = pastChar(text, m.index);
          continue;
        }
        if (rule.overlapping) rule.re.lastIndex = pastChar(text, m.index);
        if (keep && !keep(m.index, m.index + m[0].length)) continue;
        const value = rule.value ? rule.value(m) : rule.group ? m[rule.group] : m[0];
        if (rule.next) rule.re.lastIndex = Math.max(m.index + 1, rule.next(m, value));
        // Label-shaped text is escaped whatever the allow list says (the dashboard refuses to add one):
        // left as it is, it would pass for a label and be restored as one.
        if (!value || (rule.kind !== 'LITERAL' && this.#allows(value))) continue;
        if (IP_KINDS.has(rule.kind) && PUBLIC_DNS.has(value.toLowerCase())) continue;
        if (seen.has(value)) {
          // A form may come from the text after the match (an address's glued bracket): the same
          // value again can bring one the first match did not. Only the rule that found it adds forms.
          const first = withForms.get(value);
          if (first?.rule === rule && (!rule.check || rule.check(value, m))) addForms(rule, value, m, first.kind, first.basis);
          // Checked and classified as a value of its own would be: at most once a match, as a new value is.
          else if (unprotected.has(value) && (!rule.check || rule.check(value, m))) {
            const kind = rule.classify ? rule.classify(value) : rule.kind;
            if (kind) another(value, kind);
          }
          continue;
        }
        const passed = rule.check ? rule.check(value, m) : true;
        if (!passed) {
          if (rule.rescan && rule.group && value.length <= RESCAN_MAX) rule.re.lastIndex = m.index + m[0].lastIndexOf(value);
          continue;
        }
        const kind = rule.classify ? rule.classify(value) : rule.kind;
        if (!kind) continue;
        seen.add(value);
        const basis = passed === true ? rule.basis : passed;
        const hit: Hit = { value, kind, basis };
        hits.push(hit);
        if (this.skipped.has(kind)) unprotected.set(value, hit);
        if (US_RULE_SET.has(rule)) fromUs.set(value, hit);
        if (rule.also) {
          withForms.set(value, { rule, kind, basis });
          addForms(rule, value, m, kind, basis);
        }
      }
    }
    resetCookieLine(); // not holding on to the text (up to 64 MB) until the next call
    this.#at = TABLE;
    this.#atSince = performance.now();
    for (const h of [...tableHits(text, KEYED), ...pairHits(text, KEYED), ...mnemonicHits(text)]) {
      // A US, Indian, UK, Australian or Canadian rule (us.ts, india.ts, uk.ts, au.ts, ca.ts) took the value first, but its column or name says what it is (a
      // password column, DB_PASSWORD's value): that kind names it, as before the US rules came, and
      // the US kind stays one of its kinds. Otherwise a password would be restored as a PHONE is.
      const us = fromUs.get(h.value);
      if (us && us.kind !== h.kind && !this.#allows(h.value) && !(keep && !keep(h.start, h.end))) {
        fromUs.delete(h.value);
        const kinds = hitKinds(us).filter((k) => k !== h.kind);
        Object.assign(us, { kind: h.kind, basis: h.basis, kinds });
        if (!this.skipped.has(h.kind)) unprotected.delete(h.value);
        continue;
      }
      if (seen.has(h.value) && !unprotected.has(h.value)) continue;
      if (this.#allows(h.value) || (keep && !keep(h.start, h.end))) continue;
      if (seen.has(h.value)) {
        another(h.value, h.kind);
        continue;
      }
      seen.add(h.value);
      const hit: Hit = { value: h.value, kind: h.kind, basis: h.basis };
      hits.push(hit);
      if (this.skipped.has(h.kind)) unprotected.set(h.value, hit);
    }
    this.#at = -1;
    return hits;
  }
}
