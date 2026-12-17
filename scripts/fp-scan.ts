// `npm run fp-scan -- [--base <ref>] [--json] [folder...]`: false-positive regression check for
// detection rules. Runs the detector at <ref> (default HEAD) and the working tree's src/detect.ts
// over every text file under the folders (default: the global node_modules, `npm root -g`) and
// lists the values newly found and no longer found. Exit 1 if anything is newly found, 2 if the
// scan could not run. Values are never printed as is: only their shape (two leading characters,
// none for a secret) and a context with digits as # and every token of 6+ letters or digits cut
// to its first two characters, since this output tends to get pasted into a conversation.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { printHelp } from './help.ts';
import type { Hit } from '../src/detect.ts';

export interface DetectorLike {
  detect(text: string): Hit[];
}

export interface Change {
  file: string;
  kind: string;
  /** The value's shape: up to 2 leading non-digit characters (none for a secret), then digits as #, letters as x/X. */
  shape: string;
  length: number;
  context: string;
}

export interface Result {
  files: number;
  added: Change[];
  gone: Change[];
}

const REPO = fileURLToPath(new URL('..', import.meta.url));
export const MAX_FILE = 4 * 1024 * 1024;
const BINARY = new Set(
  '.png .jpg .jpeg .gif .webp .ico .icns .bmp .tif .tiff .woff .woff2 .ttf .otf .eot .zip .gz .tgz .bz2 .xz .zst .br .7z .rar .tar .node .wasm .pdf .mp4 .mp3 .wav .ogg .mov .so .dylib .a .o .jar .class .exe .dll .bin .lockb .sqlite .db .map'
    .split(' '),
);

export function parseArgs(argv: string[]): { base: string; json: boolean; roots: string[] } {
  let base = 'HEAD';
  let json = false;
  const roots: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') {
      if (!argv[i + 1]) throw new Error('--base 뒤에 git ref가 필요합니다');
      base = argv[++i];
    } else if (a.startsWith('--base=')) base = a.slice(7);
    else if (a === '--json') json = true;
    else if (a.startsWith('--')) throw new Error(`모르는 옵션입니다: ${a}`);
    else roots.push(a);
  }
  return { base, json, roots };
}

/**
 * Extracts src/ as of `ref` into a new temp folder and returns that folder. Relative imports
 * inside it resolve within it, so it never mixes with the working tree's src/. hooks/ comes along:
 * src imports the text table (hooks/i18n.mjs), the detector's messages included.
 */
