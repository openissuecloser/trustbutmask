// The text inside images and PDFs (config "inspectBinary"): read by a separate process
// (inspector/inspector.py: OCR, PDF text and QR codes) so the proxy itself keeps no dependencies, then run
// through the same detector and vault as any text. Detection only: nothing in the file is masked,
// a request with values in a file's text is blocked. A mode that only logs ("warn") was dropped:
// it neither protected nor told the user anything, and can come back with a way to show verdicts.
//
// Files are inspected before masking, the one await this adds to a request: maskRequest stays
// synchronous and takes the results by the client's base64 (mask.ts checkInspections).

import { spawn, type ChildProcess } from 'node:child_process';
import { decodedForms } from './decode.ts';
import type { Detector, Kind } from './detect.ts';
import { knownPhraseHits, knownPhrases, phraseKey, phraseText, type KnownPhrases } from './mnemonic.ts';
import { type Launch, type LaunchProblem } from './sandbox.ts';
import { Ledger, type Vault } from './vault.ts';
import { cliCommand } from './cli-hint.ts';
import { t } from '../hooks/i18n.mjs';

/** Why a file has no text: the process's own codes (inspector.py) and the ways the process itself fails. */
export type InspectFailure =
  | 'unavailable' // not set up (npm run inspector-setup): the process could not start, a package is missing from it, or its OpenCV lacks the QR calls used
  | 'timeout' // the inspector gave up on the file (timeoutMs) and was restarted; read again next time
  | 'too-slow' // it ran out of time twice: kept, not read again while cached (CACHE_MAX, cleared on restart)
  | 'pending' // still being read when the request stopped waiting (proxy.ts INSPECT_WAIT_MS)
  | 'crashed'
  | 'bad-request'
  | 'unsupported-type'
  | 'unreadable'
  | 'too-large'
  | 'animated'
  | 'encrypted'
  | 'too-many-pages'
  | 'attachment' // a PDF with an attached file that is not text or too large, or with media (sound, video, 3D): it would go out unread
  | 'models-missing' // an OCR model not downloaded (set up before it was used): npm run inspector-setup again
  | 'internal';

/**
 * What a file holds as text: what OCR and the PDF text layer read, and the content of each QR code
 * decoded in it (left out when none was; a QR code that would not decode is no failure: the file is
 * judged by its text as before).
 * For an image, spans: where each piece of its upright reading sits, in the text (start, end: UTF-16
 * code units) and in the stored picture (its box: x0, y0, x1, y1 in pixels), for covering the pieces
 * that hold a value (src/redact.ts). Text outside every span (a turned reading) has no known place.
 * Left out for a PDF, an image with an EXIF turn, and an image whose reply's spans do not fit its text.
 */
export type Inspection = { text: string; qr?: string[]; spans?: Span[] } | { error: InspectFailure };
export type Span = readonly [start: number, end: number, x0: number, y0: number, x1: number, y1: number];

/** The reply's spans when every one fits the text, in order and apart; undefined otherwise (nothing then can be covered). */
export function checkSpans(raw: unknown, text: string): Span[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Span[] = [];
  let at = 0;
  for (const s of raw) {
    if (!Array.isArray(s) || s.length !== 6 || !s.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
    const [start, end, x0, y0, x1, y1] = s as number[];
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < at || end <= start || end > text.length) return undefined;
    // A box with no area: padded by its height it would stay empty, and nothing would be painted.
    if (x0 < 0 || y0 < 0 || x1 <= x0 || y1 <= y0) return undefined;
    out.push([start, end, x0, y0, x1, y1]);
    at = end;
  }
  return out;
}

export type InspectMode = 'off' | 'block';

