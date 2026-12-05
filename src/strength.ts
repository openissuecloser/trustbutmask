// How strong a value is: whether it can be masked as a substring everywhere, without its context.
// Used where a value is remembered on weaker evidence than a detection rule: files read ahead
// (learn.ts) and answers typed into AskUserQuestion (ask.ts).

import type { Kind } from './detect.ts';
import { koTechnical } from './korea.ts';
import { notPlaceholder } from './rule-util.ts';

// Words that make a value common in docs, samples and tests (a password like that in a README).
const COMMON = /pass|secret|admin|test|demo|sample|example|default|qwerty|letmein|welcome|changeme|1234|abcd|local|root|user|guest|token/i;

// A word made only of the words examples use (password, wifipassword, qwerty, mywifi).
const EXAMPLE_WORD = /^(?:password|passphrase|passwd|changeme|letmein|welcome|wireless|network|default|example|sample|qwerty|secret|admin|guest|token|local|hello|super|wifi|pass|test|demo|root|user|home|abcd|your|my)+$/i;

/**
 * The words of a value: its letter runs (split at anything else), each kept whole when it is example
 * words (ChangeMe, WiFi, PassWord), otherwise split at a lower-to-upper change.
 */
const words = (v: string): string[] => v.split(/[^\p{L}]+/u).filter(Boolean).flatMap((p) => (EXAMPLE_WORD.test(p) ? [p] : p.split(/(?<=\p{Ll})(?=\p{Lu})/u)));

/** The letters of the words that are not example words. */
function otherLetters(v: string): number {
  return words(v).reduce((n, w) => n + (EXAMPLE_WORD.test(w) ? 0 : w.length), 0);
}

// Digits and symbols written for letters (P@ssw0rd, Adm1n, L3tm31n, Pa$$word), read as the letters
// only with a letter on both sides: a trailing 1 or ! (Password1!) or @123 stays what it is.
const LEET: Record<string, string> = { '@': 'a', '4': 'a', '0': 'o', '3': 'e', '1': 'i', '!': 'i', '$': 's', '5': 's' };
const readLeet = (v: string): string => v.replace(/(?<=\p{L})[@4031!$5]+(?=\p{L})/gu, (run) => [...run].map((c) => LEET[c]).join(''));

/**
 * A short password a doc, a sample or a test uses: example words with at most 3 letters of other
 * words besides (P@ssw0rd, qwerty123, MyWifiPassword, ChangeMe123, wifi-password-123; as written or
 * with digits and symbols between letters read as letters); letter or digit runs only (abcd1234);
 * digits in a run (12345678, 87654321), an 8-digit date written together (20240101), a repeated
 * block or three digits or fewer (12121212, 11223344). An example word inside another word does
 * not count: the word it is in is no example word (Compass77, Homer1987 are passwords).
 */
export function commonPassword(value: string): boolean {
  if (value.length >= 20) return false;
  // Wi-Fi written with its hyphen is one word.
  value = value.replace(/wi-fi/gi, (w) => w.replace('-', ''));
  if (/^\d+$/.test(value)) {
    const steps = new Set([...value].slice(1).map((d, i) => (Number(d) - Number(value[i]) + 10) % 10));
    if (steps.size === 1 && (steps.has(1) || steps.has(9))) return true;
    if (new Set(value).size <= 3 || /^(\d{1,4})\1+$/.test(value) || /^(?:(\d)\1)+$/.test(value)) return true;
    return /^(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(value);
  }
  // Runs only (abcd1234, Abc12345, abcde12345, zyx987): each letter or digit chunk counts up or down by one.
  const chunks = value.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  const isRun = (c: string) => c.length >= 3 && [...c].slice(1).every((x, i) => Math.abs(x.charCodeAt(0) - c.charCodeAt(i)) === 1 && x.charCodeAt(0) - c.charCodeAt(i) === c.charCodeAt(1) - c.charCodeAt(0));
  if (chunks.length && chunks.every(isRun)) return true;
  const read = readLeet(value);
  // Some word must be an example word: letters alone (Kx!m) are no example.
  const hasExample = (s: string) => words(s).some((w) => EXAMPLE_WORD.test(w));
  return (hasExample(value) && otherLetters(value) <= 3) || (hasExample(read) && otherLetters(read) <= 3);
}

/** Shannon entropy in bits per character. */
function entropy(v: string): number {
  const counts = new Map<string, number>();
  for (const c of v) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / v.length) * Math.log2(n / v.length);
  return bits;
}

/**
 * Values that sit under a secret-sounding key but are settings, not secrets: regions, versions,
 * dates, image tags, algorithm names, names made of words (prod-db-credentials).
 */
function settingShaped(v: string): boolean {
  if (koTechnical(v)) return true;
  if (/^arn:/.test(v)) return true; // a resource name (a Secrets Manager ARN), not the secret
  if (/^(?:[a-z]+-){2,}[a-z0-9]{5,10}$/.test(v) && /\d/.test(v.slice(v.lastIndexOf('-')))) return true; // name-with-hash (pg-auth-5f7g8h9k2m)
  if (/^[a-z]{2}(?:-gov)?-[a-z]+-\d+$/.test(v)) return true; // cloud region
  if (/^v?\d+(?:\.\d+)+(?:[-+][\w.]+)?$/i.test(v)) return true; // version with a suffix
  if (/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-][\d:]+)?)?$/.test(v)) return true; // ISO date, time
  if (/^[a-z0-9][\w.-]*(?:\/[\w.-]+)*:[\w.-]+$/.test(v) && !/[A-Z]/.test(v.split(':')[0])) return true; // image:tag
  return joinedWords(v);
}

