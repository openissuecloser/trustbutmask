// Metadata cleanup of images sent uninspected: metadata units go, image data stays byte for byte.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { clean, CleanCache } from '../src/binmeta.ts';
import { assertLinear } from './linear.ts';

const be16 = (n: number) => Buffer.from([n >> 8, n & 0xff]);
const be32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const latin = (s: string) => Buffer.from(s, 'latin1');
const has = (b: Buffer, s: string) => b.includes(latin(s));
const MARKS = /MK[A-Z]+/g;
/** An ICC profile as the cleaner checks it: its size field and the 'acsp' signature. */
const profile = (size = 132) => {
  const p = Buffer.alloc(size);
  p.writeUInt32BE(size);
  p.write('acsp', 36, 'latin1');
  return p;
};
const PROFILE = profile();
const marks = (b: Buffer) => b.toString('latin1').match(MARKS) ?? [];

/**
 * TIFF block: IFD0 {Make, Artist, Software, Orientation?, GPS pointer}, GPS IFD {MapDatum},
 * optionally an IFD1 (thumbnail). Big- or little-endian.
 */
function tiff(o: { le?: boolean; orientation?: number; thumb?: boolean; tag?: string } = {}): Buffer {
  const tag = o.tag ?? 'X';
  const w16 = (n: number) => {
    const b = Buffer.alloc(2);
    o.le ? b.writeUInt16LE(n) : b.writeUInt16BE(n);
    return b;
  };
  const w32 = (n: number) => {
    const b = Buffer.alloc(4);
    o.le ? b.writeUInt32LE(n) : b.writeUInt32BE(n);
    return b;
  };
  const strs = [`MK${tag}MAKE\0`, `MK${tag}ARTIST\0`, `MK${tag}SOFT\0`].map(latin);
  const entries: [number, number, number, Buffer | number][] = [
    [0x010f, 2, strs[0].length, strs[0]],
    [0x0131, 2, strs[2].length, strs[2]],
    ...(o.orientation ? [[0x0112, 3, 1, o.orientation] as [number, number, number, number]] : []),
    [0x013b, 2, strs[1].length, strs[1]],
    [0x8825, 4, 1, -1], // GPS IFD offset, filled below
  ];
  const n = entries.length;
  const ifd0 = 8;
  let data = ifd0 + 2 + n * 12 + 4;
  const blobs: Buffer[] = [];
  const ent: Buffer[] = [];
  const gpsDatum = latin(`MK${tag}GPS\0`);
  const gpsAt = data + strs.reduce((a, s) => a + s.length, 0);
  for (const [t, type, count, v] of entries) {
    let val: Buffer;
    if (Buffer.isBuffer(v)) {
      val = w32(data);
      blobs.push(v);
      data += v.length;
    } else if (v === -1) val = w32(gpsAt);
    else val = Buffer.concat([w16(v), Buffer.alloc(2)]);
    ent.push(Buffer.concat([w16(t), w16(type), w32(count), val]));
  }
  const gpsIfd = Buffer.concat([w16(1), w16(0x0012), w16(2), w32(gpsDatum.length), w32(gpsAt + 18), w32(0)]);
  const ifd1At = o.thumb ? gpsAt + gpsIfd.length + gpsDatum.length : 0;
  const ifd1 = o.thumb ? Buffer.concat([w16(0), w32(0)]) : Buffer.alloc(0);
  return Buffer.concat([latin(o.le ? 'II' : 'MM'), w16(42), w32(ifd0), w16(n), ...ent, w32(ifd1At), ...blobs, gpsIfd, gpsDatum, ifd1]);
}

// --- PNG ---

function chunk(type: string, data: Buffer): Buffer {
  const t = latin(type);
  return Buffer.concat([be32(data.length), t, data, be32(crc32(Buffer.concat([t, data])))]);
}
const IHDR = chunk('IHDR', Buffer.concat([be32(4), be32(3), Buffer.from([8, 2, 0, 0, 0])]));
const IDAT = chunk('IDAT', deflateSync(Buffer.alloc((4 * 3 + 1) * 3, 7)));
const IEND = chunk('IEND', Buffer.alloc(0));
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (...extra: Buffer[]) => Buffer.concat([SIG, IHDR, ...extra, IDAT, IEND]);

/** Chunk types in order. */
function pngChunks(b: Buffer): string[] {
  const out: string[] = [];
  for (let i = 8; i + 8 <= b.length; i += 12 + b.readUInt32BE(i)) out.push(b.toString('latin1', i + 4, i + 8));
  return out;
}

test('png: text, eXIf, tIME and private chunks go; color and image chunks stay as they are', () => {
  const icc = chunk('iCCP', Buffer.concat([latin('ICC\0\0'), deflateSync(PROFILE)]));
  const phys = chunk('pHYs', Buffer.from([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]));
  const input = png(
    chunk('tEXt', latin('Author\0MKAUTHOR')),
    chunk('iTXt', latin('XML:com.adobe.xmp\0\0\0\0\0<x>MKXMP</x>')),
    chunk('zTXt', Buffer.concat([latin('Comment\0\0'), deflateSync(latin('z'))])),
    chunk('eXIf', tiff()),
    chunk('tIME', Buffer.from([7, 234, 11, 27, 3, 0, 0])),
    chunk('iDOT', Buffer.alloc(28)),
    icc,
    phys,
  );
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.format, 'png');
  assert.deepEqual(marks(r.bytes), []);
  assert.deepEqual(pngChunks(r.bytes), ['IHDR', 'iCCP', 'pHYs', 'IDAT', 'IEND']);
  assert.deepEqual(r.bytes, png(icc, phys));
  assert.deepEqual(r.removed, ['location', 'device', 'author', 'software', 'time', 'text', 'other']);
});

test('png: a clean file comes back as the same buffer, with nothing removed', () => {
  const input = png(chunk('gAMA', be32(45455)));
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes, input);
  assert.deepEqual(r.removed, []);
});

