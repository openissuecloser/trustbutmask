// PDF metadata cleanup for src/binmeta.ts: overwritten in place, never rewritten, so every byte
// offset (and with it every xref table) stays valid. What goes:
// - the document information dictionaries (/Info of every trailer: author, title, creator,
//   producer, dates, custom keys): their string values become blanks;
// - XMP metadata streams (/Type /Metadata): blanks, or for a FlateDecode stream a zlib stream of
//   the same length that inflates to blanks;
// - objects an incremental update replaced or deleted (an earlier revision's text, an old author):
//   the ones an older xref section lists at an offset the newest no longer uses become `null`.
// What the document itself uses (reached from the catalog) is never overwritten, even when
// metadata points at it. What it cannot overwrite in place it reports, and the file goes as it is
// or is blocked (binaryCleanFail): an encrypted file, metadata or old objects inside a compressed
// object stream, and anything a reader could take differently from this parser (an object listed
// twice, an object no xref leads to, an older version a reader would fall back to).
// Page content, attachments, annotations and form values are content: not looked at.

import { inflateSync } from 'node:zlib';
import type { Category } from './binmeta.ts';

export type PdfUnclean = 'encrypted' | 'packed' | 'unsupported' | 'malformed';

export class PdfError extends Error {
  readonly reason: PdfUnclean;
  constructor(reason: PdfUnclean) {
    super(reason);
    this.reason = reason;
  }
}

/** The work budget ran out: never skipped like one malformed object, it ends the whole file. */
class Exhausted extends PdfError {
  constructor() {
    super('malformed');
  }
}

const bad = (): never => {
  throw new PdfError('malformed');
};

const MAX_SECTIONS = 1000;
// xref entries in all sections together: more than any real file has, and few enough that the maps
// holding them stay small (a 16KB xref stream can list 16 million objects)
const MAX_ENTRIES = 1_000_000;
const MAX_INFLATE = 16 * 1024 * 1024; // a compression bomb in a 64MB body must not exhaust memory

// --- lexer ------------------------------------------------------------------------------------

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
// Between the tokens of an object header: whitespace and comments, as readers' lexers skip them (a
// comment runs to its end of line, so the pattern cannot backtrack into it).
const GAP = '(?:[\\0\\t\\n\\f\\r ]|%[^\\r\\n]*[\\r\\n])+';
const HEAD = new RegExp(`^(\\d+)${GAP}(\\d+)${GAP}obj`);

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isAlnum = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);

/**
 * Where `(?<![0-9])\d+ GAP \d+ GAP obj(?![A-Za-z0-9])` matches in b, as matchAll would find them
 * (left to right, not overlapping), anywhere: in streams and comments too.
 *
 * Not the regex itself: from every start it ran GAP's comment branch to the end of the line, so a
 * long line of `1 %` took time squared in its length (240KB, 8 seconds). The match from a start is
 * unique (a comment ends at its first line break, and what follows a gap is a digit or `o`, never
 * gap), so one pass from the end can carry, for the first position after a gap, whether a digit
 * run starts there and is followed by GAP obj.
 */
export function objectHeaders(b: Buffer): number[] {
  const n = b.length;
  const objAt = (p: number) => b[p] === 0x6f && b[p + 1] === 0x62 && b[p + 2] === 0x6a && !(p + 3 < n && isAlnum(b[p + 3]));
  // For position i+1: the first position at or after it that is not gap, and if a digit run
  // starts there and a gap and `obj` follow it, where that `obj` ends (else -1).
  let at = n;
  let tail = -1;
  // The same for the position after the nearest line break to the right (-1 at: none yet).
  let nlAt = -1;
  let nlTail = -1;
  // For the digit run being read: where it ends, the first non-gap after it, and its tail.
  let runEnd = -1;
  let runNext = -1;
  let runNextTail = -1;
  let runTail = -1;
  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const c = b[i];
    if (WS.has(c)) {
      if (c === 0x0a || c === 0x0d) {
        nlAt = at;
        nlTail = tail;
      }
    } else if (c === 0x25) {
      // A comment runs to the line break and the gap goes on after it; with none, it is not gap.
      if (nlAt >= 0) {
        at = nlAt;
        tail = nlTail;
      } else {
        at = i;
        tail = -1;
      }
    } else if (isDigit(c)) {
      if (i + 1 >= n || !isDigit(b[i + 1])) {
        runEnd = i + 1;
        runNext = at;
        runNextTail = tail;
        runTail = runNext > runEnd && objAt(runNext) ? runNext + 3 : -1;
      }
      at = i;
      tail = runTail;
      if ((i === 0 || !isDigit(b[i - 1])) && runNext > runEnd && runNextTail >= 0) {
        starts.push(i);
        ends.push(runNextTail);
      }
    } else {
      at = i;
      tail = -1;
    }
  }
  const out: number[] = [];
  for (let k = starts.length - 1, last = 0; k >= 0; k--) {
    if (starts[k] < last) continue;
    out.push(starts[k]);
    last = ends[k];
  }
  return out;
}

const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

/**
 * A dictionary: `pairs` holds every entry, for overwriting; `entries` the last value of each key,
 * as readers take it, made only when asked for (most dictionaries are only walked).
 */
