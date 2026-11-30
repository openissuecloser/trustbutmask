// How strong a value is: whether it can be masked as a substring everywhere, without its context.
// Used where a value is remembered on weaker evidence than a detection rule: files read ahead
// (learn.ts) and answers typed into AskUserQuestion (ask.ts).

import type { Kind } from './detect.ts';
import { koTechnical } from './korea.ts';

// Words that make a value common in docs, samples and tests (a password like that in a README).
const COMMON = /pass|secret|admin|test|demo|sample|example|default|qwerty|letmein|welcome|changeme|1234|abcd|local|root|user|guest|token/i;

/**
 * A short password made of the words docs, samples and tests use (P@ssw0rd, qwerty123, 12345678,
 * 87654321), also with letters written as digits or symbols: an example, not a secret.
 */
export function commonPassword(value: string): boolean {
  if (value.length >= 20) return false;
  if (/^\d+$/.test(value)) {
    const steps = new Set([...value].slice(1).map((d, i) => (Number(d) - Number(value[i]) + 10) % 10));
    if (steps.size === 1 && (steps.has(1) || steps.has(9))) return true;
  }
  const plain = value.replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/3/g, 'e').replace(/[$5]/g, 's').replace(/[1!]/g, 'i');
  return COMMON.test(value) || COMMON.test(plain);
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
