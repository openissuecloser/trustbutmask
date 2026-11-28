#!/usr/bin/env node
// Builds PNG and ICO files from assets/icon/icon.svg and refreshes the dashboard favicon.
// Renders with headless Chrome (the CHROME environment variable can set its path).
// Usage: node scripts/build-icons.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, '..');
const dir = join(root, 'assets', 'icon');
const svg = join(dir, 'icon.svg');
const dash = join(root, 'src', 'dashboard');

const PNG_SIZES = [16, 32, 48, 180];
const ICO_SIZES = [16, 32, 48];
const CANDIDATES = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
  : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];

// An empty value counts as unset.
const chromes = process.env.CHROME ? [process.env.CHROME] : CANDIDATES;

const TIMEOUT_MS = 30_000;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function render(chrome, args) {
  try {
    execFileSync(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT_MS });
  } catch (e) {
    if (e.code === 'ENOENT') throw e;
    const why = e.code === 'ETIMEDOUT' ? `${TIMEOUT_MS / 1000}초 안에 끝나지 않음` : e.stderr?.toString().trim() || e.message;
    throw new Error(`${chrome}을(를) 실행하지 못했습니다: ${why}`);
  }
}

function pngSize(buf, name) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) throw new Error(`${name}이(가) PNG가 아닙니다`);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

// Render into a temporary folder and write the outputs only after every size passes its checks
// (a failed render leaves the old outputs untouched).
// The temporary folder lives in the repository (the gitignored .cache), not /tmp, because snap
// Chromium sees a /tmp of its own.
const cache = join(root, '.cache');
mkdirSync(cache, { recursive: true });
const work = mkdtempSync(join(cache, 'icons-'));
try {
  const dataUrl = `data:image/svg+xml;base64,${readFileSync(svg).toString('base64')}`;
  const pngs = new Map();
  let chrome;
  for (const n of PNG_SIZES) {
    const html = join(work, `${n}.html`);
    const out = join(work, `icon-${n}.png`);
    writeFileSync(html, `<!doctype html><style>html,body{margin:0;background:transparent}img{display:block}</style><img src="${dataUrl}" width="${n}" height="${n}">`);
    const args = [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--default-background-color=00000000', `--user-data-dir=${join(work, 'profile')}`,
      `--window-size=${n},${n}`, `--screenshot=${out}`, pathToFileURL(html).href,
    ];
    if (chrome) {
      render(chrome, args);
    } else {
      for (const c of chromes) {
        try {
          render(c, args);
          chrome = c;
          break;
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
      }
      if (!chrome) throw new Error(`Chrome을 찾지 못했습니다(찾아본 곳: ${chromes.join(', ')}). CHROME=/path/to/chrome으로 경로를 지정하세요.`);
    }
    if (!existsSync(out)) throw new Error(`${chrome}이(가) 스크린숏을 쓰지 않았습니다(snap Chromium이면 파일 시스템의 일부만 봅니다)`);
    const png = readFileSync(out);
    const [w, h] = pngSize(png, `icon-${n}.png`);
    if (w !== n || h !== n) throw new Error(`icon-${n}.png가 ${w}x${h} 크기로 나왔습니다`);
    pngs.set(n, png);
  }

  // ICO: a 6-byte header + 16 bytes per entry + the PNGs as they are (supported since Vista).
  const icoPngs = ICO_SIZES.map((n) => pngs.get(n));
  const head = Buffer.alloc(6 + 16 * icoPngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(icoPngs.length, 4);
  let offset = head.length;
  icoPngs.forEach((png, i) => {
    const e = 6 + 16 * i;
    const n = ICO_SIZES[i];
    head.writeUInt8(n >= 256 ? 0 : n, e);
    head.writeUInt8(n >= 256 ? 0 : n, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  const ico = Buffer.concat([head, ...icoPngs]);

  for (const [n, png] of pngs) writeFileSync(join(dir, `icon-${n}.png`), png);
  writeFileSync(join(dir, 'favicon.ico'), ico);
  writeFileSync(join(dash, 'favicon.ico'), ico);
  writeFileSync(join(dash, 'apple-touch-icon.png'), pngs.get(180));
  copyFileSync(svg, join(dash, 'favicon.svg'));
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`만듦: ${PNG_SIZES.map((n) => `icon-${n}.png`).join(', ')}, favicon.ico → assets/icon/, src/dashboard/`);
