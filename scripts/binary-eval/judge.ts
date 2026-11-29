// binary-eval scoring: for each value a sample shows, whether the extracted text has it (as the
// vault's string match would need it, or only after joining wrapped lines or forgiving look-alike
// characters) and whether the detector finds it fresh. Detector hits that are none of the planted
// values count as false positives. Uses leak-test's needles (the forms a value may take), not the
// masking code.

import type { Detector } from '../../src/detect.ts';
import { needles, type Fixture } from '../leak-test.ts';
import type { Placement, Sample } from './corpus.ts';

export interface ValueResult {
  index: number;
  kind: string;
  placement: Placement;
  /** The value as is in the text: what matching a value already in the vault needs. */
  exact: boolean;
  /** In the text once all white space is removed (a value wrapped over two lines). */
  joined: boolean;
  /** Also forgiving look-alike characters and case (0/O, 1/l/I, 5/S, 8/B, 2/Z). */
  fuzzy: boolean;
  /** A detector hit holds the value (white space aside: OCR joins row pieces with tabs). */
  detected: boolean;
  /**
   * Not detected, but a hit of the same kind is within a third of the value's length in edits: a
   * misread value was found. For warning or blocking that is a catch; for remembering the value
   * it is not.
   */
  near: boolean;
  /**
   * For an intact value not in the text as is but close (see MISREAD_MAX): the character edits at
   * the closest place (see misreads). farMisread: not in the text as is and not close either.
   */
  misread?: [string, string][];
  farMisread?: boolean;
}

export interface SampleResult {
  values: ValueResult[];
  /** Hits that are no planted value (nor near one), by kind. */
  falsePositives: Record<string, number>;
}

const CASELESS = new Set(['DICT', 'DOMAIN', 'EMAIL']);
const LOOKALIKE: Record<string, string> = { o: '0', i: '1', l: '1', '|': '1', s: '5', b: '8', z: '2', q: '0', g: '9' };

const squash = (s: string) => s.replace(/\s+/g, '');
export const fuzzyForm = (s: string) => [...squash(s).toLowerCase()].map((c) => LOOKALIKE[c] ?? c).join('');

/**
 * A hit of the value's kind that starts like it, past any public key-format prefix, is a piece of
 * it: a long value wrapped over lines, its first line found as a value with characters misread
 * further on. Neither found nor false, like a hit the value contains whole. Without this every such
 * piece counted as a false positive: all 38 of the corpus's were the 108-character key in the three
 * seeds' .env.local screenshots, misread somewhere past its start.
 * The format prefix (sk-ant-api03-, ghp_, AKIA…) is shared by every key of that format, so it does
 * not count: BODY_MIN characters after it must match, at the start of the hit (a run anywhere would
 * tie an unrelated email to a planted one on the same domain).
 */
const BODY_MIN = 8;
const FORMAT_PREFIX = /^(?:sk-ant-[a-z]+\d*-|sk-proj-|sk-|github_pat_|gh[pousr]_|glpat-|xox[abpr]-|AKIA|ASIA|AIza)/;
export function sharesRun(hit: string, value: string): boolean {
  const prefix = FORMAT_PREFIX.exec(value)?.[0] ?? '';
  if (!hit.startsWith(prefix)) return false;
  const body = hit.slice(prefix.length, prefix.length + BODY_MIN);
  return body.length === BODY_MIN && value.startsWith(prefix + body);
}

/** Levenshtein distance, giving up past max (returns max + 1). */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const nearLimit = (value: string) => Math.max(1, Math.floor(value.length / 3));
/** Edits past which a value counts as not read at all rather than misread (its edits would be noise). */
const misreadMax = (value: string) => Math.max(2, Math.floor(value.length / 5));

/** Longest text the alignment looks at (a value is aligned against every position of it). */
const ALIGN_TEXT_MAX = 20_000;

/**
 * Where the text comes closest to the value (semi-global alignment: the value whole, any part of
 * the text), as the character edits that turn the value into it: [expected, got], '' for a missing
 * or extra character. Single characters only, so the report can show them without the value.
 */