export function extractBase(ref: string, repo = REPO): string {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-fp-'));
  try {
    const tar = execFileSync('git', ['-C', repo, 'archive', '--format=tar', ref, 'src', 'hooks'], { maxBuffer: 256 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', dir], { input: tar });
    // Module type for the .ts files, as the repo's package.json gives it.
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
    if (!existsSync(join(dir, 'src', 'detect.ts'))) throw new Error(`${ref}에 src/detect.ts가 없습니다`);
    return dir;
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

export async function loadDetector(srcDir: string): Promise<new () => DetectorLike> {
  const mod = await import(pathToFileURL(join(srcDir, 'detect.ts')).href);
  // No time limit (src/deadline.ts, a tree from before it has none): a big file is to be scanned, not cut.
  const deadline = join(srcDir, 'deadline.ts');
  if (existsSync(deadline)) (await import(pathToFileURL(deadline).href)).setTiming(null);
  return mod.Detector;
}

/** Text files under root: no symbolic links, no .git, no binary extensions, NUL bytes or big files. */
export function* walkFiles(root: string): Generator<{ path: string; text: string }> {
  let st;
  try {
    st = lstatSync(root);
  } catch {
    return;
  }
  if (st.isFile()) {
    const text = readText(root, st.size);
    if (text !== null) yield { path: root, text };
    return;
  }
  if (!st.isDirectory()) return;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const p = join(root, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (e.name !== '.git') yield* walkFiles(p);
    } else if (e.isFile() && !BINARY.has(extname(e.name).toLowerCase())) {
      let size;
      try {
        size = statSync(p).size;
      } catch {
        continue;
      }
      const text = readText(p, size);
      if (text !== null) yield { path: p, text };
    }
  }
}

function readText(path: string, size: number): string | null {
  if (size === 0 || size > MAX_FILE) return null;
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  return text.includes('\u0000') ? null : text;
}

const key = (h: Hit) => `${h.kind}\u0001${h.value}`;

/** Hits in `next` not in `prev` (same kind and value), and the other way round. */
export function diffHits(prev: Hit[], next: Hit[]): { added: Hit[]; gone: Hit[] } {
  const p = new Set(prev.map(key));
  const n = new Set(next.map(key));
  return { added: next.filter((h) => !p.has(key(h))), gone: prev.filter((h) => !n.has(key(h))) };
}

/** Up to 2 leading non-digit characters as written (none for a secret), then digits → #, letters → x/X. */
export function shapeOf(value: string, kind = ''): string {
  const head = kind === 'SECRET' ? '' : /^[^\d]{0,2}/.exec(value)![0];
  const rest = value
    .slice(head.length)
    .replace(/\d/g, '#')
    .replace(/[\p{L}\p{M}]/gu, (c) => (/\p{Lu}/u.test(c) ? 'X' : 'x'));
  const s = head + rest;
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

/** A token of 6+ letters or digits: its first 2 characters, the rest as x/#, at most 12 characters shown. */
const blurToken = (t: string): string => {
  const rest = t.slice(2).replace(/\d/g, '#').replace(/[^#]/g, 'x');
  const s = t.slice(0, 2) + rest;
  return s.length > 12 ? `${s.slice(0, 12)}…` : s;
};

/** Surrounding text with the value as «shape», emails as …@…, tokens of 6+ characters blurred and digits as #. */
export function maskedContext(text: string, value: string, radius = 40, kind = ''): string {
  const i = text.indexOf(value);
  if (i < 0) return '';
  const blur = (s: string) =>
    s
      .replace(/[^\s"'<>@]+@[^\s"'<>@]+/g, '…@…')
      .replace(/[\p{L}\p{N}\p{M}_]{6,}/gu, blurToken)
      .replace(/\d/g, '#')
      .replace(/\s+/g, ' ');
  const before = blur(text.slice(Math.max(0, i - radius), i));
  const after = blur(text.slice(i + value.length, i + value.length + radius));
  return `${before}«${shapeOf(value, kind)}»${after}`;
}

function change(file: string, text: string, h: Hit): Change {
  return { file, kind: h.kind, shape: shapeOf(h.value, h.kind), length: h.value.length, context: maskedContext(text, h.value, 40, h.kind) };
}

export function scan(
  roots: string[],
  prev: DetectorLike,
  next: DetectorLike,
  progress?: (files: number, path: string) => void,
): Result {
  const result: Result = { files: 0, added: [], gone: [] };
  for (const root of roots) {
    for (const { path, text } of walkFiles(root)) {
      result.files++;
      progress?.(result.files, path);
      const d = diffHits(prev.detect(text), next.detect(text));
      for (const h of d.added) result.added.push(change(path, text, h));
      for (const h of d.gone) result.gone.push(change(path, text, h));
    }
  }
  return result;
}

export function countByKind(changes: Change[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of changes) out[c.kind] = (out[c.kind] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
}

/** `file` relative to the scanned folder that holds it (prefixed by that folder's name when there are several), else as is. */
export function shortPath(file: string, roots: readonly string[]): string {
  for (const root of roots) {
    const rel = relative(root, file);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return roots.length > 1 ? join(basename(root), rel) : rel;
  }
  return file;
}

export function formatReport(r: Result, base: string, roots: readonly string[] = []): string {
  const kinds = (cs: Change[]) =>
    Object.entries(countByKind(cs))
      .map(([k, n]) => `${k} ${n}`)
      .join(', ') || '-';
  const lines = [
    `기준 ${base} → 작업 트리, 훑은 파일 ${r.files}개${roots.length ? ` (${roots.join(', ')} 아래)` : ''}`,
    `새로 잡힘 ${r.added.length} / 사라짐 ${r.gone.length}`,
    `  새로 잡힘: ${kinds(r.added)}`,
    `  사라짐: ${kinds(r.gone)}`,
  ];
  for (const [tag, cs] of [['NEW', r.added], ['GONE', r.gone]] as const) {
    for (const c of cs) lines.push(`${tag} ${c.kind} ${shortPath(c.file, roots)} [len ${c.length}] ${c.context}`);
  }
  return lines.join('\n');
}

function defaultRoots(): string[] {
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    if (root && existsSync(root)) return [root];
  } catch {
    // no npm on PATH
  }
  return [];
}

export interface MainDeps {
  extractBase: (ref: string) => string;
  loadDetector: (srcDir: string) => Promise<new () => DetectorLike>;
  out: (s: string) => void;
  err: (s: string) => void;
}

const defaultDeps: MainDeps = { extractBase, loadDetector, out: (s) => console.log(s), err: (s) => console.error(s) };

/** 0 nothing new, 1 something newly found, 2 the scan did not run (bad arguments, no base, an error). */
export async function main(argv: string[] = process.argv.slice(2), deps: MainDeps = defaultDeps): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    deps.err(`${(err as Error).message}\n사용: npm run fp-scan -- [--base <git ref>] [--json] [폴더...]`);
    return 2;
  }
  const roots = args.roots.length ? args.roots.map((r) => resolve(r)) : defaultRoots();
  if (!roots.length) {
    deps.err('훑을 폴더가 없습니다(npm root -g를 찾지 못함). 폴더를 지정하세요:\n  npm run fp-scan -- <폴더...>');
    return 2;
  }
  for (const r of roots) if (!existsSync(r)) return (deps.err(`폴더가 없습니다: ${r}`), 2);

  let baseDir: string;
  try {
    baseDir = deps.extractBase(args.base);
  } catch (err) {
    deps.err(`기준 ${args.base}의 src/를 꺼내지 못했습니다: ${(err as Error).message}`);
    return 2;
  }
  const cleanup = () => rmSync(baseDir, { recursive: true, force: true });
  const onSignal = (sig: NodeJS.Signals) => {
    cleanup();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    const Prev = await deps.loadDetector(join(baseDir, 'src'));
    const Next = await deps.loadDetector(join(REPO, 'src'));
    if (Prev === Next) throw new Error('two detectors resolved to the same module');
    const tty = process.stderr.isTTY;
    let last = 0;
    const result = scan(roots, new Prev(), new Next(), (n) => {
      const now = Date.now();
      if (now - last < 500) return;
      last = now;
      process.stderr.write(tty ? `\r훑는 중… ${n}개` : `훑는 중… ${n}개\n`);
    });
    if (tty) process.stderr.write('\r\x1b[K');
    if (args.json) {
      const { added, gone, files } = result;
      const out = { base: args.base, roots, files, byKind: { added: countByKind(added), gone: countByKind(gone) }, added, gone };
      deps.out(JSON.stringify(out, null, 2));
    } else deps.out(formatReport(result, args.base, roots));
    return result.added.length ? 1 : 0;
  } catch (err) {
    deps.err(`훑지 못했습니다: ${(err as Error).message}`);
    return 2;
  } finally {
    cleanup();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
