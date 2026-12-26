// Decoded view of base64, hex and hex dumps (xxd, hexdump -C, od -t x1) in a string, for
// detection: `base64 .env`, `kubectl get secret -o yaml`, `xxd config` print a value no rule
// reads as written. Only runs that decode to text (valid UTF-8, almost all printable) are
// decoded; a hash, an image or a key's bytes are left as they are.
//
// The view is a DecodedView (decode.ts), so mask.ts treats it as it treats URL or HTML escapes:
// detected in windows around the decoded runs, a value found maps back to an original span, and
// that span is remembered as a written form of its own (learnWrittenForms) and masked by string
// match. Each decoded character maps back to whole encoding units: the base64 groups of four (or
// hex pairs) that hold its bytes, so no bit of the value stays outside the masked span; in a dump,
// the whole lines that hold its bytes, so the dump's text column (which shows the same bytes as
// letters) is masked with the hex.

import type { DecodedView } from './decode.ts';
import { LINE_NUMBER } from './rule-util.ts';

/** Fewest characters of a base64 run to decode, padding included (7 to 9 bytes: a passport number, a short term). */
const MIN_BASE64 = 12;
/** Fewest characters of a hex run to decode (7 bytes). */
const MIN_HEX = 14;
/** Fewest bytes of a dump block to decode. */
const MIN_DUMP_BYTES = 8;
/** Longest run decoded: past it a run is left as is (a file this big is not typed by hand). */
const MAX_RUN = 1 << 20;
/** Decoded bytes one request may build views of (mask.ts passes the budget), so views stay small. */
export const BINARY_BUDGET = 4 << 20;

/** How much more one request may decode: shared by its strings. */
export interface Budget {
  left: number;
}

/** One decoded run: original [start, end) and, per piece of its text, the original span behind it. */
interface Region {
  start: number;
  end: number;
  text: string;
  /** Decoded length, original start and end per record, in order. */
  pieces: [number, number, number][];
}

// ignoreBOM keeps a leading byte order mark as U+FEFF: dropped, the text would be three bytes
// shorter than what piecesOf counts, and every span after it three bytes too early (the end of a
// value in a BOM-led file left unmasked).
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Text when bytes are valid UTF-8 and at most 1 in 20 characters is a control character (tab and line breaks aside). */
function asText(bytes: Uint8Array): string | undefined {
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    return undefined;
  }
  let control = 0;
  let n = 0;
  for (const c of text) {
    n++;
    const cp = c.codePointAt(0)!;
    if ((cp < 0x20 && c !== '\t' && c !== '\n' && c !== '\r') || (cp >= 0x7f && cp < 0xa0)) control++;
  }
  return control * 20 <= n ? text : undefined;
}

/**
 * The pieces of text: for each run of characters whose bytes lie in the same units, its length
 * and the original span of those units. unitOf(byte) is the unit index, span(first, last) the
 * original span of units first..last.
 */
function piecesOf(text: string, unitOf: (byte: number) => number, span: (first: number, last: number) => [number, number]): [number, number, number][] {
  const out: [number, number, number][] = [];
  let byte = 0;
  for (const c of text) {
    const cp = c.codePointAt(0)!;
    const n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    const [o1, o2] = span(unitOf(byte), unitOf(byte + n - 1));
    byte += n;
    const last = out[out.length - 1];
    if (last && last[1] === o1 && last[2] === o2) last[0] += c.length;
    else out.push([c.length, o1, o2]);
  }
  return out;
}

// A line break: real, or escaped in a JSON string, then Read's or cat -n's line number and indentation.
const BREAK = new RegExp(String.raw`^(?:\r?\n|(?:\\r)?\\n)(?:${LINE_NUMBER})?(?:[ \t]|\\t)*`);
// Padding ends a segment even before a "/" (a URL path: …/<base64>=/). Starts right after an escaped
// \n, \r or \t in a JSON string too, not at its n, r or t.
const B64_SEGMENT = /(?:(?<![A-Za-z0-9+/_\\-])|(?<=\\[nrt]))[A-Za-z0-9+/_-]{4,}(?:={1,2}(?![A-Za-z0-9+_=-])|(?![A-Za-z0-9+/_=-]))/g;

/**
 * Base64 runs, standard or URL-safe, maybe wrapped: lines of one length (a multiple of 4) each
 * holding only base64, the last one shorter or as long (base64 -w76, openssl's 64, a YAML block).
 */
