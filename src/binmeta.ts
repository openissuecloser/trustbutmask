// Metadata cleanup for images/PDFs sent uninspected (allowBinary; PDFs in src/pdfmeta.ts): what a file carries besides
// what it shows (GPS position, camera serials, author, editing software, comments, thumbnails).
// The pixels and the page content are not looked at. Only whole metadata units are dropped
// (PNG chunks, JPEG segments, GIF extensions, WebP chunks): the image data is copied byte for byte, nothing is re-encoded.
// What changes how the image looks stays: color profiles, transparency, gamma, animation, and the
// orientation and Adobe RGB marks of an EXIF block, rewritten into a minimal one.
//
// Conservative: anything outside the expected structure leaves the file as it is and reports it
// unclean (the caller decides to send or block). What is kept must be what a decoder reads, as it
// defines it (lengths, positions, flags, an ICC profile header): a kept unit a decoder skips could
// carry anything. Not looked at: bytes hidden inside the image data itself (after the end of a
// compressed stream, unused table slots), which only decoding the image would find. Deterministic: the same input always gives the
// same output, and cleaning a cleaned file changes nothing, so the prompt cache holds across turns.
// Results name fixed categories only, never a value from the file.
//
// Not removed: the inside of an ICC color profile (its description, maker and creation date), as
// dropping it changes the colors.

import { crc32, inflateSync } from 'node:zlib';
import { cleanPdf, PdfError, type PdfUnclean } from './pdfmeta.ts';

export type Category = 'location' | 'device' | 'author' | 'software' | 'time' | 'text' | 'thumbnail' | 'history' | 'other';
export type UncleanReason = 'unknown-format' | PdfUnclean;
export type Format = 'png' | 'jpeg' | 'gif' | 'webp' | 'pdf';

export type CleanResult =
  | { ok: true; format: Format; bytes: Buffer; removed: Category[] } // removed empty: bytes is the input
  | { ok: false; format?: Format; reason: UncleanReason };

const CATEGORY_ORDER: readonly Category[] = ['location', 'device', 'author', 'software', 'time', 'text', 'thumbnail', 'history', 'other'];

class Malformed extends Error {}

