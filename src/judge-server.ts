// The judge server's process (docs/context-block.md "기록만 하는 단계 설계"): llama-server in its
// sandbox (src/sandbox.ts judgeLaunch), started when there is a prompt to judge and closed after
// ten minutes without one. Talked to over HTTP on its Unix socket, one request at a time. The
// recording step only writes down what was judged, so nothing here is on a request's path: a
// failure loses a judgment, never a request, and the proxy never waits on it.
//
// Nothing of a request or a reply goes to the log, nor llama-server's own lines (its verbose ones
// quote the prompt): failures by fixed words and codes only.

import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { request } from 'node:http';
import type { JudgeProblem, Launch } from './sandbox.ts';
import { t } from '../hooks/i18n.mjs';

/** Why a request got no answer. */
export type JudgeFailure =
  | 'unavailable' // not set up, no sandbox, or a start that failed lately
  | 'start-failed' // exited or did not answer before it was ready
  | 'timeout' // gave up on the request and stopped the server
  | 'crashed' // exited while a request was waiting
  | 'closed'
  | 'bad-reply'; // not a JSON answer with status 200, or too long

export type JudgeReply = { json: unknown } | { error: JudgeFailure };

// After a start that failed, requests fail at once for this long instead of trying (and logging) each time.
const RETRY_START_MS = 30_000;
const MAX_REPLY = 1_000_000; // bytes: an answer is a number or two
const POLL_MS = 250;

export interface JudgeServerOptions {
  // What to start, asked at each start (the files can be set up while the proxy runs).
  launch: () => Launch | JudgeProblem;
  socket: string; // where it listens: removed before each start and after it stops
  idleMs?: number; // closed after this long without a request (default ten minutes)
  readyMs?: number; // from the start until it answers /health with 200 (loading the model)
  requestMs?: number; // per request, once it is ready
  spawn?: typeof nodeSpawn;
  log?: (line: string) => void;
}

/** One llama-server, started on the first request and again after it stops. Never rejects. */
export class JudgeServer {
  readonly #launch: () => Launch | JudgeProblem;
  readonly #socket: string;
  readonly #idleMs: number;
  readonly #readyMs: number;
  readonly #requestMs: number;
  readonly #spawn: typeof nodeSpawn;
  readonly #log: (line: string) => void;
  #proc: ChildProcess | undefined;
  #ready = false;
  #idle: NodeJS.Timeout | undefined;
  #noStartUntil = 0;
  #said: string | undefined; // the last failure logged: said again only when it changes
  #closed = false;
  #chain: Promise<unknown> = Promise.resolve();
  #problem: JudgeProblem | undefined;

  constructor(opts: JudgeServerOptions) {
    this.#launch = opts.launch;
    this.#socket = opts.socket;
    this.#idleMs = opts.idleMs ?? 600_000;
    this.#readyMs = opts.readyMs ?? 180_000;
    this.#requestMs = opts.requestMs ?? 600_000;
    this.#spawn = opts.spawn ?? nodeSpawn;
    this.#log = opts.log ?? (() => {});
  }

  /** Why it could not start the last time it tried, when that was something the user must set up. */
  get setupProblem(): JudgeProblem | undefined {
    return this.#problem;
  }

  /** Whether a server process is running now (started and not yet stopped). */
  get running(): boolean {
    return this.#proc !== undefined;
  }

  /** POSTs body as JSON to path, starting the server first when it is not running. */
  post(path: string, body: unknown): Promise<JudgeReply> {
    const run = this.#chain.then(() => this.#post(path, JSON.stringify(body))).catch((): JudgeReply => ({ error: 'bad-reply' }));
    this.#chain = run;
    return run;
  }

  /** Stops the server; requests after this fail as closed. */
  close(): void {
    this.#closed = true;
    this.#stop();
  }

