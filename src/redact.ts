// Covering the values an image shows (config inspectBinary "redact", docs/binary-inspect.md "값만
// 덮어 보내기"): the pieces of OCR text holding a value found (inspect.ts inspectionHits), or a run
// of one, are painted black by inspector/redact.py, the rest of the picture goes as it was. Only
// pieces the inspector placed (Inspection.spans: its upright reading); a value with any part elsewhere (a turned reading,
// a form the detector decoded) has no known place, nor has any value in a QR code, and the image is
// then left out as before (placeValues). Values the detector missed are not covered: the image goes
// with them (why this is opt-in).

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { t } from '../hooks/i18n.mjs';
import type { Detector } from './detect.ts';
import { inspectionHits, tidyOcr, type Span } from './inspect.ts';
import type { Launch, LaunchProblem } from './sandbox.ts';
import type { Vault } from './vault.ts';

/** A box to paint, in the stored picture's pixels: x0, y0, x1, y1. */
export type Rect = readonly [x0: number, y0: number, x1: number, y1: number];

// Around each piece, in times its height (as measured): OCR boxes sit tight on the glyphs, and
// anti-aliased edges and accents reach past them.
const PAD_X = 0.5;
const PAD_Y = 0.3;

const SPACE = /\s/;

/** The text without white space, letters in lower case, and where each code unit left came from. */
function folded(text: string): { text: string; from: number[] } {
  const out: string[] = [];
  const from: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (SPACE.test(c)) continue;
    const low = c.toLowerCase();
    out.push(low.length === 1 ? low : c);
    from.push(i);
  }
  return { text: out.join(''), from };
}

/**
 * Every place any needle appears in hay (overlapping ones too), in one pass (Aho-Corasick): time
 * linear in hay and in the needles' total length, however many needles. cover: a running-sum array
 * (above zero where a place covers the code unit); count: how many times each needle appears.
 * Each position marks only the longest needle ending there: any shorter one ending there lies inside it.
 */
function coverage(hay: string, needles: readonly string[]): { cover: Int32Array; count: number[] } {
  const next: Map<number, number>[] = [new Map()];
  const depth = [0];
  const end: number[] = []; // each needle's node
  for (const n of needles) {
    let s = 0;
    for (let i = 0; i < n.length; i++) {
      const c = n.charCodeAt(i);
      let t = next[s].get(c);
      if (t === undefined) {
        t = next.length;
        next.push(new Map());
        depth.push(depth[s] + 1);
        next[s].set(c, t);
      }
      s = t;
    }
    end.push(s);
  }
  const terminal = new Uint8Array(next.length);
  for (const s of end) terminal[s] = 1;
  // Failure links and, per node, the length of the longest needle ending there, breadth first (a
  // node's failure link is shallower, so it is done before the node).
  const fail = new Int32Array(next.length);
  const longest = new Int32Array(next.length);
  const order: number[] = [];
  for (const t of next[0].values()) order.push(t);
  for (let k = 0; k < order.length; k++) {
    const s = order[k];
    longest[s] = terminal[s] ? depth[s] : longest[fail[s]];
    for (const [c, t] of next[s]) {
      let f = fail[s];
      while (f !== 0 && !next[f].has(c)) f = fail[f];
      fail[t] = next[f].get(c) ?? 0;
      order.push(t);
    }
  }
  const cover = new Int32Array(hay.length + 1);
  const visits = new Float64Array(next.length);
  for (let i = 0, s = 0; i < hay.length; i++) {
    const c = hay.charCodeAt(i);
    while (s !== 0 && !next[s].has(c)) s = fail[s];
    s = next[s].get(c) ?? 0;
    visits[s]++;
    const len = longest[s];
    if (len > 0) {
      cover[i - len + 1]++;
      cover[i + 1]--;
    }
  }
  // A node reached means every needle along its failure links was matched there too: deepest first.
  for (let k = order.length - 1; k >= 0; k--) visits[fail[order[k]]] += visits[order[k]];
  return { cover, count: end.map((s) => visits[s]) };
}

/**
 * The boxes to paint so that no value shows: every piece holding a part of any place a value appears
 * in the text, white space and letter case aside (a value wrapped over two lines, the tidied text's
 * joins, a name remembered in another case), and every piece sharing a run of a value's characters
 * (sharing: a copy cut short or misread). Undefined when a value cannot be placed: it does not
 * appear so, or a part of it lies outside every span. Empty when there are no values. Linear in the
 * text and in the values' total length.
 */
export function coverRects(text: string, spans: readonly Span[], values: readonly string[]): Rect[] | undefined {
  return pieces(text, spans, values)?.map((i) => padded(spans[i]));
}

