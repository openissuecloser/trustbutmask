// How strong a value is: whether it can be masked as a substring everywhere, without its context.
// Used where a value is remembered on weaker evidence than a detection rule: files read ahead
// (learn.ts) and answers typed into AskUserQuestion (ask.ts).

import type { Kind } from './detect.ts';
import { koTechnical } from './korea.ts';

// Words that make a value common in docs, samples and tests (a password like that in a README).
const COMMON = /pass|secret|admin|test|demo|sample|example|default|qwerty|letmein|welcome|changeme|1234|abcd|local|root|user|guest|token/i;

// A word made only of the words examples use (password, wifipassword, qwerty, mywifi).
const EXAMPLE_WORD = /^(?:password|passphrase|passwd|changeme|letmein|welcome|wireless|network|default|example|sample|qwerty|secret|admin|guest|token|local|hello|super|wifi|pass|test|demo|root|user|home|abcd|your|my)+$/i;

/** The letters of the words that are not example words (each word split at non-letters and at a lower-to-upper change). */
function otherLetters(v: string): number {
  let n = 0;
  for (const piece of v.split(/[^\p{L}]+/u)) {
    for (const word of piece.split(/(?<=\p{Ll})(?=\p{Lu})/u)) if (word && !EXAMPLE_WORD.test(word)) n += word.length;
  }
  return n;
}

/**
 * A short password a doc, a sample or a test uses: words that are all example words, with at most 3
 * letters of other words besides (P@ssw0rd, qwerty123, MyWifiPassword, wifi-password-123; as written
 * or with digits and symbols read as letters); digits in a run (12345678, 87654321), an 8-digit date
 * written together (20240101), a repeated block or three digits or fewer (12121212, 11223344). An
 * example word inside another word counts as that word: Compass77, Homer1987 are passwords.
 */
export function commonPassword(value: string): boolean {
  if (value.length >= 20) return false;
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
  const read = value.replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/3/g, 'e').replace(/[$5]/g, 's');
  // Some word must be an example word: letters alone (Kx!m) are no example.
  const hasExample = (s: string) => s.split(/[^\p{L}]+/u).some((p) => p.split(/(?<=\p{Ll})(?=\p{Lu})/u).some((w) => w && EXAMPLE_WORD.test(w)));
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
  const parts = v.split(/[-_.:/]+/).filter(Boolean);
  return parts.length >= 2 && parts.every((w) => /^(?:[a-z]+|[A-Z][a-z]+|[A-Z]+)?\d{0,4}$/.test(w)); // words (v2, Credentials2)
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
