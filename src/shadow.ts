// The detection model's process for shadow mode (docs/model-shadow.md): inspector/shadow.py in the
// inspector's sandbox (src/sandbox.ts, the model folder readable), one text at a time. Shadow mode
// only watches what already went out, so nothing here is on a request's path: a failure stops the
// candidates, never a request, and the proxy never waits on it.
//
// The spans are the model's as it gave them; which become candidates (length, already known,
// allowed) is decided by the caller. No text and no span goes to the log: errors by code only.

import { spawn, type ChildProcess } from 'node:child_process';
import type { Launch, LaunchProblem } from './sandbox.ts';
import { t } from '../hooks/i18n.mjs';

/** Why a text was not read: shadow.py's own codes and the ways the process itself fails. */
export type ShadowFailure =
  | 'unavailable' // not set up, a package missing, no sandbox, or a sandbox that does not block what it must
  | 'models-missing' // no model files in the model folder
  | 'timeout' // gave up on the text and was restarted
  | 'crashed'
  | 'closed'
  | 'bad-request'
  | 'too-large'
  | 'internal';

/**
 * What a span is read as: a person's name, an address or an organization's name (the first model),
 * or a secret or an internal number (a second model set up for them). shadow.py keeps only the tags
 * of the kinds it is told to keep (TRUSTBUTMASK_SHADOW_KINDS).
 */
export type SpanKind = 'name' | 'address' | 'org' | 'secret' | 'id';
export const SPAN_KINDS: readonly SpanKind[] = ['name', 'address', 'org', 'secret', 'id'];

/** A span the model reads as one of the kinds: UTF-16 offsets into the text, the lowest token probability in it. */
export interface ModelSpan {
  s: number;
  e: number;
  score: number;
  kind: SpanKind;
}

export type ShadowResult = { spans: ModelSpan[] } | { error: ShadowFailure };

const CODES: ReadonlySet<string> = new Set(['bad-request', 'too-large', 'models-missing', 'unavailable', 'internal']);
// After a start that failed, texts fail at once for this long instead of trying (and logging) each time.
const RETRY_START_MS = 30_000;
const MAX_REPLY = 2_000_000; // characters: spans of a 200,000-character text are far fewer

export interface ShadowModelOptions {
  // What to start, asked at each start: the sandboxed shadow.py (src/sandbox.ts inspectorLaunch
  // with script "shadow.py"), or why it cannot start (counted as not set up).
  launch: () => Launch | LaunchProblem;
  timeoutMs?: number; // per text, from when the process starts on it (the first one loads the model)
  log?: (line: string) => void;
}

type Waiting = { resolve: (r: ShadowResult | { ready: true }) => void; timer: NodeJS.Timeout };

/**
 * One long-lived process, one text at a time (a timeout then means this text), started on the
 * first text and started again after it dies or times out. Never rejects.
 */
export class ShadowModel {
  readonly #launch: () => Launch | LaunchProblem;
  readonly #timeoutMs: number;
  readonly #log: (line: string) => void;
  #proc: ChildProcess | undefined;
  #seq = 0;
  #noStartUntil = 0;
  #closed = false;
  #notSetUp = false; // said once while it stays so
  readonly #waiting = new Map<number, Waiting>();
  #chain: Promise<unknown> = Promise.resolve();
  #problem: 'unavailable' | 'models-missing' | undefined;

  constructor(opts: ShadowModelOptions) {
    this.#launch = opts.launch;
    this.#timeoutMs = opts.timeoutMs ?? 120_000;
    this.#log = opts.log ?? (() => {});
  }

  /** Why no text can be read until the user acts, from the last start or text; undefined when it worked or was never tried. */
  get setupProblem(): 'unavailable' | 'models-missing' | undefined {
    return this.#problem;
  }

  /** Starts the process and loads the model: true, or why it is not usable. */
  async start(): Promise<true | ShadowFailure> {
    const r = await this.#queue({ ping: true });
    return 'ready' in r ? true : 'error' in r ? r.error : 'internal';
  }