/** coverRects as the pieces' indexes in spans, in order. */
function pieces(text: string, spans: readonly Span[], values: readonly string[]): number[] | undefined {
  if (values.length === 0) return [];
  const owner = new Int32Array(text.length).fill(-1);
  spans.forEach(([s, e], i) => owner.fill(i, s, e));
  const hay = folded(text);
  const needles = values.map((v) => folded(v).text);
  if (needles.some((n) => !n)) return undefined;
  const { cover, count } = coverage(hay.text, needles);
  if (count.some((n) => n === 0)) return undefined;
  const painted = new Set<number>();
  for (let p = 0, run = 0; p < hay.text.length; p++) {
    run += cover[p];
    if (run <= 0) continue;
    const piece = owner[hay.from[p]];
    if (piece < 0) return undefined;
    painted.add(piece);
  }
  for (const i of sharing(text, spans, needles)) painted.add(i);
  return [...painted].sort((a, b) => a - b);
}

// The shortest run a piece must share with a value, and the longest asked for (as measured).
const RUN_MIN = 3;
const RUN_MAX = 6;

/**
 * The pieces sharing a run of a value's characters where the value does not show whole, white
 * space and letter case aside: a copy the screen cut short ("Project Nim") or the OCR misread in
 * part. The rule measured as ① (docs/binary-inspect.md "값만 덮어 보내기"): a run as long as the
 * piece, the value or 6, whichever is least, and 3 at least. A value shorter than that shares one
 * only by showing whole, which the places found already cover. Linear in the pieces' and the
 * values' total length: the values' runs of each length a piece asks for, kept in a set.
 */
function sharing(text: string, spans: readonly Span[], needles: readonly string[]): number[] {
  const boxes = spans.map(([s, e]) => folded(text.slice(s, e)).text);
  const runs = new Map<number, Set<string>>();
  for (const b of boxes) {
    const len = Math.min(RUN_MAX, b.length);
    if (len < RUN_MIN || runs.has(len)) continue;
    const set = new Set<string>();
    for (const n of needles) for (let i = 0; i + len <= n.length; i++) set.add(n.slice(i, i + len));
    runs.set(len, set);
  }
  const out: number[] = [];
  boxes.forEach((b, i) => {
    const len = Math.min(RUN_MAX, b.length);
    const set = runs.get(len);
    if (!set) return;
    for (let j = 0; j + len <= b.length; j++) if (set.has(b.slice(j, j + len))) return void out.push(i);
  });
  return out;
}

/**
 * Whether the tidied text (tidyOcr) shows a value more times than the text as read, white space and
 * letter case aside: a place that exists only where tidying joins what the screen breaks (a wrapped
 * row behind a line number), so no piece holds it whole and covering the others leaves it showing.
 */
function moreWhenTidied(text: string, values: readonly string[]): boolean {
  const tidied = tidyOcr(text);
  if (tidied === text) return false;
  const needles = values.map((v) => folded(v).text);
  const read = coverage(folded(text).text, needles).count;
  return coverage(folded(tidied).text, needles).count.some((n, i) => n > read[i]);
}

/** A piece's box, widened by its height (PAD_X, PAD_Y). */
export function padded([, , x0, y0, x1, y1]: Span): Rect {
  const h = y1 - y0;
  return [Math.max(0, x0 - PAD_X * h), Math.max(0, y0 - PAD_Y * h), x1 + PAD_X * h, y1 + PAD_Y * h];
}

/**
 * What to paint on an image the inspector read, so that none of the values it shows goes: the boxes
 * (empty when it shows none), or undefined when it cannot be covered and must be left out as a
 * whole. Left out when the reading has no spans (a PDF, an EXIF turn, a reply that did not fit) and
 * when a QR code in it holds a value: the inspector does not say where a code sits, so a value in a
 * code would go however much of the text is covered, the same value shown as text too.
 * A value the tidied text shows more often than the text as read leaves it out too: where tidying
 * joins what the screen breaks (a wrapped row behind a line number dropped) it has no piece of its
 * own, and could be covered only where it shows whole. Not left to the check below: blanking a
 * piece can break the table tidying needs (a header or a row gone), and the join with it.
 * Then checked: the text with the pieces to paint blanked out is read again (inspectionHits, the
 * tidied form included), and anything still found leaves the image out.
 * Throws DetectTimeout (the detector's time limit): the caller leaves the image out (proxy.ts cover)
 * or refuses the request (masking).
 */