export function clean(input: Uint8Array): CleanResult {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const format = sniff(bytes);
  if (!format) return { ok: false, reason: 'unknown-format' };
  try {
    const cats = new Set<Category>();
    const out = CLEANERS[format](bytes, cats);
    if (cats.size === 0) return { ok: true, format, bytes, removed: [] };
    return { ok: true, format, bytes: out, removed: CATEGORY_ORDER.filter((c) => cats.has(c)) };
  } catch (err) {
    // Malformed is expected; anything else is a bug here, but still must not take the request down.
    return { ok: false, format, reason: err instanceof PdfError ? err.reason : 'malformed' };
  }
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function sniff(b: Buffer): Format | undefined {
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  // readers accept a PDF header anywhere in the first 1024 bytes
  const pdf = b.subarray(0, 1024).indexOf('%PDF-', 0, 'latin1');
  if (pdf >= 0 && b.length >= pdf + 8) return 'pdf';
  return undefined;
}

const CLEANERS: Record<Format, (b: Buffer, cats: Set<Category>) => Buffer> = {
  png: (b, c) => cleanPng(b, c),
  jpeg: (b, c) => cleanJpeg(b, c),
  gif: (b, c) => cleanGif(b, c),
  webp: (b, c) => cleanWebp(b, c),
  pdf: (b, c) => cleanPdf(b, c),
};

function fail(): never {
  throw new Malformed();
}

// More separate pieces than any real file needs: a crafted one (fill bytes between thousands of
// markers, a rewritten block per frame) would otherwise hold millions of buffers.
const MAX_PARTS = 100_000;

/**
 * The output: kept ranges of the input, joined while they touch, and new pieces. A file of a
 * million tiny chunks must not become a million parts.
 */
class Out {
  #src: Buffer;
  #parts: Buffer[] = [];
  #from = -1;
  #to = -1;
  constructor(src: Buffer) {
    this.#src = src;
  }
  keep(from: number, to: number): void {
    if (from === this.#to) this.#to = to;
    else {
      this.#flush();
      this.#from = from;
      this.#to = to;
    }
  }
  add(piece: Buffer): void {
    this.#flush();
    this.#push(piece);
  }
  /** A place to insert at later (insert()). */
  mark(): number {
    this.#flush();
    return this.#parts.length;
  }
  insert(at: number, piece: Buffer): void {
    this.#flush();
    this.#parts.splice(at, 0, piece);
  }
  #push(piece: Buffer): void {
    if (this.#parts.length >= MAX_PARTS) fail();
    this.#parts.push(piece);
  }
  done(): Buffer {
    this.#flush();
    return Buffer.concat(this.#parts);
  }
  #flush(): void {
    if (this.#from >= 0) this.#push(this.#src.subarray(this.#from, this.#to));
    this.#from = this.#to = -1;
  }
}

// --- TIFF (EXIF) ------------------------------------------------------------------------------

/** What an EXIF block holds that changes how the image looks. */
interface Look {
  orientation?: number; // 2-8: not upright
  colorSpace?: number; // with interop R03: Adobe RGB, for a camera JPEG with no ICC profile
}

/**
 * Names what an EXIF block held, by tag, and reads what changes the look. A block that does not
 * parse is dropped all the same ("other").
 */
function tiffInfo(t: Buffer, cats: Set<Category>): Look {
  const before = cats.size;
  const look: Look = {};
  try {
    if (t.length < 8) fail();
    const le = t[0] === 0x49 && t[1] === 0x49;
    if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) fail();
    const u16 = (o: number) => (o + 2 > t.length ? fail() : le ? t.readUInt16LE(o) : t.readUInt16BE(o));
    const u32 = (o: number) => (o + 4 > t.length ? fail() : le ? t.readUInt32LE(o) : t.readUInt32BE(o));
    if (u16(2) !== 42) fail();
    // Each IFD is read once and the entries read in all are bounded: a crafted block pointing a
    // thousand entries at the same sub-IFD must not loop a billion times.
    const visited = new Set<number>();
    let total = 0;
    /** Entries of the IFD at `at`: [tag, type, count, offset of the value field]. */
    const ifd = (at: number) => {
      if (visited.has(at)) return [];
      visited.add(at);
      const n = u16(at);
      total += n;
      if (n > 1000 || total > 4000) fail();
      return Array.from({ length: n }, (_, k) => {
        const e = at + 2 + k * 12;
        return [u16(e), u16(e + 2), u32(e + 4), e + 8] as const;
      });
    };
    const ifd0 = u32(4);
    const entries = ifd0 === 0 ? [] : ifd(ifd0);
    let colorSpace: number | undefined;
    let r03 = false;
    for (const [tag, type, count, v] of entries) {
      if (tag === 0x8825) cats.add('location');
      else if (tag === 0x010f || tag === 0x0110 || tag === 0x927c) cats.add('device');
      else if (tag === 0x013b || tag === 0x8298) cats.add('author');
      else if (tag === 0x0131) cats.add('software');
      else if (tag === 0x0132) cats.add('time');
      else if (tag === 0x010e || (tag >= 0x9c9b && tag <= 0x9c9f)) cats.add('text');
      else if (tag === 0x0112 && type === 3 && count === 1) {
        const o = u16(v);
        if (o >= 2 && o <= 8) look.orientation = o;
      } else if (tag === 0x8769 && type === 4 && count === 1) {
        cats.add('device'); // camera settings, lens, serial numbers, capture times
        for (const [t2, ty2, c2, v2] of ifd(u32(v))) {
          if (t2 === 0xa001 && ty2 === 3 && c2 === 1) colorSpace = u16(v2);
          else if (t2 === 0xa005 && ty2 === 4 && c2 === 1) {
            for (const [t3, ty3, c3, v3] of ifd(u32(v2))) if (t3 === 0x0001 && ty3 === 2 && c3 === 4 && t.toString('latin1', v3, v3 + 4) === 'R03\u0000') r03 = true;
          }
        }
      }
    }
    // Adobe RGB: ColorSpace "uncalibrated" (or the unofficial 2) with interop index R03, as DCF has it
    if (r03 && (colorSpace === 0xffff || colorSpace === 2)) look.colorSpace = colorSpace;
    if (ifd0 !== 0 && u32(ifd0 + 2 + entries.length * 12) !== 0) cats.add('thumbnail'); // IFD1: the embedded thumbnail
  } catch {
    // named "other" below; what was read before the fault still counts
  }
  if (cats.size === before) cats.add('other');
  return look;
}

/**
 * A big-endian TIFF block with only what changes the look: IFD0 {Orientation, Exif pointer},
 * Exif IFD {ColorSpace, Interop pointer}, Interop IFD {Index "R03"}. Undefined when nothing does.
 */
function minimalTiff(look: Look): Buffer | undefined {
  const adobe = look.colorSpace !== undefined;
  if (look.orientation === undefined && !adobe) return undefined;
  const n0 = (look.orientation !== undefined ? 1 : 0) + (adobe ? 1 : 0);
  const exifAt = 8 + 2 + n0 * 12 + 4;
  const interopAt = exifAt + 2 + 2 * 12 + 4;
  const b = Buffer.alloc(adobe ? interopAt + 2 + 12 + 4 : exifAt);
  b.write('MM\u0000*', 0, 'latin1');
  b.writeUInt32BE(8, 4);
  const entry = (at: number, tag: number, type: number, count: number, value: (at: number) => void) => {
    b.writeUInt16BE(tag, at);
    b.writeUInt16BE(type, at + 2);
    b.writeUInt32BE(count, at + 4);
    value(at + 8);
  };
  b.writeUInt16BE(n0, 8);
  let e = 10;
  if (look.orientation !== undefined) {
    entry(e, 0x0112, 3, 1, (v) => b.writeUInt16BE(look.orientation!, v));
    e += 12;
  }
  if (adobe) {
    entry(e, 0x8769, 4, 1, (v) => b.writeUInt32BE(exifAt, v));
    b.writeUInt16BE(2, exifAt);
    entry(exifAt + 2, 0xa001, 3, 1, (v) => b.writeUInt16BE(look.colorSpace!, v));
    entry(exifAt + 14, 0xa005, 4, 1, (v) => b.writeUInt32BE(interopAt, v));
    b.writeUInt16BE(1, interopAt);
    entry(interopAt + 2, 0x0001, 2, 4, (v) => b.write('R03\u0000', v, 'latin1'));
  }
  return b; // every next-IFD offset stays 0
}

/** The block this module writes: kept as it is, so cleaning twice changes nothing. */
function isMinimal(t: Buffer): boolean {
  const m = minimalTiff(tiffInfo(t, new Set()));
  return m !== undefined && t.equals(m);
}

/**
 * An ICC profile as it is defined: its size field matches what is there, it carries the
 * signature, and its tag table accounts for every byte (tags may share data; between them only
 * the up to 3 bytes that keep them 4-byte aligned). What the tags say (description, maker)
 * stays, as the file says at the top; bytes that are no part of a profile do not travel as one.
 */
function iccProfile(p: Buffer): void {
  if (p.length < 132 || p.readUInt32BE(0) !== p.length || p.toString('latin1', 36, 40) !== 'acsp') fail();
  const count = p.readUInt32BE(128);
  if (count > 1000 || 132 + 12 * count > p.length) fail();
  const spans: [number, number][] = [[0, 132 + 12 * count]];
  for (let k = 0; k < count; k++) {
    const at = p.readUInt32BE(132 + 12 * k + 4);
    const size = p.readUInt32BE(132 + 12 * k + 8);
    if (at + size > p.length) fail();
    spans.push([at, at + size]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let end = 0;
  // alignment padding: not always zero in real profiles (a tag's last characters left there)
  const padding = (from: number, to: number) => {
    if (to - from > 3) fail();
  };
  for (const [from, to] of spans) {
    if (from > end) padding(end, from);
    end = Math.max(end, to);
  }
  padding(end, p.length);
}

const ICC_MAX = 16 * 1024 * 1024;

// --- PNG --------------------------------------------------------------------------------------

// Ancillary chunks that change how the image looks (color, transparency, gamma, density,
// animation), with the length their data must have for the color type (IHDR byte 9): a longer one
// could carry anything. Everything else ancillary goes: text chunks, eXIf, tIME, suggested
// palettes, private chunks.
const PNG_KEEP: Record<string, (len: number, colorType: number) => boolean> = {
  gAMA: (n) => n === 4,
  cHRM: (n) => n === 32,
  sRGB: (n) => n === 1,
  pHYs: (n) => n === 9,
  cICP: (n) => n === 4,
  cLLI: (n) => n === 8,
  mDCV: (n) => n === 24,
  acTL: (n) => n === 8,
  fcTL: (n) => n === 26,
  fdAT: (n) => n >= 4, // sequence number, then image data
  sBIT: (n, c) => n === [1, 0, 3, 3, 2, 0, 4][c],
  bKGD: (n, c) => n === [2, 0, 6, 1, 2, 0, 6][c],
  tRNS: (n, c) => (c === 0 ? n === 2 : c === 2 ? n === 6 : c === 3 && n >= 1 && n <= 256),
};
// Chunks that may come more than once: image data and animation frames.
const PNG_REPEAT = new Set(['IDAT', 'fcTL', 'fdAT']);
// After the image data only these are read; any other kept chunk there goes.
const PNG_AFTER_IDAT = new Set(['IDAT', 'fcTL', 'fdAT', 'IEND']);
const CHUNK_TYPE = /^[A-Za-z]{4}$/;
const ICC_NAME = 'ICC'; // iCCP keeps its profile; the name the writer gave it does not travel

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, crc]);
}

/** The frame count of a valid acTL before the first IDAT, or -1 (not an APNG). Chunk heads only. */
function apngFrames(b: Buffer): number {
  for (let i = 8; i + 12 <= b.length; ) {
    const len = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (type === 'IDAT' || i + 12 + len > b.length) return -1;
    if (type === 'acTL' && len === 8) {
      const n = b.readUInt32BE(i + 8);
      return n >= 1 && n <= 0x7fffffff ? n : -1;
    }
    i += 12 + len;
  }
  return -1;
}

function cleanPng(b: Buffer, cats: Set<Category>): Buffer {
  const out = new Out(b);
  out.keep(0, 8);
  let i = 8;
  let afterIhdr = -1;
  let colorType = -1;
  let palette = 0; // PLTE entries
  // An APNG has a valid acTL before the image data, anywhere among the chunks there (a frame
  // control may come first). Without one, frame chunks are read by no decoder: they go.
  const frames = apngFrames(b);
  let fctl = 0;
  let idat = false; // chunks after image data are not read by decoders: their orientation is not taken
  let look: Look | undefined;
  let kept = false; // a minimal eXIf of ours is already there
  const seen = new Set<string>();
  for (;;) {
    if (i + 12 > b.length) fail(); // no IEND
    const len = b.readUInt32BE(i);
    if (len > 0x7fffffff || i + 12 + len > b.length) fail();
    const type = b.toString('latin1', i + 4, i + 8);
    if (!CHUNK_TYPE.test(type) || (i === 8) !== (type === 'IHDR')) fail();
    const end = i + 12 + len;
    const data = b.subarray(i + 8, i + 8 + len);
    const keep = type === 'IHDR' || type === 'PLTE' || type === 'IDAT' || type === 'IEND' || type === 'iCCP' || type in PNG_KEEP;
    if (keep && !PNG_REPEAT.has(type) && seen.has(type)) fail(); // which one a decoder takes is its own choice
    if (keep) seen.add(type);
    // a kept chunk with a wrong CRC is skipped by decoders (libpng drops it): it could carry anything
    if (keep && crc32(b.subarray(i + 4, i + 8 + len)) !== b.readUInt32BE(i + 8 + len)) fail();
    if (keep && idat && !PNG_AFTER_IDAT.has(type)) cats.add('other');
    else if ((type === 'fcTL' || type === 'fdAT' || type === 'acTL') && frames < 0) cats.add('other'); // not an APNG
    else if (type === 'PLTE' && colorType !== 3) cats.add('other'); // a suggested palette (truecolor), or ignored (grayscale)
    else if (type === 'IHDR') {
      if (len !== 13) fail();
      colorType = data[9];
      out.keep(i, end);
      afterIhdr = out.mark();
    } else if (type === 'PLTE') {
      if (len === 0 || len > 768 || len % 3) fail();
      palette = len / 3;
      out.keep(i, end);
    } else if (type === 'IDAT') {
      idat = true;
      out.keep(i, end);
    } else if (type === 'IEND') {
      if (len !== 0) fail();
      out.keep(i, end);
    } else if (type.charCodeAt(0) < 0x61) fail(); // an unknown critical chunk: no decoder takes it either
    else if (type in PNG_KEEP) {
      if (!PNG_KEEP[type](len, colorType)) fail();
      // for a palette image, transparency and background index into PLTE, which comes first
      if (colorType === 3 && (type === 'tRNS' ? len > palette : type === 'bKGD' && data[0] >= palette)) fail();
      if (type === 'fcTL' && ++fctl > frames) fail();
      if (type === 'fdAT' && fctl === 0) fail(); // frame data before any frame control
      out.keep(i, end);
    } else if (type === 'iCCP') {
      const nul = data.indexOf(0);
      if (nul < 1 || nul > 79 || data[nul + 1] !== 0) fail(); // name, then compression method 0 (zlib)
      const z = data.subarray(nul + 2);
      const r = inflateSync(z, { info: true, maxOutputLength: ICC_MAX }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
      if (r.engine.bytesWritten !== z.length) fail(); // bytes after the compressed profile
      iccProfile(r.buffer);
      if (data.toString('latin1', 0, nul) === ICC_NAME) out.keep(i, end);
      else {
        cats.add('other');
        out.add(pngChunk('iCCP', Buffer.concat([Buffer.from(ICC_NAME, 'latin1'), data.subarray(nul)])));
      }
    } else if (type === 'eXIf' && !idat && !look && !kept && isMinimal(data)) {
      out.keep(i, end);
      kept = true;
    } else if (type === 'eXIf') {
      const l = tiffInfo(data, cats);
      if (!idat && !look && !kept) look = l;
    } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') cats.add('text');
    else if (type === 'tIME') cats.add('time');
    else cats.add('other');
    i = end;
    if (type === 'IEND') break;
  }
  if (i < b.length) cats.add('other'); // data appended after IEND
  if (cats.size === 0) return b;
  const t = !kept && look ? minimalTiff(look) : undefined;
  if (t) out.insert(afterIhdr, pngChunk('eXIf', t));
  return out.done();
}

// --- JPEG -------------------------------------------------------------------------------------

const EXIF_ID = Buffer.from('Exif\u0000\u0000', 'latin1');

const startsWith = (b: Buffer, at: number, end: number, id: string) => end - at >= id.length && b.toString('latin1', at, at + id.length) === id;

// Markers of the image itself, kept as they are: frames (SOF0-3, 5-7, 9-11, 13-15), Huffman and
// arithmetic-coding tables, quantization tables, scans, restart interval and line count (4 bytes
// each). Any other marker (hierarchical, reserved) is unclean: no API decoder needs it, and it
// could carry anything.
const JPEG_IMAGE = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcc, 0xcd, 0xce, 0xcf, 0xda, 0xdb, 0xdc, 0xdd]);

