// binary-eval corpus: the leak-test fixture's fake files rendered by headless Chrome as the images
// and PDFs Claude Code may send (editor, terminal, document and spreadsheet looks; text sizes and
// Retina scale; JPEG, WebP, GIF, downscaled and photo-like copies; text, no-ToUnicode, scanned and
// mixed PDFs), and QR codes holding some of the values (type "qr": screens and a PDF page, apart so
// the image and PDF figures stay comparable). Each sample records which planted values it shows and
// whether the layout wrapped a value over two lines (measured in the page), so a miss can be told
// apart from a split value. Everything is generated (fake values only) under .cache, which git ignores.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultInspectorVenv } from '../../src/config.ts';
import { makeFixture, type Fixture } from '../leak-test.ts';
import { Chrome, type Page } from './cdp.ts';

/** Bump when the corpus changes shape, so an old one is regenerated. */
export const CORPUS_VERSION = 4;

export type Placement = 'intact' | 'wrapped';

export interface Sample {
  id: string;
  type: 'image' | 'pdf' | 'qr';
  file: string; // path relative to the corpus folder
  seed: number;
  /** Fixture files shown. */
  sources: string[];
  view: string;
  size: string; // image text size and scale, or 'a4'
  variant: string; // encoding or degradation
  /** Index into the fixture's values → how the value is laid out. Values not listed are not shown. */
  values: Record<number, Placement>;
  /** For a QR sample: what its codes hold (the oracle's text; the page shows none of it as text). */
  qr?: string[];
  /**
   * For an image the screen was drawn to upright (not the photo-like copy): index into the
   * fixture's values → every place it shows → the box of each of its letters (white space left
   * out), in the image's pixels. What redact scoring checks the painted boxes against.
   */
  glyphs?: Record<number, Glyph[][]>;
  /** With glyphs: the image's width and height in pixels. */
  pixels?: [number, number];
}

/** A letter's box in an image's pixels: x0, y0, x1, y1. */
export type Glyph = [number, number, number, number];

export interface Manifest {
  version: number;
  /** corpusKey(): a corpus is reused only while this is the same. */
  key: string;
  seeds: number[];
  quick: boolean;
  samples: Sample[];
  notes: string[];
}

const SANS = `-apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif`;
const MONO = `"SF Mono", Menlo, "D2Coding", "Noto Sans Mono CJK KR", "DejaVu Sans Mono", monospace`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const lines = (text: string) => text.replace(/\n$/, '').split('\n');

const THEMES = {
  'editor-light': { bg: '#ffffff', fg: '#1f2328', gutter: '#8c959f', bar: '#f6f8fa' },
  'editor-dark': { bg: '#1e1e1e', fg: '#d4d4d4', gutter: '#6e7681', bar: '#252526' },
};

/** The body of a view: one element per line, so a value sits in one text node. */
function viewHtml(view: string, name: string, text: string, px: number): string {
  if (view === 'editor-light' || view === 'editor-dark') {
    const t = THEMES[view];
    const rows = lines(text).map((l, i) => `<tr><td class=n>${i + 1}</td><td class=c>${esc(l) || ' '}</td></tr>`).join('');
    return `<style>body{background:${t.bg};color:${t.fg};font:${px}px/1.5 ${MONO}}
      .tab{background:${t.bar};color:${t.fg};font:${Math.round(px * 0.9)}px ${SANS};padding:6px 14px}
      table{border-collapse:collapse;margin:6px 0}td{padding:0 12px 0 0;white-space:pre;vertical-align:top}
      td.n{color:${t.gutter};text-align:right;padding:0 16px 0 12px;user-select:none}</style>
      <div id=root style="display:inline-block;min-width:480px"><div class=tab>${esc(name)}</div><table>${rows}</table></div>`;
  }
  if (view === 'terminal') {
    const body = lines(text).map((l) => `<div>${esc(l) || ' '}</div>`).join('');
    return `<style>body{background:#0c0c0c;color:#cccccc;font:${px}px/1.4 ${MONO}}
      #root{width:100ch;padding:10px 14px;white-space:pre-wrap;overflow-wrap:anywhere}.p{color:#16c60c}</style>
      <div id=root><div><span class=p>user@host</span>:<span style="color:#3b78ff">~/app</span>$ cat ${esc(name)}</div>${body}<div><span class=p>user@host</span>:~/app$ </div></div>`;
  }
  if (view === 'sheet') {
    return `<style>body{background:#fff;color:#000;font:${px}px ${SANS}}
      table{border-collapse:collapse;margin:8px}th,td{border:1px solid #c8c8c8;padding:3px 8px;white-space:nowrap}
      th{background:#eef1f5;font-weight:600}</style><div id=root style="display:inline-block">${esc(name)}${sheetTable(text)}</div>`;
  }
  // doc: a pasted note in a proportional font; long values wrap anywhere, as in a word processor.
  const body = docBody(text);
  return `<style>body{background:#fff;color:#222;font:${px}px/1.6 ${SANS}}
    #root{width:${Math.round(px * 50)}px;padding:24px 32px;white-space:pre-wrap;overflow-wrap:anywhere}
    p{margin:0 0 .3em}h2{font-size:1.3em;margin:0 0 .6em}</style><div id=root><h2>${esc(name)}</h2>${body}</div>`;
}