test('png: data after IEND goes', () => {
  const r = clean(Buffer.concat([png(), latin('PK\x03\x04MKZIP')]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
  assert.deepEqual(r.removed, ['other']);
});

test('png: orientation is kept as an orientation-only eXIf after IHDR; cleaning again changes nothing', () => {
  for (const le of [false, true]) {
    const r = clean(png(chunk('eXIf', tiff({ le, orientation: 6 }))));
    assert.ok(r.ok);
    assert.deepEqual(marks(r.bytes), []);
    assert.deepEqual(pngChunks(r.bytes), ['IHDR', 'eXIf', 'IDAT', 'IEND']);
    const again = clean(r.bytes);
    assert.ok(again.ok);
    assert.equal(again.bytes, r.bytes);
    assert.deepEqual(again.removed, []);
  }
  // upright (1): nothing to keep
  const up = clean(png(chunk('eXIf', tiff({ orientation: 1 }))));
  assert.ok(up.ok);
  assert.deepEqual(up.bytes, png());
});

test('png: an EXIF block that does not parse is still dropped, as "other"', () => {
  const r = clean(png(chunk('eXIf', latin('garbage MKEXIF'))));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
  assert.deepEqual(r.removed, ['other']);
});

test('png: structure it does not expect leaves the file unclean', () => {
  const good = png(chunk('tEXt', latin('a\0b')));
  assert.deepEqual(clean(good.subarray(0, good.length - 12)), { ok: false, format: 'png', reason: 'malformed' }); // no IEND
  const badLen = Buffer.from(good);
  badLen.writeUInt32BE(0xfffffff0, 8 + IHDR.length); // tEXt length past the end
  assert.equal(clean(badLen).ok, false);
  const noIhdr = Buffer.concat([SIG, chunk('tEXt', latin('a\0b')), IHDR, IDAT, IEND]);
  assert.equal(clean(noIhdr).ok, false);
});

// --- JPEG ---

const seg = (m: number, data: Buffer) => Buffer.concat([Buffer.from([0xff, m]), be16(data.length + 2), data]);
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const JFIF = seg(0xe0, Buffer.concat([latin('JFIF\0'), Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0])]));
const DQT = seg(0xdb, Buffer.alloc(65, 1));
const SOF = seg(0xc0, Buffer.from([8, 0, 3, 0, 4, 1, 1, 0x11, 0]));
const DHT = seg(0xc4, Buffer.alloc(20, 2));
const SOS = seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0]));
// Entropy data with a stuffed 0xFF00, a restart marker and bytes that look like markers inside data.
const SCAN = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0x00, 0xe1, 0x78]);
const ICC = seg(0xe2, Buffer.concat([latin('ICC_PROFILE\0\x01\x01'), PROFILE]));
const ADOBE = seg(0xee, latin('Adobe\0\x64\0\0\0\0\x01'));
const jpeg = (...meta: Buffer[]) => Buffer.concat([SOI, JFIF, ...meta, DQT, SOF, DHT, SOS, SCAN, EOI]);

test('jpeg: EXIF, XMP, IPTC, comments and other APPn go; JFIF, ICC, Adobe and the image data stay', () => {
  const input = jpeg(
    seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ thumb: true })])),
    seg(0xe1, latin('http://ns.adobe.com/xap/1.0/\0<x>MKXMP</x>')),
    seg(0xed, latin('Photoshop 3.0\0MKIPTC')),
    seg(0xfe, latin('MKCOMMENT')),
    seg(0xe2, latin('MPF\0MKMPF')),
    seg(0xeb, latin('JP MKHDR')),
    ICC,
    ADOBE,
  );
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.format, 'jpeg');
  assert.deepEqual(marks(r.bytes), []);
  assert.deepEqual(r.bytes, jpeg(ICC, ADOBE));
  assert.deepEqual(r.removed, ['location', 'device', 'author', 'software', 'text', 'thumbnail', 'other']);
});

test('jpeg: a clean file comes back as the same buffer', () => {
  const input = jpeg(ICC);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes, input);
  assert.deepEqual(r.removed, []);
});

test('jpeg: images appended after EOI (MPF depth/gain maps) go', () => {
  const tail = Buffer.concat([SOI, seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ tag: 'Y' })])), EOI]);
  const r = clean(Buffer.concat([jpeg(), tail]));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  assert.deepEqual(r.bytes, jpeg());
  assert.deepEqual(r.removed, ['thumbnail']);
});

test('jpeg: progressive scans with tables and metadata between them', () => {
  const COM = seg(0xfe, latin('MKBETWEEN'));
  const input = Buffer.concat([SOI, JFIF, DQT, SOF, DHT, SOS, SCAN, DHT, COM, SOS, SCAN, EOI]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, Buffer.concat([SOI, JFIF, DQT, SOF, DHT, SOS, SCAN, DHT, SOS, SCAN, EOI]));
});

test('jpeg: orientation is kept as an orientation-only EXIF after JFIF; cleaning again changes nothing', () => {
  for (const le of [false, true]) {
    const r = clean(jpeg(seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ le, orientation: 8 })]))));
    assert.ok(r.ok);
    assert.deepEqual(marks(r.bytes), []);
    assert.equal(r.bytes[JFIF.length + 2], 0xff);
    assert.equal(r.bytes[JFIF.length + 3], 0xe1);
    assert.ok(has(r.bytes, 'Exif\0\0MM'));
    const again = clean(r.bytes);
    assert.ok(again.ok);
    assert.equal(again.bytes, r.bytes);
  }
  // no JFIF: right after SOI
  const bare = Buffer.concat([SOI, seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ orientation: 3 })])), DQT, SOF, DHT, SOS, SCAN, EOI]);
  const r = clean(bare);
  assert.ok(r.ok);
  assert.equal(r.bytes[3], 0xe1);
});

test('jpeg: structure it does not expect leaves the file unclean', () => {
  const good = jpeg(seg(0xfe, latin('c')));
  assert.equal(clean(good.subarray(0, good.length - 2)).ok, false); // no EOI
  assert.equal(clean(Buffer.concat([SOI, JFIF, Buffer.from([0x00, 0x11])])).ok, false);
  const badLen = Buffer.concat([SOI, Buffer.from([0xff, 0xfe, 0xff, 0xff]), latin('c')]);
  assert.equal(clean(badLen).ok, false);
});

test('unknown formats are unclean, not guessed', () => {
  assert.deepEqual(clean(latin('BM fake bitmap')), { ok: false, reason: 'unknown-format' });
  assert.deepEqual(clean(Buffer.alloc(0)), { ok: false, reason: 'unknown-format' });
});

test('fuzz: truncated or flipped files never throw; a result is either unclean or parses again', () => {
  const inputs = [
    png(chunk('tEXt', latin('Author\0MKA')), chunk('eXIf', tiff({ orientation: 6, thumb: true }))),
    jpeg(seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ orientation: 6, thumb: true })])), seg(0xfe, latin('MKC')), ICC),
  ];
  let seed = 1;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (const base of inputs) {
    for (let k = 0; k < 3000; k++) {
      let b = Buffer.from(base);
      if (k % 3 === 0) b = b.subarray(0, rnd(b.length));
      else for (let f = 0; f <= k % 4; f++) b[rnd(b.length)] = rnd(256);
      const r = clean(b);
      if (!r.ok) continue;
      const again = clean(r.bytes);
      assert.ok(again.ok, 'a cleaned file parses again');
      assert.deepEqual(again.bytes, r.bytes, 'cleaning is idempotent');
      assert.ok(r.bytes.length <= b.length + 64);
    }
  }
});