/** DAC: two bytes per table, class/destination then a conditioning value in its range. */
function dacValid(b: Buffer, s: number, end: number): boolean {
  if ((end - s) % 2) return false;
  for (let k = s; k < end; k += 2) {
    const tc = b[k] >> 4;
    const v = b[k + 1];
    if (tc > 1 || (b[k] & 15) > 3 || (tc === 0 ? (v & 15) > v >> 4 : v < 1 || v > 63)) return false;
  }
  return true;
}

/** What a JPEG APPn/COM segment that goes held. */
function jpegCategory(b: Buffer, m: number, s: number, end: number): Category {
  if (m === 0xfe) return 'text'; // COM
  if (m === 0xe1 && startsWith(b, s, end, EXIF_ID.toString('latin1'))) return 'device';
  if (m === 0xe1 && startsWith(b, s, end, 'http://ns.adobe.com/')) return 'text'; // XMP
  if (m === 0xed) return 'text'; // Photoshop/IPTC: captions, credits, places
  if ((m === 0xe0 && startsWith(b, s, end, 'JFXX\u0000')) || (m === 0xe2 && startsWith(b, s, end, 'MPF\u0000'))) return 'thumbnail';
  return 'other';
}

function cleanJpeg(b: Buffer, cats: Set<Category>): Buffer {
  const out = new Out(b);
  out.keep(0, 2);
  let insertAt = out.mark(); // where a minimal EXIF goes: after SOI, or after a leading JFIF APP0
  let segments = 0;
  let jfif = false;
  let adobe = false;
  let scanned = false; // decoders read APPn segments before the first scan only
  let exif = false; // and the first EXIF block only
  let look: Look | undefined;
  let kept = false;
  const icc: Buffer[] = []; // ICC_PROFILE segments: the profile in pieces, numbered
  let i = 2;
  for (;;) {
    if (i >= b.length || b[i] !== 0xff) fail();
    let j = i;
    while (j < b.length && b[j] === 0xff) j++; // fill bytes
    if (j >= b.length) fail();
    const m = b[j];
    const at = j - 1; // keep one 0xFF, drop extra fill
    if (m === 0xd9) {
      out.keep(at, j + 1);
      i = j + 1;
      break;
    }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      out.keep(at, j + 1);
      i = j + 1;
      continue;
    }
    const app = (m >= 0xe0 && m <= 0xef) || m === 0xfe;
    if (!app && !JPEG_IMAGE.has(m)) fail();
    if (j + 3 > b.length) fail();
    const len = b.readUInt16BE(j + 1);
    const s = j + 3; // segment data
    const end = j + 1 + len;
    if (len < 2 || end > b.length) fail();
    if (((m === 0xdd || m === 0xdc) && len !== 4) || (m === 0xcc && !dacValid(b, s, end))) fail();
    segments++;
    if (!app) out.keep(at, end); // image data: tables, frame and scan headers
    else if (scanned) cats.add(jpegCategory(b, m, s, end)); // after image data: no decoder reads it
    else if (m === 0xe0 && startsWith(b, s, end, 'JFIF\u0000') && !jfif) {
      // version, units, density; the thumbnail it may carry goes (its size set to 0x0)
      jfif = true;
      if (end - s < 14) fail();
      if (len === 16 && b[s + 12] === 0 && b[s + 13] === 0) out.keep(at, end);
      else {
        cats.add(b[s + 12] * b[s + 13] > 0 ? 'thumbnail' : 'other');
        const seg = Buffer.from(b.subarray(at, at + 18));
        seg.writeUInt16BE(16, 2);
        seg[16] = seg[17] = 0;
        out.add(seg);
      }
      if (segments === 1) insertAt = out.mark();
    } else if (m === 0xee && startsWith(b, s, end, 'Adobe')) {
      // Color transform for CMYK/YCCK: decoders read its first 12 bytes; anything after them goes.
      // Two of them: decoders differ on which one counts.
      if (adobe || len < 14) fail();
      adobe = true;
      if (len === 14) out.keep(at, end);
      else {
        cats.add('other');
        const seg = Buffer.from(b.subarray(at, at + 16));
        seg.writeUInt16BE(14, 2);
        out.add(seg);
      }
    } else if (m === 0xe2 && startsWith(b, s, end, 'ICC_PROFILE\u0000')) {
      if (end - s < 14 || icc.length >= 255) fail();
      icc.push(b.subarray(s + 12, end)); // sequence number, count, then the piece
      out.keep(at, end);
    } else if (m === 0xe1 && startsWith(b, s, end, EXIF_ID.toString('latin1'))) {
      const t = b.subarray(s + EXIF_ID.length, end);
      if (!exif && isMinimal(t)) {
        out.keep(at, end);
        kept = true;
      } else {
        const l = tiffInfo(t, cats);
        if (!exif) look = l;
      }
      exif = true;
    } else cats.add(jpegCategory(b, m, s, end));
    i = end;
    if (m === 0xda) {
      scanned = true;
      // Entropy-coded data runs to the next marker that is not a stuffed 0xFF00 or a restart.
      let k = end;
      for (;;) {
        k = b.indexOf(0xff, k);
        if (k < 0 || k + 1 >= b.length) fail(); // no EOI
        const n = b[k + 1];
        if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) k += 2;
        else if (n === 0xff) k++;
        else break;
      }
      out.keep(end, k);
      i = k;
    }
  }
  if (icc.length) iccPieces(icc);
  if (i < b.length) cats.add(b.indexOf(Buffer.from([0xff, 0xd8, 0xff]), i) >= 0 ? 'thumbnail' : 'other'); // after EOI: MPF images, padding
  if (cats.size === 0) return b;
  const t = !kept && look ? minimalTiff(look) : undefined;
  if (t) {
    const head = Buffer.from([0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(EXIF_ID.length + t.length + 2, 2);
    out.insert(insertAt, Buffer.concat([head, EXIF_ID, t]));
  }
  return out.done();
}

/** JPEG ICC pieces (sequence number, count, data): numbered 1..count once each, together one profile. */
function iccPieces(pieces: Buffer[]): void {
  const count = pieces[0][1];
  if (pieces.length !== count) fail();
  const ordered: Buffer[] = new Array(count);
  for (const p of pieces) {
    if (p[1] !== count || p[0] < 1 || p[0] > count || ordered[p[0] - 1]) fail();
    ordered[p[0] - 1] = p.subarray(2);
  }
  iccProfile(Buffer.concat(ordered));
}

// --- GIF ---------------------------------------------------------------------------------------

// Application extensions kept: looping (rewritten to its loop count alone) and the ICC color profile.
const GIF_LOOP = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0']);
const GIF_ICC = 'ICCRGBG1012';

function cleanGif(b: Buffer, cats: Set<Category>): Buffer {
  const out = new Out(b);
  /** End of the data sub-blocks starting at i (after the 0 terminator). */
  const subBlocks = (i: number) => {
    for (;;) {
      if (i >= b.length) fail();
      const n = b[i];
      i += 1 + n;
      if (n === 0) return i;
    }
  };
  const table = (packed: number) => (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);
  let i = 13; // header + logical screen descriptor
  if (b.length < i) fail();
  i += table(b[10]);
  out.keep(0, i);
  for (;;) {
    if (i >= b.length) fail(); // no trailer
    const t = b[i];
    if (t === 0x3b) {
      out.keep(i, i + 1);
      i++;
      break;
    }
    if (t === 0x2c) {
      // image descriptor, local color table, LZW minimum code size (2-8), image data
      if (i + 10 > b.length) fail();
      const lzw = i + 10 + table(b[i + 9]);
      if (lzw >= b.length || b[lzw] < 2 || b[lzw] > 8) fail();
      const end = subBlocks(lzw + 1);
      out.keep(i, end);
      i = end;
      continue;
    }
    if (t !== 0x21 || i + 2 > b.length) fail();
    const label = b[i + 1];
    const end = subBlocks(i + 2);
    const app = label === 0xff && b[i + 2] === 11 ? b.toString('latin1', i + 3, i + 14) : undefined;
    if (label === 0xf9) {
      // graphic control (timing, disposal, transparency): one 4-byte block; anything after it goes
      if (b[i + 2] !== 4) fail();
      if (end === i + 8) out.keep(i, end);
      else {
        cats.add('other');
        out.add(Buffer.concat([b.subarray(i, i + 7), Buffer.from([0])]));
      }
    } else if (app && GIF_LOOP.has(app)) {
      // the loop count sub-block (03 01 lo hi) alone; other sub-blocks go
      const first = i + 14;
      if (b[first] === 3 && b[first + 1] === 1 && end === first + 5) out.keep(i, end);
      else if (b[first] === 3 && b[first + 1] === 1) {
        cats.add('other');
        out.add(Buffer.concat([b.subarray(i, first + 4), Buffer.from([0])]));
      } else cats.add('other');
    } else if (app === GIF_ICC) {
      const pieces: Buffer[] = [];
      for (let k = i + 14; b[k] !== 0; k += 1 + b[k]) pieces.push(b.subarray(k + 1, k + 1 + b[k]));
      iccProfile(Buffer.concat(pieces));
      out.keep(i, end);
    }
    else if (label === 0xfe || label === 0x01 || app === 'XMP DataXMP') cats.add('text'); // comment, plain text (not drawn by browsers), XMP
    else cats.add('other');
    i = end;
  }
  if (i < b.length) cats.add('other'); // data after the trailer
  return cats.size === 0 ? b : out.done();
}

// --- WebP --------------------------------------------------------------------------------------

// What a frame (an ANMF chunk, or the still image) is made of: alpha, then a lossy bitstream; or a lossless one.
const WEBP_FRAME = new Set(['ALPH', 'VP8 ', 'VP8L']);
const FOURCC = /^[A-Za-z0-9 ]{4}$/;

function webpChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

/** RIFF chunks in [from, to): [type, start, data start, data end, next]. */
function riffChunks(b: Buffer, from: number, to: number): [string, number, number, number, number][] {
  const out: [string, number, number, number, number][] = [];
  for (let i = from; i < to; ) {
    if (i + 8 > to) fail();
    const type = b.toString('latin1', i, i + 4);
    const len = b.readUInt32LE(i + 4);
    const next = i + 8 + len + (len % 2);
    if (!FOURCC.test(type) || len > to || next > to) fail();
    if (len % 2 && b[i + 8 + len] !== 0) fail(); // the padding byte is zero
    if (out.length >= MAX_PARTS) fail();
    out.push([type, i, i + 8, i + 8 + len, next]);
    i = next;
  }
  return out;
}

/** Frame chunk types in order: ALPH then VP8, or VP8 or VP8L alone. */
function webpFrame(types: string[]): void {
  const t = types.join();
  if (t !== 'VP8 ' && t !== 'VP8L' && t !== 'ALPH,VP8 ') fail();
}

/**
 * Only the chunks a decoder reads, and only where it reads them: the simple format is one
 * bitstream; the extended one (VP8X) has its flags say what is there. A chunk a decoder would skip
 * (an ICC profile with the flag off, a second still image) could carry anything: unclean.
 */
function cleanWebp(b: Buffer, cats: Set<Category>): Buffer {
  const size = b.readUInt32LE(4);
  if (size < 4 || size % 2 || 8 + size > b.length) fail();
  const end = 8 + size;
  const out = new Out(b);
  const chunks = riffChunks(b, 12, end);
  const extended = chunks[0]?.[0] === 'VP8X';
  const flags = extended ? b[chunks[0][2]] : 0;
  const animated = (flags & 0x02) !== 0;
  let vp8x: Buffer | undefined; // the extended header, written at vp8xAt once its flags are known
  let vp8xAt = -1;
  let look: Look | undefined;
  let exif = false; // decoders read the first EXIF chunk only, and only when the flag says there is one
  let kept = false;
  const still: string[] = [];
  let anim = 0;
  let frames = 0;
  let iccp = 0;
  chunks.forEach(([type, start, ds, de, next], k) => {
    const data = b.subarray(ds, de);
    if (type === 'VP8X') {
      if (k !== 0 || de - ds !== 10) fail();
      vp8x = Buffer.from(b.subarray(start, next));
      vp8xAt = out.mark();
    } else if (type === 'ANMF') {
      // 16-byte frame header, then ALPH/VP8/VP8L; anything else inside a frame goes
      if (!animated || de - ds < 16) fail();
      frames++;
      const inner = riffChunks(b, ds + 16, de);
      const keep = inner.filter(([t]) => WEBP_FRAME.has(t));
      webpFrame(keep.map(([t]) => t));
      if (keep.length === inner.length) out.keep(start, next);
      else {
        for (const [t] of inner) if (!WEBP_FRAME.has(t)) cats.add(t === 'XMP ' ? 'text' : t === 'EXIF' ? 'device' : 'other');
        out.add(webpChunk('ANMF', Buffer.concat([b.subarray(ds, ds + 16), ...keep.map(([, s, , , n]) => b.subarray(s, n))])));
      }
    } else if (WEBP_FRAME.has(type)) {
      if (animated || (type === 'ALPH' && !(flags & 0x10))) fail();
      still.push(type);
      out.keep(start, next);
    } else if (type === 'ANIM') {
      if (!animated || anim++ || de - ds !== 6) fail();
      out.keep(start, next);
    } else if (type === 'ICCP') {
      if (!(flags & 0x20) || iccp++) fail();
      iccProfile(data);
      out.keep(start, next);
    } else if (type === 'EXIF') {
      const t = startsWith(data, 0, data.length, 'Exif\u0000\u0000') ? data.subarray(6) : data;
      const read = !exif && (flags & 0x08) !== 0;
      if (read && isMinimal(t) && t === data && orientationOnly(t)) {
        out.keep(start, next);
        kept = true;
      } else {
        const l = tiffInfo(t, cats);
        if (read) look = l;
      }
      if (read) exif = true;
    } else if (type === 'XMP ') cats.add('text');
    else cats.add('other');
  });
  if (!animated) webpFrame(still);
  else if (anim !== 1 || frames === 0) fail();
  if (end < b.length) cats.add('other'); // data after the RIFF chunk
  if (vp8x) {
    const clean = (flags & 0x32) | (exif && (kept || look?.orientation) ? 0x08 : 0); // ICC, alpha, animation; EXIF if one stays
    if (clean !== flags || vp8x[9] || vp8x[10] || vp8x[11]) cats.add('other');
    vp8x[8] = clean;
    vp8x.fill(0, 9, 12); // reserved
  }
  if (cats.size === 0) return b;
  // Orientation only, and only in the extended format: an EXIF chunk needs VP8X to be read at all.
  const t = !kept && look?.orientation && vp8x ? minimalTiff({ orientation: look.orientation }) : undefined;
  if (vp8x) vp8x[8] = (vp8x[8] & ~0x08) | (kept || t ? 0x08 : 0);
  if (vp8x) out.insert(vp8xAt, vp8x);
  if (t) out.add(webpChunk('EXIF', t));
  const body = out.done();
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

/** An EXIF block holding orientation alone (WebP decoders read nothing else of it). */
function orientationOnly(t: Buffer): boolean {
  const l = tiffInfo(t, new Set());
  return l.colorSpace === undefined;
}

// --- base64 in requests -----------------------------------------------------------------------

export interface CleanedData {
  data: string; // what goes out: the input string itself when nothing was removed or it is unclean
  removed: Category[];
  unclean?: UncleanReason;
}

export const CLEAN_CACHE_LIMIT = 64 * 1024 * 1024;

/**
 * Cleaning results by the ledger's hash of the base64: Claude Code resends every image on every
 * turn, and a 30MB PDF should not be decoded and scanned each time. Bounded by the size of the
 * cleaned strings it holds (an unchanged file holds none); losing an entry only costs a recompute,
 * which gives the same bytes.
 */
export class CleanCache {
  readonly limit: number;
  #items = new Map<string, CleanedData>();
  #total = 0;

  constructor(limit = CLEAN_CACHE_LIMIT) {
    this.limit = limit;
  }

  get size(): number {
    return this.#items.size;
  }

  /** With the sent files: cleaned copies of the user's images are not kept past them. */
  clear(): void {
    this.#items.clear();
    this.#total = 0;
  }

  get(key: string, data: string): CleanedData {
    const hit = this.#items.get(key);
    if (hit) {
      this.#items.delete(key);
      this.#items.set(key, hit);
      return hit.data === '' ? { ...hit, data } : hit;
    }
    // Node's decoder is lenient (stops at an inner '=', skips stray characters); a reader that is
    // not could see bytes this never looked at. Only the canonical form is cleaned.
    const bytes = Buffer.from(data, 'base64');
    const r: CleanResult = bytes.toString('base64') === data ? clean(bytes) : { ok: false, reason: 'malformed' };
    const out: CleanedData = !r.ok ? { data, removed: [], unclean: r.reason } : r.removed.length ? { data: r.bytes.toString('base64'), removed: r.removed } : { data, removed: [] };
    // Unchanged: the input string is not kept ('' stands for it), only the verdict.
    const keep = out.data === data ? { ...out, data: '' } : out;
    if (keep.data.length <= this.limit) {
      this.#items.set(key, keep);
      this.#total += keep.data.length;
      for (const [k, v] of this.#items) {
        if (this.#total <= this.limit && this.#items.size <= 10000) break;
        this.#items.delete(k);
        this.#total -= v.data.length;
      }
    }
    return out;
  }
}