/** Words joined by - _ . : / (v2, Credentials2, src/main/java). */
function joinedWords(v: string): boolean {
  const parts = v.split(/[-_.:/]+/).filter(Boolean);
  return parts.length >= 2 && parts.every((w) => /^(?:[a-z]+|[A-Z][a-z]+|[A-Z]+)?\d{0,4}$/.test(w));
}

/**
 * A secret's decoded twin (mask.ts twinOf) fit to mask everywhere beside its written form. That
 * form already passed strongEnough, but escapes may be what made it pass: a %20 or %2C adds a
 * digit and a symbol to a phrase (Hello, world!, a Korean sentence). So no white space (a
 * phrase, and a %20 in the written form is what made it pass), and the twin passes strongEnough
 * itself or looks like a random password too short for it: 6 characters or more, two of lower
 * case, upper case, digit and other (Hangul counts as other), no words joined by separators
 * (src/main/java, as settingShaped reads them; not the rest of settingShaped, which takes any
 * bracket for a technical string), no example password, not one character over and over. A random
 * password percent-encoded in a connection string decodes to 8 or 9 characters, which
 * strongEnough alone would refuse.
 */
export function strongTwin(value: string): boolean {
  // A template blank written URL-encoded (an angle-bracket word as %3C...%3E) passes as written;
  // decoded it is the blank that detection leaves alone in plain text, and masked everywhere it
  // would hit every README that names it.
  if (/\s/.test(value) || placeholderTwin(value)) return false;
  if (strongEnough(value, 'SECRET')) return true;
  if (value.length < 6 || commonPassword(value) || joinedWords(value)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((r) => r.test(value)).length;
  return classes >= 2 && entropy(value) >= 2.5;
}

// A whole value that is a template blank. Shell, Terraform and GitHub Actions ${X} ${{X}},
// command $(x), an environment variable in capitals $API_KEY, PowerShell $env:X, Ruby #{x},
// %{x}, Jinja/Go/Helm {{x}}, ERB <%= x %>, Python %(x)s, a word in angle brackets or square
// brackets (redaction, ARM [parameters('x')], Korean blanks), a lower-case variable of letters and
// underscores only ($api_key), a Windows variable %API_KEY%. Square brackets and single braces
// ({api_key}: OpenAPI paths, str.format, Postman) need two letters in a row inside, so a random
// password that merely starts and ends with them is not taken (a whole <...> is a blank to
// notPlaceholder too). Each such form is matched to its closing bracket first and checked for
// letters after (bracketBlank): a letter test inside the regex backtracked quadratically on a long
// value with no closing bracket.
const TEMPLATE = /^(?:\$\{\{?[^{}]*\}\}?|\$\([^()]*\)|\$[A-Z_][A-Z0-9_]*|\$[a-z_]+|\$[Ee][Nn][Vv]:\w+|%[A-Za-z_]\w*%|[#%]\{[^{}]*\}|\{\{[^{}]*\}\}|<%.*%>|%\([\w.]+\)s|<[^<>]*>)$/;
const BRACKETED = /^(?:\[[^[\]]*\]|\{[^{}]*\})$/;
const bracketBlank = (v: string) => BRACKETED.test(v) && /[A-Za-z가-힣]{2}/.test(v);
// Blank words besides those notPlaceholder knows: REPLACE_WITH_YOUR_KEY, INSERT_PASSWORD_HERE.
const BLANK_WORDS = /^(?:(?:replace|insert|enter|put)[-_][\w-]+|[\w-]+[-_]here)$/i;
// The prefixes rule-util.ts notPlaceholder also takes for a template ($k..., {{..., %s...): in plain
// text they start a variable; a random password may start so too (1 in 150 or so).
const TEMPLATE_START = /^(?:\$|<%|\{\{|%[s(]|process\.env|os\.environ|env\()/i;
/**
 * A twin that is a template blank: a whole template, a blank word, or what notPlaceholder refuses
 * for its words (changeme, your_token, xxxx, one character over and over) rather than for how it
 * starts.
 */
export function placeholderTwin(v: string): boolean {
  return TEMPLATE.test(v) || bracketBlank(v) || BLANK_WORDS.test(v) || (!notPlaceholder(v) && !TEMPLATE_START.test(v));
}

/** Strong enough to mask as a substring everywhere, without its context. */
export function strongEnough(value: string, kind: Kind): boolean {
  if (kind === 'AWS_ACCOUNT') {
    // Documentation accounts (three or fewer distinct digits, like the 1111/2222/3333 style),
    // runs, and a repeated block (123412341234).
    if (new Set(value).size <= 3) return false;
    if (/^(\d{2,6})\1+$/.test(value)) return false;
    const steps = new Set([...value].slice(1).map((d, i) => (Number(d) - Number(value[i]) + 10) % 10));
    return !(steps.size === 1 && (steps.has(1) || steps.has(9)));
  }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((r) => r.test(value)).length;
  if (value.length < 10 || entropy(value) < 3) return false;
  if (value.length < 20 && (classes < 3 || COMMON.test(value))) return false;
  return classes >= 2 && !settingShaped(value);
}