/** Big-endian TIFF from nested IFDs: value is inline bytes (≤4), longer bytes, or a sub-IFD. */
type Entry = { tag: number; type: number; count: number; value: Buffer | Entry[] };
function buildTiff(ifd0: Entry[]): Buffer {
  const chunks: Buffer[] = [];
  let size = 8;
  const place = (b: Buffer) => {
    const at = size;
    chunks.push(b);
    size += b.length;
    return at;
  };
  const write = (entries: Entry[]): number => {
    const at = place(Buffer.alloc(2 + entries.length * 12 + 4));
    const table = chunks.at(-1)!;
    table.writeUInt16BE(entries.length, 0);
    entries.forEach((e, k) => {
      const o = 2 + k * 12;
      table.writeUInt16BE(e.tag, o);
      table.writeUInt16BE(e.type, o + 2);
      table.writeUInt32BE(e.count, o + 4);
      if (Array.isArray(e.value)) table.writeUInt32BE(write(e.value), o + 8);
      else if (e.value.length <= 4) e.value.copy(table, o + 8);
      else table.writeUInt32BE(place(e.value), o + 8);
    });
    return at;
  };
  write(ifd0);
  return Buffer.concat([latin('MM\0*'), be32(8), ...chunks]);
}
const short = (tag: number, v: number): Entry => ({ tag, type: 3, count: 1, value: be16(v) });
const ascii = (tag: number, s: string): Entry => ({ tag, type: 2, count: s.length + 1, value: latin(s + '\0') });
const adobeRgbExif = (extra: Entry[] = []) =>
  buildTiff([
    ...extra,
    { tag: 0x8769, type: 4, count: 1, value: [short(0xa001, 0xffff), ascii(0x9003, 'MKDATE'), { tag: 0xa005, type: 4, count: 1, value: [ascii(0x0001, 'R03')] }] },
  ]);

test('png: chunks after IDAT go too, and an eXIf there gives no orientation (decoders do not read it)', () => {
  const r = clean(Buffer.concat([SIG, IHDR, IDAT, chunk('tEXt', latin('a\0MKLATE')), chunk('eXIf', tiff({ orientation: 6 })), IEND]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
});

test('png: APNG animation chunks stay; sPLT, hIST and unknown ancillary chunks go', () => {
  const actl = chunk('acTL', Buffer.concat([be32(1), be32(0)]));
  const fctl = chunk('fcTL', Buffer.alloc(26));
  const input = png(actl, fctl, chunk('sPLT', latin('MKPAL\0\x08')), chunk('hIST', Buffer.alloc(6)), chunk('prVt', latin('MKPRIV')));
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png(actl, fctl));
});

test('png: the iCCP profile stays, its name does not', () => {
  const z = deflateSync(PROFILE);
  const r = clean(png(chunk('iCCP', Buffer.concat([latin('MKMYMONITOR\0\0'), z]))));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png(chunk('iCCP', Buffer.concat([latin('ICC\0\0'), z]))));
  assert.deepEqual(r.removed, ['other']);
});

test('png: an unknown critical chunk is unclean (no decoder takes the file either)', () => {
  assert.equal(clean(png(chunk('ABCD', latin('MKDATA')))).ok, false);
});

test('png: an inserted eXIf has a correct CRC', () => {
  const r = clean(png(chunk('eXIf', tiff({ orientation: 6 }))));
  assert.ok(r.ok);
  const at = 8 + IHDR.length;
  const len = r.bytes.readUInt32BE(at);
  assert.equal(r.bytes.toString('latin1', at + 4, at + 8), 'eXIf');
  assert.equal(r.bytes.readUInt32BE(at + 8 + len), crc32(r.bytes.subarray(at + 4, at + 8 + len)));
});

test('png: a million tiny chunks are dropped quickly, without one output part each', () => {
  const tiny = chunk('prVt', Buffer.alloc(0));
  const input = (n: number) => Buffer.concat([SIG, IHDR, Buffer.concat(Array.from({ length: n }, () => tiny)), IDAT, IEND]);
  const r = clean(input(1_000_000));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
  assertLinear((n) => {
    const b = input(n);
    return () => clean(b);
  }, 1_000_000);
});

test('jpeg: the JFIF thumbnail goes (size set to 0x0); a second JFIF segment goes', () => {
  const thumb = seg(0xe0, Buffer.concat([latin('JFIF\0'), Buffer.from([1, 2, 1, 0, 72, 0, 72, 2, 1]), latin('MKTHUMB')]));
  const second = seg(0xe0, Buffer.concat([latin('JFIF\0'), Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0]), latin('MKMORE')]));
  const r = clean(Buffer.concat([SOI, thumb, second, DQT, SOF, DHT, SOS, SCAN, EOI]));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  const fixed = seg(0xe0, Buffer.concat([latin('JFIF\0'), Buffer.from([1, 2, 1, 0, 72, 0, 72, 0, 0])]));
  assert.deepEqual(r.bytes, Buffer.concat([SOI, fixed, DQT, SOF, DHT, SOS, SCAN, EOI]));
  assert.deepEqual(r.removed, ['thumbnail', 'other']);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
});

test('jpeg: an Adobe segment keeps its first 12 bytes only; a shorter one or a second one is unclean', () => {
  const long = clean(jpeg(seg(0xee, latin('Adobe\0\x64\0\0\0\0\x01MKMORE'))));
  assert.ok(long.ok);
  assert.deepEqual(long.bytes, jpeg(ADOBE));
  assert.equal(clean(jpeg(seg(0xee, latin('Adobe\0\x64')))).ok, false);
  // decoders differ on which of two counts (libjpeg takes the last): the colors could change either way
  assert.equal(clean(jpeg(ADOBE, seg(0xee, latin('Adobe\0\x64\0\0\0\0\x02')))).ok, false);
});

test('jpeg: fill bytes and restart/TEM markers outside scans are handled', () => {
  const input = Buffer.concat([SOI, Buffer.from([0xff]), JFIF, Buffer.from([0xff, 0x01]), seg(0xfe, latin('MKC')), DQT, SOF, DHT, SOS, SCAN, EOI]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, Buffer.concat([SOI, JFIF, Buffer.from([0xff, 0x01]), DQT, SOF, DHT, SOS, SCAN, EOI]));
});

test('jpeg: JPEG extension markers (0xF0-0xFD) are unclean', () => {
  assert.equal(clean(jpeg(seg(0xf7, latin('MKLS')))).ok, false);
});

test('jpeg: orientation only from the first EXIF block, and only as a single SHORT', () => {
  const noOrient = seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff()]));
  const withOrient = seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ orientation: 6 })]));
  const r = clean(jpeg(noOrient, withOrient));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, jpeg());
  const long = buildTiff([{ tag: 0x0112, type: 4, count: 1, value: be32(6) }, ascii(0x010f, 'MKMAKE')]);
  const r2 = clean(jpeg(seg(0xe1, Buffer.concat([latin('Exif\0\0'), long]))));
  assert.ok(r2.ok);
  assert.deepEqual(r2.bytes, jpeg());
});

