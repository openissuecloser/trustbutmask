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
//   tesseract       tesseract CLI, kor+eng (brew install tesseract tesseract-lang)
//   paddle5-ko      RapidOCR: PP-OCRv5 server detection + Korean PP-OCRv5 recognition (ONNX Runtime)
//   paddle6         RapidOCR: PP-OCRv6 medium detection + recognition (multilingual, no Korean)
//   pdftotext       poppler pdftotext, reading order (brew install poppler)
//   pdftotext-layout  the same with -layout (columns kept with spaces)
//   pdfium-text     PDFium text layer (pypdfium2)
//   pdfjs-text      pdf.js getTextContent, a new line at each hasEOL
//   pdfium-ocr      PDFium pages rendered at 2x, then paddle5-ko
//   poppler-ocr     pdftoppm at 144 dpi, then tesseract
//   pdfium-both, poppler-both   text + OCR of the same stack
//   inspector       what the proxy ships: inspector/inspector.py (paddle5-ko with dashes normalised,
//                   alpha composited; PDFs as pdfium-both; QR codes decoded), in the npm run
//                   inspector-setup venv. With oracle, the only one that reads the QR samples.
//   paddle5-ko-m, ko6-small, ko6-tiny, v6-medium, myna, indra, pleias, ocria, easyocr, glm-ocr,
//   paddlevl, paddlevl-spot
//                   other OCR engines tried for images (scripts/binary-eval/candidates.py, where
//                   each is set up), and paddle5-ko-m+v6, ko6-small+v6: two of them read together.
//                   Only run when named with --engine.
// Engines that need something not installed are left out. tesseract and poppler come from PATH;
// RapidOCR and PDFium from a Python venv at .cache/binary-eval/py (see ocr_helper.py); pdf.js
// from .cache/binary-eval/node (npm install --prefix .cache/binary-eval/node pdfjs-dist). None of
// them is a project dependency: the measurement only.

import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { defaultInspectorVenv } from '../../src/config.ts';
import { decodedForms } from '../../src/decode.ts';
import { Inspector, tidyOcr, type Inspection } from '../../src/inspect.ts';
import { inspectorLaunch } from '../../src/sandbox.ts';
import type { Fixture } from '../leak-test.ts';
import type { Sample } from './corpus.ts';

export interface Extracted {
  text: string;
  ms: number;
}

export interface Engine {
  name: string;
  reads: ReadonlySet<Sample['type']>;
  /** Run only when named with --engine (the OCR candidates, set up for a comparison only). */
  byName?: boolean;
  /** Engines whose results this one joins (run first). */
  of?: string[];
  run?: (sample: Sample, path: string, fx: Fixture) => Promise<Extracted>;
  close?: () => Promise<void>;
}

/** A QR code's content as the proxy reads it (inspectionHits): as is, and each decoded form that differs. */
const qrForms = (q: string) => decodedForms(q);

/** The fixture files a sample shows, joined as the oracle text; for a QR sample, what its codes hold. */
export const oracleText = (sample: Sample, fx: Fixture) => (sample.qr ? sample.qr.flatMap(qrForms).join('\n\f\n') : sample.sources.map((s) => fx.files[s]).join('\n'));

const HELPER_TIMEOUT_MS = 120_000;

/** A long-lived helper speaking one JSON request and reply per line (vision.swift, ocr_helper.py). */
class LineHelper {
  #proc: ChildProcess;
  #next = 1;
  #pending = new Map<number, { resolve: (r: any) => void; timer: NodeJS.Timeout }>();
  /** Why it stopped answering: every later call fails at once with this. */
  dead: string | null = null;

