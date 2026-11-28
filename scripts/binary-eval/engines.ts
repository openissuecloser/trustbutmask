// binary-eval engines: what turns a corpus file into text. Each engine says which file types it
// reads; a combined engine joins other engines' texts (and adds up their times) without running
// anything again.
//   oracle          the fixture text itself: the detector's ceiling, no extraction loss
//   vision          macOS Vision OCR (accurate, Korean + English, language correction on)
//   vision-raw      the same with language correction off (it may "fix" key-like strings)
//   pdfkit-text     macOS PDFKit text layer
//   pdfkit-ocr      PDFKit pages rendered at 2x, then Vision (correction off)
//   pdfkit-both     pdfkit-text + pdfkit-ocr
//   vision-both     vision + vision-raw
// More engines (tesseract, pdftotext, PDFium, PaddleOCR) are added in later stages.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Fixture } from '../leak-test.ts';
import type { Sample } from './corpus.ts';

export interface Extracted {
  text: string;
  ms: number;
}

export interface Engine {
  name: string;
  reads: ReadonlySet<Sample['type']>;
  /** Engines whose results this one joins (run first). */
  of?: string[];
  run?: (sample: Sample, path: string, fx: Fixture) => Promise<Extracted>;
  close?: () => Promise<void>;
}

/** The fixture files a sample shows, joined as the oracle text. */
export const oracleText = (sample: Sample, fx: Fixture) => sample.sources.map((s) => fx.files[s]).join('\n');

const HELPER_TIMEOUT_MS = 120_000;

/** The long-lived Swift helper (vision.swift), built into the cache on first use. */
class VisionHelper {
  #proc: ChildProcess;
  #next = 1;
  #pending = new Map<number, { resolve: (r: any) => void; timer: NodeJS.Timeout }>();
  /** Why it stopped answering: every later call fails at once with this. */
  dead: string | null = null;

  constructor(bin: string) {
    this.#proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.#proc.on('error', (e) => this.#die(`helper: ${e.message}`));
    this.#proc.stdin!.on('error', (e) => this.#die(`helper stdin: ${e.message}`));
    createInterface({ input: this.#proc.stdout! }).on('line', (line) => {
      let r: any;
      try {
        r = JSON.parse(line);
      } catch {
        return; // not a reply (a framework log line); the call it belongs to times out
      }
      const p = this.#pending.get(r.id);
      if (!p) return;
      this.#pending.delete(r.id);
      clearTimeout(p.timer);
      p.resolve(r);
    });
    this.#proc.on('exit', (code, signal) => this.#die(`helper exited (${signal ?? code})`));
  }

  #die(why: string): void {
    this.dead ??= why;
    for (const p of this.#pending.values()) (clearTimeout(p.timer), p.resolve({ error: why }));
    this.#pending.clear();
  }

  async call(mode: string, path: string, correction: boolean): Promise<Extracted> {
    if (this.dead) throw new Error(`${mode}: ${this.dead}`);
    const id = this.#next++;
    const r: any = await new Promise((resolve) => {
      const timer = setTimeout(() => (this.#pending.delete(id), resolve({ error: 'timeout' })), HELPER_TIMEOUT_MS);
      this.#pending.set(id, { resolve, timer });
      this.#proc.stdin!.write(JSON.stringify({ id, mode, path, correction }) + '\n');
    });
    if (r.error) throw new Error(`${mode}: ${r.error}`);
    return { text: r.text, ms: r.ms };
  }

  async close(): Promise<void> {
    if (this.#proc.exitCode !== null || this.#proc.signalCode !== null) return;
    this.#proc.stdin!.end();
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => (this.#proc.kill('SIGKILL'), resolve()), 5000);
      this.#proc.once('exit', () => (clearTimeout(t), resolve()));
    });
  }
}

/** Builds vision.swift when the binary is missing or older than the source. Null when swiftc is not there. */
export function buildVision(cache: string, log: (s: string) => void): string | null {
  if (process.platform !== 'darwin') return null;
  const src = join(import.meta.dirname, 'vision.swift');
  const bin = join(cache, 'tbm-vision');
  if (existsSync(bin) && statSync(bin).mtimeMs >= statSync(src).mtimeMs) return bin;
  mkdirSync(cache, { recursive: true });
  log('  Vision 도우미 빌드 중(swiftc, 처음 한 번은 1분 안팎)…');
  const r = spawnSync('swiftc', ['-O', '-module-cache-path', join(cache, 'swift-module-cache'), src, '-o', bin], { encoding: 'utf8' });
  if (r.error || r.status !== 0 || !existsSync(bin)) {
    log(`  Vision 도우미를 빌드하지 못함: ${r.error?.message ?? r.stderr.trim().split('\n').slice(-3).join(' / ')}`);
    return null;
  }
  return bin;
}

const IMAGE = new Set<Sample['type']>(['image']);
const PDF = new Set<Sample['type']>(['pdf']);
const BOTH = new Set<Sample['type']>(['image', 'pdf']);

/** Every engine available here, in run order (combined engines after their parts). */
export function engines(cache: string, log: (s: string) => void): Engine[] {
  const list: Engine[] = [{ name: 'oracle', reads: BOTH, run: async (s, _p, fx) => ({ text: oracleText(s, fx), ms: 0 }) }];
  const bin = buildVision(cache, log);
  if (bin) {
    let helper: VisionHelper | undefined;
    // A helper that died is replaced on the next call (one bad file does not fail the rest).
    const h = () => (helper && !helper.dead ? helper : (helper = new VisionHelper(bin)));
    const close = async () => {
      await helper?.close();
      helper = undefined;
    };
    list.push(
      { name: 'vision', reads: IMAGE, run: (_s, p) => h().call('image', p, true), close },
      { name: 'vision-raw', reads: IMAGE, run: (_s, p) => h().call('image', p, false), close },
      { name: 'pdfkit-text', reads: PDF, run: (_s, p) => h().call('pdf-text', p, false), close },
      { name: 'pdfkit-ocr', reads: PDF, run: (_s, p) => h().call('pdf-ocr', p, false), close },
      { name: 'vision-both', reads: IMAGE, of: ['vision', 'vision-raw'] },
      { name: 'pdfkit-both', reads: PDF, of: ['pdfkit-text', 'pdfkit-ocr'] },
    );
  }
  return list;
}

/** Joins the parts' results for a combined engine. */
export function combine(parts: Extracted[]): Extracted {
  return { text: parts.map((p) => p.text).join('\n\f\n'), ms: parts.reduce((a, p) => a + p.ms, 0) };
}