export function placeValues(reading: { text: string; spans?: readonly Span[]; qr?: readonly string[] }, detector: Detector, vault: Vault): Rect[] | undefined {
  if (!reading.spans) return undefined;
  if (reading.qr?.length && inspectionHits('', detector, vault, reading.qr).length) return undefined;
  const { text, spans } = reading;
  const values = inspectionHits(text, detector, vault).map((h) => h.value);
  const chosen = pieces(text, spans, values);
  if (!chosen) return undefined;
  if (chosen.length === 0) return [];
  if (moreWhenTidied(text, values)) return undefined;
  const blanked: string[] = [];
  let at = 0;
  for (const i of chosen) {
    const [s, e] = spans[i];
    blanked.push(text.slice(at, s), ' '.repeat(e - s));
    at = e;
  }
  blanked.push(text.slice(at));
  if (inspectionHits(blanked.join(''), detector, vault).length) return undefined;
  return chosen.map((i) => padded(spans[i]));
}

/** Why an image could not be covered: redact.py's codes, and the ways its process fails. */
export type RedactFailure =
  | 'unavailable' // not set up, or its sandbox does not block what it must
  | 'timeout'
  | 'crashed'
  | 'bad-request'
  | 'unreadable'
  | 'too-large'
  | 'animated'
  | 'turned' // an EXIF turn: the picture shown is not the one stored, whose boxes the spans give
  | 'over-limit' // painted, but over MAX_COVERED: kept as this, not as the picture (RedactCache)
  | 'internal';

const CODES: ReadonlySet<string> = new Set(['unavailable', 'bad-request', 'unreadable', 'too-large', 'animated', 'turned', 'internal']);

/** The covered picture (base64 PNG), or why there is none. */
export type Redaction = { data: string } | { error: RedactFailure };

export interface RedactOptions {
  // What to start, asked each time: the sandboxed redact.py (src/sandbox.ts inspectorLaunch with
  // script "redact.py"), or why it cannot start.
  launch: () => Launch | LaunchProblem;
  timeoutMs?: number; // default 30 s
  maxReply?: number; // characters of the reply line (default 200 million: base64 of a large PNG)
  log?: (line: string) => void;
}

/**
 * Paints rects black on an image (base64, as the request carries it) and returns it as a PNG. A
 * process of its own each time, without the OCR models: a reading process that turned hostile could
 * otherwise send out a picture it kept from an earlier file. Never throws: a failure is a Redaction.
 * One at a time, as the inspector reads files: a picture opened in full can take hundreds of
 * megabytes (inspector.py MAX_PIXELS), and the time limit runs from when its process starts.
 */