class Dict {
  readonly t = 'dict' as const;
  readonly start: number;
  readonly end: number;
  readonly pairs: [string, Value][];
  #entries?: Map<string, Value>;
  constructor(start: number, end: number, pairs: [string, Value][]) {
    this.start = start;
    this.end = end;
    this.pairs = pairs;
  }
  get entries(): Map<string, Value> {
    return (this.#entries ??= new Map(this.pairs));
  }
}

type Value =
  | Dict
  | { t: 'array'; start: number; end: number; items: Value[] }
  | { t: 'string'; start: number; end: number } // span includes the ( ) or < > delimiters
  | { t: 'name'; start: number; end: number; name: string }
  | { t: 'num'; start: number; end: number; num: number }
  | { t: 'ref'; start: number; end: number; n: number; g: number }
  | { t: 'kw'; start: number; end: number; kw: string };

// Values one lexer holds: the file's objects are read once and kept, so a crafted array of
// millions of tokens must not hold gigabytes. An object stream's lexer counts per object (they are
// not kept).
const MAX_VALUES = 2_000_000;
// Values made in all, kept or not (object streams' members are read and let go): bounds the time.
const MAX_MADE = 5_000_000;
// What reading decompressed object streams may add to the budget, in all.
const MAX_GRANT = 64 * 1024 * 1024;

class Lexer {
  readonly b: Buffer;
  // Bytes looked at, against a budget a few times the file: crafted files (strings nesting every
  // other object, the same object reached a thousand ways) must not stall the proxy. Over it: malformed.
  // A lexer over a decompressed object stream shares its parent's budget (`#root`).
  #work = 0;
  #budget: number;
  #granted = 0;
  #values = 0;
  #total = 0;
  readonly #root: Lexer;
  readonly #objects = new Map<number, ReturnType<Lexer['object']>>();
  constructor(b: Buffer, parent?: Lexer) {
    this.b = b;
    this.#root = parent ? parent.#root : this;
    this.#budget = 8 * b.length + 1_000_000;
  }