test('jpeg: Adobe RGB (ColorSpace + interop R03) is kept in the minimal EXIF, with orientation; idempotent', () => {
  const t = adobeRgbExif([ascii(0x010f, 'MKMAKE'), short(0x0112, 6)]);
  const r = clean(jpeg(seg(0xe1, Buffer.concat([latin('Exif\0\0'), t]))));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  assert.ok(has(r.bytes, 'R03\0'));
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
  assert.deepEqual(again.removed, []);
  // sRGB camera files (ColorSpace 1, interop R98) keep nothing of it
  const srgb = buildTiff([ascii(0x010f, 'MKMAKE'), { tag: 0x8769, type: 4, count: 1, value: [short(0xa001, 1), { tag: 0xa005, type: 4, count: 1, value: [ascii(0x0001, 'R98')] }] }]);
  const r2 = clean(jpeg(seg(0xe1, Buffer.concat([latin('Exif\0\0'), srgb]))));
  assert.ok(r2.ok);
  assert.deepEqual(r2.bytes, jpeg());
});

test('a Uint8Array works like a Buffer', () => {
  const b = jpeg(seg(0xfe, latin('MKC')));
  const r = clean(new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, jpeg());
});

test('CleanCache: same verdict from cache, the unchanged string itself, and bounded by size', () => {
  const dirty = jpeg(seg(0xfe, latin('MKC'))).toString('base64');
  const plain = jpeg().toString('base64');
  const c = new CleanCache(plain.length * 2);
  const a = c.get('k1', dirty);
  assert.equal(a.data, plain);
  assert.deepEqual(a.removed, ['text']);
  assert.equal(c.get('k1', dirty), a);
  const u = c.get('k2', plain);
  assert.equal(u.data, plain);
  assert.deepEqual(u.removed, []);
  assert.equal(c.get('k2', plain).data, plain);
  const bad = c.get('k3', Buffer.from('BM fake bitmap').toString('base64'));
  assert.equal(bad.unclean, 'unknown-format');
  c.get('k4', jpeg(seg(0xfe, latin('MKD'))).toString('base64'));
  c.get('k5', jpeg(seg(0xfe, latin('MKE'))).toString('base64')); // over the limit: the oldest go
  assert.equal(c.get('k1', dirty).data, plain); // recomputed: same bytes
});

// --- in the proxy ---

import { createProxy } from '../src/proxy.ts';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';

function binProxy(o: { binaryCleanFail?: 'send' | 'block'; allowBinary?: boolean } = {}) {
  const sent: any[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] }))) as unknown as typeof fetch;
  const lines: string[] = [];
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: (l) => lines.push(l), allowBinary: o.allowBinary ?? true, binaryCleanFail: o.binaryCleanFail });
  const send = (content: unknown[], path = '/v1/messages') =>
    p.handle(new Request(`http://127.0.0.1:8787${path}`, { method: 'POST', body: JSON.stringify({ model: 'x', max_tokens: 1, messages: [{ role: 'user', content }] }) }));
  return { p, sent, lines, send };
}
const image = (b: Buffer, media_type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type, data: b.toString('base64') } });
const DIRTY = png(chunk('tEXt', latin('Author\0MKAUTHOR')), chunk('eXIf', tiff()));

test('proxy: images go out with their metadata removed, the same bytes on every resend and for count_tokens', async () => {
  const t = binProxy();
  assert.equal((await t.send([image(DIRTY), { type: 'text', text: 'look' }])).status, 200);
  assert.equal((await t.send([image(DIRTY), { type: 'text', text: 'look' }])).status, 200);
  assert.equal((await t.send([image(DIRTY)], '/v1/messages/count_tokens')).status, 200);
  const datas = t.sent.map((b) => b.messages[0].content[0].source.data);
  assert.equal(datas[0], png().toString('base64'));
  assert.deepEqual(new Set(datas).size, 1);
  assert.equal(t.sent[0].messages[0].content[0].source.media_type, 'image/png');
  assert.match(t.lines.find((l) => l.includes('binary='))!, /binary=image\/png:\d+KB\(meta:location\+device\+author\+software\+text\)/);
});

test('proxy: inside tool_result content too, but not inside a tool_use input (model-written JSON)', async () => {
  const t = binProxy();
  const b64 = DIRTY.toString('base64');
  await t.p.handle(
    new Request('http://127.0.0.1:8787/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'x',
        max_tokens: 1,
        messages: [
          { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Write', input: { source: { type: 'base64', media_type: 'image/png', data: b64 } } }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [image(DIRTY)] }] },
        ],
      }),
    }),
  );
  const [a, u] = t.sent[0].messages;
  assert.equal(a.content[0].input.source.data, b64);
  assert.equal(u.content[0].content[0].source.data, png().toString('base64'));
});

test('proxy: a file it cannot clean goes as it is by default, and is blocked with binaryCleanFail "block"', async () => {
  const gif = Buffer.from('GIF89a MKGIF');
  const t = binProxy();
  assert.equal((await t.send([image(gif, 'image/gif')])).status, 200);
  assert.equal(t.sent[0].messages[0].content[0].source.data, gif.toString('base64'));
  assert.match(t.lines.find((l) => l.includes('binary='))!, /\(meta:unclean-malformed\)/);
  // the diagnostics summary counts it as left unclean, by why
  assert.deepEqual(t.p.activity.totals.cleanup.unclean, { malformed: 1 });
  assert.equal((await t.send([image(DIRTY)])).status, 200);
  assert.deepEqual(t.p.activity.totals.cleanup.unclean, { malformed: 1 });
  assert.ok(t.p.activity.totals.cleanup.removed.length > 0);

  const b = binProxy({ binaryCleanFail: 'block' });
  const res = await b.send([image(gif, 'image/gif')]);
  assert.equal(res.status, 400);
  assert.match(JSON.stringify(await res.json()), /메타데이터를 정리하지 못해/);
  assert.equal(b.sent.length, 0);
  // a file it can clean still goes
  assert.equal((await b.send([image(DIRTY)])).status, 200);
  assert.equal(b.sent[0].messages[0].content[0].source.data, png().toString('base64'));
});

test('mask: a block leaves no ledger entry, so the same file counts once (unclean) once sending is allowed', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({}), allowBinary: true };
  const body = { messages: [{ role: 'user', content: [image(Buffer.from('BM fake bitmap'), 'image/gif')] }] };
  assert.throws(() => maskRequest(body, { ...ctx, binaryCleanFail: 'block' }), /could not be cleaned/);
  const r = maskRequest(body, { ...ctx, binaryCleanFail: 'send' });
  assert.deepEqual(r.stats.binary.map((b) => [b.type, b.unclean]), [['image/gif', 'unknown-format']]);
  assert.equal(maskRequest(body, ctx).stats.binary.length, 0); // resent: not counted again
});