function sheetTable(text: string): string {
  const [head, ...rest] = lines(text).map(splitCsv);
  const th = head.map((h) => `<th>${esc(h)}</th>`).join('');
  const trs = rest.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<table><tr>${th}</tr>${trs}</table>`;
}

const docBody = (text: string) => lines(text).map((l) => (l.startsWith('# ') ? `<h2>${esc(l.slice(2))}</h2>` : `<p>${esc(l) || ' '}</p>`)).join('');

/**
 * A fixture file as one PDF page, styled within its section only (a page holds several). The
 * spreadsheet is printed small enough to fit the page width with no cell wrapping, as "fit to page
 * width" does: wider content would make Chrome lay the whole document out wider and shrink it,
 * away from the measured layout (printPdf checks).
 */
function pdfSection(name: string, text: string, look: 'doc' | 'code'): string {
  if (name.endsWith('.csv')) return `<section class=sheet><h3>${esc(name)}</h3>${sheetTable(text)}</section>`;
  if (look === 'doc') return `<section class=doc><h2>${esc(name)}</h2>${docBody(text)}</section>`;
  return `<section class=code><h3>${esc(name)}</h3><pre>${esc(text)}</pre></section>`;
}

const PDF_STYLE = `@page{size:A4;margin:12mm}html,body{margin:0}section{break-after:page}section:last-child{break-after:auto}
  h3{font:600 12px ${SANS};margin:0 0 8px}
  .doc{font:11px/1.6 ${SANS};color:#222;white-space:pre-wrap;overflow-wrap:anywhere}.doc p{margin:0 0 .3em}.doc h2{font-size:1.3em;margin:0 0 .6em}
  .code pre{font:10px/1.45 ${MONO};white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
  .sheet table{border-collapse:collapse;font:6.5px/1.3 ${SANS}}
  .sheet th,.sheet td{border:1px solid #c8c8c8;padding:1px 2px;white-space:nowrap}.sheet th{background:#eef1f5;font-weight:600}
  img{display:block;max-width:100%}`;

/** One CSV line into cells (quoted cells keep their commas). */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (c === ',' && !q) (out.push(cur), (cur = ''));
    else cur += c;
  }
  out.push(cur);
  return out;
}

const page = (body: string) => `<!doctype html><html><head><meta charset=utf-8><style>html,body{margin:0}</style></head><body>${body}</body></html>`;

// In-page helpers: value placement, image re-encoding and degradations, and a GIF encoder
// (Chrome encodes PNG, JPEG and WebP only).
const PAGE_LIB = String.raw`
window.__placements = (values) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n; (n = walker.nextNode()); ) nodes.push(n);
  return values.map((v) => {
    for (const t of nodes) {
      const i = t.data.indexOf(v);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + v.length);
      const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
      return tops.size > 1 ? 'wrapped' : 'intact';
    }
    return 'absent';
  });
};
// Every place each value shows, each letter's box (white space left out) relative to #root, in CSS px.
window.__glyphs = (values) => {
  const root = document.getElementById('root').getBoundingClientRect();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n; (n = walker.nextNode()); ) nodes.push(n);
  const r = document.createRange();
  return values.map((v) => {
    const places = [];
    for (const t of nodes) {
      for (let i = t.data.indexOf(v); i >= 0; i = t.data.indexOf(v, i + 1)) {
        const letters = [];
        for (let k = i; k < i + v.length; k++) {
          if (/\s/.test(t.data[k])) continue;
          r.setStart(t, k);
          r.setEnd(t, k + 1);
          for (const b of r.getClientRects()) if (b.width > 0 && b.height > 0) letters.push([b.left - root.x, b.top - root.y, b.right - root.x, b.bottom - root.y]);
        }
        places.push(letters);
      }
    }
    return places;
  });
};
window.__load = (b64) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:image/png;base64,' + b64; });
window.__canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); return [c, x]; };
window.__b64 = (url) => url.slice(url.indexOf(',') + 1);
window.__transform = async (b64, variant) => {
  const img = await __load(b64);
  const w = img.naturalWidth, h = img.naturalHeight;
  if (variant === 'jpeg85' || variant === 'jpeg50' || variant === 'webp80') {
    const [c, x] = __canvas(w, h); x.drawImage(img, 0, 0);
    return __b64(c.toDataURL(variant.startsWith('jpeg') ? 'image/jpeg' : 'image/webp', Number(variant.slice(4)) / 100));
  }
  if (variant === 'half') {
    const [c, x] = __canvas(Math.round(w / 2), Math.round(h / 2));
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    return __b64(c.toDataURL('image/png'));
  }
  if (variant === 'photo') {
    const [c, x] = __canvas(w, h);
    x.translate(w / 2, h / 2); x.rotate(1.5 * Math.PI / 180); x.translate(-w / 2, -h / 2);
    x.filter = 'blur(0.6px) contrast(0.85) brightness(1.05)'; x.drawImage(img, 0, 0);
    x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'none';
    const d = x.getImageData(0, 0, w, h); let s = 12345;
    for (let i = 0; i < d.data.length; i += 4) {
      s = (s * 1103515245 + 12345) >>> 0; const n = ((s >>> 16) % 25) - 12;
      d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n;
    }
    x.putImageData(d, 0, 0);
    return __b64(c.toDataURL('image/jpeg', 0.7));
  }
  if (variant === 'gif') {
    const [c, x] = __canvas(w, h); x.drawImage(img, 0, 0);
    return __gif(w, h, x.getImageData(0, 0, w, h).data);
  }
  throw new Error('unknown variant ' + variant);
};
// GIF89a with a fixed palette (6x6x6 colour cube + 40 greys), nearest colour, no dithering.
window.__gif = (w, h, rgba) => {
  const pal = [];
  for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) pal.push([r * 51, g * 51, b * 51]);
  for (let i = 0; i < 40; i++) { const v = Math.round(i * 255 / 39); pal.push([v, v, v]); }
  const idx = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const R = rgba[p * 4], G = rgba[p * 4 + 1], B = rgba[p * 4 + 2];
    const ci = Math.round(R / 51) * 36 + Math.round(G / 51) * 6 + Math.round(B / 51);
    const gi = 216 + Math.round((R + G + B) / 3 * 39 / 255);
    const d = (k) => { const q = pal[k]; return (q[0] - R) ** 2 + (q[1] - G) ** 2 + (q[2] - B) ** 2; };
    idx[p] = d(ci) <= d(gi) ? ci : gi;
  }
  const out = [];
  const u16 = (v) => out.push(v & 255, v >> 8);
  for (const ch of 'GIF89a') out.push(ch.charCodeAt(0));
  u16(w); u16(h); out.push(0xf7, 0, 0);
  for (const q of pal) out.push(q[0], q[1], q[2]);
  out.push(0x2c); u16(0); u16(0); u16(w); u16(h); out.push(0, 8);
  const data = []; let cur = 0, nbits = 0, size = 9;
  const emit = (code) => { cur |= code << nbits; nbits += size; while (nbits >= 8) { data.push(cur & 255); cur >>>= 8; nbits -= 8; } };
  const CLEAR = 256, EOI = 257;
  let dict = new Map(), next = 258;
  emit(CLEAR);
  let prefix = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], key = prefix * 256 + k, hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
    else { emit(CLEAR); dict = new Map(); next = 258; size = 9; }
    prefix = k;
  }
  emit(prefix); emit(EOI);
  if (nbits > 0) data.push(cur & 255);
  for (let i = 0; i < data.length; i += 255) { const blk = data.slice(i, i + 255); out.push(blk.length, ...blk); }
  out.push(0, 0x3b);
  let s = ''; for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode(...out.slice(i, i + 8192));
  return btoa(s);
};
`;

/**
 * What a corpus depends on: its version, the generator's source and the fixtures (samples point at
 * values by index, so a changed leak-test fixture would silently shift them).
 */
export function corpusKey(seeds: number[], quick: boolean): string {
  // Whether QR samples can be made: a corpus built without them is made again once they can.
  const h = createHash('sha256').update(`${CORPUS_VERSION}|${quick}|${qrPython() !== undefined}|`);
  for (const f of ['corpus.ts', 'cdp.ts']) h.update(readFileSync(join(import.meta.dirname, f)));
  for (const seed of seeds) h.update(JSON.stringify(makeFixture(seed)));
  return h.digest('hex');
}

// QR codes are made by OpenCV's encoder in the inspector's venv (npm run inspector-setup): Chrome
// has none, and the proxy stays without dependencies. One PNG per payload, a pixel per module,
// with the encoder's own quiet zone; the page scales it up without smoothing.
const QR_PY = String.raw`
import base64, json, sys, cv2
enc = cv2.QRCodeEncoder.create()
out = []
for p in json.load(sys.stdin):
    q = enc.encode(p)
    out.append({"png": base64.b64encode(cv2.imencode(".png", q)[1].tobytes()).decode(), "modules": int(q.shape[1])})