const CODES: ReadonlySet<string> = new Set(['bad-request', 'unsupported-type', 'unreadable', 'too-large', 'animated', 'encrypted', 'too-many-pages', 'attachment', 'models-missing', 'unavailable', 'internal']);
// Not kept: the next request tries again (a process set up meanwhile, a slow first run).
const TRANSIENT: ReadonlySet<InspectFailure> = new Set(['unavailable', 'timeout', 'crashed', 'internal', 'models-missing']);
/** Why no file can be read until the user acts: not set up, or set up without the models. */
export type SetupProblem = 'unavailable' | 'models-missing';
const CACHE_MAX = 500; // files; texts are small, and Claude Code resends every file on every turn

export interface InspectorOptions {
  command: string;
  args: string[];
  timeoutMs?: number; // per file, from when the process starts on it
  // The longest reply line, in characters (default 100 million: inspector.py keeps what a PDF
  // carries outside its pages to 8 million, which ASCII-escaped JSON can make six times longer).
  maxReply?: number;
  env?: NodeJS.ProcessEnv; // the process's environment (default: the proxy's)
  // What to start instead of command/args/env, asked at each start: the sandboxed inspector
  // (src/sandbox.ts inspectorLaunch), or why it cannot start (counted as not set up).
  launch?: () => Launch | LaunchProblem;
  log?: (line: string) => void;
}

// After a start that failed, files fail at once for this long instead of trying (and logging) each time.
const RETRY_START_MS = 30_000;

type Waiting = { resolve: (r: Inspection | { ready: true }) => void; timer?: NodeJS.Timeout };

/**
 * One long-lived process, one file at a time (a timeout then means this file, not a queue), results
 * kept by the file's hash. A process that dies or times out is killed and started again on the next file.
 */
export class Inspector {
  readonly #opts: Required<Omit<InspectorOptions, 'launch'>> & Pick<InspectorOptions, 'launch'>;
  #proc: ChildProcess | undefined;
  #seq = 0;
  #noStartUntil = 0;
  #closed = false;
  readonly #waiting = new Map<number, Waiting>();
  #chain: Promise<unknown> = Promise.resolve();
  readonly #cache = new Map<string, Promise<Inspection>>();
  readonly #slow = new Set<string>(); // files whose one reading ran out of time
  #setup: SetupProblem | undefined;
  #ready = false;
  #queued = 0; // starts and files waiting or being read (stop leaves the process to them)

  /**
   * Why files cannot be read until the user acts (shown at session start and on the dashboard), from
   * the last start or file: undefined when it worked or was never tried. Only a file read or a start
   * that loaded the models clears it: a file refused (too large, encrypted) is refused before any
   * OCR code runs, and a hang or crash says nothing either way.
   */
  get setupProblem(): SetupProblem | undefined {
    return this.#setup;
  }

  /**
   * A start or a file read since the last setup problem: the models load, so files can be read
   * (the 설정 tab offers sending them only then). False before anything was tried.
   */
  get ready(): boolean {
    return this.#ready;
  }

  constructor(opts: InspectorOptions) {
    this.#opts = { ...opts, timeoutMs: opts.timeoutMs ?? 120_000, maxReply: opts.maxReply ?? 100_000_000, env: opts.env ?? process.env, log: opts.log ?? (() => {}) };
  }

  /** Starts the process and loads the models ahead of the first file: true, or why it is not usable. */
  async start(): Promise<true | InspectFailure> {
    const r = await this.#queue({ ping: true });
    return 'ready' in r ? true : 'error' in r ? r.error : 'internal';
  }