test('mask: base64 in thinking blocks is left alone; a body shaped like a base64 source is still read inside', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({}), allowBinary: true };
  const b64 = DIRTY.toString('base64');
  const r = maskRequest({ messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's', data: b64 }] }] }, ctx);
  assert.equal((r.body as any).messages[0].content[0].data, b64);
  const odd = { type: 'base64', data: 'eA==', messages: [{ role: 'user', content: [image(DIRTY)] }] };
  const blocked = () => maskRequest(odd, { ...ctx, allowBinary: false });
  assert.throws(blocked, /set not to be sent/);
  const r2 = maskRequest(odd, { ...ctx, ledger: new Ledger() });
  assert.equal((r2.body as any).messages[0].content[0].source.data, png().toString('base64'));
});

test('CleanCache: at most 10000 entries; one cleaned file over the limit is not kept', () => {
  const plain = jpeg().toString('base64');
  const dirty = jpeg(seg(0xfe, latin('MKC'))).toString('base64');
  const small = new CleanCache(4);
  assert.equal(small.get('big', dirty).data, plain); // returned, not kept
  assert.equal(small.size, 0);
  const c = new CleanCache();
  for (let k = 0; k < 10050; k++) c.get(`u${k}`, plain);
  assert.equal(c.size, 10000);
  c.clear();
  assert.equal(c.size, 0);
});

// --- GIF ---