  constructor(cmd: string, args: string[] = []) {
    this.#proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'] });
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

  async call(mode: string, path: string, extra: object = {}): Promise<Extracted> {
    if (this.dead) throw new Error(`${mode}: ${this.dead}`);
    const id = this.#next++;
    const r: any = await new Promise((resolve) => {
      const timer = setTimeout(() => (this.#pending.delete(id), resolve({ error: 'timeout' })), HELPER_TIMEOUT_MS);
      this.#pending.set(id, { resolve, timer });
      this.#proc.stdin!.write(JSON.stringify({ id, mode, path, ...extra }) + '\n');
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
// QR samples (images and a PDF page): only what reads QR codes, so far the inspector.
const WITH_QR = new Set<Sample['type']>(['image', 'pdf', 'qr']);
// Corpus file extension → the media type Claude Code would send it as.
const MEDIA: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

/** One helper process shared by a group of engines, replaced when it dies (one bad file does not fail the rest). */
function helperGroup(cmd: string, args: string[] = []) {
  let helper: LineHelper | undefined;
  return {
    call: (mode: string, path: string, extra: object = {}) => (helper && !helper.dead ? helper : (helper = new LineHelper(cmd, args))).call(mode, path, extra),
    close: async () => {
      await helper?.close();
      helper = undefined;
    },
  };
}

const CLI_TIMEOUT_MS = 120_000;

/** A command's stdout; the time includes starting it (as a CLI is used). */
function cli(cmd: string, args: string[]): Promise<Extracted> {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: 'utf8', timeout: CLI_TIMEOUT_MS, maxBuffer: 64 << 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd}: ${stderr.trim().split('\n').pop() || err.message}`));
      else resolve({ text: stdout, ms: performance.now() - t0 });
    });
  });
}

const onPath = (cmd: string) => spawnSync('/bin/sh', ['-c', `command -v ${cmd}`]).status === 0;

/** pdf.js text: items in content order, a line break at each hasEOL, pages apart. */
async function pdfjsEngine(dir: string): Promise<Engine['run']> {
  const pdfjs = await import(pathToFileURL(join(dir, 'legacy', 'build', 'pdf.mjs')).href);
  const cMapUrl = pathToFileURL(join(dir, 'cmaps') + '/').href;
  const standardFontDataUrl = pathToFileURL(join(dir, 'standard_fonts') + '/').href;
  return async (_s, path) => {
    const t0 = performance.now();
    const task = pdfjs.getDocument({ data: new Uint8Array(readFileSync(path)), cMapUrl, cMapPacked: true, standardFontDataUrl, verbosity: 0 });
    const pages: string[] = [];
    try {
      const doc = await task.promise;
      for (let i = 1; i <= doc.numPages; i++) {
        const content = await (await doc.getPage(i)).getTextContent();
        pages.push(content.items.map((it: any) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''));
      }
    } finally {
      await task.destroy();
    }
    return { text: pages.join('\n\f\n'), ms: performance.now() - t0 };
  };
}

// OCR engines tried beside the shipped one (candidates.py): the venv each runs in (under the cache
// folder), a module that venv must have, and a file its models must have (under cand/models).
const CANDIDATES: { name: string; venv: string; module: string; model?: string }[] = [
  { name: 'paddle5-ko-m', venv: 'py', module: 'rapidocr' },
  { name: 'ko6-small', venv: 'py', module: 'rapidocr', model: 'ko6-small/model.onnx' },
  { name: 'ko6-tiny', venv: 'py', module: 'rapidocr', model: 'ko6-tiny/model.onnx' },
  { name: 'v6-medium', venv: 'py', module: 'rapidocr' },
  { name: 'myna', venv: 'cand/myna', module: 'myna_ocr', model: 'myna/det.onnx' },
  { name: 'indra', venv: 'cand/indra', module: 'indra_ocr', model: 'indra/det.onnx' },
  { name: 'pleias', venv: 'cand/pleias', module: 'onnxruntime', model: 'pleias/onnx/det.onnx' },
  { name: 'ocria', venv: 'cand/liteparse', module: 'liteparse', model: 'ocria/ocria-nano/det.onnx' },
  { name: 'easyocr', venv: 'cand/easyocr', module: 'easyocr', model: 'easyocr/craft_mlt_25k.pth' },
  { name: 'glm-ocr', venv: 'cand/mlx', module: 'mlx_vlm', model: 'glm-ocr/model.safetensors' },
  { name: 'paddlevl', venv: 'cand/mlx', module: 'mlx_vlm', model: 'paddlevl/model.safetensors' },
  { name: 'paddlevl-spot', venv: 'cand/mlx', module: 'mlx_vlm', model: 'paddlevl/model.safetensors' },
];
// Two readings of one image joined, as reading it with both models would give.
const CANDIDATE_PAIRS: [string, string[]][] = [
  ['paddle5-ko-m+v6', ['paddle5-ko-m', 'v6-medium']],
  ['ko6-small+v6', ['ko6-small', 'v6-medium']],
];

/** The candidates set up here: their text with its tidied form added, as the inspector engine's is. */
function candidates(cache: string): Engine[] {
  const models = join(cache, 'cand', 'models');
  const helpers = new Map<string, ReturnType<typeof helperGroup>>();
  const list: Engine[] = [];
  for (const c of CANDIDATES) {
    const python = join(cache, c.venv, 'bin', 'python');
    if (!existsSync(python) || (c.model && !existsSync(join(models, c.model)))) continue;
    // Found, not imported (see below).
    if (spawnSync(python, ['-I', '-c', `import importlib.util as u, sys; sys.exit(u.find_spec(${JSON.stringify(c.module)}) is None)`]).status !== 0) continue;
    const helper = helpers.get(python) ?? helperGroup(python, ['-I', join(import.meta.dirname, 'candidates.py'), models]);
    helpers.set(python, helper);
    list.push({
      name: c.name, reads: IMAGE, byName: true, close: helper.close, run: async (_s, p) => {
        const r = await helper.call(c.name, p);
        const tidied = tidyOcr(r.text);
        return { text: tidied === r.text ? r.text : `${r.text}\n${tidied}`, ms: r.ms };
      },
    });
  }
  const have = new Set(list.map((e) => e.name));
  for (const [name, of] of CANDIDATE_PAIRS) if (of.every((n) => have.has(n))) list.push({ name, reads: IMAGE, byName: true, of });
  return list;
}

/** Every engine available here, in run order (combined engines after their parts). */
export async function engines(cache: string, log: (s: string) => void): Promise<Engine[]> {
  const list: Engine[] = [{ name: 'oracle', reads: WITH_QR, run: async (s, _p, fx) => ({ text: oracleText(s, fx), ms: 0 }) }];
  const bin = buildVision(cache, log);
  if (bin) {
    const v = helperGroup(bin);
    list.push(
      { name: 'vision', reads: IMAGE, run: (_s, p) => v.call('image', p, { correction: true }), close: v.close },
      { name: 'vision-raw', reads: IMAGE, run: (_s, p) => v.call('image', p, { correction: false }), close: v.close },
      { name: 'pdfkit-text', reads: PDF, run: (_s, p) => v.call('pdf-text', p), close: v.close },
      { name: 'pdfkit-ocr', reads: PDF, run: (_s, p) => v.call('pdf-ocr', p, { correction: false }), close: v.close },
      { name: 'vision-both', reads: IMAGE, of: ['vision', 'vision-raw'] },
      { name: 'pdfkit-both', reads: PDF, of: ['pdfkit-text', 'pdfkit-ocr'] },
    );
  }
  const tesseract = onPath('tesseract');
  if (tesseract) list.push({ name: 'tesseract', reads: IMAGE, run: (_s, p) => cli('tesseract', [p, '-', '-l', 'kor+eng']) });
  if (onPath('pdftotext')) {
    list.push(
      { name: 'pdftotext', reads: PDF, run: (_s, p) => cli('pdftotext', ['-enc', 'UTF-8', p, '-']) },
      { name: 'pdftotext-layout', reads: PDF, run: (_s, p) => cli('pdftotext', ['-layout', '-enc', 'UTF-8', p, '-']) },
    );
    if (tesseract && onPath('pdftoppm')) {
      list.push({
        name: 'poppler-ocr', reads: PDF, run: async (_s, p) => {
          const t0 = performance.now();
          const tmp = mkdtempSync(join(cache, 'ppm-'));
          try {
            await cli('pdftoppm', ['-r', '144', '-png', p, join(tmp, 'page')]);
            const texts: string[] = [];
            for (const f of readdirSync(tmp).sort()) texts.push((await cli('tesseract', [join(tmp, f), '-', '-l', 'kor+eng'])).text);
            return { text: texts.join('\n\f\n'), ms: performance.now() - t0 };
          } finally {
            rmSync(tmp, { recursive: true, force: true });
          }
        },
      }, { name: 'poppler-both', reads: PDF, of: ['pdftotext', 'poppler-ocr'] });
    }
  }
  const python = join(cache, 'py', 'bin', 'python');
  // Found, not imported: importing ONNX Runtime here would start its telemetry.
  if (existsSync(python) && spawnSync(python, ['-I', '-c', 'import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in ("rapidocr", "pypdfium2", "onnxruntime")))']).status === 0) {
    const py = helperGroup(python, ['-I', join(import.meta.dirname, 'ocr_helper.py')]);
    list.push(
      { name: 'paddle5-ko', reads: IMAGE, run: (_s, p) => py.call('paddle5-ko', p), close: py.close },
      { name: 'paddle6', reads: IMAGE, run: (_s, p) => py.call('paddle6', p), close: py.close },
      { name: 'pdfium-text', reads: PDF, run: (_s, p) => py.call('pdfium-text', p), close: py.close },
      { name: 'pdfium-ocr', reads: PDF, run: (_s, p) => py.call('pdfium-ocr', p), close: py.close },
      { name: 'pdfium-both', reads: PDF, of: ['pdfium-text', 'pdfium-ocr'] },
    );
  } else log('  RapidOCR·PDFium 엔진 없음(.cache/binary-eval/py, ocr_helper.py 머리 주석 참고)');
  list.push(...candidates(cache));
  // What the proxy ships (config "inspectBinary"): inspector/inspector.py through src/inspect.ts (openInspector).
  const ins = openInspector(log);
  if (ins) {
    list.push({
      name: 'inspector', reads: WITH_QR, close: ins.close, run: async (_s, p) => {
        const t0 = performance.now();
        const r = await ins.inspect(p);
        if ('error' in r) throw new Error(`inspector: ${r.error}`);
        // What the proxy reads: the text, its tidied form and each QR code's content, as is and
        // URL-decoded. The judge runs the detector on the whole, while inspectionFindings runs it on
        // each code apart: a key word in the OCR text could find a value in a code here that the
        // proxy would not (none of the corpus's screens has one next to a code).
        const tidied = tidyOcr(r.text);
        const text = tidied === r.text ? r.text : `${r.text}\n${tidied}`;
        const codes = (r.qr ?? []).flatMap(qrForms);
        return { text: [text, ...codes].join('\n\f\n'), ms: performance.now() - t0 };
      },
    });
  } else log('  inspector 엔진 없음(npm run inspector-setup)');
  const pdfjsDir = join(cache, 'node', 'node_modules', 'pdfjs-dist');
  if (existsSync(pdfjsDir)) list.push({ name: 'pdfjs-text', reads: PDF, run: await pdfjsEngine(pdfjsDir) });
  else log('  pdf.js 엔진 없음(npm install --prefix .cache/binary-eval/node pdfjs-dist)');
  return list;
}

/**
 * The inspector the proxy ships, in the npm run inspector-setup venv and the proxy's sandbox
 * (src/sandbox.ts; no proxy listens here: port 9, the check's route out stays), reading a corpus
 * file as the proxy would. Undefined when it is not set up.
 */
export function openInspector(log: (s: string) => void): { inspect: (path: string) => Promise<Inspection>; close: () => Promise<void> } | undefined {
  const python = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
  if (!existsSync(python)) return undefined;
  const repo = join(import.meta.dirname, '..', '..');
  const ins = new Inspector({ command: python, args: [], launch: () => inspectorLaunch({ python, repo, port: 9, env: process.env }), log });
  return {
    inspect: (path) => ins.inspect(MEDIA[extname(path).slice(1)] ?? 'other', readFileSync(path).toString('base64')),
    close: async () => ins.close(),
  };
}

/** Joins the parts' results for a combined engine. */
export function combine(parts: Extracted[]): Extracted {
  return { text: parts.map((p) => p.text).join('\n\f\n'), ms: parts.reduce((a, p) => a + p.ms, 0) };
}