  spend(n: number): void {
    const r = this.#root;
    r.#work += n;
    if (r.#work > r.#budget) throw new Exhausted();
  }

  /** Budget for reading n decompressed bytes (an object stream), bounded in all. */
  grant(n: number): void {
    const r = this.#root;
    const g = Math.min(2 * n, MAX_GRANT - r.#granted);
    r.#granted += g;
    r.#budget += g;
  }

  /** How far a scan from p may go before the budget runs out. */
  limit(p: number): number {
    const r = this.#root;
    return Math.min(this.b.length, p + Math.max(0, r.#budget - r.#work) + 1);
  }

  #made(): void {
    if (++this.#values > MAX_VALUES || ++this.#root.#total > MAX_MADE) throw new Exhausted();
  }

  /** The values read so far are let go: count afresh. */
  release(): void {
    this.#values = 0;
  }

  /** Past whitespace and comments. */
  ws(p: number): number {
    const b = this.b;
    const from = p;
    for (;;) {
      while (p < b.length && WS.has(b[p])) p++;
      if (p < b.length && b[p] === 0x25) {
        while (p < b.length && b[p] !== 0x0a && b[p] !== 0x0d) p++;
        continue;
      }
      this.spend(p - from);
      return p;
    }
  }

  /** Past whitespace only: where a comment is data (the end of a stream). */
  blanks(p: number): number {
    const b = this.b;
    const from = p;
    while (p < b.length && WS.has(b[p])) p++;
    this.spend(p - from);
    return p;
  }

  /** A regular token (number, keyword) from p: up to whitespace or a delimiter. */
  word(p: number): number {
    const b = this.b;
    while (p < b.length && !WS.has(b[p]) && !DELIM.has(b[p])) p++;
    return p;
  }

  value(p: number, depth = 0): Value {
    const b = this.b;
    if (depth > 100) bad();
    this.#made();
    p = this.ws(p);
    if (p >= b.length) bad();
    const c = b[p];
    if (c === 0x3c && b[p + 1] === 0x3c) {
      const pairs: [string, Value][] = [];
      let q = p + 2;
      for (;;) {
        q = this.ws(q);
        if (q >= b.length) bad();
        if (b[q] === 0x3e && b[q + 1] === 0x3e) return new Dict(p, q + 2, pairs);
        const k = this.value(q, depth + 1);
        if (k.t !== 'name') bad();
        const v = this.value(k.end, depth + 1);
        pairs.push([(k as { name: string }).name, v]);
        q = v.end;
      }
    }
    // A string that does not close is paid for as far as it was scanned: the next object that
    // starts one must not scan to the end of the file for free.
    if (c === 0x3c) {
      const lim = this.limit(p);
      const e = b.subarray(0, lim).indexOf(0x3e, p);
      if (e < 0) {
        this.spend(lim - p + 1);
        bad();
      }
      this.spend(e + 1 - p);
      return { t: 'string', start: p, end: e + 1 };
    }
    if (c === 0x28) {
      let level = 0;
      const lim = this.limit(p);
      for (let q = p; q < lim; q++) {
        if (b[q] === 0x5c) q++;
        else if (b[q] === 0x28) level++;
        else if (b[q] === 0x29 && --level === 0) {
          this.spend(q + 1 - p);
          return { t: 'string', start: p, end: q + 1 };
        }
      }
      this.spend(lim - p + 1);
      bad();
    }
    if (c === 0x5b) {
      const items: Value[] = [];
      let q = p + 1;
      for (;;) {
        q = this.ws(q);
        if (q >= b.length) bad();
        if (b[q] === 0x5d) return { t: 'array', start: p, end: q + 1, items };
        const v = this.value(q, depth + 1);
        items.push(v);
        q = v.end;
      }
    }
    if (c === 0x2f) {
      const e = this.word(p + 1);
      this.spend(e - p);
      // #xx escapes: /Metad#61ta is /Metadata
      const name = b.toString('latin1', p + 1, e).replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      return { t: 'name', start: p, end: e, name };
    }
    const e = this.word(p);
    if (e === p) bad();
    this.spend(e - p + 1);
    const w = b.toString('latin1', p, e);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // n g R
      if (/^\d+$/.test(w)) {
        const p2 = this.ws(e);
        const e2 = this.word(p2);
        const w2 = b.toString('latin1', p2, e2);
        if (/^\d+$/.test(w2)) {
          const p3 = this.ws(e2);
          if (b[p3] === 0x52 && (p3 + 1 >= b.length || WS.has(b[p3 + 1]) || DELIM.has(b[p3 + 1]))) return { t: 'ref', start: p, end: p3 + 1, n: Number(w), g: Number(w2) };
        }
      }
      return { t: 'num', start: p, end: e, num: Number(w) };
    }
    return { t: 'kw', start: p, end: e, kw: w };
  }

  /** `n g obj <value>` at p, with the stream data span when the value is a stream dictionary. */
  object(p: number, n?: number): { n: number; g: number; at: number; body: number; value: Value; stream?: { start: number; dict: Value & { t: 'dict' } } } {
    const at = this.ws(p);
    const known = this.#objects.get(at);
    if (known) {
      if (n !== undefined && known.n !== n) bad();
      return known;
    }
    const o = this.#parseObject(at, n);
    this.#objects.set(at, o);
    return o;
  }

  #parseObject(at: number, n?: number): ReturnType<Lexer['object']> {
    const b = this.b;
    const head = HEAD.exec(b.toString('latin1', at, at + 256));
    if (!head || (n !== undefined && Number(head[1]) !== n)) bad();
    const body = at + head![0].length;
    let value = this.value(body);
    // an empty object ("n g obj endobj") reads as null
    if (value.t === 'kw' && value.kw === 'endobj') value = { t: 'kw', start: value.start, end: value.start, kw: 'null' };
    const after = this.ws(value.end);
    if (value.t === 'dict' && b.toString('latin1', after, after + 6) === 'stream') {
      let s = after + 6;
      while (b[s] === 0x20 || b[s] === 0x09) s++; // readers allow blanks before the end of line
      if (b[s] === 0x0d) s++;
      if (b[s] !== 0x0a && b[s - 1] !== 0x0d) bad();
      if (b[s] === 0x0a) s++;
      return { n: Number(head![1]), g: Number(head![2]), at, body, value, stream: { start: s, dict: value } };
    }
    return { n: Number(head![1]), g: Number(head![2]), at, body, value };
  }
}

// --- xref -------------------------------------------------------------------------------------

type XrefEntry = { type: 'f' } | { type: 'n'; offset: number; g: number } | { type: 'c'; stream: number; index: number };
interface Section {
  entries: Map<number, XrefEntry>;
  trailer: Map<string, Value>;
}

/**
 * PNG predictors (xref streams use them, 8 bits per component, one color): the first `upTo` bytes
 * of the decoded data (all by default). A row depends only on the rows above it, so the bytes
 * returned are those decoding everything would give; every row's filter byte is still checked.
 * Decoded in place in the output: a buffer per row made a stream of 1-column rows (8M of them in
 * 16MB) take half a second.
 */
export function unpredict(lx: { spend(n: number): void }, data: Buffer, columns: number, upTo = Infinity): Buffer {
  if (columns === 0) return Buffer.alloc(0); // no bytes to decode, filter bytes not looked at (as before)
  const row = columns + 1;
  if (data.length % row) bad();
  const all = data.length / row;
  lx.spend(data.length >> 4); // the filter byte scan, about what inflating the data costs
  for (let r = 0; r < all; r++) if (data[r * row] > 4) bad();
  const rows = Math.min(all, Math.ceil(upTo / columns));
  lx.spend((rows * columns) >> 2); // a few times what inflating the same bytes is charged
  const out = Buffer.alloc(rows * columns);
  for (let r = 0, o = 0; r < rows; r++, o += columns) {
    const f = data[r * row];
    const s = r * row + 1;
    for (let i = 0; i < columns; i++) {
      const a = i > 0 ? out[o + i - 1] : 0;
      const up = r > 0 ? out[o - columns + i] : 0;
      const c = i > 0 && r > 0 ? out[o - columns + i - 1] : 0;
      let v = data[s + i];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) {
        const pa = Math.abs(up - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + up - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      out[o + i] = v & 0xff;
    }
  }
  return out;
}

/**
 * How many bytes of an xref stream's data its entries read (/W, /Index or /Size), or Infinity
 * when the dictionary is not plain enough to tell (section() then rejects it or reads it whole).
 */
function xrefBytes(d: Map<string, Value>): number {
  const w = d.get('W');
  if (w?.t !== 'array' || w.items.length !== 3) return Infinity;
  const widths = w.items.map(num);
  if (widths.includes(undefined)) return Infinity;
  const index = d.get('Index');
  const ranges = index?.t === 'array' ? index.items.map(num) : [0, num(d.get('Size'))];
  let rows = 0;
  for (let k = 1; k < ranges.length; k += 2) {
    const count = ranges[k];
    if (count === undefined) return Infinity;
    rows += count;
  }
  const bytes = rows * (widths[0]! + widths[1]! + widths[2]!);
  return Number.isNaN(bytes) ? Infinity : bytes; // counts summing past Infinity with /W[0 0 0]
}

const TRAILER_KEYS = new Set(['Root', 'Info', 'Prev', 'XRefStm', 'Encrypt', 'Size']);

/** A trailer's keys that say where things are, each once: readers differ on which of two they take. */
function trailerOf(t: Value): Map<string, Value> {
  if (t.t !== 'dict') bad();
  const d = t as Dict;
  const keys = d.pairs.map(([k]) => k).filter((k) => TRAILER_KEYS.has(k));
  if (new Set(keys).size !== keys.length) bad();
  return d.entries;
}

const num = (v: Value | undefined): number | undefined => (v?.t === 'num' && Number.isInteger(v.num) && v.num >= 0 ? v.num : undefined);
const nameOf = (v: Value | undefined): string | undefined => (v?.t === 'name' ? v.name : undefined);

class Pdf {
  readonly b: Buffer;
  readonly lx: Lexer;
  readonly sections: Section[] = []; // newest first
  readonly latest = new Map<number, XrefEntry>();
  readonly xrefAt = new Set<number>(); // where the xref streams are: objects, never old ones nor metadata
  #entries = 0;

  constructor(b: Buffer) {
    this.b = b;
    this.lx = new Lexer(b);
    const tail = b.toString('latin1', Math.max(0, b.length - 1024));
    const m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail) ?? /startxref\s+(\d+)(?![\s\S]*startxref)/.exec(tail);
    if (!m) bad();
    const seen = new Set<number>();
    const queue = [Number(m![1])];
    while (queue.length) {
      const at = queue.shift()!;
      if (seen.has(at) || at >= b.length) bad();
      seen.add(at);
      if (seen.size > MAX_SECTIONS) bad();
      const s = this.section(at);
      this.sections.push(s);
      // A hybrid file's /XRefStm belongs to the same revision, ahead of its /Prev.
      const stm = num(s.trailer.get('XRefStm'));
      if (stm !== undefined && !seen.has(stm)) {
        if (b.toString('latin1', stm, stm + 4) === 'xref') bad();
        const x = this.section(stm);
        seen.add(stm);
        // the table lists objects stored in object streams as free; the stream section says where they are
        for (const [k, v] of x.entries) if (!s.entries.has(k) || s.entries.get(k)!.type === 'f') s.entries.set(k, v);
      }
      const prev = num(s.trailer.get('Prev'));
      if (prev !== undefined) queue.push(prev);
    }
    for (const s of this.sections) for (const [k, v] of s.entries) if (!this.latest.has(k)) this.latest.set(k, v);
  }

  section(at: number): Section {
    const b = this.b;
    if (b.toString('latin1', at, at + 4) === 'xref') return this.table(at + 4);
    // an xref stream
    const o = this.lx.object(at);
    this.xrefAt.add(o.at);
    if (!o.stream || nameOf(o.stream.dict.entries.get('Type')) !== 'XRef') bad();
    const d = trailerOf(o.stream!.dict);
    const data = this.streamData(o.stream!.start, d, xrefBytes(d));
    const w = d.get('W');
    if (w?.t !== 'array' || w.items.length !== 3) bad();
    const widths = (w as { items: Value[] }).items.map((v) => num(v) ?? bad());
    const size = num(d.get('Size')) ?? bad();
    const index = d.get('Index');
    const ranges: number[] = index?.t === 'array' ? index.items.map((v) => num(v) ?? bad()) : [0, size];
    const rowLen = widths[0] + widths[1] + widths[2];
    if (rowLen === 0 || widths.some((x) => x > 8)) bad();
    const entries = new Map<number, XrefEntry>();
    let r = 0;
    const field = (off: number, len: number) => {
      let v = 0;
      for (let i = 0; i < len; i++) v = v * 256 + data[off + i];
      return v;
    };
    for (let k = 0; k + 1 < ranges.length; k += 2) {
      for (let i = 0; i < ranges[k + 1]; i++, r++) {
        const off = r * rowLen;
        if (off + rowLen > data.length) bad();
        const type = widths[0] === 0 ? 1 : field(off, widths[0]);
        const f2 = field(off + widths[0], widths[1]);
        const f3 = field(off + widths[0] + widths[1], widths[2]);
        const n = ranges[k] + i;
        this.entry(entries, n);
        if (type === 0) entries.set(n, { type: 'f' });
        else if (type === 1) entries.set(n, { type: 'n', offset: f2, g: f3 });
        else if (type === 2) entries.set(n, { type: 'c', stream: f2, index: f3 });
      }
    }
    return { entries, trailer: d };
  }

  table(p: number): Section {
    const b = this.b;
    const entries = new Map<number, XrefEntry>();
    for (;;) {
      p = this.lx.ws(p);
      if (b.toString('latin1', p, p + 7) === 'trailer') break;
      const head = /^(\d+)[ \t]+(\d+)/.exec(b.toString('latin1', p, p + 40));
      if (!head) bad();
      const first = Number(head![1]);
      const count = Number(head![2]);
      p += head![0].length;
      for (let i = 0; i < count; i++) {
        p = this.lx.ws(p);
        const e = /^(\d{10}) (\d{5}) ([nf])/.exec(b.toString('latin1', p, p + 18));
        if (!e) bad();
        p += 18;
        this.entry(entries, first + i);
        entries.set(first + i, e![3] === 'f' ? { type: 'f' } : { type: 'n', offset: Number(e![1]), g: Number(e![2]) });
      }
    }
    return { entries, trailer: trailerOf(this.lx.value(p + 7)) };
  }

  /**
   * Before adding n to a section: bounded in number, and listed once (readers differ on which of
   * two they take, so overwriting one could leave the other in use).
   */
  entry(entries: Map<number, XrefEntry>, n: number): void {
    if (entries.has(n) || ++this.#entries > MAX_ENTRIES) bad();
    this.lx.spend(16);
  }

  /** Where a live object starts, or why it cannot be overwritten in place. */
  locate(n: number): number | undefined {
    const e = this.latest.get(n);
    if (!e || e.type === 'f') return undefined;
    if (e.type === 'c') throw new PdfError('packed');
    return e.offset;
  }

  /** An integer, direct or through a reference (a stream /Length). */
  int(v: Value | undefined): number {
    if (v?.t === 'ref') {
      const at = this.locate(v.n);
      if (at === undefined) bad();
      return num(this.lx.object(at!, v.n).value) ?? bad();
    }
    return num(v) ?? bad();
  }

  /** The stream's raw span: [start, start + /Length), checked against `endstream`. */
  streamSpan(start: number, d: Map<string, Value>): number {
    const len = this.int(d.get('Length'));
    const end = start + len;
    const at = end > this.b.length ? -1 : this.lx.blanks(end); // a "%" there is stream data a reader could take
    if (at < 0 || this.b.toString('latin1', at, at + 9) !== 'endstream') bad();
    return end;
  }

  /** A stream's decoded data; `upTo`: only its first bytes are read (see unpredict). */
  streamData(start: number, d: Map<string, Value>, upTo = Infinity): Buffer {
    const end = this.streamSpan(start, d);
    let data = this.b.subarray(start, end);
    const f = d.get('Filter');
    const filter = f?.t === 'array' ? (f.items.length === 1 ? nameOf(f.items[0]) : bad()) : nameOf(f);
    if (filter === 'FlateDecode') {
      try {
        data = inflateSync(data, { maxOutputLength: MAX_INFLATE });
      } catch {
        bad();
      }
      this.lx.spend(data.length >> 4); // inflating is many times cheaper per byte than reading tokens
    } else if (filter !== undefined) bad();
    const p0 = d.get('DecodeParms');
    const parms = p0?.t === 'array' ? (p0.items.length === 1 ? p0.items[0] : bad()) : p0;
    if (parms?.t === 'dict') {
      const pred = num(parms.entries.get('Predictor')) ?? 1;
      if ((num(parms.entries.get('Colors')) ?? 1) !== 1 || (num(parms.entries.get('BitsPerComponent')) ?? 8) !== 8) bad();
      if (pred >= 10) data = unpredict(this.lx, data, num(parms.entries.get('Columns')) ?? 1, upTo);
      else if (pred !== 1) bad();
    } else if (parms !== undefined && !(parms.t === 'kw' && parms.kw === 'null')) bad();
    return data;
  }
}

// --- overwriting ------------------------------------------------------------------------------

/** zlib stream of exactly `len` bytes inflating to blanks: stored blocks, so the size is exact. */
export function blankZlib(len: number): Buffer | undefined {
  for (let n = 1; n <= Math.ceil(len / 65535) + 1; n++) {
    const payload = len - 6 - 5 * n;
    if (payload < 0) return undefined;
    if (payload > n * 65535) continue; // fewer blocks cannot hold it; trailing blocks may be empty
    const out = Buffer.alloc(len);
    out[0] = 0x78;
    out[1] = 0x01;
    let p = 2;
    let left = payload;
    for (let k = 0; k < n; k++) {
      const size = Math.min(left, 65535);
      out[p] = k === n - 1 ? 1 : 0;
      out.writeUInt16LE(size, p + 1);
      out.writeUInt16LE(~size & 0xffff, p + 3);
      out.fill(0x20, p + 5, p + 5 + size);
      p += 5 + size;
      left -= size;
    }
    // adler-32 of `payload` blanks
    let a = 1;
    let b = 0;
    for (let i = 0; i < payload; i++) {
      a = (a + 0x20) % 65521;
      b = (b + a) % 65521;
    }
    out.writeUInt32BE(((b << 16) | a) >>> 0, p);
    return out;
  }
  return undefined;
}

// Resource name maps (and a Type 3 font's glyph procedures): their keys are names the content
// uses, so a resource called PieceInfo or Metadata is the document's.
// Other name-keyed maps: named destinations, structure class and role maps, colorants,
// appearance states (/N /R /D of an /AP).
const RESOURCE_MAPS = new Set(['XObject', 'Font', 'Pattern', 'Shading', 'ExtGState', 'ColorSpace', 'Properties', 'CharProcs', 'Dests', 'ClassMap', 'RoleMap', 'Colorants', 'N', 'R', 'D']);
const XMP_MARKS = ['<?xpacket', '<x:xmpmeta', '<rdf:RDF'].map((m) => Buffer.from(m, 'latin1'));
/**
 * Whether the bytes hold an XMP mark anywhere, as written or as UTF-16/32 (NULs dropped). Byte
 * searches, not a regex over a string: a stream may inflate to MAX_INFLATE, and several may.
 */
function holdsXmp(data: Buffer): boolean {
  const marked = (d: Buffer) => XMP_MARKS.some((m) => d.includes(m));
  if (marked(data)) return true;
  if (!data.includes(0)) return false;
  const text = Buffer.allocUnsafe(data.length);
  let n = 0;
  for (let i = 0; i < data.length; i++) if (data[i] !== 0) text[n++] = data[i];
  return marked(text.subarray(0, n));
}
/**
 * How many blanks the bytes start with; all of them: what cleaning a stream leaves. A loop, not
 * `every` (a call per byte): a stream of blanks may be MAX_INFLATE long.
 */
function blankRun(data: Buffer): number {
  let i = 0;
  while (i < data.length && data[i] === 0x20) i++;
  return i;
}

const INFO_CATEGORY: Record<string, Category> = {
  Author: 'author',
  Creator: 'software',
  Producer: 'software',
  CreationDate: 'time',
  ModDate: 'time',
  Title: 'text',
  Subject: 'text',
  Keywords: 'text',
};

type Obj = ReturnType<Lexer['object']>;

export function cleanPdf(b: Buffer, cats: Set<Category>): Buffer {
  const pdf = new Pdf(b);
  if (pdf.sections.some((s) => s.trailer.has('Encrypt'))) throw new PdfError('encrypted');
  let copy: Buffer | undefined; // made on the first change: most files need none
  const out = () => (copy ??= Buffer.from(b));
  const lx = pdf.lx;
  const begin = (offset: number) => lx.ws(offset); // xref offsets may point at whitespace before the object

  /** First entry for n in sections[i..] (the version that revision saw). */
  const entryFrom = (i: number, n: number): XrefEntry | undefined => {
    for (let k = i; k < pdf.sections.length; k++) {
      const e = pdf.sections[k].entries.get(n);
      if (e) return e;
    }
    return undefined;
  };

  // The newest revision's objects. Some writers list objects that are not there as in use (offset
  // 0, the middle of another object); readers skip them, so does this.
  const live = new Map<number, Obj>();
  const missing = new Set<number>();
  for (const [n, e] of pdf.latest) {
    if (e.type !== 'n') continue;
    try {
      if (e.offset === 0) bad();
      live.set(n, lx.object(e.offset, n));
    } catch (err) {
      if (err instanceof Exhausted || (err instanceof PdfError && err.reason !== 'malformed')) throw err;
      missing.add(n);
    }
  }
  const liveAt = new Set<number>(pdf.xrefAt);
  for (const o of live.values()) liveAt.add(o.at);

  // Objects of older revisions the newest no longer uses (the xref streams themselves are not).
  const old = new Map<number, number>(); // start → object number
  pdf.sections.forEach((s, i) => {
    if (i === 0) return;
    for (const [n, e] of s.entries) {
      if (e.type === 'n' && e.offset > 0) {
        const at = begin(e.offset);
        if (liveAt.has(at)) continue;
        // nothing where the newest xref points: a reader falls back to this version, so it is not history
        if (missing.has(n)) bad();
        old.set(at, n);
      }
      if (e.type !== 'c') continue;
      const now = pdf.latest.get(n);
      if (now?.type === 'c' && now.stream === e.stream) continue; // the same copy
      // An old version inside an object stream that is still in use cannot be overwritten in place.
      const then = entryFrom(i, e.stream);
      const holder = pdf.latest.get(e.stream);
      if (holder?.type === 'c') throw new PdfError('packed');
      if (holder?.type === 'n' && then?.type === 'n' && begin(then.offset) === begin(holder.offset)) throw new PdfError('packed');
    }
  });

  /**
   * Listed in use but not parsed, where the xref points somewhere: a reader may still read it (a
   * header it takes and this does not, an object in a stream the xref does not name). Only an
   * entry at offset 0 or past the end is surely nothing: null to every reader.
   */
  const unknown = (n: number) => {
    const e = pdf.latest.get(n);
    return missing.has(n) && e?.type === 'n' && e.offset > 0 && e.offset < b.length;
  };

  // What a dictionary refers to, sorted for the walk below. /PieceInfo (an editing app's private
  // data, a dictionary) and /Metadata are not the document; under a resource name map (/XObject,
  // /Font, ...) a key is a resource name, so one called PieceInfo or Metadata is the document.
  interface Edges {
    refs: number[]; // what the document uses through this object
    meta: number[]; // /Metadata targets
    pieces: Value[]; // /PieceInfo values (of a live object: overwritten on its own bytes only)
  }
  const isStreamRef = (x: Value) => x.t === 'ref' && live.get(x.n)?.stream !== undefined;
  const scan = (v: Value, e: Edges, key?: string, depth = 0) => {
    if (depth > 100) bad();
    if (v.t === 'ref') e.refs.push(v.n);
    else if (v.t === 'array') for (const x of v.items) scan(x, e, undefined, depth + 1);
    else if (v.t === 'dict') {
      const names = key !== undefined && RESOURCE_MAPS.has(key);
      for (const [k, x] of v.pairs) {
        if (!names && k === 'PieceInfo' && !isStreamRef(x)) e.pieces.push(x);
        else if (!names && k === 'Metadata' && x.t === 'ref') e.meta.push(x.n);
        else scan(x, e, k, depth + 1);
      }
    }
  };
  const edges = new Map<number, Edges>(); // only objects that refer to something: most do not
  const keep = (n: number, e: Edges) => {
    if (e.refs.length || e.meta.length || e.pieces.length) edges.set(n, e);
  };
  for (const [n, o] of live) {
    const e: Edges = { refs: [], meta: [], pieces: [] };
    scan(o.value, e);
    keep(n, e);
  }

  // Objects stored in object streams: read for what they refer to (never overwritten, not kept).
  // The header lists each object once, at increasing offsets, and the xref's index there names the
  // same object.
  const streams = new Map<number, number[]>();
  for (const [n, e] of pdf.latest) {
    if (e.type !== 'c') continue;
    const members = streams.get(e.stream);
    if (members) members.push(n);
    else streams.set(e.stream, [n]);
  }
  for (const [sn, members] of streams) {
    const holder = live.get(sn);
    if (!holder?.stream || nameOf(holder.stream.dict.entries.get('Type')) !== 'ObjStm') bad();
    const d = holder!.stream!.dict.entries;
    lx.spend(1000);
    const data = pdf.streamData(holder!.stream!.start, d);
    lx.grant(data.length);
    const sub = new Lexer(data, lx);
    const count = num(d.get('N')) ?? bad();
    const first = num(d.get('First')) ?? bad();
    if (count > MAX_ENTRIES) bad();
    const nums: number[] = [];
    const offs: number[] = [];
    const listed = new Set<number>();
    for (let k = 0, q = 0; k < count; k++) {
      const objNum = sub.value(q);
      const off = sub.value(objNum.end);
      if (objNum.t !== 'num' || off.t !== 'num') bad();
      const n = (objNum as { num: number }).num;
      const o = (off as { num: number }).num;
      if (listed.has(n) || (k > 0 && o <= offs[k - 1])) bad();
      listed.add(n);
      nums.push(n);
      offs.push(o);
      q = off.end;
      sub.release();
    }
    for (const n of members) {
      const i = (pdf.latest.get(n) as { index: number }).index;
      if (nums[i] !== n) bad();
      const e: Edges = { refs: [], meta: [], pieces: [] };
      scan(sub.value(first + offs[i]), e);
      sub.release();
      if (e.pieces.length) throw new PdfError('packed'); // its dates and names are compressed: not overwritable in place
      keep(n, e);
    }
  }

  const metaRefs = new Set<number>();
  const pieces: [number, Value][] = []; // [holder, value]
  for (const [n, e] of edges) {
    for (const m of e.meta) metaRefs.add(m);
    for (const v of e.pieces) pieces.push([n, v]);
  }
  for (const n of metaRefs) if (unknown(n)) bad(); // a reader may find the stream this one could not
  // A metadata stream: typed as one, or untyped under a /Metadata entry and holding XMP (an untyped
  // pattern or glyph that a resource map calls Metadata is not).
  const metaKnown = new Map<number, boolean>();
  const isMeta = (o: Obj): boolean => {
    if (!o.stream) return false;
    const known = metaKnown.get(o.n);
    if (known !== undefined) return known;
    const type = nameOf(o.stream.dict.entries.get('Type'));
    const sub = nameOf(o.stream.dict.entries.get('Subtype'));
    let r = type === 'Metadata' || sub === 'XML';
    if (!r && metaRefs.has(o.n) && type === undefined && sub === undefined) {
      const data = pdf.streamData(o.stream.start, o.stream.dict.entries); // a filter it cannot read: unclean
      // Read whole here (the marks may be anywhere), so charged in full: at what inflating costs
      // (streamData), streams that each inflate to MAX_INFLATE under /Metadata entries stalled the
      // proxy for a minute within the budget.
      lx.spend(data.length);
      r = holdsXmp(data) || blankRun(data) === data.length;
    }
    metaKnown.set(o.n, r);
    return r;
  };

  // What the document itself uses: everything reached from the catalog, and the object streams
  // holding it. Metadata that points into it (an /Info value, a /PieceInfo entry shared with a
  // page) is left alone there: overwriting it would change the document. A metadata stream the
  // document also uses some other way: unclean.
  const doc = new Set<number>();
  let partial = false; // the document reaches an object that did not parse: what it holds is unknown
  const root = pdf.sections[0].trailer.get('Root');
  if (root?.t !== 'ref') bad();
  const stack = [(root as { n: number }).n];
  const metaEdges: number[] = [];
  const reach = () => {
    while (stack.length) {
      const n = stack.pop()!;
      if (doc.has(n)) continue;
      doc.add(n);
      if (unknown(n)) partial = true;
      const e = pdf.latest.get(n);
      if (e?.type === 'c') stack.push(e.stream);
      const ed = edges.get(n);
      if (ed) {
        for (const r of ed.refs) stack.push(r); // not spread: an object can refer to 100k others
        for (const r of ed.meta) metaEdges.push(r);
      }
    }
  };
  reach();
  // a /Metadata entry naming something that is no metadata stream is the document's
  for (let k = 0; k < metaEdges.length; k++) {
    const o = live.get(metaEdges[k]);
    if (!o || !isMeta(o)) {
      stack.push(metaEdges[k]);
      reach();
    }
  }
  for (const o of live.values()) if (isMeta(o) && doc.has(o.n)) bad();

  // Where each live object lies. One that overlaps another (an object inside an image's data) is
  // never overwritten: the bytes are the other one's too.
  const liveSpans: [number, number][] = []; // as far as a reader could take a stream with a wrong /Length
  const coverSpans: [number, number][] = []; // what is surely the object's
  for (const o of live.values()) {
    let end = o.value.end;
    let reach = end;
    if (o.stream) {
      try {
        end = reach = pdf.streamSpan(o.stream.start, o.stream.dict.entries);
      } catch (err) {
        if (err instanceof Exhausted) throw err;
        const e = b.indexOf('endstream', o.stream.start, 'latin1');
        lx.spend((e < 0 ? b.length : e) - o.stream.start);
        reach = e < 0 ? b.length : e;
      }
    }
    liveSpans.push([o.at, reach]);
    coverSpans.push([o.at, end]);
  }
  liveSpans.sort((x, y) => x[0] - y[0]);
  const liveEnds: number[] = [];
  const tangled = new Set<number>(); // starts of live objects overlapping another
  let maxAt = -1;
  for (const [from, to] of liveSpans) {
    const prev = liveEnds.at(-1) ?? 0;
    if (liveEnds.length && from < prev) {
      tangled.add(from);
      tangled.add(maxAt);
    }
    if (to > prev) maxAt = from;
    liveEnds.push(Math.max(to, prev));
  }
  /** Whether [from, to) overlaps a live object. */
  const overlapsLive = (from: number, to: number) => {
    let lo = 0;
    let hi = liveSpans.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (liveSpans[mid][0] < to) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && liveEnds[lo - 1] > from; // some span starting before `to` ends after `from`
  };
  /** A live object about to be overwritten: on its own bytes only, never an xref stream. */
  const own = (o: Obj) => {
    if (tangled.has(o.at) || pdf.xrefAt.has(o.at)) bad();
    return o;
  };

  const changed = (from: number, to: number, fill = 0x20) => {
    for (let i = from; i < to; i++) if (b[i] !== fill) return true;
    return false;
  };
  const blankString = (v: Value & { t: 'string' }): boolean => {
    if (!changed(v.start + 1, v.end - 1)) return false;
    out().fill(0x20, v.start + 1, v.end - 1);
    return true;
  };
  /** A name value (/Acme#20Corp) becomes /____ of the same length. */
  const blankName = (v: Value): boolean => {
    if (v.t !== 'name' || !changed(v.start + 1, v.end, 0x5f)) return false;
    out().fill(0x5f, v.start + 1, v.end);
    return true;
  };
  /** A stream's data becomes blanks (FlateDecode: a same-length zlib stream of blanks). */
  const blankStream = (o: Obj): [boolean, number] => {
    const d = o.stream!.dict.entries;
    const start = o.stream!.start;
    const end = pdf.streamSpan(start, d);
    if (end === start) return [false, end];
    const f = d.get('Filter');
    const filter = f?.t === 'array' ? (f.items.length === 1 ? nameOf(f.items[0]) : 'other') : nameOf(f);
    let blank: Buffer | undefined;
    if (filter === undefined) {
      if (!changed(start, end)) return [false, end];
      blank = Buffer.alloc(end - start, 0x20);
    } else if (filter === 'FlateDecode' && !d.has('DecodeParms')) {
      let text: Buffer | undefined;
      try {
        text = inflateSync(b.subarray(start, end), { maxOutputLength: MAX_INFLATE });
        lx.spend(text.length >> 4);
      } catch (err) {
        // too big to be blanks already: overwritten all the same; anything else does not inflate
        if (err instanceof Exhausted) throw err;
        if ((err as NodeJS.ErrnoException).code !== 'ERR_BUFFER_TOO_LARGE') bad();
        lx.spend(MAX_INFLATE >> 4);
      }
      if (text) {
        // The blanks read are charged in full (as isMeta's reading): at what inflating costs, streams
        // of MAX_INFLATE blanks and one letter stalled the proxy within the budget.
        const run = blankRun(text);
        lx.spend(run);
        if (run === text.length) return [false, end];
      }
      blank = blankZlib(end - start);
    }
    if (!blank) throw new PdfError('unsupported');
    blank.copy(out(), start);
    return [true, end];
  };
  const covered: [number, number][] = []; // spans whose metadata was dealt with

  // Each referenced object is followed once: its result is kept (a thousand keys pointing at one
  // big array must not walk it a thousand times); set before recursing, so a cycle ends.
  const followed = new Map<number, boolean>();
  /** An object reached from metadata, unless the document uses it too. */
  const follow = (n: number, then: (o: Obj) => boolean): boolean => {
    const known = followed.get(n);
    if (known !== undefined) return known;
    followed.set(n, false);
    if (partial) bad(); // whether the document uses it cannot be told
    if (doc.has(n)) return false;
    const at = pdf.locate(n);
    if (at === undefined) return false;
    const r = then(own(lx.object(at, n)));
    followed.set(n, r);
    return r;
  };
  /** Every string, name and stream of an /Info value, through references. */
  const blankInfo = (v: Value, depth = 0): boolean => {
    if (depth > 100) bad();
    if (v.t === 'string') return blankString(v);
    if (v.t === 'name') return blankName(v);
    if (v.t === 'array') return v.items.map((x) => blankInfo(x, depth + 1)).some(Boolean);
    if (v.t === 'dict') return v.pairs.map(([, x]) => blankInfo(x, depth + 1)).some(Boolean);
    if (v.t === 'ref') return follow(v.n, (o) => (o.stream ? blankStream(o)[0] : blankInfo(o.value, depth + 1)));
    return false;
  };

  // Info dictionaries of every revision (each version of each), and what they point to.
  const infoRefs = new Set<number>();
  for (const s of pdf.sections) {
    const i = s.trailer.get('Info');
    if (i?.t === 'ref') infoRefs.add(i.n);
    else if (i !== undefined) bad();
  }
  for (const n of infoRefs) {
    const starts = new Set<number>();
    const now = pdf.latest.get(n);
    if (now?.type === 'c') throw new PdfError('packed');
    for (const s of pdf.sections) {
      const e = s.entries.get(n);
      if (e?.type === 'n' && e.offset > 0) starts.add(begin(e.offset));
      if (e?.type === 'c') throw new PdfError('packed');
    }
    if (starts.size === 0 || doc.has(n)) bad(); // an /Info that is a document object (a page, a font)
    for (const at of starts) {
      const o = lx.object(at, n);
      if (o.value.t === 'kw' && o.value.kw === 'null') continue; // an old version already overwritten
      if (o.value.t !== 'dict' || o.stream) bad(); // a stream as /Info (an XMP stream, say): not a dictionary of values
      if (liveAt.has(o.at)) own(o);
      else if (overlapsLive(o.at, o.value.end)) bad();
      for (const [k, v] of (o.value as { pairs: [string, Value][] }).pairs) {
        if (k === 'Trapped' && v.t === 'name' && ['True', 'False', 'Unknown'].includes(v.name)) continue;
        if (blankInfo(v)) cats.add(INFO_CATEGORY[k] ?? 'other');
      }
    }
  }

  for (const o of live.values()) {
    if (!isMeta(o)) continue;
    const [did, end] = blankStream(own(o));
    covered.push([o.at, end]);
    if (did) cats.add('text');
  }
  for (const [holder, p] of pieces) {
    own(live.get(holder)!);
    // per application: /LastModified and /Private (often a stream of the editing app's own file)
    const deep = (v: Value, depth = 0): boolean => {
      if (depth > 100) bad();
      if (v.t === 'string') return blankString(v);
      if (v.t === 'name') return blankName(v);
      if (v.t === 'array') return v.items.map((x) => deep(x, depth + 1)).some(Boolean);
      if (v.t === 'dict') return v.pairs.map(([, x]) => deep(x, depth + 1)).some(Boolean);
      if (v.t === 'ref') return follow(v.n, (o) => (o.stream ? blankStream(o)[0] : deep(o.value, depth + 1)));
      return false;
    };
    if (deep(p)) cats.add('software');
  }

  // Replaced and deleted objects become `null` (padding keeps every offset), never over a live
  // object (one inside an image's data, say) nor inside another old one (cleaning again would not
  // find the inner one).
  let oldEnd = -1;
  for (const [at, n] of [...old].sort((x, y) => x[0] - y[0])) {
    if (at < oldEnd) bad();
    const o = lx.object(at, n);
    let end = o.value.end;
    if (o.stream) {
      let sEnd: number;
      try {
        sEnd = pdf.streamSpan(o.stream.start, o.stream.dict.entries);
      } catch (err) {
        if (err instanceof Exhausted) throw err;
        sEnd = b.indexOf('endstream', o.stream.start, 'latin1'); // a wrong /Length in an old version
        if (sEnd < 0) bad();
        lx.spend(sEnd - o.stream.start);
      }
      end = b.indexOf('endstream', sEnd, 'latin1') + 9;
    }
    const close = b.indexOf('endobj', end, 'latin1');
    if (close < 0 || lx.ws(end) !== close || overlapsLive(o.at, close + 6)) bad();
    oldEnd = close + 6;
    covered.push([o.at, close]);
    const body = b.toString('latin1', o.body, close).trim();
    if (body === 'null' || body === '') continue;
    out().fill(0x20, o.body, close);
    if (close - o.body >= 5) out().write(' null', o.body, 'latin1'); // shorter: an empty object reads as null
    cats.add('history');
  }

  // What the xref does not lead to: an object no section lists (appended after an update that was
  // not finished, or left behind by one without /Prev) could hold anything a reader that rebuilds
  // the xref would find. Every object header must be a listed object or lie inside one.
  const listed = new Set<number>(pdf.xrefAt);
  for (const s of pdf.sections) for (const e of s.entries.values()) if (e.type === 'n' && e.offset > 0) listed.add(begin(e.offset));
  for (const span of coverSpans) covered.push(span); // one at a time: a spread of 100k+ overflows the stack
  covered.sort((x, y) => x[0] - y[0]);
  const spans: [number, number][] = [];
  for (const [from, to] of covered) {
    const last = spans.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  const isCovered = (i: number) => {
    let lo = 0;
    let hi = spans.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (spans[mid][0] > i) hi = mid - 1;
      else if (spans[mid][1] <= i) lo = mid + 1;
      else return true;
    }
    return false;
  };
  lx.spend(b.length);
  for (const at of objectHeaders(b)) if (!listed.has(at) && !isCovered(at)) bad();
  // A metadata dictionary anywhere else in plain sight (inside a stream that is not one).
  const META_DICT = /^\/(?:Type\s*\/Metadata|Subtype\s*\/XML)(?![A-Za-z0-9#])/;
  for (const needle of ['/Type', '/Subtype']) {
    for (let i = b.indexOf(needle, 0, 'latin1'); i >= 0; i = b.indexOf(needle, i + 1, 'latin1')) {
      if (META_DICT.test(b.toString('latin1', i, i + 64)) && !isCovered(i)) bad();
    }
  }

  return copy ?? b;
}