print(json.dumps(out))
`;

function qrPython(): string | undefined {
  return [process.env.TRUSTBUTMASK_INSPECTOR_PYTHON, join(defaultInspectorVenv(), 'bin', 'python')].find((p): p is string => !!p && existsSync(p));
}

function encodeQr(python: string, payloads: string[]): { png: string; modules: number }[] {
  const r = spawnSync(python, ['-I', '-c', QR_PY], { input: JSON.stringify(payloads), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`QR 코드를 만들지 못함: ${r.stderr.trim().split('\n').at(-1)}`);
  return JSON.parse(r.stdout);
}

/**
 * What the QR samples hold: some of the fixture's values in the shapes such codes take (a
 * two-factor setup, a contact card, a messenger link), and a menu link with none, for false
 * positives. The page around a code shows none of them as text.
 */
function qrCodes(fx: Fixture): { name: string; title: string; caption: string; payload: string; idx: number[] }[] {
  const at = (kind: string, file: string, n: number) => fx.values.flatMap((v, i) => (v.kind === kind && v.file === file ? [i] : []))[n];
  const v = (i: number) => fx.values[i].value;
  const [email, pass, phone, email2, handle] = [at('EMAIL', 'customers.csv', 0), at('SECRET', 'config/app.yml', 0), at('PHONE', 'customers.csv', 1), at('EMAIL', 'customers.csv', 1), at('HANDLE', 'notes.md', 0)];
  return [
    { name: 'otp', title: '2단계 인증 설정', caption: '인증 앱으로 아래 코드를 찍으세요.', payload: `otpauth://totp/Example:${encodeURIComponent(v(email))}?secret=${v(pass)}&issuer=Example`, idx: [email, pass] },
    { name: 'contact', title: '연락처', caption: '휴대폰 카메라로 찍으면 연락처에 저장됩니다.', payload: `MECARD:N:Tester;TEL:${v(phone)};EMAIL:${v(email2)};;`, idx: [phone, email2] },
    { name: 'link', title: '담당자 메신저', caption: '찍으면 대화방이 열립니다.', payload: `https://${v(handle)}`, idx: [handle] },
    { name: 'menu', title: '오늘의 메뉴', caption: '찍으면 메뉴판이 열립니다.', payload: 'https://www.example.org/menu', idx: [] },
  ];
}