export function redactImage(opts: RedactOptions, type: string, data: string, rects: readonly Rect[]): Promise<Redaction> {
  // Settled either way: an exception (a launch giving something that is not a Launch) is this
  // image's failure, never one the queue hands to every image after it.
  const run = queue
    .then(() => paintOnce(opts, type, data, rects))
    .catch((err: unknown): Redaction => {
      opts.log?.(`[redact] ${(err as Error)?.name ?? 'Error'}`);
      return { error: 'internal' };
    });
  queue = run;
  return run;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * The largest covered picture sent, in base64 characters: the Claude API takes 10 MB of base64 per
 * image (docs: "Request limits"), read the lower way (10^6). A covered PNG can grow past its JPEG
 * (docs/binary-inspect.md: up to 7.93 times); over this the image is left out as a whole, the same
 * for the same bytes and boxes, never resized or sent in another format.
 */
export const MAX_COVERED = 10_000_000;

/** Where a covered picture is kept: the image (its media type and base64, as inspectKey) and the boxes. */
export const redactKey = (type: string, data: string, rects: readonly Rect[]): string =>
  createHash('sha256').update(`${type}\n${data}`).digest('base64') + JSON.stringify(rects);

/**
 * Covered pictures by redactKey, across requests: Claude Code resends every image on every turn.
 * Kept up to a total size, the oldest dropped first; one dropped is painted again, to the same bytes
 * (redact.py's output depends on its input alone). A failure that may pass on another try (timeout,
 * crash, not set up) is not kept.
 */
export class RedactCache {
  readonly #map = new Map<string, Promise<Redaction>>();
  readonly #size = new Map<string, number>();
  // Painted past the time limit once: a second time is kept (as the inspector's "too-slow"), so an
  // image that never finishes does not hold every request up to the limit while it stays.
  readonly #slow = new Set<string>();
  #total = 0;
  readonly #max: number;
  constructor(maxChars = 200_000_000) {
    this.#max = maxChars;
  }

  /** The covered picture for key, painting it (paint) when not kept. */
  get(key: string, paint: () => Promise<Redaction>): Promise<Redaction> {
    const had = this.#map.get(key);
    if (had) {
      // Used again: newest.
      this.#map.delete(key);
      this.#map.set(key, had);
      return had;
    }
    // A picture that cannot be sent is not kept: up to maxReply each, it would push out ones that can.
    const p = paint().then((r): Redaction => ('data' in r && r.data.length > MAX_COVERED ? { error: 'over-limit' } : r));
    this.#map.set(key, p);
    void p.then((r) => {
      if (this.#map.get(key) !== p) return;
      const twice = 'error' in r && r.error === 'timeout' && this.#slow.has(key);
      if ('error' in r && r.error === 'timeout' && !twice) {
        if (this.#slow.size >= 1000) this.#slow.clear();
        this.#slow.add(key);
      }
      if ('error' in r && !LASTING.has(r.error) && !twice) return void this.#map.delete(key);
      const n = 'data' in r ? r.data.length : 0;
      this.#size.set(key, n);
      this.#total += n;
      for (const [k] of this.#map) {
        if (this.#total <= this.#max || k === key) break;
        this.#drop(k);
      }
    });
    return p;
  }

  #drop(key: string): void {
    this.#map.delete(key);
    this.#total -= this.#size.get(key) ?? 0;
    this.#size.delete(key);
  }

  clear(): void {
    this.#map.clear();
    this.#slow.clear();
    this.#size.clear();
    this.#total = 0;
  }
}

// Failures the same bytes give again: kept, not painted on every turn.
const LASTING: ReadonlySet<RedactFailure> = new Set(['bad-request', 'unreadable', 'too-large', 'animated', 'turned', 'over-limit']);

function paintOnce(opts: RedactOptions, type: string, data: string, rects: readonly Rect[]): Promise<Redaction> {
  return new Promise((resolve) => {
    let run: Launch | LaunchProblem;
    try {
      run = opts.launch();
    } catch (err) {
      opts.log?.(`[redact] ${(err as Error)?.name ?? 'Error'}`);
      resolve({ error: 'unavailable' });
      return;
    }
    if ('why' in run) {
      resolve({ error: 'unavailable' });
      return;
    }
    const max = opts.maxReply ?? 200_000_000;
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(run.command, run.args, { stdio: ['pipe', 'pipe', 'pipe'], env: run.env });
    } catch (err) {
      opts.log?.(`[redact] ${(err as Error)?.name ?? 'Error'}`);
      resolve({ error: 'unavailable' });
      return;
    }
    let out = '';
    let size = 0;
    let done = false;
    const finish = (r: Redaction) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (proc.exitCode === null) proc.kill('SIGKILL');
      resolve(r);
    };
    const timer = setTimeout(() => finish({ error: 'timeout' }), opts.timeoutMs ?? 30_000);
    proc.on('error', () => finish({ error: 'unavailable' }));
    proc.stdout!.setEncoding('utf8');
    proc.stdout!.on('data', (chunk: string) => {
      size += chunk.length;
      if (size > max) return finish({ error: 'too-large' });
      out += chunk;
    });
    // Only the script's own lines ("redact: <reason by name>", and the sandbox tools' own): a
    // library's warning or a traceback could quote what the file holds, so any other line is
    // noted once, in a fixed wording.
    // Whole lines only: a chunk can end inside one. What is left at the end is a line too.
    let other = false;
    let rest = '';
    const errLine = (line: string) => {
      if (!line) return;
      if (/^(?:redact|bwrap|sandbox-exec): /.test(line)) opts.log?.(`[redact] ${line.slice(0, 200)}`);
      else if (!other) {
        other = true;
        opts.log?.(`[redact] ${t('redact.otherLines')}`);
      }
    };
    proc.stderr!.setEncoding('utf8');
    proc.stderr!.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!.slice(0, 4096); // the start says whose line it is
      lines.forEach(errLine);
    });
    proc.stderr!.on('end', () => errLine(rest));
    proc.on('close', () => {
      const line = out.split('\n')[0];
      let msg: { data?: unknown; error?: unknown };
      try {
        msg = JSON.parse(line);
      } catch {
        return finish({ error: 'crashed' });
      }
      if (typeof msg !== 'object' || msg === null) return finish({ error: 'crashed' });
      if (typeof msg.data === 'string' && msg.data !== '') return finish({ data: msg.data });
      finish({ error: typeof msg.error === 'string' && CODES.has(msg.error) ? (msg.error as RedactFailure) : 'internal' });
    });
    proc.stdin!.on('error', () => {}); // a process gone before reading it: its close says so
    proc.stdin!.end(JSON.stringify({ type, data, rects }) + '\n');
  });
}