function base64Regions(s: string, budget: Budget): Region[] {
  const out: Region[] = [];
  B64_SEGMENT.lastIndex = 0;
  let m = B64_SEGMENT.exec(s);
  while (m) {
    // segments [start, end) of the run, joined across line breaks
    const segs: [number, number][] = [[m.index, m.index + m[0].length]];
    let width = m[0].length;
    let next = B64_SEGMENT.exec(s);
    while (next && width % 4 === 0 && width >= MIN_BASE64 && !s.slice(segs[segs.length - 1][0], segs[segs.length - 1][1]).endsWith('=')) {
      const gap = BREAK.exec(s.slice(segs[segs.length - 1][1], next.index));
      if (!gap || gap[0].length !== next.index - segs[segs.length - 1][1] || next[0].length > width) break;
      // The next line holds nothing but base64 (not "  user: bob" after a value line), maybe
      // closed by a quote, comma, bracket or space (the end of a JSON or YAML string).
      const after = next.index + next[0].length;
      if (after < s.length && !/^(?:\r?\n|(?:\\r)?\\n|\\?["'`,;)\]}\s])/.test(s.slice(after, after + 4))) break;
      segs.push([next.index, next.index + next[0].length]);
      if (next[0].length < width) {
        next = B64_SEGMENT.exec(s);
        break;
      }
      next = B64_SEGMENT.exec(s);
    }
    const region = base64Region(s, segs, budget) ?? inPath(s, segs, budget);
    if (region) out.push(region);
    m = next;
  }
  return out;
}

/**
 * A base64 value inside a URL path (https://host/<base64>/, youtu.be/<base64>): base64 has "/"
 * too, so the run also took the path parts around it. Tried again from after each of its first
 * three slashes and without slashes at its end. One-line runs only.
 */
function inPath(s: string, segs: [number, number][], budget: Budget): Region | undefined {
  if (segs.length !== 1) return undefined;
  const [a, b] = segs[0];
  const run = s.slice(a, b);
  if (!run.includes('/')) return undefined;
  const starts = [a];
  for (let i = run.indexOf('/'); i >= 0 && starts.length < 4; i = run.indexOf('/', i + 1)) if (run[i + 1] !== '/') starts.push(a + i + 1);
  let end = b;
  while (end > a && s[end - 1] === '/') end--;
  for (const from of starts)
    for (const to of end < b ? [b, end] : [b]) {
      if ((from === a && to === b) || to - from < MIN_BASE64) continue;
      const r = base64Region(s, [[from, to]], budget);
      if (r) return r;
    }
  return undefined;
}

function base64Region(s: string, segs: [number, number][], budget: Budget): Region | undefined {
  const joined = segs.map(([a, b]) => s.slice(a, b)).join('');
  if (joined.length < MIN_BASE64 || joined.length > MAX_RUN) return undefined;
  const body = joined.replace(/=+$/, '');
  if (body.length % 4 === 1 || body.includes('=')) return undefined;
  const standard = /[+/]/.test(body);
  if (standard && /[_-]/.test(body)) return undefined; // two alphabets at once: not base64
  if (!/[0-9+/_-]/.test(body) && !/[A-Z]/.test(body.slice(1))) return undefined; // a plain word
  const bytes = Buffer.from(body, standard ? 'base64' : 'base64url');
  if (bytes.length > budget.left) return undefined;
  const text = asText(bytes);
  if (text === undefined) return undefined;
  budget.left -= bytes.length;
  // Original position of joined[i]: walk the segments.
  const starts: number[] = [];
  let acc = 0;
  for (const [a, b] of segs) {
    starts.push(acc);
    acc += b - a;
  }
  const origOf = (i: number) => {
    let k = segs.length - 1;
    while (starts[k] > i) k--;
    return segs[k][0] + (i - starts[k]);
  };
  const lastUnit = Math.ceil(body.length / 4) - 1;
  const end = segs[segs.length - 1][1];
  const pieces = piecesOf(
    text,
    (byte) => Math.floor(byte / 3),
    (first, last) => [origOf(first * 4), last === lastUnit ? end : origOf(last * 4 + 3) + 1],
  );
  return { start: segs[0][0], end, text, pieces };
}

// Also after a 0x prefix (MySQL HEX(), Ethereum) or \x (PostgreSQL bytea output).
const HEX_RUN = /(?:(?<![0-9A-Za-z\\])|(?<=\\[nrt]|(?<![0-9A-Za-z\\])(?:0[xX]|\\x)))(?:(?:[0-9a-f]{2})+|(?:[0-9A-F]{2})+)(?![0-9A-Za-z])/g;

/** Runs of hex pairs in one case. */
function hexRegions(s: string, budget: Budget): Region[] {
  const out: Region[] = [];
  HEX_RUN.lastIndex = 0;
  for (let m = HEX_RUN.exec(s); m; m = HEX_RUN.exec(s)) {
    const run = m[0];
    if (run.length < MIN_HEX || run.length > MAX_RUN || run.length / 2 > budget.left) continue;
    const text = asText(Buffer.from(run, 'hex'));
    if (text === undefined) continue;
    budget.left -= run.length / 2;
    const at = m.index;
    out.push({ start: at, end: at + run.length, text, pieces: piecesOf(text, (byte) => byte, (first, last) => [at + first * 2, at + last * 2 + 2]) });
  }
  return out;
}

// Dump lines, after Read's or cat -n's line number:
//   xxd:          00000010: 4142 4344 4546 4748 494a 4b4c 4d4e 4f50  ABCDEFGHIJKLMNOP
//   hexdump -C:   00000010  41 42 43 44 45 46 47 48  49 4a 4b 4c 4d 4e 4f 50  |ABCDEFGHIJKLMNOP|
//   od -A x -t x1z, od -t x1:  0000020 41 42 43 44 45 46 47 48 49 4a 4b 4c 4d 4e 4f 50  >ABCDEFGHIJKLMNOP<
// Group 1: the hex bytes (xxd may group two bytes; hexdump puts two spaces after the eighth).
// Either case throughout a line (xxd -u).
const DUMP_BODY =
  String.raw`(?:[0-9a-fA-F]{8}: ((?:[0-9a-fA-F]{2}|[0-9a-fA-F]{4})(?: (?:[0-9a-fA-F]{2}|[0-9a-fA-F]{4})){0,15})(?:  |$)` +
  String.raw`|[0-9a-fA-F]{8}  ((?:[0-9a-fA-F]{2} {1,2}){0,15}[0-9a-fA-F]{2})(?: +\||$)` +
  String.raw`|[0-7]{7} ((?:[0-9a-fA-F]{2} ){0,15}[0-9a-fA-F]{2})(?: +>|$)` +
  String.raw`|[0-9a-fA-F]{6} ((?:[0-9a-fA-F]{2} ){0,15}[0-9a-fA-F]{2})(?: +>|$))`;
const DUMP_LINE = new RegExp(String.raw`^(?:${LINE_NUMBER})?${DUMP_BODY}`);
// A block's first line may have other text before the address (out: 00000000 …, a JSON string's
// opening {"stdout":"00000000 …), ending in a character that is not a letter or digit. Group 1 is
// that text; the line's span then starts at the address. Lines are capped at 200 characters, so
// the lazy prefix is tried a bounded number of times.
const DUMP_FIRST = new RegExp(String.raw`^((?:${LINE_NUMBER})?[^\r\n]{0,120}?[^0-9A-Za-z\r\n])${DUMP_BODY}`);
const DUMP_GATE = /[0-9a-fA-F]{6,8}:? {1,2}[0-9a-fA-F]{2}/;
const LINE_BREAK = /\r?\n|(?:\\r)?\\n/g;

/** Blocks of consecutive dump lines; each byte maps back to its whole line. */
function dumpRegions(s: string, budget: Budget): Region[] {
  if (!DUMP_GATE.test(s)) return [];
  const out: Region[] = [];
  let block: { start: number; end: number; lines: [number, number][]; bytes: number[]; lineOf: number[] } | undefined;
  const close = () => {
    if (!block || block.bytes.length < MIN_DUMP_BYTES || block.bytes.length > budget.left) return void (block = undefined);
    const text = asText(Uint8Array.from(block.bytes));
    if (text !== undefined) {
      budget.left -= block.bytes.length;
      const { lines, lineOf } = block;
      out.push({ start: block.start, end: block.end, text, pieces: piecesOf(text, (byte) => lineOf[byte], (first, last) => [lines[first][0], lines[last][1]]) });
    }
    block = undefined;
  };
  let lineStart = 0;
  LINE_BREAK.lastIndex = 0;
  for (;;) {
    const br = LINE_BREAK.exec(s);
    const lineEnd = br ? br.index : s.length;
    const text = s.slice(lineStart, Math.min(lineEnd, lineStart + 200));
    let from = lineStart;
    let m = DUMP_LINE.exec(text);
    let hex = m && (m[1] ?? m[2] ?? m[3] ?? m[4]);
    if (!hex && !block && (m = DUMP_FIRST.exec(text))) {
      hex = m[2] ?? m[3] ?? m[4] ?? m[5];
      from = lineStart + m[1].length;
    }
    if (hex) {
      if (!block) block = { start: from, end: lineEnd, lines: [], bytes: [], lineOf: [] };
      const line = block.lines.length;
      block.lines.push([from, lineEnd]);
      block.end = lineEnd;
      for (const pair of hex.replace(/ /g, '').match(/../g)!) {
        block.bytes.push(parseInt(pair, 16));
        block.lineOf.push(line);
      }
    } else close();
    if (!br) break;
    lineStart = br.index + br[0].length;
  }
  close();
  return out;
}

/**
 * Whether text starts like a table: its first two lines hold the same number (one or more) of
 * one separator (comma, tab or "|", those table.ts reads) outside double quotes (a CSV cell "Kim, J"). Reads the
 * first two lines only.
 */
function tableStart(text: string): boolean {
  const a = text.indexOf('\n');
  if (a < 0) return false;
  const b = text.indexOf('\n', a + 1);
  const first = text.slice(0, a);
  const second = text.slice(a + 1, b < 0 ? text.length : b);
  const count = (line: string, sep: string) => {
    let n = 0;
    let quoted = false;
    for (const c of line) {
      if (c === '"') quoted = !quoted;
      else if (c === sep && !quoted) n++;
    }
    return n;
  };
  return [',', '\t', '|'].some((sep) => count(first, sep) > 0 && count(first, sep) === count(second, sep));
}

/**
 * The views with base64, hex and dump runs decoded: none when no run decodes to text (the common
 * case), else the view with each run in place, and when a run decodes to a table starting mid-line
 * (data:text/csv;base64,…) a second view with a line break before it. skip(start, end) leaves out
 * a run a rule already took whole (a Basic credential, a JWT, a base64 key block). Dumps first,
 * then hex, then base64; a run overlapping one taken is left.
 */
export function binaryViews(s: string, budget: Budget, skip: (start: number, end: number) => boolean): DecodedView[] {
  if (budget.left <= 0) return [];
  // Each list is in order of position: dumps win over hex, hex over base64, merged in one pass.
  let taken: Region[] = [];
  for (const list of [dumpRegions(s, budget), hexRegions(s, budget), base64Regions(s, budget)]) {
    const merged: Region[] = [];
    let i = 0;
    for (const r of list) {
      while (i < taken.length && taken[i].end <= r.start) merged.push(taken[i++]);
      if (i < taken.length && taken[i].start < r.end) continue; // overlaps one taken
      if (merged.length && merged[merged.length - 1].end > r.start) continue;
      if (!skip(r.start, r.end)) merged.push(r);
    }
    while (i < taken.length) merged.push(taken[i++]);
    taken = merged;
  }
  if (taken.length === 0) return [];
  // A decoded table that starts mid-line has its column name line read only at a line start, as
  // it is once decoded. In a second view: in the first, a key word before the run stays beside it
  // (passport no <base64 of "M…, issued\nvalid, until">), which a break would cut.
  const leads = taken.map((r) => (r.start > 0 && s[r.start - 1] !== '\n' && tableStart(r.text) ? 1 : 0));
  const plain = viewOf(s, taken, () => 0);
  return leads.includes(1) ? [plain, viewOf(s, taken, (i) => leads[i])] : [plain];
}

/** The view of s with the runs taken decoded in place, leadOf(i) line breaks (0 or 1) before run i. */
function viewOf(s: string, taken: Region[], leadOf: (i: number) => number): DecodedView {
  const records = taken.reduce((n, r) => n + r.pieces.length, 0);
  const v: DecodedView = {
    text: '',
    changes: records,
    dStart: new Int32Array(records),
    dEnd: new Int32Array(records),
    oStart: new Int32Array(records),
    oEnd: new Int32Array(records),
    step: new Int32Array(records),
  };
  const chunks: string[] = [];
  let copied = 0;
  let d = 0;
  let k = 0;
  for (const [ri, r] of taken.entries()) {
    // The break stands for the run's first unit, with its first character, so spans are unchanged.
    const lead = leadOf(ri);
    chunks.push(s.slice(copied, r.start), lead ? `\n${r.text}` : r.text);
    d += r.start - copied;
    for (const [i, [n, o1, o2]] of r.pieces.entries()) {
      const len = i === 0 ? n + lead : n;
      v.dStart[k] = d;
      v.dEnd[k] = d + len;
      v.oStart[k] = o1;
      v.oEnd[k] = o2;
      d += len;
      k++;
    }
    copied = r.end;
  }
  chunks.push(s.slice(copied));
  v.text = chunks.join('');
  return v;
}