// A module's size in CSS pixels and the screen's scale: 2 device pixels a module is below what
// the detector reads (measured), 4 is a plain screen's two-factor code, 6 a Retina one.
const QR_SIZES: Record<string, { module: number; scale: number }> = {
  m2x1: { module: 2, scale: 1 },
  m3x1: { module: 3, scale: 1 },
  m4x1: { module: 4, scale: 1 },
  m3x2: { module: 3, scale: 2 },
};
const QR_BASE = 'm4x1';

/** A screen showing one code; dark: the whole screen inverted (light modules on black, as a dark theme or a terminal draws one). */
function qrScreen(title: string, caption: string, png: string, px: number, dark = false): string {
  return `<style>body{background:#fff;color:#222;font:14px/1.5 ${SANS}}#root{display:inline-block;padding:20px 28px;background:#fff${dark ? ';filter:invert(1)' : ''}}
    h2{font-size:18px;margin:0 0 6px}p{margin:0}img{display:block;margin:14px 0;image-rendering:pixelated;width:${px}px;height:${px}px}</style>
    <div id=root><h2>${esc(title)}</h2><p>${esc(caption)}</p><img src="data:image/png;base64,${png}"><p>코드가 찍히지 않으면 고객센터로 문의하세요.</p></div>`;
}