  /** The spans the model reads as one of its kinds in one text. */
  async spans(text: string): Promise<ShadowResult> {
    // Well-formed: a lone surrogate would fail the whole text in the tokenizer; U+FFFD keeps every offset.
    const r = await this.#queue({ text: text.toWellFormed() });
    if ('ready' in r) return { error: 'internal' };
    return 'spans' in r ? { spans: r.spans.filter((n) => n.e <= text.length) } : r;
  }

  /** Ends the process: its input closes so it exits on its own, killed if it has not after a moment. */
  close(): void {
    this.#closed = true;
    const proc = this.#proc;
    if (!proc) return;
    this.#gone(proc, 'closed');
    proc.stdin!.end();
    setTimeout(() => proc.kill('SIGKILL'), 3000).unref();
  }

  #queue(req: Record<string, unknown>): Promise<ShadowResult | { ready: true }> {
    const run = this.#chain
      .then(() => this.#send(req))
      .catch((): ShadowResult => ({ error: 'internal' }))
      .then((r) => {
        if (!('error' in r)) this.#problem = undefined;
        else if (r.error === 'unavailable' || r.error === 'models-missing') this.#problem = r.error;
        return r;
      });
    this.#chain = run;
    return run;
  }

  #send(req: Record<string, unknown>): Promise<ShadowResult | { ready: true }> {
    if (this.#closed) return Promise.resolve({ error: 'closed' });
    const proc = this.#process();
    if (!proc) return Promise.resolve({ error: 'unavailable' });
    const id = ++this.#seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#log(`[shadow] ${t('shadow.timeout')}`);
        this.#waiting.delete(id);
        resolve({ error: 'timeout' });
        this.#gone(proc, 'crashed');
        proc.kill('SIGKILL');
      }, this.#timeoutMs);
      timer.unref();
      this.#waiting.set(id, { resolve, timer });
      proc.stdin!.write(JSON.stringify({ id, ...req }) + '\n');
    });
  }

  #notReady(line: string): void {
    if (!this.#notSetUp) this.#log(line);
    this.#notSetUp = true;
    this.#problem = 'unavailable';
    this.#noStartUntil = Date.now() + RETRY_START_MS;
  }

  #process(): ChildProcess | undefined {
    if (this.#proc) return this.#proc;
    if (Date.now() < this.#noStartUntil) return undefined;
    let run: Launch | LaunchProblem;
    try {
      run = this.#launch();
    } catch (err) {
      this.#notReady(`[shadow] ${t('shadow.launchFailed', (err as Error)?.name ?? 'Error')}`);
      return undefined;
    }
    if ('why' in run) {
      this.#notReady(`[shadow] ${t('shadow.notLaunched', run.why)}`);
      return undefined;
    }
    let proc: ChildProcess;
    try {
      proc = spawn(run.command, run.args, { stdio: ['pipe', 'pipe', 'pipe'], env: run.env });
    } catch {
      this.#notReady(`[shadow] ${t('shadow.startFailed')}`);
      return undefined;
    }
    this.#proc = proc;
    const lines = { parts: [] as string[], size: 0, answered: false };
    proc.stdout!.setEncoding('utf8');
    proc.stdout!.on('data', (chunk: string) => {
      if (this.#proc === proc) this.#read(proc, lines, chunk);
    });
    proc.stderr!.setEncoding('utf8');
    // Only lines with a known source go to the log as they are: shadow.py's own (names and fixed
    // words) and the sandbox tool's. Anything else (a panic in the tokenizer's Rust code quotes the
    // text it was given) is said once per process in fixed words.
    let unknownSaid = false;
    proc.stderr!.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (!line.trim()) continue;
        if (/^(?:shadow|bwrap|sandbox-exec): /.test(line)) this.#log(`[shadow] ${line.trimEnd()}`);
        else if (!unknownSaid) {
          unknownSaid = true;
          this.#log(`[shadow] ${t('shadow.unknownLine')}`);
        }
      }
    });
    proc.stdin!.on('error', () => {});
    proc.on('error', (err) => {
      this.#notReady(`[shadow] ${t('shadow.startError', (err as NodeJS.ErrnoException).code ?? err.name)}`);
      this.#gone(proc, 'unavailable');
    });
    proc.on('close', (code) => {
      if (this.#proc === proc && !lines.answered) {
        this.#notReady(`[shadow] ${t('shadow.exited', code)}`);
        this.#gone(proc, 'unavailable');
      }
      this.#gone(proc, 'crashed');
    });
    return proc;
  }

  #read(proc: ChildProcess, lines: { parts: string[]; size: number; answered: boolean }, chunk: string): void {
    const tooLong = (n: number) => {
      if (n <= MAX_REPLY) return false;
      this.#log(`[shadow] ${t('shadow.tooLong')}`);
      this.#gone(proc, 'internal');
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
      // Only a reply to a text waiting counts as started: a library's line before dying is no answer.
      if (this.#line(line)) lines.answered = true;
      if (this.#proc !== proc) return;
    }
    if (!chunk || tooLong(lines.size + chunk.length)) return;
    lines.parts.push(chunk);
    lines.size += chunk.length;
  }

  /** One reply line: true when it answered a text waiting. */
  #line(line: string): boolean {
    let msg: { id?: unknown; spans?: unknown; error?: unknown; ready?: unknown };
    try {
      msg = JSON.parse(line);
    } catch {
      return false; // a library printing to stdout; the text it hides times out
    }
    if (typeof msg !== 'object' || msg === null) return false; // `null` too: reading its id would throw out of the stdout handler, ending the proxy
    const w = typeof msg.id === 'number' ? this.#waiting.get(msg.id) : undefined;
    if (!w) return false;
    this.#waiting.delete(msg.id as number);
    clearTimeout(w.timer);
    if (msg.ready === true) {
      this.#notSetUp = false;
      w.resolve({ ready: true });
    } else if (Array.isArray(msg.spans)) {
      this.#notSetUp = false;
      const spans = msg.spans.filter(
        (n): n is ModelSpan =>
          typeof n === 'object' && n !== null && Number.isInteger(n.s) && Number.isInteger(n.e) && n.s >= 0 && n.e > n.s && typeof n.score === 'number' && SPAN_KINDS.includes(n.kind),
      );
      w.resolve({ spans: spans.map(({ s, e, score, kind }) => ({ s, e, score, kind })) });
    } else {
      const error = typeof msg.error === 'string' && CODES.has(msg.error) ? (msg.error as ShadowFailure) : 'internal';
      w.resolve({ error });
      // shadow.py exits after this one (a package missing, a sandbox that does not hold): not
      // started again for a while, as when it cannot start, instead of on every text.
      if (error === 'unavailable' && this.#proc) {
        this.#notReady(`[shadow] ${t('shadow.unusable')}`);
        this.#gone(this.#proc, 'unavailable');
      }
      // No model (not set up yet, or one this program cannot read): this process is let go and the
      // next one started after a while, not on every text. A new process is a new sandbox: a model
      // folder made meanwhile (npm run shadow-setup) is bound then (Linux binds at start).
      if (error === 'models-missing' && this.#proc) {
        const proc = this.#proc;
        this.#noStartUntil = Date.now() + RETRY_START_MS;
        this.#gone(proc, 'models-missing');
        proc.stdin!.end();
        proc.kill();
      }
    }
    return true;
  }

  #gone(proc: ChildProcess, why: ShadowFailure): void {
    if (this.#proc !== proc) return;
    this.#proc = undefined;
    for (const [id, w] of this.#waiting) {
      clearTimeout(w.timer);
      w.resolve({ error: why });
      this.#waiting.delete(id);
    }
  }
}