export function misreads(value: string, text: string): [string, string][] {
  const v = [...value];
  const t = [...text.slice(0, ALIGN_TEXT_MAX)];
  const W = t.length + 1;
  const d = new Uint16Array((v.length + 1) * W);
  for (let i = 1; i <= v.length; i++) {
    d[i * W] = i;
    for (let j = 1; j <= t.length; j++) {
      d[i * W + j] = Math.min(d[(i - 1) * W + j] + 1, d[i * W + j - 1] + 1, d[(i - 1) * W + j - 1] + (v[i - 1] === t[j - 1] ? 0 : 1));
    }
  }
  let j = 0;
  for (let k = 1; k <= t.length; k++) if (d[v.length * W + k] < d[v.length * W + j]) j = k;
  const ops: [string, string][] = [];
  let i = v.length;
  while (i > 0) {
    const here = d[i * W + j];
    if (j > 0 && here === d[(i - 1) * W + j - 1] + (v[i - 1] === t[j - 1] ? 0 : 1)) {
      if (v[i - 1] !== t[j - 1]) ops.push([v[i - 1], t[j - 1]]);
      i--, j--;
    } else if (here === d[(i - 1) * W + j] + 1) {
      ops.push([v[i - 1], '']);
      i--;
    } else {
      ops.push(['', t[j - 1]]);
      j--;
    }
  }
  return ops.reverse();
}

export function judgeSample(sample: Sample, fx: Fixture, text: string, detector: Detector): SampleResult {
  const hits = detector.detect(text);
  const folded = (kind: string, s: string) => (CASELESS.has(kind) ? s.toLowerCase() : s);
  const squashed = squash(text);
  const squashedLower = squashed.toLowerCase();
  const fuzzyText = fuzzyForm(text);
  const used = new Set<number>();
  const values: ValueResult[] = Object.entries(sample.values).map(([k, placement]) => {
    const index = Number(k);
    const p = fx.values[index];
    const ns = needles(p);
    const hay = folded(p.kind, text);
    const exact = ns.some((n) => hay.includes(n));
    const joined = ns.some((n) => (CASELESS.has(p.kind) ? squashedLower : squashed).includes(squash(n)));
    const fuzzy = ns.some((n) => fuzzyText.includes(fuzzyForm(n)));
    let detected = false;
    let near = false;
    hits.forEach((h, hi) => {
      const hv = folded(p.kind, h.value);
      const hs = squash(hv);
      if (ns.some((n) => hs.includes(squash(n)))) (detected = true), used.add(hi);
      else if (ns.some((n) => squash(n).includes(hs) && hs.length >= 4)) used.add(hi); // a part of it: neither found nor false
      else if (h.kind === p.kind && ns.some((n) => editDistance(hs, squash(n), nearLimit(n)) <= nearLimit(n))) (near = true), used.add(hi);
      // A misread piece of a long random value (sharesRun). Keys and wallets only: other kinds can
      // share a generic start (a host, "info@", a card's issuer digits) with an unrelated value.
      else if (h.kind === p.kind && (p.kind === 'SECRET' || p.kind === 'WALLET') && ns.some((n) => sharesRun(hs, squash(n)))) used.add(hi);
    });
    const r: ValueResult = { index, kind: p.kind, placement, exact, joined, fuzzy, detected, near: near && !detected };
    if (!exact && placement === 'intact') {
      const ops = CASELESS.has(p.kind) ? misreads(p.value.toLowerCase(), text.toLowerCase()) : misreads(p.value, text);
      if (ops.length <= misreadMax(p.value)) r.misread = ops;
      else r.farMisread = true;
    }
    return r;
  });
  // Hits of values the fixture holds but this sample does not list (NONE names, other files' values
  // repeated in a host name) are not false.
  hits.forEach((h, hi) => {
    if (used.has(hi)) return;
    for (const p of fx.values) {
      const hv = h.value.toLowerCase();
      if (needles({ ...p, kind: 'NONE' }).some((n) => hv.includes(n) || (n.includes(hv) && hv.length >= 4))) return used.add(hi);
    }
  });
  const falsePositives: Record<string, number> = {};
  hits.forEach((h, hi) => {
    if (!used.has(hi)) falsePositives[h.kind] = (falsePositives[h.kind] ?? 0) + 1;
  });
  return { values, falsePositives };
}