/** "/ToUnicode" renamed to an unknown key of the same length: the PDF keeps its offsets and draws the same, but the text cannot be mapped back. */
export function dropToUnicode(pdf: Buffer): { pdf: Buffer; count: number } {
  const from = Buffer.from('/ToUnicode');
  const to = Buffer.from('/XoUnicode');
  const out = Buffer.from(pdf);
  let count = 0;
  for (let i = out.indexOf(from); i >= 0; i = out.indexOf(from, i + from.length)) (to.copy(out, i), count++);
  return { pdf: out, count };
}

const SIZES: Record<string, { px: number; scale: number }> = {
  s12x1: { px: 12, scale: 1 },
  s14x1: { px: 14, scale: 1 },
  s14x2: { px: 14, scale: 2 },
  s18x1: { px: 18, scale: 1 },
};
const BASE_SIZE = 's14x2';
const VARIANTS = ['jpeg85', 'jpeg50', 'webp80', 'gif', 'half', 'photo'];
const EXT: Record<string, string> = { png: 'png', jpeg85: 'jpg', jpeg50: 'jpg', webp80: 'webp', gif: 'gif', half: 'png', photo: 'jpg' };

// A4 at 96 dpi less 12 mm margins: the width the print layout wraps at.
const A4_CONTENT_PX = 703;
const PRINT = { paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.47, marginBottom: 0.47, marginLeft: 0.47, marginRight: 0.47, printBackground: true };

function viewsFor(file: string): string[] {
  return ['editor-light', 'editor-dark', 'terminal', file.endsWith('.csv') ? 'sheet' : 'doc'];
}

/** The values of these files, as indices into the fixture's values (the proxy is not meant to catch NONE). */
function shown(fx: Fixture, files: string[]): number[] {
  return fx.values.flatMap((v, i) => (files.includes(v.file) && v.kind !== 'NONE' ? [i] : []));
}

async function placements(p: Page, fx: Fixture, idx: number[]): Promise<Record<number, Placement | 'absent'>> {
  const got: string[] = await p.eval(`__placements(${JSON.stringify(idx.map((i) => fx.values[i].value))})`);
  return Object.fromEntries(idx.map((i, k) => [i, got[k] as Placement | 'absent']));
}