  /**
   * The text of one file (base64 as the request carries it), from the cache when this file was read
   * before as the same type: the same bytes as another type are read again (a PNG that is also a PDF).
   * meta: a PDF's document information and XMP as well (proxy.ts asks for a file metadata cleanup
   * leaves as it is), cached apart from the reading without them.
   */
  inspect(type: string, data: string, opts: { hash?: string; meta?: boolean } = {}): Promise<Inspection> {
    const meta = opts.meta === true && type === 'application/pdf';
    const key = `${type} ${opts.hash ?? Ledger.key(data, 'bin')}${meta ? ' meta' : ''}`;
    const hit = this.#cache.get(key);
    if (hit) {
      this.#cache.delete(key);
      this.#cache.set(key, hit);
      return hit;
    }
    // A file that ran out of time once is read again; twice, it is kept as too slow: a file that
    // always takes longer would otherwise be read (and the models reloaded) on every turn.
    const p = this.#queue({ type, data, ...(meta && { meta: true }) }).then((r): Inspection => {
      if ('ready' in r) return { error: 'internal' };
      if (!('error' in r) || r.error !== 'timeout') {
        this.#slow.delete(key);
        return r;
      }
      if (!this.#slow.delete(key)) {
        this.#slow.add(key);
        if (this.#slow.size > CACHE_MAX) this.#slow.delete(this.#slow.values().next().value!);
        return r;
      }
      return { error: 'too-slow' };
    });
    this.#cache.set(key, p);
    if (this.#cache.size > CACHE_MAX) this.#cache.delete(this.#cache.keys().next().value!);
    void p.then((r) => {
      if ('error' in r && TRANSIENT.has(r.error) && this.#cache.get(key) === p) this.#cache.delete(key);
    });
    return p;
  }

  /** Ends the process: its input closes so it exits on its own, and is killed if it has not after a moment. */
  // Files queued behind it then fail instead of starting a process nobody would close.
  close(): void {
    this.#closed = true;
    const proc = this.#proc;
    if (!proc) return;
    this.#gone(proc, 'crashed');
    proc.stdin!.end();
    setTimeout(() => proc.kill('SIGKILL'), 3000).unref();
  }

  /**
   * Ends the process for now, not for good (files are off: proxy.ts inspectorState checked the
   * setup with a start): the models' memory goes, and the next start or file starts it again.
   * Not while anything is queued: a file of a request taken just before files were turned off
   * would otherwise fail as crashed.
   */
  stop(): void {
    const proc = this.#proc;
    if (!proc || this.#queued > 0) return;
    this.#gone(proc, 'crashed');
    proc.stdin!.end();
    setTimeout(() => proc.kill('SIGKILL'), 3000).unref();
  }

  /** Never rejects: a throw on the way (a write to a closed pipe, say) is a failed file, not an unhandled rejection. */
  #queue(req: Record<string, unknown>): Promise<Inspection | { ready: true }> {
    this.#queued++;
    const run = this.#chain
      .then(() => this.#send(req))
      .catch((): Inspection => ({ error: 'internal' }))
      .then((r) => {
        this.#queued--;
        if (!('error' in r)) {
          this.#setup = undefined;
          this.#ready = true;
        } else if (r.error === 'unavailable' || r.error === 'models-missing') {
          this.#setup = r.error;
          this.#ready = false;
        }
        return r;
      });
    this.#chain = run;
    return run;
  }

  #send(req: Record<string, unknown>): Promise<Inspection | { ready: true }> {
    if (this.#closed) return Promise.resolve({ error: 'unavailable' });
    const proc = this.#process();
    if (!proc) return Promise.resolve({ error: 'unavailable' });
    const id = ++this.#seq;
    return new Promise((resolve) => {
      const w: Waiting = { resolve };
      // The models load on the first request: the ping gets the same allowance as a file.
      w.timer = setTimeout(() => {
        this.#opts.log(`[inspector] ${t('inspector.timeout')}`);
        this.#waiting.delete(id);
        resolve({ error: 'timeout' });
        this.#kill();
      }, this.#opts.timeoutMs);
      this.#waiting.set(id, w);
      proc.stdin!.write(JSON.stringify({ id, ...req }) + '\n');
    });
  }

  #process(): ChildProcess | undefined {
    if (this.#proc) return this.#proc;
    if (Date.now() < this.#noStartUntil) return undefined;
    let run: Launch | LaunchProblem = { command: this.#opts.command, args: this.#opts.args, env: this.#opts.env as Record<string, string> };
    try {
      if (this.#opts.launch) run = this.#opts.launch();
    } catch (err) {
      this.#opts.log(`[inspector] ${t('inspector.launchFailed', (err as Error)?.name ?? 'Error')}`);
      this.#noStartUntil = Date.now() + RETRY_START_MS;
      return undefined;
    }
    if ('why' in run) {
      // Once while it stays so, as for a python not there (below).
      if (this.#setup !== 'unavailable') this.#opts.log(`[inspector] ${t('inspector.problem', run, cliCommand('inspector-setup'), run.why === 'wide' ? cliCommand('inspector-setup', '--python 3.12') : '')}`);
      this.#noStartUntil = Date.now() + RETRY_START_MS;
      this.#setup = 'unavailable';
      return undefined;
    }
    const command = run.command;
    let proc: ChildProcess;
    try {
      proc = spawn(run.command, run.args, { stdio: ['pipe', 'pipe', 'pipe'], env: run.env });
    } catch {
      this.#noStartUntil = Date.now() + RETRY_START_MS;
      return undefined;
    }
    this.#proc = proc;
    // Each process its own buffer, and only the current one is read: a killed process's last
    // half line must not run into the first reply of the next.
    const lines = { parts: [] as string[], size: 0, answered: false };
    proc.stdout!.setEncoding('utf8');
    proc.stdout!.on('data', (chunk: string) => {
      if (this.#proc === proc) this.#read(proc, lines, chunk);
    });
    proc.stderr!.setEncoding('utf8');
    // Only the script's own lines ("inspector: <reason by name>") and the sandbox tools' own go to
    // the log as they are, as with redact.py and the shadow model: a library's warning or a
    // traceback can quote what the file holds, so any other line is noted once for each process,
    // in a fixed wording. Whole lines only: a chunk can end inside one.
    let other = false;
    let rest = '';
    const errLine = (line: string) => {
      if (!line.trim()) return;
      if (/^(?:inspector|bwrap|sandbox-exec): /.test(line)) this.#opts.log(`[inspector] ${line.trimEnd().slice(0, 300)}`);
      else if (!other) {
        other = true;
        this.#opts.log(`[inspector] ${t('inspector.otherLines', cliCommand('inspector-setup'))}`);
      }
    };
    proc.stderr!.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!.slice(0, 4096); // the start says whose line it is
      lines.forEach(errLine);
    });
    proc.stderr!.on('end', () => errLine(rest));
    // EPIPE when it exits mid-write; the exit below answers what was waiting.
    proc.stdin!.on('error', () => {});
    proc.on('error', (err) => {
      const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
      // Once while it stays missing: the notice tries again every few minutes (proxy.ts inspectorNotice).
      if (!missing || this.#setup !== 'unavailable') {
        this.#opts.log(`[inspector] ${missing ? t('inspector.missing', command, cliCommand('inspector-setup')) : t('inspector.startFailed', err.message)}`);
      }
      this.#noStartUntil = Date.now() + RETRY_START_MS;
      this.#gone(proc, 'unavailable');
    });
    // close, not exit: after its output is read, so a reply written just before exiting (an
    // ImportError answer, inspector.py) is not lost to the exit.
    // Gone before its first line: it never started (the sandbox could not be set up: bwrap where
    // user namespaces are restricted; a Python that needs a library outside the sandbox). Not set
    // up, said once, and tried again only after a while instead of on every file.
    proc.on('close', (code) => {
      if (this.#proc === proc && !lines.answered) {
        if (this.#setup !== 'unavailable') this.#opts.log(`[inspector] ${t('inspector.exited', code, cliCommand('inspector-setup'))}`);
        this.#noStartUntil = Date.now() + RETRY_START_MS;
        this.#setup = 'unavailable';
        this.#gone(proc, 'unavailable');
      }
      this.#gone(proc, 'crashed');
    });
    return proc;
  }

  /**
   * Stdout as it comes, cut into lines: only the new chunk is searched for the line's end (a long
   * reply arrives in thousands of chunks), and a line longer than maxReply fails the file waiting
   * on it as too large (kept, not read again) and ends the process instead of growing the proxy's memory.
   */
  #read(proc: ChildProcess, lines: { parts: string[]; size: number; answered: boolean }, chunk: string): void {
    const tooLong = (n: number) => {
      if (n <= this.#opts.maxReply) return false;
      this.#opts.log(`[inspector] ${t('inspector.tooLong')}`);
      this.#gone(proc, 'too-large');
      proc.kill('SIGKILL');
      return true;
    };
    let nl: number;
    while ((nl = chunk.indexOf('\n')) >= 0) {
      if (tooLong(lines.size + nl)) return;
      lines.parts.push(chunk.slice(0, nl));
      const line = lines.parts.join('');
      lines.parts = [];
      lines.size = 0;
      chunk = chunk.slice(nl + 1);
      // Only a reply of its own counts as started: a library's banner on stdout before it dies is
      // still a process that never started (not tried again for every file).
      if (this.#line(line)) lines.answered = true;
      if (this.#proc !== proc) return;
    }
    if (!chunk || tooLong(lines.size + chunk.length)) return;
    lines.parts.push(chunk);
    lines.size += chunk.length;
  }

  /** One line of stdout. True when it is a reply of the script's (an object with an id), waited for or not. */
  #line(line: string): boolean {
    let msg: { id?: unknown; text?: unknown; qr?: unknown; spans?: unknown; error?: unknown; ready?: unknown };
    try {
      msg = JSON.parse(line);
    } catch {
      return false; // a library printing to stdout; the request it hides times out
    }
    if (typeof msg !== 'object' || msg === null) return false; // `null` too: reading its id would throw out of the stdout handler, ending the proxy
    if (typeof msg.id !== 'number') return false;
    const w = this.#waiting.get(msg.id);
    if (!w) return true;
    this.#waiting.delete(msg.id as number);
    clearTimeout(w.timer);
    if (msg.ready === true) w.resolve({ ready: true });
    else if (typeof msg.text === 'string') {
      const qr = Array.isArray(msg.qr) ? msg.qr.filter((q): q is string => typeof q === 'string' && q !== '') : [];
      const spans = checkSpans(msg.spans, msg.text);
      w.resolve({ text: msg.text, ...(qr.length ? { qr } : {}), ...(spans ? { spans } : {}) });
    }
    else {
      const error = typeof msg.error === 'string' && CODES.has(msg.error) ? (msg.error as InspectFailure) : 'internal';
      w.resolve({ error });
      // inspector.py exits after this one (a package missing, OCR that does not read its check
      // line): files are not written to this dying one, to fail as crashed. The next process
      // starts after RETRY_START_MS, as for one that cannot start: a broken OCR found again for
      // every file would load every model each time.
      if (error === 'unavailable' && this.#proc) {
        this.#noStartUntil = Date.now() + RETRY_START_MS;
        this.#gone(this.#proc, 'unavailable');
      }
    }
    return true;
  }

  /** The process ended (or never started): whatever waits on it fails, and the next file starts a new one. */
  #gone(proc: ChildProcess, why: InspectFailure): void {
    if (this.#proc !== proc) return;
    this.#proc = undefined;
    for (const [id, w] of this.#waiting) {
      clearTimeout(w.timer);
      w.resolve({ error: why });
      this.#waiting.delete(id);
    }
  }

  #kill(): void {
    const proc = this.#proc;
    if (!proc) return;
    this.#gone(proc, 'crashed');
    proc.kill('SIGKILL');
  }
}

// Separating commas: not those inside a quoted cell ("서울로 1, 2").
const commas = (l: string) => (l.replace(/"[^"]*"/g, '').match(/,/g) ?? []).length;
const JOIN_MAX = 2; // lines a wrapped row may continue on
// A CSV header: 3+ commas, a letter, and no cell that is a bare number (a data row has some).
const csvHeader = (l: string) => commas(l) >= 3 && /\p{L}/u.test(l) && !/(?:^|,)\s*\d+\s*(?:,|$)/.test(l);
// The gutter: "<1-4 digits>\t" before a line with no other tab and 2+ commas. Checked in code: a
// lookahead regex for it backtracked in cubic time on a long line of commas.
function dropGutter(l: string): string {
  const tab = l.indexOf('\t');
  if (tab < 1 || tab > 4 || !/^\d+$/.test(l.slice(0, tab))) return l;
  const rest = l.slice(tab + 1);
  return !rest.includes('\t') && commas(rest) >= 2 ? rest : l;
}
// A line that may start a row of its own: a bare number cell first (an id), gutter or not. The rest
// of a wrapped row can look the same ("9101,M61…" after "4360-0288-", or the next cell after a
// wrap at a comma), so such a line is joined only when the line before ends in "-" or ",". Not
// after a digit: a short row's last cell is often a number (an amount), and "7,kim,1200" then
// "8,M7001,a" joined would put the id under the next column's name.
const rowStart = (l: string) => /^(?:\d{1,4}\t)?\s*\d+\s*,/.test(l);
const cutShort = (l: string) => /[-,]$/.test(l);

/**
 * A screenshot of a CSV in an editor or terminal, put back into the lines the detector reads as a
 * table (src/table.ts: values found by their column name). Two things the screen does break it:
 * - The line-number gutter OCR'd as "<digits>\t" before the row, misread or missing on some rows,
 *   so the header and the rows differ in shape: dropped before a single CSV line.
 * - A row wrapped by a narrow window: the cells after the wrap no longer line up with the header.
 *   After a header, a line with fewer commas than it is joined with the next one or two, each
 *   with commas of its own, only when together they have exactly the header's count (the wrap
 *   often splits a value, so no separator goes between). Anything else is left as read: prose or
 *   code after a table, two short rows (joined they would shift columns under the wrong name).
 *   A line starting with a number cell is taken as a new row unless the line before ends in "-"
 *   or "," (see rowStart).
 * Measured on the binary-eval corpus: values found 74.8% → 80.4% (cards 77% → 91%, account,
 * passport and licence numbers 49% → 64%), false positives unchanged. Only for text read from
 * images and PDFs; inspectionHits runs the detector on both forms.
 */
export function tidyOcr(text: string): string {
  const lines = text.split('\n').map(dropGutter);
  const out: string[] = [];
  let want = 0; // the header's comma count while inside a CSV
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    const c = commas(l);
    if (!c || c > want) want = 0; // a line without commas (blank, prose) or a wider one ends the table
    if (!want && csvHeader(l)) {
      want = c;
      out.push(l);
      continue;
    }
    if (want && c > 0 && c < want) {
      let joined = l;
      let j = i;
      while (j - i < JOIN_MAX && j + 1 < lines.length) {
        const next = lines[j + 1];
        // Another row, or no cells at all (prose, code): not the rest of this one.
        if (!commas(next) || (rowStart(next) && !cutShort(joined))) break;
        const tried = joined + next;
        // Counted on the joined text: a quoted cell may itself be split by the wrap.
        if (commas(tried) > want) break;
        joined = tried;
        j++;
        if (commas(joined) === want) break;
      }
      if (j > i && commas(joined) === want) {
        l = joined;
        i = j;
      }
    }
    out.push(l);
  }
  return out.join('\n');
}

/**
 * The values in a file's text, each once: what the detector finds and what the vault already knows
 * (a value seen in an earlier message, a learned key, this computer's names). In memory only: the
 * dashboard shows them, with values shown, for a file left out (src/sent-files.ts).
 * Each QR code's content is a text of its own (Inspection.qr): not tidied, and not run together
 * with the OCR text or another code, so a key word read beside a code never names a value inside it.
 * A code's content is often a URL: its decoded forms (decodedForms: %40, %20…, and with
 * terminal color codes taken out) are read as well, as masking reads an encoded request string.
 * Only values still protected (config "skipKinds", Detector.protects): a file showing only values
 * the user left out goes as it is, as text holding them would.
 */
export function inspectionHits(text: string, detector: Detector, vault: Vault, qr: readonly string[] = []): { kind: string; value: string; also?: string[] }[] {
  // By value without white space: a value wrapped over two lines in the text as read and joined in
  // the tidied form is one value. The first finding names it; the other kinds it was found as go in
  // `also`, so the dashboard shows it in part if any of them is shown in part.
  const hits = new Map<string, { kind: string; value: string; also?: string[] }>();
  const keep = detector.keep;
  // checked: protects() already said yes (a hit's every kind weighed).
  const add = (value: string, kind: string, checked = false) => {
    if (!checked && !detector.protects(kind as Kind, value)) return;
    const k = value.replace(/\s+/g, '');
    const h = hits.get(k);
    if (!h) hits.set(k, { kind, value });
    else if (h.kind !== kind && !h.also?.includes(kind)) (h.also ??= []).push(kind);
  };
  // The text as read and as tidied (tidyOcr): what either finds. The tidied form only adds.
  let known: KnownPhrases | undefined;
  // Not a phrase the user exempted (as written, or its words one space apart), as in mask.ts.
  // As written or decoded (proxy.ts forgetAllowed forgets by decodedForms too), or its words one space apart.
  const exempt = (v: string) => decodedForms(v).some((x) => detector.allows(x)) || detector.allows(phraseText(v) ?? v);
  const phrases = () => (known ??= knownPhrases(vault.entries().filter((e) => e.kind === 'SECRET' && phraseKey(e.value) !== null && (!keep || keep(e)) && !exempt(e.value)).map((e) => e.value)));
  const tidied = tidyOcr(text);
  const codes = qr.flatMap((q) => decodedForms(q));
  for (const t of [...(tidied === text ? [text] : [text, tidied]), ...codes]) {
    // Another form of a value (an unescaped Wi-Fi password) is the same value: counted once.
    // Named by a kind still protected (a password that is a phone number, its password switch off).
    for (const h of detector.detect(t)) {
      // A form found as a protected kind too (Hit.kinds) counts: its own value may be left out.
      if (h.form && !h.kinds) continue;
      const kinds = h.kinds ? [h.kind, ...h.kinds] : [h.kind]; // detect.ts hitKinds (a type-only import here)
      if (detector.protects(kinds, h.value)) add(h.value, kinds.find((k) => !detector.skipped.has(k)) ?? h.kind, true);
    }
    // LITERAL is label-shaped text a client once sent, not a value (a screenshot of a session shows some).
    // A remembered value under its own kind, or (a written form) a kind it stands for that is still protected.
    const known = (e: { kind: Kind; value: string; from?: Kind[] }) => add(e.value, e.from?.find((k) => !detector.skipped.has(k)) ?? e.kind);
    for (const f of vault.findAll(t, keep)) if (f.kind !== 'LITERAL') known(f);
    // Known values left out of the match regex (vault.ts canMask), which findAll leaves out.
    for (const e of vault.leftOutIn(t, keep)) known(e);
    // A remembered seed phrase in another layout (a wallet backup screenshot, one word a line).
    // A layout of a phrase still protected (phrases() takes those keep keeps): protected as the phrase
    // is, though its own words would not show why (a phrase in the dictionary, the password switch off).
    for (const h of knownPhraseHits(t, phrases())) if (!exempt(h.value)) add(h.value, h.kind, true);
  }
  return [...hits.values()];
}

/** The values in a file's text and QR codes (inspectionHits), counted by kind. */
export function inspectionFindings(text: string, detector: Detector, vault: Vault, qr: readonly string[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { kind } of inspectionHits(text, detector, vault, qr)) out[kind] = (out[kind] ?? 0) + 1;
  return out;
}