const sub = (data: Buffer) => {
  const out: Buffer[] = [];
  for (let i = 0; i < data.length; i += 255) {
    const part = data.subarray(i, i + 255);
    out.push(Buffer.from([part.length]), part);
  }
  return Buffer.concat([...out, Buffer.from([0])]);
};
const GIF_HEAD = Buffer.concat([latin('GIF89a'), Buffer.from([2, 0, 2, 0, 0x80, 0, 0]), Buffer.from([0, 0, 0, 255, 255, 255])]);
const LOOP = Buffer.concat([Buffer.from([0x21, 0xff, 11]), latin('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])]);
const GCE = Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0]);
const FRAME = Buffer.concat([Buffer.from([0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2]), sub(Buffer.from([0x44, 0x01]))]);
const PLAIN = Buffer.concat([Buffer.from([0x21, 0x01]), sub(Buffer.alloc(12)), Buffer.from([0])]).subarray(0, -1);
const gif = (...ext: Buffer[]) => Buffer.concat([GIF_HEAD, LOOP, ...ext, GCE, FRAME, Buffer.from([0x3b])]);

test('gif: comments, plain text, XMP and unknown application extensions go; looping, timing and frames stay', () => {
  const comment = Buffer.concat([Buffer.from([0x21, 0xfe]), sub(latin('MKCOMMENT'))]);
  const xmp = Buffer.concat([Buffer.from([0x21, 0xff, 11]), latin('XMP DataXMP'), sub(latin('<x>MKXMP</x>'))]);
  const app = Buffer.concat([Buffer.from([0x21, 0xff, 11]), latin('EDITOR01abc'), sub(latin('MKAPP'))]);
  const r = clean(Buffer.concat([gif(comment, xmp, app, PLAIN), latin('MKTAIL')]));
  assert.ok(r.ok);
  assert.equal(r.format, 'gif');
  assert.deepEqual(marks(r.bytes), []);
  assert.deepEqual(r.bytes, gif());
  assert.deepEqual(r.removed, ['text', 'other']);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
});

test('gif: a clean file is the same buffer; truncated or unknown blocks are unclean', () => {
  const g = gif();
  const r = clean(g);
  assert.ok(r.ok);
  assert.equal(r.bytes, g);
  assert.equal(clean(g.subarray(0, g.length - 1)).ok, false); // no trailer
  assert.equal(clean(Buffer.concat([GIF_HEAD, Buffer.from([0x99]), FRAME, Buffer.from([0x3b])])).ok, false);
});

// --- WebP ---

function riff(chunks: [string, Buffer][]): Buffer {
  const body = Buffer.concat(
    chunks.map(([t, d]) => {
      const h = Buffer.alloc(8);
      h.write(t, 0, 'latin1');
      h.writeUInt32LE(d.length, 4);
      return Buffer.concat([h, d, Buffer.alloc(d.length % 2)]);
    }),
  );
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}
const vp8x = (flags: number) => Buffer.from([flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
const VP8L: [string, Buffer] = ['VP8L', Buffer.from([0x2f, 1, 0, 0, 0, 0x10, 0x07])];
const ICCP: [string, Buffer] = ['ICCP', PROFILE];

test('webp: EXIF, XMP and unknown chunks go; flags and the RIFF size are fixed; orientation kept as a minimal EXIF', () => {
  const input = riff([['VP8X', vp8x(0x20 | 0x08 | 0x04)], ICCP, VP8L, ['EXIF', tiff({ orientation: 6 })], ['XMP ', latin('<x>MKXMP</x>')], ['prVt', latin('MKPRIV')]]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.format, 'webp');
  assert.deepEqual(marks(r.bytes), []);
  assert.equal(r.bytes.readUInt32LE(4), r.bytes.length - 8);
  assert.equal(r.bytes[20], 0x20 | 0x08); // ICC + EXIF (the minimal one); XMP cleared
  assert.ok(r.bytes.includes(latin('EXIF')));
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
  assert.deepEqual(again.removed, []);
  // upright: no EXIF left, its flag cleared
  const up = clean(riff([['VP8X', vp8x(0x08)], VP8L, ['EXIF', Buffer.concat([latin('Exif\0\0'), tiff()])]]));
  assert.ok(up.ok);
  assert.deepEqual(up.bytes, riff([['VP8X', vp8x(0)], VP8L]));
});

test('webp: the simple format drops a stray EXIF without inserting one; malformed RIFF is unclean', () => {
  const r = clean(riff([VP8L, ['EXIF', tiff({ orientation: 6 })]]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, riff([VP8L]));
  const plain = riff([VP8L]);
  const same = clean(plain);
  assert.equal(same.ok && same.bytes === plain, true);
  const big = Buffer.from(plain);
  big.writeUInt32LE(plain.length, 4); // RIFF size past the end
  assert.equal(clean(big).ok, false);
  assert.equal(clean(riff([VP8L, ['VP8X', vp8x(0)]])).ok, false); // VP8X not first
});

test('fuzz: GIF and WebP never throw and stay idempotent', () => {
  const inputs = [gif(Buffer.concat([Buffer.from([0x21, 0xfe]), sub(latin('MKC'))])), riff([['VP8X', vp8x(0x0c)], VP8L, ['EXIF', tiff({ orientation: 3 })], ['XMP ', latin('x')]])];
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (const base of inputs) {
    for (let k = 0; k < 3000; k++) {
      let b = Buffer.from(base);
      if (k % 3 === 0) b = b.subarray(0, rnd(b.length));
      else for (let f = 0; f <= k % 4; f++) b[rnd(b.length)] = rnd(256);
      const r = clean(b);
      if (!r.ok) continue;
      const again = clean(r.bytes);
      assert.ok(again.ok);
      assert.deepEqual(again.bytes, r.bytes);
    }
  }
});

test('gif: extra sub-blocks after the GCE and the loop count go; the ICC profile stays; GIF87a and local tables', () => {
  const gceExtra = Buffer.concat([GCE.subarray(0, 7), sub(latin('MKGCE'))]);
  const loopExtra = Buffer.concat([LOOP.subarray(0, -1), Buffer.from([5]), latin('MKLOP'), Buffer.from([0])]);
  const icc = Buffer.concat([Buffer.from([0x21, 0xff, 11]), latin('ICCRGBG1012'), sub(PROFILE)]);
  const local = Buffer.concat([Buffer.from([0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0x80 | 0x40]), Buffer.from([1, 2, 3, 4, 5, 6]), Buffer.from([2]), sub(Buffer.from([0x44, 0x01]))]);
  const input = Buffer.concat([latin('GIF87a'), GIF_HEAD.subarray(6), loopExtra, icc, gceExtra, local, Buffer.from([0x3b])]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  assert.deepEqual(r.bytes, Buffer.concat([latin('GIF87a'), GIF_HEAD.subarray(6), LOOP, icc, GCE, local, Buffer.from([0x3b])]));
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
  // LZW minimum code size out of 2-8, an XMP block ending early: unclean
  assert.equal(clean(Buffer.concat([GIF_HEAD, Buffer.from([0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 12]), sub(Buffer.from([1])), Buffer.from([0x3b])])).ok, false);
});

test('webp: chunks inside an ANMF frame go, the frame is rebuilt; VP8X reserved bits and extra bytes are cleared', () => {
  const frameHead = Buffer.alloc(16, 1);
  const anmf = (inner: [string, Buffer][]) => {
    const r = riff(inner);
    return ['ANMF', Buffer.concat([frameHead, r.subarray(12)])] as [string, Buffer];
  };
  const input = riff([['VP8X', Buffer.from([0x02 | 0x04 | 0x40, 9, 9, 9, 1, 0, 0, 1, 0, 0])], ['ANIM', Buffer.alloc(6)], anmf([VP8L, ['XMP ', latin('MKINNER')], ['prVt', latin('MKP')]])]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  assert.deepEqual(r.bytes, riff([['VP8X', vp8x(0x02)], ['ANIM', Buffer.alloc(6)], anmf([VP8L])]));
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
  assert.equal(clean(riff([['VP8X', Buffer.concat([vp8x(0), latin('MKX!')])], VP8L])).ok, false); // VP8X longer than 10
  assert.equal(clean(riff([['XMP ', latin('x')], ['VP8X', vp8x(0)], VP8L])).ok, false); // VP8X not the first chunk
});

test('webp: an odd-length chunk keeps its padding; "Exif\\0\\0"-prefixed EXIF becomes the minimal one; data after RIFF goes', () => {
  const odd: [string, Buffer] = ['ICCP', profile(133)];
  const input = Buffer.concat([riff([['VP8X', vp8x(0x20 | 0x08)], odd, VP8L, ['EXIF', Buffer.concat([latin('Exif\0\0'), tiff({ orientation: 6 })])]]), latin('MKTAIL')]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  assert.equal(r.bytes.readUInt32LE(4), r.bytes.length - 8);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
  assert.ok(!r.bytes.includes(latin('R03')));
});

test('webp: a million tiny chunks end quickly as unclean (more than any real file has)', () => {
  const tiny = Buffer.from('prVt\0\0\0\0', 'latin1');
  const body = Buffer.concat([Buffer.concat(Array.from({ length: 1_000_000 }, () => tiny)), riff([VP8L]).subarray(12)]);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  assert.equal(clean(Buffer.concat([head, body])).ok, false);
  assertLinear((n) => {
    const b = Buffer.concat([Buffer.concat(Array.from({ length: n }, () => tiny)), riff([VP8L]).subarray(12)]);
    const h = Buffer.from(head);
    h.writeUInt32LE(4 + b.length, 4);
    const file = Buffer.concat([h, b]);
    return () => clean(file);
  }, 1_000_000);
  // a few thousand still go
  const some = Buffer.concat([Buffer.concat(Array.from({ length: 5000 }, () => tiny)), riff([VP8L]).subarray(12)]);
  head.writeUInt32LE(4 + some.length, 4);
  const r = clean(Buffer.concat([head, some]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, riff([VP8L]));
});

test('crafted EXIF: a thousand entries pointing at the same sub-IFD stay fast', () => {
  // IFD0: K × ExifIFD pointer → one Exif IFD of K × Interop pointer → one Interop IFD
  const exif = (K: number) => {
    const ifdLen = 2 + K * 12 + 4;
    const t = Buffer.alloc(8 + 3 * ifdLen);
    t.write('MM\0*', 0, 'latin1');
    t.writeUInt32BE(8, 4);
    const table = (at: number, tag: number, to: number) => {
      t.writeUInt16BE(K, at);
      for (let k = 0; k < K; k++) {
        const e = at + 2 + k * 12;
        t.writeUInt16BE(tag, e);
        t.writeUInt16BE(4, e + 2);
        t.writeUInt32BE(1, e + 4);
        t.writeUInt32BE(to, e + 8);
      }
    };
    table(8, 0x8769, 8 + ifdLen);
    table(8 + ifdLen, 0xa005, 8 + 2 * ifdLen);
    table(8 + 2 * ifdLen, 0x0001, 0);
    return png(chunk('eXIf', t));
  };
  const r = clean(exif(1000));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
  assertLinear((K) => {
    const file = exif(K);
    return () => clean(file);
  }, 1000);
});

test('CleanCache: base64 that is not in canonical form is not decoded leniently; it is unclean and goes unchanged', () => {
  const c = new CleanCache();
  const dirty = jpeg(seg(0xfe, latin('MKC'))).toString('base64');
  for (const odd of [dirty.slice(0, 8) + '\n' + dirty.slice(8), dirty.replace(/=*$/, '') + '=QUJD', dirty.replace(/\+/g, '-')]) {
    if (odd === dirty) continue;
    const r = c.get(`k${odd.length}${odd.slice(-6)}`, odd);
    assert.equal(r.unclean, 'malformed');
    assert.equal(r.data, odd);
  }
});

test('mask: base64 in a system array and in a top-level object value is cleaned too', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({}), allowBinary: true };
  const b64 = DIRTY.toString('base64');
  const r = maskRequest({ system: [{ type: 'text', text: 'x' }, image(DIRTY)], extra: { source: { type: 'base64', media_type: 'image/png', data: b64 } }, messages: [] }, ctx);
  const body = r.body as any;
  assert.equal(body.system[1].source.data, png().toString('base64'));
  assert.equal(body.extra.source.data, png().toString('base64'));
});

// --- structure a decoder skips: a kept unit must be what it claims to be (review findings) ---

test('png: kept chunks must have their defined length; IEND is empty; one IHDR; single chunks once', () => {
  const secret = latin('MKSECRET'.padEnd(64, '.'));
  for (const t of ['gAMA', 'pHYs', 'cICP', 'tRNS', 'bKGD', 'sBIT']) assert.equal(clean(png(chunk(t, secret))).ok, false, t);
  assert.equal(clean(Buffer.concat([SIG, IHDR, IDAT, chunk('IEND', secret)])).ok, false);
  assert.equal(clean(png(IHDR)).ok, false); // a second IHDR
  assert.equal(clean(png(chunk('gAMA', be32(45455)), chunk('gAMA', be32(45455)))).ok, false);
  // per color type (2, truecolor): tRNS 6 bytes, bKGD 6, sBIT 3
  const ok = png(chunk('tRNS', Buffer.alloc(6)), chunk('bKGD', Buffer.alloc(6)), chunk('sBIT', Buffer.from([8, 8, 8])));
  assert.equal(clean(ok).ok, true);
});

test('png: a kept chunk after the image data goes (decoders do not read it)', () => {
  const gama = chunk('gAMA', be32(45455));
  const r = clean(Buffer.concat([SIG, IHDR, IDAT, gama, IEND]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, Buffer.concat([SIG, IHDR, IDAT, IEND]));
  assert.deepEqual(r.removed, ['other']);
});

test('png: the iCCP data must be one zlib stream of an ICC profile, nothing after it', () => {
  const icc = (z: Buffer, method = 0) => chunk('iCCP', Buffer.concat([latin('ICC\0'), Buffer.from([method]), z]));
  assert.equal(clean(png(icc(deflateSync(PROFILE)))).ok, true);
  assert.equal(clean(png(icc(deflateSync(latin('MKNOTAPROFILE'))))).ok, false);
  assert.equal(clean(png(icc(Buffer.concat([deflateSync(PROFILE), latin('MKTAIL')])))).ok, false);
  assert.equal(clean(png(icc(deflateSync(PROFILE), 5))).ok, false);
  const wrongSize = Buffer.from(PROFILE);
  wrongSize.writeUInt32BE(200);
  assert.equal(clean(png(icc(deflateSync(wrongSize)))).ok, false);
});

test('png: only the first minimal eXIf stays', () => {
  const minimal = chunk('eXIf', (clean(png(chunk('eXIf', tiff({ orientation: 6 })))) as { bytes: Buffer }).bytes.subarray(41, 41 + 26));
  const r = clean(png(minimal, minimal));
  assert.ok(r.ok);
  assert.deepEqual(pngChunks(r.bytes), ['IHDR', 'eXIf', 'IDAT', 'IEND']);
});

test('jpeg: markers outside the image set are unclean (reserved, hierarchical, arithmetic tables, long DNL/DRI)', () => {
  for (const m of [0x02, 0x4f, 0xbf, 0xc8, 0xcc, 0xde, 0xdf]) assert.equal(clean(jpeg(seg(m, latin('MKSECRET')))).ok, false, m.toString(16));
  assert.equal(clean(jpeg(seg(0xdc, latin('MKSECRET')))).ok, false);
  assert.equal(clean(jpeg(seg(0xdd, latin('MKSECRET')))).ok, false);
  assert.equal(clean(jpeg(seg(0xdd, Buffer.from([0, 4])))).ok, true); // DRI with its 2-byte interval
});

test('jpeg: an EXIF block after the first scan gives no orientation (decoders read APPn before it only)', () => {
  const exif = seg(0xe1, Buffer.concat([latin('Exif\0\0'), tiff({ orientation: 6 })]));
  const input = Buffer.concat([SOI, JFIF, DQT, SOF, DHT, SOS, SCAN, exif, EOI]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, jpeg());
  assert.ok(!r.bytes.includes(latin('Exif')));
  // an ICC profile or a minimal EXIF there goes too
  const icc = clean(Buffer.concat([SOI, JFIF, DQT, SOF, DHT, SOS, SCAN, ICC, EOI]));
  assert.ok(icc.ok);
  assert.deepEqual(icc.bytes, jpeg());
});

test('jpeg: ICC_PROFILE segments must number 1..count and together be one profile', () => {
  const piece = (n: number, count: number, data: Buffer) => seg(0xe2, Buffer.concat([latin('ICC_PROFILE\0'), Buffer.from([n, count]), data]));
  assert.equal(clean(jpeg(piece(1, 2, PROFILE.subarray(0, 60)), piece(2, 2, PROFILE.subarray(60)))).ok, true);
  assert.equal(clean(jpeg(piece(2, 2, PROFILE.subarray(60)), piece(1, 2, PROFILE.subarray(0, 60)))).ok, true); // any order
  assert.equal(clean(jpeg(piece(1, 2, PROFILE.subarray(0, 60)))).ok, false); // a piece missing
  assert.equal(clean(jpeg(piece(1, 1, latin('MKNOTAPROFILE')))).ok, false);
  assert.equal(clean(jpeg(ICC, piece(1, 1, PROFILE))).ok, false); // two profiles
});

test('jpeg: fill bytes between thousands of markers end as unclean, without a part each', () => {
  const file = (n: number) => {
    const run = Buffer.alloc(3 * n);
    for (let i = 0; i < run.length; i += 3) run.set([0xff, 0xff, 0x01], i);
    return Buffer.concat([SOI, run, seg(0xfe, latin('AB')), EOI]);
  };
  assert.equal(clean(file(200_000)).ok, false);
  assertLinear((n) => {
    const b = file(n);
    return () => clean(b);
  }, 200_000);
});

test('gif: the ICC extension must hold an ICC profile', () => {
  const icc = (data: Buffer) => Buffer.concat([Buffer.from([0x21, 0xff, 11]), latin('ICCRGBG1012'), sub(data)]);
  assert.equal(clean(gif(icc(PROFILE))).ok, true);
  assert.equal(clean(gif(icc(latin('MKNOTAPROFILE')))).ok, false);
});

test('webp: chunks a decoder would skip are unclean: simple format extras, flags that do not match', () => {
  const VP8: [string, Buffer] = ['VP8 ', Buffer.alloc(10, 1)];
  const text = latin('MKSECRET');
  assert.equal(clean(riff([VP8L])).ok, true);
  assert.equal(clean(riff([VP8, ['ANIM', text]])).ok, false); // simple format: one bitstream only
  assert.equal(clean(riff([VP8, ['ICCP', PROFILE]])).ok, false);
  assert.equal(clean(riff([VP8, ['VP8L', text]])).ok, false);
  assert.equal(clean(riff([['VP8X', vp8x(0)], ICCP, VP8L])).ok, false); // ICC flag off
  assert.equal(clean(riff([['VP8X', vp8x(0x20)], ['ICCP', text], VP8L])).ok, false); // not a profile
  assert.equal(clean(riff([['VP8X', vp8x(0)], ['ALPH', text], VP8])).ok, false); // alpha flag off
  assert.equal(clean(riff([['VP8X', vp8x(0x10)], ['ALPH', Buffer.alloc(2)], VP8])).ok, true);
  assert.equal(clean(riff([['VP8X', vp8x(0x10)], ['ALPH', Buffer.alloc(2)], VP8L])).ok, false); // ALPH goes with VP8 only
  const frame = (chunks: [string, Buffer][]) => ['ANMF', Buffer.concat([Buffer.alloc(16), riff(chunks).subarray(12)])] as [string, Buffer];
  assert.equal(clean(riff([['VP8X', vp8x(0)], frame([VP8L]), VP8L])).ok, false); // a frame without the animation flag
  assert.equal(clean(riff([['VP8X', vp8x(0x02)], ['ANIM', Buffer.alloc(6)], frame([VP8L])])).ok, true);
  assert.equal(clean(riff([['VP8X', vp8x(0x02)], ['ANIM', Buffer.alloc(6)], frame([VP8L, ['VP8L', text]])])).ok, false); // two bitstreams in a frame
  assert.equal(clean(riff([['VP8X', vp8x(0x02)], ['ANIM', text], frame([VP8L])])).ok, false); // ANIM is 6 bytes
  assert.equal(clean(riff([['VP8X', vp8x(0x02)], ['ANIM', Buffer.alloc(6)], frame([VP8L]), VP8L])).ok, false); // a still image too
});

test('webp: with the EXIF flag off, an EXIF chunk goes and gives no orientation', () => {
  const r = clean(riff([['VP8X', vp8x(0)], VP8L, ['EXIF', tiff({ orientation: 6 })]]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, riff([['VP8X', vp8x(0)], VP8L]));
});

test('png: frame chunks without acTL go (not an APNG); more fcTL than frames is unclean', () => {
  const fctl = chunk('fcTL', Buffer.alloc(26));
  const fdat = chunk('fdAT', Buffer.concat([be32(1), latin('MKFRAME')]));
  const r = clean(Buffer.concat([SIG, IHDR, fctl, IDAT, fdat, IEND]));
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
  const actl = chunk('acTL', Buffer.concat([be32(1), be32(0)]));
  assert.equal(clean(png(actl, fctl, fctl)).ok, false);
});

test('png: a kept chunk with a wrong CRC is unclean (decoders skip it)', () => {
  const gama = chunk('gAMA', be32(45455));
  gama[gama.length - 1] ^= 1;
  assert.equal(clean(png(gama)).ok, false);
});

test('png: PLTE only where decoders read it; palette transparency and background within it', () => {
  const gray = chunk('IHDR', Buffer.concat([be32(4), be32(3), Buffer.from([8, 0, 0, 0, 0])]));
  const plte = chunk('PLTE', Buffer.alloc(6));
  const g = clean(Buffer.concat([SIG, gray, plte, IDAT, IEND])); // grayscale: ignored by decoders, goes
  assert.ok(g.ok);
  assert.deepEqual(g.bytes, Buffer.concat([SIG, gray, IDAT, IEND]));
  const r = clean(png(plte)); // truecolor: a suggested palette, goes
  assert.ok(r.ok);
  assert.deepEqual(r.bytes, png());
  const pal = chunk('IHDR', Buffer.concat([be32(4), be32(3), Buffer.from([8, 3, 0, 0, 0])]));
  const indexed = (...c: Buffer[]) => Buffer.concat([SIG, pal, ...c, IDAT, IEND]);
  assert.equal(clean(indexed(plte, chunk('tRNS', Buffer.from([0, 255])))).ok, true);
  assert.equal(clean(indexed(plte, chunk('tRNS', Buffer.from([0, 255, 7])))).ok, false); // longer than PLTE
  assert.equal(clean(indexed(chunk('tRNS', Buffer.from([0])), plte)).ok, false); // before PLTE
  assert.equal(clean(indexed(plte, chunk('bKGD', Buffer.from([2])))).ok, false); // index out of PLTE
});

test('icc: the tag table must account for the profile; anything beyond its tags is unclean', () => {
  const icc = (p: Buffer) => clean(png(chunk('iCCP', Buffer.concat([latin('ICC\0\0'), deflateSync(p)])))).ok;
  // one tag of 20 bytes at 144, then 4-byte padding
  const tagged = profile(168);
  tagged.writeUInt32BE(1, 128);
  tagged.write('desc', 132, 'latin1');
  tagged.writeUInt32BE(144, 136);
  tagged.writeUInt32BE(21, 140);
  assert.equal(icc(tagged), true);
  const long = profile(176); // 11 bytes after the tag: more than alignment
  tagged.copy(long);
  long.writeUInt32BE(176);
  assert.equal(icc(long), false);
  const untagged = profile(1000);
  untagged.write('MKSECRET', 500, 'latin1');
  assert.equal(icc(untagged), false);
});

test('jpeg: arithmetic-coding tables (DAC) stay when well formed', () => {
  assert.equal(clean(jpeg(seg(0xcc, Buffer.from([0x00, 0x10, 0x10, 5])))).ok, true);
  assert.equal(clean(jpeg(seg(0xcc, latin('MKSECRET')))).ok, false);
});

test('webp: a non-zero padding byte is unclean', () => {
  const b = riff([['VP8X', vp8x(0x20)], ['ICCP', profile(133)], VP8L]);
  assert.equal(clean(b).ok, true);
  const pad = 12 + 18 + 8 + 133;
  b[pad] = 0x5a;
  assert.equal(clean(b).ok, false);
});

test('png: an acTL anywhere before the image data makes an APNG, a frame control before it included', () => {
  const actl = (n: number) => chunk('acTL', Buffer.concat([be32(n), be32(0)]));
  const fctl = (seq: number) => chunk('fcTL', Buffer.concat([be32(seq), Buffer.alloc(22)]));
  const fdat = (seq: number) => chunk('fdAT', Buffer.concat([be32(seq), latin('x')]));
  // fcTL(0) acTL(2) IDAT fcTL(1) fdAT(2): a valid two-frame APNG stays as it is
  const apng = Buffer.concat([SIG, IHDR, fctl(0), actl(2), IDAT, fctl(1), fdat(2), IEND]);
  const r = clean(apng);
  assert.ok(r.ok);
  assert.equal(r.bytes, apng);
  // more frame controls than frames, whatever the order
  assert.equal(clean(Buffer.concat([SIG, IHDR, fctl(0), actl(1), IDAT, fctl(1), fdat(2), IEND])).ok, false);
  // an invalid frame count is no APNG (readers use the default image): acTL and frame chunks go
  for (const n of [0, 0x80000001]) {
    const bad = clean(Buffer.concat([SIG, IHDR, actl(n), IDAT, fctl(0), fdat(1), IEND]));
    assert.ok(bad.ok);
    assert.deepEqual(bad.bytes, png());
  }
  // frame data before any frame control
  assert.equal(clean(Buffer.concat([SIG, IHDR, actl(1), IDAT, fdat(0), IEND])).ok, false);
});