/** A screenshot of #root at the size's scale, and where each value landed. */
async function shoot(p: Page, html: string, scale: number, fx: Fixture, idx: number[]) {
  await p.send('Emulation.setEmulatedMedia', { media: 'screen' });
  await p.send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 1200, deviceScaleFactor: scale, mobile: false });
  await p.load(page(html));
  await p.eval(PAGE_LIB);
  const box = await p.eval(`(() => { const r = document.getElementById('root').getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
  const shot = await p.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 }, captureBeyondViewport: true });
  const boxes: number[][][][] = await p.eval(`__glyphs(${JSON.stringify(idx.map((i) => fx.values[i].value))})`);
  return { png: shot.data as string, where: await placements(p, fx, idx), glyphs: (k: number) => ({ glyphs: glyphsAt(idx, boxes, scale * k), pixels: [Math.round(box.width * scale * k), Math.round(box.height * scale * k)] as [number, number] }) };
}

/** The letters' boxes at a scale (CSS px to the image's pixels), rounded to a tenth; values not shown left out. */
function glyphsAt(idx: number[], boxes: number[][][][], scale: number): Record<number, Glyph[][]> {
  const r = (n: number) => Math.round(n * scale * 10) / 10;
  const out: Record<number, Glyph[][]> = {};
  idx.forEach((i, k) => {
    if (boxes[k].length) out[i] = boxes[k].map((place) => place.map(([x0, y0, x1, y1]) => [r(x0), r(y0), r(x1), r(y1)]));
  });
  return out;
}

function settle(where: Record<number, Placement | 'absent'>, notes: string[], id: string): Record<number, Placement> {
  const out: Record<number, Placement> = {};
  for (const [i, w] of Object.entries(where)) {
    if (w === 'absent') notes.push(`${id}: 값 #${i}을(를) 페이지에서 찾지 못함(정답에서 뺌)`);
    else out[Number(i)] = w;
  }
  return out;
}

export interface CorpusOptions {
  dir: string;
  cache: string;
  seeds: number[];
  quick: boolean;
  log: (s: string) => void;
}