  async #post(path: string, body: string): Promise<JudgeReply> {
    if (this.#closed) return { error: 'closed' };
    clearTimeout(this.#idle);
    const started = await this.#started();
    if (started !== true) return { error: started };
    const proc = this.#proc!;
    const reply = await this.#http('POST', path, body, this.#requestMs);
    if (this.#proc !== proc) return { error: this.#closed ? 'closed' : 'crashed' };
    if (reply === 'timeout') {
      this.#log(`[judge] ${t('judge.timeout')}`);
      this.#stop();
      return { error: 'timeout' };
    }
    this.#idle = setTimeout(() => this.#stop(), this.#idleMs);
    this.#idle.unref();
    if (reply === 'failed' || reply.status !== 200) return { error: 'bad-reply' };
    try {
      return { json: JSON.parse(reply.body) };
    } catch {
      return { error: 'bad-reply' };
    }
  }

  async #started(): Promise<true | JudgeFailure> {
    if (this.#proc && this.#ready) return true;
    if (Date.now() < this.#noStartUntil) return 'unavailable';
    let run: Launch | JudgeProblem;
    try {
      run = this.#launch();
    } catch (err) {
      return this.#notStarted('unavailable', t('judge.launchFailed', (err as Error)?.name ?? 'Error'));
    }
    if ('why' in run) {
      this.#problem = run;
      return this.#notStarted('unavailable', t('judge.notLaunched', run.why, 'folder' in run ? run.folder : ''));
    }
    this.#problem = undefined;
    this.#removeSocket();
    let proc: ChildProcess;
    try {
      proc = this.#spawn(run.command, run.args, { stdio: 'ignore', env: run.env });
    } catch (err) {
      return this.#notStarted('start-failed', t('judge.startError', (err as NodeJS.ErrnoException).code ?? (err as Error).name));
    }
    this.#proc = proc;
    this.#ready = false;
    let exit: string | undefined;
    proc.on('error', (err) => {
      exit = (err as NodeJS.ErrnoException).code ?? err.name;
      this.#gone(proc);
    });
    proc.on('exit', (code, signal) => {
      exit ??= String(code ?? signal);
      this.#gone(proc);
    });
    const until = Date.now() + this.#readyMs;
    while (Date.now() < until) {
      if (this.#proc !== proc) return this.#notStarted('start-failed', t('judge.exited', exit ?? '?'));
      const health = await this.#http('GET', '/health', undefined, Math.max(1, until - Date.now()));
      if (this.#proc !== proc) return this.#notStarted('start-failed', t('judge.exited', exit ?? '?'));
      if (health !== 'failed' && health !== 'timeout' && health.status === 200) {
        this.#ready = true;
        this.#said = undefined;
        return true;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    this.#stop();
    return this.#notStarted('start-failed', t('judge.notReady'));
  }

  #notStarted(why: JudgeFailure, line: string): JudgeFailure {
    if (this.#closed) return 'closed'; // closed while it started: not a failure to say
    if (this.#said !== line) this.#log(`[judge] ${line}`);
    this.#said = line;
    this.#noStartUntil = Date.now() + RETRY_START_MS;
    return why;
  }

  #gone(proc: ChildProcess): void {
    if (this.#proc !== proc) return;
    this.#proc = undefined;
    this.#ready = false;
    clearTimeout(this.#idle);
    this.#removeSocket();
  }

  // Called from the process's events too: a socket path it cannot remove (a folder there, no
  // permission) must not throw out of them and take the proxy down.
  #removeSocket(): void {
    try {
      rmSync(this.#socket, { force: true });
    } catch {
      // the start that follows fails to listen, and says so
    }
  }

  #stop(): void {
    const proc = this.#proc;
    clearTimeout(this.#idle);
    if (!proc) return;
    this.#gone(proc);
    proc.kill('SIGTERM');
    setTimeout(() => proc.kill('SIGKILL'), 3000).unref();
  }

  #http(method: string, path: string, body: string | undefined, timeoutMs: number): Promise<{ status: number; body: string } | 'failed' | 'timeout'> {
    return new Promise((resolve) => {
      const req = request({ socketPath: this.#socket, method, path, headers: body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_REPLY) return req.destroy();
          parts.push(c);
        });
        res.on('end', () => resolve(size > MAX_REPLY ? 'failed' : { status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8') }));
        res.on('error', () => resolve('failed'));
      });
      const timer = setTimeout(() => {
        req.destroy();
        resolve('timeout');
      }, timeoutMs);
      timer.unref();
      req.on('error', () => resolve('failed'));
      req.on('close', () => clearTimeout(timer));
      req.end(body);
    });
  }
}
