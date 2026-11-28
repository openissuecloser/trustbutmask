// A minimal Chrome DevTools Protocol client over --remote-debugging-pipe (fds 3 and 4, messages
// separated by NUL): no port is opened, so it runs where local binding is not allowed.
// Used by the binary-eval corpus to render screenshots and PDFs.

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';

const CANDIDATES = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
  : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];

const CALL_TIMEOUT_MS = 60_000;

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class Chrome {
  #proc: ChildProcess;
  #out: Writable;
  #next = 1;
  #pending = new Map<number, Pending>();
  #listeners = new Set<(msg: any) => void>();
  #profile: string;
  #closed = false;

  private constructor(proc: ChildProcess, profile: string) {
    this.#proc = proc;
    this.#profile = profile;
    this.#out = proc.stdio[3] as Writable;
    const input = proc.stdio[4] as Readable;
    let buf = Buffer.alloc(0);
    input.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      let i: number;
      while ((i = buf.indexOf(0)) >= 0) {
        const msg = JSON.parse(buf.subarray(0, i).toString('utf8'));
        buf = buf.subarray(i + 1);
        this.#dispatch(msg);
      }
    });
    proc.on('exit', () => this.#fail(new Error('Chrome exited')));
  }

  /** Starts headless Chrome (CHROME sets the path; an empty value counts as unset). */
  static async launch(cacheDir: string): Promise<Chrome> {
    const chromes = process.env.CHROME ? [process.env.CHROME] : CANDIDATES;
    for (const path of chromes) {
      const profile = mkdtempSync(join(cacheDir, 'chrome-'));
      const proc = spawn(path, [
        '--headless', '--remote-debugging-pipe', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
        '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--font-render-hinting=none',
        `--user-data-dir=${profile}`, 'about:blank',
      ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
      const started = await new Promise<boolean>((resolve) => {
        proc.once('error', () => resolve(false));
        proc.once('spawn', () => resolve(true));
      });
      if (!started) {
        rmSync(profile, { recursive: true, force: true });
        continue;
      }
      const c = new Chrome(proc, profile);
      try {
        await c.send('Browser.getVersion');
        return c;
      } catch {
        // Started but not answering (or exited): stop it and try the next candidate.
        proc.kill('SIGKILL');
        await c.close().catch(() => {});
      }
    }
    throw new Error(`Chrome을 찾지 못했습니다(찾아본 곳: ${chromes.join(', ')}). CHROME=/path/to/chrome으로 경로를 지정하세요.`);
  }

  #dispatch(msg: any): void {
    if (msg.id !== undefined) {
      const p = this.#pending.get(msg.id);
      if (!p) return;
      this.#pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result);
      return;
    }
    for (const l of this.#listeners) l(msg);
  }

  #fail(e: Error): void {
    this.#closed = true;
    for (const p of this.#pending.values()) (clearTimeout(p.timer), p.reject(e));
    this.#pending.clear();
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    if (this.#closed) return Promise.reject(new Error('Chrome is closed'));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, CALL_TIMEOUT_MS);
      this.#pending.set(id, { resolve, reject, timer });
      this.#out.write(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }) + '\0');
    });
  }

  /** Resolves with the first event of that method on the session; cancel() drops the listener unfired. */
  once(method: string, sessionId: string): { event: Promise<any>; cancel: () => void } {
    let l: (msg: any) => void = () => {};
    const event = new Promise((resolve) => {
      l = (msg: any) => {
        if (msg.method === method && msg.sessionId === sessionId) {
          this.#listeners.delete(l);
          resolve(msg.params);
        }
      };
      this.#listeners.add(l);
    });
    return { event, cancel: () => this.#listeners.delete(l) };
  }

  /** A new page; returns its session. */
  async page(): Promise<Page> {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    await this.send('Page.enable', {}, sessionId);
    return new Page(this, sessionId, targetId);
  }

  async close(): Promise<void> {
    if (!this.#closed) {
      await this.send('Browser.close').catch(() => {});
      this.#closed = true;
    }
    await new Promise<void>((resolve) => {
      if (this.#proc.exitCode !== null || this.#proc.signalCode !== null) return resolve();
      const t = setTimeout(() => (this.#proc.kill('SIGKILL'), resolve()), 5000);
      this.#proc.once('exit', () => (clearTimeout(t), resolve()));
    });
    rmSync(this.#profile, { recursive: true, force: true });
  }
}

export class Page {
  readonly chrome: Chrome;
  readonly session: string;
  readonly target: string;

  constructor(chrome: Chrome, session: string, target: string) {
    this.chrome = chrome;
    this.session = session;
    this.target = target;
  }

  send(method: string, params: object = {}): Promise<any> {
    return this.chrome.send(method, params, this.session);
  }

  /** Loads the HTML and waits for the load event (fonts included). */
  async load(html: string): Promise<void> {
    const loaded = this.chrome.once('Page.loadEventFired', this.session);
    try {
      const { frameTree } = await this.send('Page.getFrameTree');
      await this.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
      // setDocumentContent may not fire a load event for about:blank; wait for fonts and images either way.
      await Promise.race([loaded.event, new Promise((r) => setTimeout(r, 300))]);
    } finally {
      loaded.cancel();
    }
    await this.eval('Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]).then(() => true)');
  }

  /** Runs this script's own expression in the page (CDP Runtime.evaluate; pages hold only generated HTML). */
  async eval(expression: string): Promise<any> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }

  async close(): Promise<void> {
    await this.chrome.send('Target.closeTarget', { targetId: this.target }).catch(() => {});
  }
}