export async function buildCorpus(o: CorpusOptions): Promise<Manifest> {
  rmSync(o.dir, { recursive: true, force: true });
  mkdirSync(o.dir, { recursive: true });
  const samples: Sample[] = [];
  const notes: string[] = [];
  const chrome = await Chrome.launch(o.cache);
  try {
    const p = await chrome.page();
    const write = (rel: string, b64: string | Buffer) => {
      mkdirSync(join(o.dir, rel, '..'), { recursive: true });
      writeFileSync(join(o.dir, rel), typeof b64 === 'string' ? Buffer.from(b64, 'base64') : b64);
    };
    const sizes = o.quick ? [BASE_SIZE] : Object.keys(SIZES);
    for (const seed of o.seeds) {
      const fx = makeFixture(seed);
      const names = Object.keys(fx.files);
      // Images.
      for (const name of names) {
        const idx = shown(fx, [name]);
        for (const view of viewsFor(name)) {
          for (const size of sizes) {
            const { px, scale } = SIZES[size];
            const id = `${seed}/img/${name.replace(/[/.]/g, '_')}.${view}.${size}`;
            const { png, where, glyphs } = await shoot(p, viewHtml(view, name, fx.files[name], px), scale, fx, idx);
            const values = settle(where, notes, id);
            const base = { type: 'image' as const, seed, sources: [name], view, size, values };
            write(`${id}.png.png`, png);
            samples.push({ ...base, id: `${id}.png`, file: `${id}.png.png`, variant: 'png', ...glyphs(1) });
            if (size !== BASE_SIZE || o.quick) continue;
            for (const variant of VARIANTS) {
              const out: string = await p.eval(`__transform(${JSON.stringify(png)}, ${JSON.stringify(variant)})`);
              const file = `${id}.${variant}.${EXT[variant]}`;
              write(file, out);
              // The photo-like copy is turned: its letters are not where the page put them.
              const at = variant === 'photo' ? {} : glyphs(variant === 'half' ? 0.5 : 1);
              samples.push({ ...base, id: `${id}.${variant}`, file, variant, ...at });
            }
          }
        }
      }
      // PDFs: every file in one document, one file per page.
      const all = shown(fx, names);
      const printDoc = (body: string) => page(`<style>${PDF_STYLE}</style>${body}`);
      const printPdf = async (html: string, idx: number[], id: string, extra: Record<number, Placement> = {}) => {
        await p.send('Emulation.setEmulatedMedia', { media: 'print' });
        await p.send('Emulation.setDeviceMetricsOverride', { width: A4_CONTENT_PX, height: 1000, deviceScaleFactor: 1, mobile: false });
        await p.load(html);
        await p.eval(PAGE_LIB);
        // Wider content makes Chrome print a wider, shrunk layout than the one measured here.
        const wide: number = await p.eval('document.documentElement.scrollWidth');
        if (wide > A4_CONTENT_PX + 1) throw new Error(`${id}: 내용 폭 ${wide}px가 A4 폭 ${A4_CONTENT_PX}px를 넘음`);
        const where = await placements(p, fx, idx);
        for (const [i, w] of Object.entries(extra)) if (where[Number(i)] === 'absent') where[Number(i)] = w;
        const { data } = await p.send('Page.printToPDF', PRINT);
        return { pdf: Buffer.from(data, 'base64'), values: settle(where, notes, id) };
      };
      const pdfSample = (id: string, view: string, variant: string, values: Record<number, Placement>, sources = names): Sample =>
        ({ id, type: 'pdf', file: `${id}.pdf`, seed, sources, view, size: 'a4', variant, values });

      const textDoc = await printPdf(printDoc(names.map((n) => pdfSection(n, fx.files[n], 'doc')).join('')), all, `${seed}/pdf/text-doc`);
      write(`${seed}/pdf/text-doc.pdf`, textDoc.pdf);
      samples.push(pdfSample(`${seed}/pdf/text-doc`, 'doc', 'text', textDoc.values));

      const textCode = await printPdf(printDoc(names.map((n) => pdfSection(n, fx.files[n], 'code')).join('')), all, `${seed}/pdf/text-code`);
      write(`${seed}/pdf/text-code.pdf`, textCode.pdf);
      samples.push(pdfSample(`${seed}/pdf/text-code`, 'code', 'text', textCode.values));

      const dropped = dropToUnicode(textDoc.pdf);
      if (dropped.count === 0) notes.push(`${seed}/pdf/no-tounicode: Chrome PDF에 /ToUnicode가 없어 만들지 않음`);
      else {
        write(`${seed}/pdf/no-tounicode.pdf`, dropped.pdf);
        samples.push(pdfSample(`${seed}/pdf/no-tounicode`, 'doc', 'no-tounicode', textDoc.values));
      }

      // Scanned: each file's document look shot at about 150 dpi, made photo-like, one image per page.
      const pages: string[] = [];
      const scanWhere: Record<number, Placement> = {};
      for (const name of names) {
        const idx = shown(fx, [name]);
        const view = name.endsWith('.csv') ? 'sheet' : 'doc';
        const { png, where } = await shoot(p, viewHtml(view, name, fx.files[name], 11), 1.6, fx, idx);
        Object.assign(scanWhere, settle(where, notes, `${seed}/pdf/scan:${name}`));
        pages.push(await p.eval(`__transform(${JSON.stringify(png)}, 'photo')`));
      }
      const scanHtml = printDoc(pages.map((b) => `<section><img src="data:image/jpeg;base64,${b}"></section>`).join(''));
      const scan = await printPdf(scanHtml, all, `${seed}/pdf/scan`, scanWhere);
      write(`${seed}/pdf/scan.pdf`, scan.pdf);
      samples.push(pdfSample(`${seed}/pdf/scan`, 'scan', 'scan', scan.values));

      // Mixed: text pages, but the .env file pasted as a dark-editor screenshot.
      const envName = names.find((n) => n.startsWith('.env'))!;
      const envShot = await shoot(p, viewHtml('editor-dark', envName, fx.files[envName], 14), 2, fx, shown(fx, [envName]));
      const envWhere = settle(envShot.where, notes, `${seed}/pdf/mixed:${envName}`);
      const mixedBody = names.map((n) => (n === envName
        ? `<section><h3>${esc(n)}</h3><img style="max-width:100%" src="data:image/png;base64,${envShot.png}"></section>`
        : pdfSection(n, fx.files[n], 'doc'))).join('');
      const mixed = await printPdf(printDoc(mixedBody), all, `${seed}/pdf/mixed`, envWhere);
      write(`${seed}/pdf/mixed.pdf`, mixed.pdf);
      samples.push(pdfSample(`${seed}/pdf/mixed`, 'doc+image', 'mixed', mixed.values));

      // QR codes: each on a screen of its own at the module sizes, as the image variants and inverted, and
      // all four on one PDF page. The values are inside the codes only, so they are set here, not
      // measured in the page.
      const python = qrPython();
      if (!python) {
        if (seed === o.seeds[0]) notes.push('QR 샘플 없음: OCR 검사기 venv가 없음(npm run inspector-setup)');
      } else {
        const codes = qrCodes(fx);
        const imgs = encodeQr(python, codes.map((c) => c.payload));
        const intact = (idx: number[]) => Object.fromEntries(idx.map((i) => [i, 'intact' as const]));
        for (const [k, c] of codes.entries()) {
          for (const size of o.quick ? [QR_BASE] : Object.keys(QR_SIZES)) {
            const { module, scale } = QR_SIZES[size];
            const id = `${seed}/qr/${c.name}.${size}`;
            const { png } = await shoot(p, qrScreen(c.title, c.caption, imgs[k].png, imgs[k].modules * module), scale, fx, []);
            const base = { type: 'qr' as const, seed, sources: [], view: c.name, size, values: intact(c.idx), qr: [c.payload] };
            write(`${id}.png.png`, png);
            samples.push({ ...base, id: `${id}.png`, file: `${id}.png.png`, variant: 'png' });
            if (size !== QR_BASE || o.quick) continue;
            for (const variant of VARIANTS) {
              const out: string = await p.eval(`__transform(${JSON.stringify(png)}, ${JSON.stringify(variant)})`);
              const file = `${id}.${variant}.${EXT[variant]}`;
              write(file, out);
              samples.push({ ...base, id: `${id}.${variant}`, file, variant });
            }
            const dark = await shoot(p, qrScreen(c.title, c.caption, imgs[k].png, imgs[k].modules * module, true), scale, fx, []);
            write(`${id}.dark.png`, dark.png);
            samples.push({ ...base, id: `${id}.dark`, file: `${id}.dark.png`, variant: 'dark' });
          }
        }
        // 30 mm a code: about 4 pixels a module where the inspector renders the page (144 dpi).
        const cells = codes.map((c, k) => `<div style="display:inline-block;width:45%;vertical-align:top;margin:0 0 8mm"><h3>${esc(c.title)}</h3>
          <img style="width:30mm;height:30mm;image-rendering:pixelated" src="data:image/png;base64,${imgs[k].png}"><p style="font:11px ${SANS}">${esc(c.caption)}</p></div>`).join('');
        const qrPdf = await printPdf(printDoc(`<section>${cells}</section>`), [], `${seed}/qr/page`);
        write(`${seed}/qr/page.pdf`, qrPdf.pdf);
        samples.push({ id: `${seed}/qr/page`, type: 'qr', file: `${seed}/qr/page.pdf`, seed, sources: [], view: 'all', size: 'a4', variant: 'pdf', values: intact(codes.flatMap((c) => c.idx)), qr: codes.map((c) => c.payload) });
      }
      o.log(`  seed ${seed}: ${samples.filter((s) => s.seed === seed).length}개`);
    }
    await p.close();
  } finally {
    await chrome.close();
  }
  const manifest: Manifest = { version: CORPUS_VERSION, key: corpusKey(o.seeds, o.quick), seeds: o.seeds, quick: o.quick, samples, notes };
  writeFileSync(join(o.dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  return manifest;
}
