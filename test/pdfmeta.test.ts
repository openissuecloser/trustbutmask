// PDF metadata cleanup: overwritten in place, so the length and every xref offset stay as they were.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { clean } from '../src/binmeta.ts';
import { blankZlib, objectHeaders, unpredict } from '../src/pdfmeta.ts';
import { assertLinear } from './linear.ts';

const latin = (s: string) => Buffer.from(s, 'latin1');
const marks = (b: Buffer) => b.toString('latin1').match(/MK[A-Z0-9]+/g) ?? [];

type Obj = string | Buffer; // the object's body, between "n 0 obj" and "endobj"
const stream = (dict: string, data: Buffer) => Buffer.concat([latin(`<<${dict}/Length ${data.length}>>\nstream\n`), data, latin('\nendstream')]);

/** A PDF with objects 1..n and a classic xref; `trailer` is added to /Size and /Root. */
function pdf(objs: Obj[], trailer = ''): Buffer {
  const parts: Buffer[] = [latin('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')];
  let size = parts[0].length;
  const offs: number[] = [];
  objs.forEach((o, k) => {
    offs.push(size);
    const p = Buffer.concat([latin(`${k + 1} 0 obj\n`), typeof o === 'string' ? latin(o) : o, latin('\nendobj\n')]);
    parts.push(p);
    size += p.length;
  });
  const xref = size;
  parts.push(latin(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(parts);
}

/** An incremental update: new versions of objects (number → body), a new trailer chained by /Prev. */
function update(base: Buffer, objs: Record<number, Obj>, trailer = ''): Buffer {
  const prev = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(base.toString('latin1'))![1]);
  const size = Number(/\/Size (\d+)/.exec(base.toString('latin1', prev))![1]);
  const parts: Buffer[] = [base];
  let at = base.length;
  const entries: string[] = [];
  for (const [n, o] of Object.entries(objs)) {
    const p = Buffer.concat([latin(`${n} 0 obj\n`), typeof o === 'string' ? latin(o) : o, latin('\nendobj\n')]);
    entries.push(`${n} 1\n${String(at).padStart(10, '0')} 00000 n \n`);
    parts.push(p);
    at += p.length;
  }
  parts.push(latin(`xref\n${entries.join('')}trailer\n<</Size ${size}/Root 1 0 R/Prev ${prev}${trailer}>>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const CATALOG = '<</Type/Catalog/Pages 2 0 R>>';
const PAGES = '<</Type/Pages/Kids[3 0 R]/Count 1>>';
const PAGE = '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>';
const CONTENT = stream('', latin('BT /F1 24 Tf 72 720 Td (Hello) Tj ET'));
const XMP = (m: string) => latin(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>${m}</dc:creator></x:xmpmeta>`);

/** Every xref offset still starts its object. */
function offsetsHold(b: Buffer) {
  const s = b.toString('latin1');
  for (const m of s.matchAll(/(\d{10}) (\d{5}) n/g)) {
    const at = Number(m[1]);
    if (at === 0) continue;
    assert.match(s.slice(at, at + 20), /^\d+ \d+ obj/);
  }
}

test('pdf: Info strings and an XMP stream become blanks; length and offsets stay; idempotent', () => {
  const input = pdf(
    [CATALOG.replace('>>', '/Metadata 6 0 R>>'), PAGES, PAGE, CONTENT, `<</Author(MKAUTHOR \\(x\\))/Producer<4D4B50524F44>/CreationDate(D:2026)/Custom(MKCUSTOM)/Trapped/False>>`, stream('/Type/Metadata/Subtype/XML', XMP('MKXMP'))],
    '/Info 5 0 R',
  );
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.format, 'pdf');
  assert.equal(r.bytes.length, input.length);
  assert.deepEqual(marks(r.bytes), []);
  assert.ok(!r.bytes.includes(latin('4D4B50524F44')));
  assert.ok(r.bytes.includes(latin('(Hello)')), 'page content untouched');
  assert.ok(r.bytes.includes(latin('/Trapped/False')));
  assert.deepEqual(r.removed, ['author', 'software', 'time', 'text', 'other']);
  offsetsHold(r.bytes);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
  assert.deepEqual(again.removed, []);
});

test('pdf: a clean file comes back as the same buffer', () => {
  const input = pdf([CATALOG, PAGES, PAGE, CONTENT]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes, input);
});

test('pdf: an incremental update: the old Info and the replaced page content become null', () => {
  const v1 = pdf([CATALOG, PAGES, PAGE, stream('', latin('BT (MKOLDTEXT) Tj ET')), '<</Author(MKOLDAUTHOR)>>'], '/Info 5 0 R');
  const v2 = update(v1, { 4: stream('', latin('BT (New) Tj ET')), 6: '<</Author(MKNEWAUTHOR)>>' }, '/Info 6 0 R');
  const r = clean(v2);
  assert.ok(r.ok);
  assert.equal(r.bytes.length, v2.length);
  assert.deepEqual(marks(r.bytes), []);
  assert.ok(r.bytes.includes(latin('(New)')));
  assert.ok(r.removed.includes('history'));
  offsetsHold(r.bytes);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
});

test('pdf: Info values given by reference are followed', () => {
  const r = clean(pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author 6 0 R>>', '(MKREFAUTHOR)'], '/Info 5 0 R'));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: a FlateDecode XMP stream becomes a zlib stream of the same length that inflates to blanks', () => {
  const z = deflateSync(Buffer.concat([XMP('MKZXMP'), Buffer.alloc(200, 0x20)]), { level: 0 });
  const input = pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, stream('/Type/Metadata/Subtype/XML/Filter/FlateDecode', z)]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes.length, input.length);
  const s = r.bytes.toString('latin1');
  const start = s.indexOf('stream\n', s.indexOf('5 0 obj')) + 7;
  const out = inflateSync(r.bytes.subarray(start, start + z.length));
  assert.ok(out.every((c) => c === 0x20));
});

test('pdf: blankZlib makes streams of exactly the asked length, also past one stored block', () => {
  for (const len of [11, 12, 100, 65540, 65541, 131090, 200000]) {
    const z = blankZlib(len)!;
    assert.equal(z.length, len);
    assert.ok(inflateSync(z).every((c) => c === 0x20));
  }
  assert.equal(blankZlib(10), undefined);
});

test('pdf: encrypted files and metadata in object streams are unclean, with their reason', () => {
  const enc = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Filter/Standard/V 2/R 3/O(x)/U(y)/P -4>>'], '/Encrypt 5 0 R');
  assert.deepEqual(clean(enc), { ok: false, format: 'pdf', reason: 'encrypted' });

  // PDF 1.5: Info inside an object stream, found through an xref stream
  const objstm = Buffer.from('5 0 <</Author(MKPACKED)>>');
  const z = deflateSync(objstm);
  const head = latin('%PDF-1.7\n');
  const objs = [`1 0 obj\n${CATALOG}\nendobj\n`, `2 0 obj\n${PAGES}\nendobj\n`, `3 0 obj\n${PAGE}\nendobj\n`];
  let body = head.toString('latin1');
  const offs: number[] = [];
  for (const o of objs) {
    offs.push(body.length);
    body += o;
  }
  const stmAt = body.length;
  let b = Buffer.concat([latin(body), latin(`4 0 obj\n<</Type/ObjStm/N 1/First 4/Filter/FlateDecode/Length ${z.length}>>\nstream\n`), z, latin('\nendstream\nendobj\n')]);
  const xrefAt = b.length;
  const row = (t: number, a: number, c: number) => Buffer.from([t, (a >> 8) & 0xff, a & 0xff, c]);
  const rows = Buffer.concat([row(0, 0, 255), row(1, offs[0], 0), row(1, offs[1], 0), row(1, offs[2], 0), row(1, stmAt, 0), row(2, 4, 0), row(1, xrefAt, 0)]);
  b = Buffer.concat([b, latin(`6 0 obj\n<</Type/XRef/Size 7/W[1 2 1]/Root 1 0 R/Info 5 0 R/Length ${rows.length}>>\nstream\n`), rows, latin(`\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`)]);
  assert.deepEqual(clean(b), { ok: false, format: 'pdf', reason: 'packed' });
});

test('pdf: xref entries pointing at nothing are skipped (as readers do), but a metadata stream they hide is not', () => {
  const s = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKA)>>'], '/Info 5 0 R').toString('latin1');
  // object 4's entry points at offset 0 (a common writer bug for free objects)
  const xref = s.slice(s.lastIndexOf('xref'));
  const lines = xref.split('\n');
  lines[6] = '0000000000 00000 n ';
  const broken = latin(s.slice(0, s.lastIndexOf('xref')) + lines.join('\n'));
  const r = clean(broken);
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);

  // an XMP stream no xref entry leads to: unclean rather than sent with it
  const stray = s.replace('%%EOF', '%%EOF') + '9 0 obj\n<</Type/Metadata/Subtype/XML/Length 5>>\nstream\nMKXMP\nendstream\nendobj\n';
  assert.equal(clean(latin(stray)).ok, false);
});

test('pdf: broken structure is unclean, never thrown', () => {
  const good = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKA)>>'], '/Info 5 0 R');
  assert.equal(clean(good.subarray(0, good.length - 30)).ok, false);
  const s = good.toString('latin1');
  assert.equal(clean(latin(s.replace(/startxref\n\d+/, 'startxref\n99999999'))).ok, false);
  let seed = 3;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let k = 0; k < 2000; k++) {
    const b = Buffer.from(good);
    for (let f = 0; f <= k % 3; f++) b[rnd(b.length)] = rnd(256);
    const r = clean(b);
    if (!r.ok) continue;
    assert.equal(r.bytes.length, b.length);
    const again = clean(r.bytes);
    assert.ok(again.ok);
    assert.deepEqual(again.bytes, r.bytes);
  }
});

/**
 * A PDF whose objects (number → body) are found through an xref stream with a PNG-up predictor and
 * an /Index; `packed` objects go into object stream `stm`. `prev` chains an earlier file (an update).
 */
function xrefStreamPdf(o: { objs: Record<number, Obj>; packed?: Record<number, string>; stm?: number; trailer?: string; base?: Buffer; xrefNum: number }): Buffer {
  const parts: Buffer[] = [o.base ?? latin('%PDF-1.7\n')];
  let at = parts[0].length;
  const entries = new Map<number, [number, number, number]>();
  const put = (n: number, body: Obj) => {
    const p = Buffer.concat([latin(`${n} 0 obj\n`), typeof body === 'string' ? latin(body) : body, latin('\nendobj\n')]);
    entries.set(n, [1, at, 0]);
    parts.push(p);
    at += p.length;
  };
  for (const [n, body] of Object.entries(o.objs)) put(Number(n), body);
  if (o.packed) {
    const nums = Object.keys(o.packed).map(Number);
    let head = '';
    let data = '';
    for (const n of nums) {
      head += `${n} ${data.length} `;
      data += o.packed[n] + ' ';
    }
    const z = deflateSync(latin(head + data));
    put(o.stm!, Buffer.concat([latin(`<</Type/ObjStm/N ${nums.length}/First ${head.length}/Filter/FlateDecode/Length ${z.length}>>\nstream\n`), z, latin('\nendstream')]));
    nums.forEach((n, k) => entries.set(n, [2, o.stm!, k]));
  }
  const xrefAt = at;
  entries.set(o.xrefNum, [1, xrefAt, 0]);
  const nums = [...entries.keys()].sort((a, b) => a - b);
  // rows of W [1 4 2], PNG "up" predictor (filter byte 2), one /Index range per object
  const rows: Buffer[] = [];
  let prevRow = Buffer.alloc(7);
  for (const n of nums) {
    const [t, f2, f3] = entries.get(n)!;
    const row = Buffer.alloc(7);
    row[0] = t;
    row.writeUInt32BE(f2, 1);
    row.writeUInt16BE(f3, 5);
    const up = Buffer.from(row.map((c, i) => (c - prevRow[i]) & 0xff));
    rows.push(Buffer.from([2]), up);
    prevRow = row;
  }
  const z = deflateSync(Buffer.concat(rows));
  const index = nums.map((n) => `${n} 1`).join(' ');
  const prev = o.base ? `/Prev ${/startxref\s+(\d+)\s+%%EOF\s*$/.exec(o.base.toString('latin1'))![1]}` : '';
  parts.push(latin(`${o.xrefNum} 0 obj\n<</Type/XRef/Size ${Math.max(...nums) + 1}/W[1 4 2]/Index[${index}]/Root 1 0 R${prev}${o.trailer ?? ''}/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 7>>/Length ${z.length}>>\nstream\n`), z, latin(`\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`));
  return Buffer.concat(parts);
}

test('pdf: an xref stream with a predictor and /Index is read; Info found through it is cleaned', () => {
  const b = xrefStreamPdf({ objs: { 1: CATALOG, 2: PAGES, 3: PAGE, 4: CONTENT, 5: '<</Author(MKXS)>>' }, trailer: '/Info 5 0 R', xrefNum: 6 });
  const r = clean(b);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: an old version moved from one object stream to another, its old stream still in use: unclean', () => {
  const v1 = xrefStreamPdf({ objs: { 1: CATALOG, 2: PAGES, 3: PAGE }, packed: { 5: '<</Author(MKOLDPACK)>>', 7: '<</X 1>>' }, stm: 4, trailer: '/Info 5 0 R', xrefNum: 6 });
  const v2 = xrefStreamPdf({ objs: {}, packed: { 5: '<</Author(MKNEW)>>' }, stm: 8, trailer: '/Info 5 0 R', base: v1, xrefNum: 9 });
  assert.deepEqual(clean(v2), { ok: false, format: 'pdf', reason: 'packed' });
});

test('pdf: a hybrid file (objects free in the table, in an object stream per /XRefStm): Info there is unclean, not missed', () => {
  const plain = pdf([CATALOG, PAGES, PAGE, CONTENT]).toString('latin1');
  const body = plain.slice(0, plain.lastIndexOf('xref'));
  const stm = xrefStreamPdf({ objs: {}, packed: { 5: '<</Author(MKHYBRID)>>' }, stm: 6, xrefNum: 7, base: latin(body + 'startxref\n0\n%%EOF\n') });
  const s = stm.toString('latin1');
  const stmXref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s)![1]);
  const cut = s.slice(0, s.lastIndexOf('startxref'));
  const tableAt = cut.length;
  const offs = [...plain.matchAll(/(\d{10}) 00000 n/g)].map((m) => m[1]);
  const table = `xref\n0 6\n0000000000 65535 f \n${offs.map((o) => `${o} 00000 n \n`).join('')}0000000000 00000 f \ntrailer\n<</Size 8/Root 1 0 R/Info 5 0 R/XRefStm ${stmXref}>>\nstartxref\n${tableAt}\n%%EOF\n`;
  const hybrid = latin(cut + table);
  assert.deepEqual(clean(hybrid), { ok: false, format: 'pdf', reason: 'packed' });
});

test('pdf: offsets of one object written differently in two sections (whitespace before it) are not taken for an old version', () => {
  const v1 = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKA)>>'], '/Info 5 0 R');
  const s = v1.toString('latin1');
  const page = s.indexOf('3 0 obj');
  // the old table points one byte early (at the newline), a full new table points exactly
  const old = latin(s.replace(`${String(page).padStart(10, '0')} 00000 n`, `${String(page - 1).padStart(10, '0')} 00000 n`));
  const prev = Number(/startxref\s+(\d+)/.exec(old.toString('latin1'))![1]);
  const offs = [...s.matchAll(/(\d{10}) 00000 n/g)].map((m) => m[1]);
  const full = Buffer.concat([old, latin(`xref\n0 6\n0000000000 65535 f \n${offs.map((o) => `${o} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R/Info 5 0 R/Prev ${prev}>>\nstartxref\n${old.length}\n%%EOF\n`)]);
  const r = clean(full);
  assert.ok(r.ok);
  assert.ok(r.bytes.includes(latin('/Type/Page/Parent')), 'the page is still there');
  assert.ok(!r.removed.includes('history'));
});

test('pdf: XMP marked only /Subtype /XML, with #xx names, or only by a /Metadata reference, with an indirect /Length', () => {
  const xmlOnly = stream('/Subtype/XML', XMP('MKSUB'));
  const escaped = stream('/Type/Metad#61ta', XMP('MKHASH'));
  const data = XMP('MKREF');
  const byRef = Buffer.concat([latin('<</Length 9 0 R>>\nstream\n'), data, latin('\nendstream')]);
  const input = pdf([CATALOG.replace('>>', '/Metadata 7 0 R>>'), PAGES, PAGE, CONTENT, xmlOnly, escaped, byRef, '<<>>', String(data.length)]);
  const r = clean(input);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: strings an old Info pointed to, references inside arrays, and name values are blanked too', () => {
  const v1 = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author 6 0 R/Custom[7 0 R]/Company/MKCOMPANY/Trapped/True>>', '(MKOLDREF)', '(MKARRAY)'], '/Info 5 0 R');
  const v2 = update(v1, { 5: '<</Author(New)>>' }, '/Info 5 0 R');
  const r = clean(v2);
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
});

test('pdf: a replaced object shorter than "null" keeps a valid endobj; idempotent', () => {
  const v1 = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKA)>>', '43'], '/Info 5 0 R');
  const v2 = update(v1, { 6: '44' });
  const r = clean(v2);
  assert.ok(r.ok);
  assert.ok(!r.bytes.includes(latin('nullndobj')));
  assert.match(r.bytes.toString('latin1'), /6 0 obj\s+endobj/);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
});

test('pdf: /PieceInfo application data (strings and private streams) is blanked', () => {
  const priv = stream('', latin('MKAIPRIVATE path /Users/someone/art.ai'));
  const input = pdf([CATALOG, PAGES, PAGE.replace('>>', '/PieceInfo<</Illustrator<</LastModified(MKDATE)/Private 5 0 R>>>>>>'), CONTENT, priv]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  assert.ok(r.removed.includes('software'));
});

// --- crafted files: bounded time and memory (cleaning is synchronous: a slow file stalls every session) ---

// Time grows linearly with the input (test/linear.ts); where the cleaner must stop early (a bomb,
// a size limit), the memory check in `check` is the guard. `check` gets the full-size input, built
// once and reused for timing (some are hundreds of MB inflated).
const linearIn = (make: (n: number) => Buffer, n: number, check?: (b: Buffer) => void) => {
  const full = make(n);
  check?.(full);
  assertLinear((m) => {
    const b = m === n ? full : make(m);
    return () => clean(b);
  }, n);
};

test('pdf: a compression bomb in an XMP stream is overwritten without inflating it all', () => {
  const bomb = (mb: number) => {
    const zeros = deflateSync(Buffer.alloc(mb * 1024 * 1024), { level: 9 }); // ~1KB per MB inflated
    return pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, stream('/Type/Metadata/Subtype/XML/Filter/FlateDecode', zeros)]);
  };
  linearIn(bomb, 200, (input) => {
    const before = process.memoryUsage().rss;
    const r = clean(input);
    assert.ok(r.ok);
    assert.equal(r.bytes.length, input.length);
    assert.ok(process.memoryUsage().rss - before < 150 * 1024 * 1024);
  });
});

test('pdf: a metadata stream read whole is charged for the reading, not only for inflating it', () => {
  // A few KB that inflate to 16MB. Charged at what inflating costs, hundreds of these fit one file's
  // budget, and reading each whole stalled the proxy for a minute (linear in the file, so
  // assertLinear does not see it): now one is over the budget of a file this size.
  const inflating = (fill: (b: Buffer) => void) => {
    const b = Buffer.alloc(16 * 1024 * 1024, 0x20);
    fill(b);
    return deflateSync(b, { level: 9 });
  };
  const content = stream('', Buffer.alloc(400_000, 0x41)); // a 400KB file: a budget of about 4MB
  const withMeta = (meta: Obj) => pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, content, meta]);
  const cases: [string, Obj][] = [
    // untyped under /Metadata, no XMP mark: searched to its end to tell whether it is XMP
    ['untyped', stream('/Filter/FlateDecode', inflating((b) => b.fill(0x41)))],
    // the same as UTF-16 (the NULs dropped for a second search)
    ['untyped, NULs', stream('/Filter/FlateDecode', inflating((b) => b.fill('\0A')))],
    // typed: blanks to its last byte, read to tell whether it was cleaned already
    ['typed, blanks', stream('/Type/Metadata/Subtype/XML/Filter/FlateDecode', inflating((b) => (b[b.length - 1] = 0x41)))],
  ];
  for (const [name, meta] of cases) {
    const r = clean(withMeta(meta));
    assert.equal(!r.ok && r.reason, 'malformed', name);
  }
  // Within the budget they are cleaned as before: untyped XMP of 1MB, and typed XMP that inflates
  // to 16MB but is no run of blanks (read no further than its first byte).
  const xmp = (size: number) => Buffer.concat([XMP('MKBIGXMP'), Buffer.alloc(size, 0x41)]);
  for (const meta of [stream('/Filter/FlateDecode', deflateSync(xmp(1024 * 1024))), stream('/Type/Metadata/Subtype/XML/Filter/FlateDecode', deflateSync(xmp(15 * 1024 * 1024), { level: 9 }))]) {
    const input = withMeta(meta);
    const r = clean(input);
    assert.ok(r.ok && r.bytes.length === input.length);
    assert.ok(!r.bytes.includes('MKBIGXMP'));
  }
});

test('pdf: a thousand Info keys pointing at one huge array, and objects nested inside each other\'s strings, stay fast', () => {
  // keys × array size grow together: reading the array once per key was the slow way
  linearIn(
    (m) => {
      const big = `[${'(x) '.repeat(m * 100)}]`;
      const keys = Array.from({ length: m }, (_, k) => `/K${k} 6 0 R`).join('');
      return pdf([CATALOG, PAGES, PAGE, CONTENT, `<<${keys}>>`, big], '/Info 5 0 R');
    },
    2000,
    (b) => assert.ok(clean(b).ok),
  );

  // each live object's string runs over all the later ones: quadratic without a budget
  linearIn(nested, 20_000);
});

function nested(n: number): Buffer {
  let s = '%PDF-1.7\n';
  const offs: number[] = [];
  for (let k = 1; k <= n; k++) {
    offs.push(s.length);
    s += `${k} 0 obj\n(`;
  }
  s += ')'.repeat(n) + '\nendobj\n';
  const x = s.length;
  s += `xref\n0 ${n + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${n + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return latin(s);
}

// --- review findings: what readers take, what the document uses, what the xref does not lead to ---

/** A PDF from raw parts: objects at the offsets they land on, then `tail(offsets)` (xref and trailer). */
function raw(objs: [number, Obj][], tail: (offs: Map<number, number>, at: number) => string): Buffer {
  const parts: Buffer[] = [latin('%PDF-1.7\n')];
  let at = parts[0].length;
  const offs = new Map<number, number>();
  objs.forEach(([n, o], k) => {
    offs.set(k, at);
    const p = Buffer.concat([latin(`${n} 0 obj\n`), typeof o === 'string' ? latin(o) : o, latin('\nendobj\n')]);
    parts.push(p);
    at += p.length;
  });
  parts.push(latin(tail(offs, at)));
  return Buffer.concat(parts);
}
const off = (n: number) => `${String(n).padStart(10, '0')} 00000 n \n`;

test('pdf: an object listed twice in one xref table is unclean (readers differ on which they take)', () => {
  const b = raw(
    [[1, CATALOG], [2, PAGES], [3, PAGE], [4, CONTENT], [5, '<</Author(MKFIRST)>>'], [5, '<</Author(MKSECOND)>>']],
    (o, at) => `xref\n0 6\n0000000000 65535 f \n${[0, 1, 2, 3, 4].map((k) => off(o.get(k)!)).join('')}5 1\n${off(o.get(5)!)}trailer\n<</Size 6/Root 1 0 R/Info 5 0 R>>\nstartxref\n${at}\n%%EOF\n`,
  );
  assert.equal(clean(b).ok, false);
});

test('pdf: a key given twice in a dictionary: every value is overwritten', () => {
  const r = clean(pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKDUPA)/Author(MKDUPB)/Keywords[/MKNAME (MKSTR)]>>'], '/Info 5 0 R'));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: inside object streams, /PieceInfo is unclean (packed) and a /Metadata reference is followed', () => {
  const page = PAGE.replace('>>', '/PieceInfo<</App<</LastModified(MKPIECE)>>>>>>');
  assert.deepEqual(clean(xrefStreamPdf({ objs: { 1: CATALOG, 2: PAGES, 4: CONTENT }, packed: { 3: page }, stm: 5, xrefNum: 6 })), { ok: false, format: 'pdf', reason: 'packed' });
  const r = clean(xrefStreamPdf({ objs: { 2: PAGES, 3: PAGE, 4: CONTENT, 5: stream('', XMP('MKXMP')) }, packed: { 1: CATALOG.replace('>>', '/Metadata 5 0 R>>') }, stm: 6, xrefNum: 7 }));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: what the document itself uses is not overwritten through /PieceInfo or /Info', () => {
  const page = PAGE.replace('>>', '/PieceInfo<</App<</Private 4 0 R/LastModified(MKDATE)>>>>>>');
  const r = clean(pdf([CATALOG, PAGES, page, CONTENT, '<</Custom 4 0 R/Other 6 0 R>>', stream('', latin('MKINFOSTREAM'))], '/Info 5 0 R'));
  assert.ok(r.ok);
  assert.ok(r.bytes.includes(latin('(Hello) Tj'))); // the page content stays
  assert.deepEqual(marks(r.bytes), []); // the date and the stream only metadata points to go
});

test('pdf: an update that reuses the number of the old xref stream leaves that stream readable', () => {
  const v1 = xrefStreamPdf({ objs: { 1: CATALOG, 2: PAGES, 3: PAGE, 4: CONTENT }, xrefNum: 5 });
  const v2 = xrefStreamPdf({ objs: { 6: '<</Author(MKA)>>' }, trailer: '/Info 6 0 R', base: v1, xrefNum: 5 });
  const r = clean(v2);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
  const again = clean(r.bytes);
  assert.ok(again.ok);
  assert.equal(again.bytes, r.bytes);
});

test('pdf: nothing where the newest xref points, an older version there: unclean (a reader falls back to it)', () => {
  const v1 = pdf([CATALOG, PAGES, PAGE, CONTENT]);
  const prev = /startxref\s+(\d+)/.exec(v1.toString('latin1', v1.length - 40))![1];
  const v2 = Buffer.concat([v1, latin(`xref\n4 1\n0000000000 00000 n \ntrailer\n<</Size 5/Root 1 0 R/Prev ${prev}>>\nstartxref\n${v1.length}\n%%EOF\n`)]);
  assert.equal(clean(v2).ok, false);
});

test('pdf: an object no xref leads to is unclean (after %%EOF, an update without /Prev, between objects)', () => {
  const base = pdf([CATALOG, PAGES, PAGE, CONTENT]);
  assert.equal(clean(Buffer.concat([base, latin('9 0 obj\n<</Author(MKORPHAN)>>\nendobj\n')])).ok, false);
  const v2 = update(base, { 5: '<</Author(MKNEW)>>' }, '/Info 5 0 R');
  assert.equal(clean(Buffer.from(v2.toString('latin1').replace(/\/Prev \d+/, ''), 'latin1')).ok, false);
});

test('pdf: endstream must follow the data across whitespace only (a comment there is data)', () => {
  const xmp = latin('<</Type/Metadata/Subtype/XML/Length 0>>\nstream\n%<x>MKXMP</x>\nendstream');
  assert.equal(clean(pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, xmp])).ok, false);
});

test('crafted pdf: unclosed strings, whitespace offsets and a huge xref stream end quickly, as unclean', () => {
  const unclean = (b: Buffer) => assert.equal(clean(b).ok, false);
  linearIn(
    (n) => {
      const objs = Array.from({ length: n }, (_, k) => `${k + 10} 0 obj(`).join('\n');
      return Buffer.concat([pdf([CATALOG, PAGES, PAGE, CONTENT]).subarray(0, 9), latin(objs), pdf([CATALOG, PAGES, PAGE, CONTENT]).subarray(9)]);
    },
    40000,
    unclean,
  );
  // thousands of entries pointing at the start of one big run of whitespace (entries × run grow together)
  linearIn(
    (n) => {
      const blob = ' '.repeat(n * 50);
      return raw([[1, CATALOG], [2, PAGES], [3, PAGE], [4, CONTENT]], (o, at) => {
        const ws = at;
        const xref = at + blob.length;
        const entries = Array.from({ length: n }, () => off(ws)).join('');
        return `${blob}xref\n0 5\n0000000000 65535 f \n${[0, 1, 2, 3].map((k) => off(o.get(k)!)).join('')}5 ${n}\n${entries}trailer\n<</Size ${n + 5}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
      });
    },
    20000,
    unclean,
  );
  // an xref stream of 16 million one-byte rows
  const xrefRows = (mb: number) => {
    const rows = deflateSync(Buffer.alloc(mb * 1024 * 1024));
    return Buffer.concat([latin(`%PDF-1.7\n1 0 obj\n<</Type/XRef/Size ${mb * 1024 * 1024}/W[1 0 0]/Root 1 0 R/Filter/FlateDecode/Length ${rows.length}>>\nstream\n`), rows, latin('\nendstream\nendobj\nstartxref\n9\n%%EOF\n')]);
  };
  linearIn(xrefRows, 16, (x) => {
    const before = process.memoryUsage().rss;
    unclean(x);
    assert.ok(process.memoryUsage().rss - before < 300 * 1024 * 1024);
  });
});

// --- second review: object streams read within the budget, the document's objects kept whole ---

/**
 * A PDF whose catalog (1) and object `extra` sit in object stream 6, written from a raw header
 * (`head`) and body: objects 2..5 are plain, 7 is the xref stream.
 */
function objStmPdf(head: string, body: string, members: [number, number][], count = members.length): Buffer {
  const parts: Buffer[] = [latin('%PDF-1.7\n')];
  let at = parts[0].length;
  const rows = new Map<number, [number, number, number]>();
  const put = (n: number, o: Obj) => {
    const p = Buffer.concat([latin(`${n} 0 obj\n`), typeof o === 'string' ? latin(o) : o, latin('\nendobj\n')]);
    rows.set(n, [1, at, 0]);
    parts.push(p);
    at += p.length;
  };
  put(2, PAGES);
  put(3, PAGE);
  put(4, CONTENT);
  const z = deflateSync(latin(head + body));
  put(6, Buffer.concat([latin(`<</Type/ObjStm/N ${count}/First ${head.length}/Filter/FlateDecode/Length ${z.length}>>\nstream\n`), z, latin('\nendstream')]));
  for (const [n, index] of members) rows.set(n, [2, 6, index]);
  rows.set(7, [1, at, 0]);
  const nums = [...rows.keys()].sort((x, y) => x - y);
  const data = Buffer.concat(nums.map((n) => {
    const [t, f2, f3] = rows.get(n)!;
    const r = Buffer.alloc(7);
    r[0] = t;
    r.writeUInt32BE(f2, 1);
    r.writeUInt16BE(f3, 5);
    return r;
  }));
  parts.push(latin(`7 0 obj\n<</Type/XRef/Size 8/W[1 4 2]/Index[${nums.map((n) => `${n} 1`).join(' ')}]/Root 1 0 R/Length ${data.length}>>\nstream\n`), data, latin(`\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

test('pdf: an object stream header must list each object once, at increasing offsets, where the xref says', () => {
  const cat = CATALOG;
  const other = '<</A 1>>';
  const head = (h: string) => h.padEnd(24, ' ');
  // as it should be
  assert.equal(clean(objStmPdf(head(`1 0 5 ${cat.length + 1}`), `${cat} ${other}`, [[1, 0], [5, 1]])).ok, true);
  // the same number twice: readers differ on which they take
  assert.equal(clean(objStmPdf(head(`1 0 1 ${cat.length + 1}`), `${cat} ${other}`, [[1, 0]], 2)).ok, false);
  // two objects at the same offset: one big value read again and again
  assert.equal(clean(objStmPdf(head('1 0 5 0'), `${cat} ${other}`, [[1, 0], [5, 1]])).ok, false);
  // the xref's index names another object there
  assert.equal(clean(objStmPdf(head(`1 0 5 ${cat.length + 1}`), `${cat} ${other}`, [[1, 1], [5, 0]])).ok, false);
});

test('crafted pdf: an object stream holding millions of tokens ends quickly within memory, as unclean', () => {
  const head = '1 0 5 4'.padEnd(24, ' ');
  const file = (mb: number) => objStmPdf(head, `${CATALOG.slice(0, 0)}[${Buffer.alloc(mb * 1_000_000, '0 ').toString('latin1')}]`, [[1, 0], [5, 1]]);
  linearIn(file, 16, (b) => {
    const before = process.memoryUsage().rss;
    assert.equal(clean(b).ok, false);
    assert.ok(process.memoryUsage().rss - before < 600 * 1024 * 1024);
  });
});

test('crafted pdf: hundreds of thousands of objects listed in one object stream are grouped in linear time', () => {
  linearIn(
    (n) => {
      const rows = Buffer.alloc(4 * n);
      for (let k = 0; k < n; k++) rows.set([2, 0, 5, 0], 4 * k);
      const z = deflateSync(rows);
      return Buffer.concat([latin(`%PDF-1.7\n1 0 obj\n<</Type/XRef/Size ${n}/W[1 2 1]/Root 2 0 R/Filter/FlateDecode/Length ${z.length}>>\nstream\n`), z, latin('\nendstream\nendobj\nstartxref\n9\n%%EOF\n')]);
    },
    200_000,
    (b) => assert.equal(clean(b).ok, false),
  );
});

test('pdf: an /Info that is a document object, or a metadata stream the document uses otherwise: unclean; an untyped non-XMP /Metadata target is the document', () => {
  assert.equal(clean(pdf([CATALOG, PAGES, PAGE, CONTENT], '/Info 3 0 R')).ok, false); // the page
  // a typed metadata stream that is also the page's content
  const xmpContent = stream('/Type/Metadata/Subtype/XML', XMP('MKXMP'));
  assert.equal(clean(pdf([CATALOG.replace('>>', '/Metadata 4 0 R>>'), PAGES, PAGE, xmpContent])).ok, false);
  // an untyped stream that holds no XMP under /Metadata is the document (here the page content): left as it is
  const page = PAGE.replace('>>', '/Metadata 4 0 R>>');
  const input = pdf([CATALOG, PAGES, page, CONTENT]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes, input);
});

test('pdf: a resource named PieceInfo or Metadata is the document, not metadata', () => {
  const form = stream('/Type/XObject/Subtype/Form/BBox[0 0 10 10]', latin('0 0 10 10 re f'));
  for (const name of ['PieceInfo', 'Metadata']) {
    const page = PAGE.replace('>>', `/Resources<</XObject<</${name} 5 0 R>>>>>>`);
    const input = pdf([CATALOG, PAGES, page, CONTENT, form]);
    const r = clean(input);
    assert.ok(r.ok, name);
    assert.equal(r.bytes, input, name);
  }
});

test('pdf: an old object inside a live one, or inside another old one, is unclean (nothing live is overwritten)', () => {
  // an image whose data holds the bytes of an object an older xref lists
  const inner = '7 0 obj (MKOLD) endobj';
  const image = stream('/Type/XObject/Subtype/Image/Width 4/Height 6/ColorSpace/DeviceGray/BitsPerComponent 8', latin(inner.padEnd(24, ' ')));
  const v1 = pdf([CATALOG, PAGES, PAGE, CONTENT, image]);
  const imgAt = v1.indexOf(latin(inner));
  const prev = /startxref\s+(\d+)/.exec(v1.toString('latin1', v1.length - 40))![1];
  // rev 1 says 7 is there, rev 2 frees it
  const rev1 = Buffer.concat([v1, latin(`xref\n7 1\n${String(imgAt).padStart(10, '0')} 00000 n \ntrailer\n<</Size 8/Root 1 0 R/Prev ${prev}>>\nstartxref\n${v1.length}\n%%EOF\n`)]);
  const rev2 = Buffer.concat([rev1, latin(`xref\n7 1\n0000000000 00001 f \ntrailer\n<</Size 8/Root 1 0 R/Prev ${v1.length}>>\nstartxref\n${rev1.length}\n%%EOF\n`)]);
  assert.equal(clean(rev2).ok, false);
});

test('pdf: a trailer key given twice is unclean (readers differ on which /Info they take)', () => {
  assert.equal(clean(pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKA)>>', '<</Author(MKB)>>'], '/Info 5 0 R/Info 6 0 R')).ok, false);
});

test('pdf: blanks before the end of line after "stream"; a /Metadata target that does not parse is unclean', () => {
  const xmp = Buffer.concat([latin(`<</Length ${XMP('MKXMP').length}>>stream \n`), XMP('MKXMP'), latin('\nendstream')]);
  const r = clean(pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, xmp]));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
  const broken = latin('<</Length 5>>streamXX\nMKXMP\nendstream');
  assert.equal(clean(pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, broken])).ok, false);
});

test('pdf: /Trapped keeps True/False/Unknown only; /PieceInfo names are overwritten too', () => {
  const page = PAGE.replace('>>', '/PieceInfo<</App<</Private/MKPIECENAME>>>>>>');
  const r = clean(pdf([CATALOG, PAGES, page, CONTENT, '<</Trapped/MKTRAPPED>>'], '/Info 5 0 R'));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
  const kept = clean(pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Trapped/False/Author(MKA)>>'], '/Info 5 0 R'));
  assert.ok(kept.ok);
  assert.ok(kept.bytes.includes(latin('/Trapped/False')));
});

// --- third review ---

test('pdf: a /Metadata or /PieceInfo name in a resource map is a resource; an untyped pattern there stays', () => {
  const pattern = stream('/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 10 10]/XStep 10/YStep 10/Resources<<>>', latin('0 0 5 5 re f'));
  const page = PAGE.replace('>>', '/Resources<</Pattern<</Metadata 5 0 R>>>>>>');
  const input = pdf([CATALOG, PAGES, page, CONTENT, pattern]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes, input);
});

test('pdf: /PieceInfo on a page or catalog without /Type is still cleaned', () => {
  const page = '<</Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/PieceInfo<</App<</LastModified(MKDATE)/Private(MKAPP)>>>>>>';
  const r = clean(pdf([CATALOG, PAGES, page, CONTENT]));
  assert.ok(r.ok);
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: an XMP stream as /Info is unclean (its dictionary is no value list); a live /Info inside another object too', () => {
  const xmp = stream('/Type/Metadata/Subtype/XML', XMP('MKXMP'));
  assert.equal(clean(pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, xmp], '/Info 5 0 R')).ok, false);
  // the xref points /Info into the middle of an image's data
  const inner = '6 0 obj <</Author(MKA)>> endobj';
  const image = stream('/Type/XObject/Subtype/Image/Width 8/Height 4/ColorSpace/DeviceGray/BitsPerComponent 8', latin(inner.padEnd(32, ' ')));
  const base = pdf([CATALOG, PAGES, PAGE, CONTENT, image]);
  const at = base.indexOf(latin(inner));
  const s = base.toString('latin1');
  const xref = s.lastIndexOf('\nxref\n') + 1;
  const table = s.slice(xref).replace('xref\n0 6\n', 'xref\n0 7\n').replace('trailer\n<</Size 6', `${String(at).padStart(10, '0')} 00000 n \ntrailer\n<</Size 7/Info 6 0 R`);
  const fixed = Buffer.from(s.slice(0, xref) + table.replace(/startxref\n\d+/, `startxref\n${xref}`), 'latin1');
  assert.equal(clean(fixed).ok, false);
});

test('pdf: an object listed in use that is written nowhere reads as null (not a reason to give up)', () => {
  const page = PAGE.replace('>>', '/Annots 9 0 R/PieceInfo<</App<</Private 6 0 R/LastModified(MKD)>>>>>>');
  const base = pdf([CATALOG, PAGES, page, CONTENT, '<</X 1>>', '(MKPRIVATE)']);
  const s = base.toString('latin1');
  const xref = s.lastIndexOf('\nxref\n') + 1;
  // 7, 8, 9 listed at offset 0 as in use: written nowhere
  const table = s.slice(xref).replace('xref\n0 7\n', 'xref\n0 10\n').replace('trailer\n<</Size 7', '0000000000 00000 n \n0000000000 00000 n \n0000000000 00000 n \ntrailer\n<</Size 10');
  const r = clean(Buffer.from(s.slice(0, xref) + table, 'latin1'));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: a harmless trailer key twice (/ID) is fine; more than 125000 live objects are fine', () => {
  assert.equal(clean(pdf([CATALOG, PAGES, PAGE, CONTENT], '/ID[<00><00>]/ID[<01><01>]')).ok, true);
  const many = Array.from({ length: 130_000 }, () => '0');
  const r = clean(pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Author(MKA)>>', ...many], '/Info 5 0 R'));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
});

// --- fourth review ---

test('pdf: an object header with a comment between its tokens is read as readers read it', () => {
  const xmp = stream('', XMP('MKXMP'));
  const input = pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, xmp]);
  const withComment = Buffer.from(input.toString('latin1').replace('5 0 obj\n', '5%\n0 obj'), 'latin1'); // same length: offsets hold
  const r = clean(withComment);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(marks(r.bytes), []);
});

test('pdf: untyped XMP is found anywhere in the stream and as UTF-16; cleaning it again changes nothing', () => {
  const variants = [
    Buffer.concat([Buffer.alloc(70_000, 0x20), XMP('MKXMP')]),
    Buffer.from(XMP('MKXMP').toString('latin1'), 'utf16le'),
  ];
  for (const data of variants) {
    const r = clean(pdf([CATALOG.replace('>>', '/Metadata 5 0 R>>'), PAGES, PAGE, CONTENT, stream('/Foo 6 0 R', data), stream('/Type/Metadata/Subtype/XML', XMP('MKTYPED'))]));
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(!r.bytes.includes(latin('MKXMP')) && !r.bytes.includes(Buffer.from('MKXMP', 'utf16le')));
    const again = clean(r.bytes);
    assert.ok(again.ok, JSON.stringify(again));
    assert.equal(again.bytes, r.bytes);
  }
});

test('pdf: /PieceInfo of an object lying inside another (an image) is unclean, not overwritten', () => {
  const inner = '6 0 obj <</PieceInfo<</A<</Private(MKZ)>>>>>> endobj';
  const image = stream('/Type/XObject/Subtype/Image/Width 8/Height 8/ColorSpace/DeviceGray/BitsPerComponent 8', latin(inner.padEnd(64, ' ')));
  const base = pdf([CATALOG, PAGES, PAGE, CONTENT, image]);
  const at = base.indexOf(latin(inner));
  const s = base.toString('latin1');
  const xref = s.lastIndexOf('\nxref\n') + 1;
  const table = s.slice(xref).replace('xref\n0 6\n', 'xref\n0 7\n').replace('trailer\n<</Size 6', `${String(at).padStart(10, '0')} 00000 n \ntrailer\n<</Size 7`);
  assert.equal(clean(Buffer.from(s.slice(0, xref) + table, 'latin1')).ok, false);
});

test('pdf: names in /Dests, /RoleMap and the like are the document, PieceInfo or not', () => {
  const input = pdf([CATALOG.replace('>>', '/Dests<</PieceInfo<</D[3 0 R/Fit]>>>>>>'), PAGES, PAGE, CONTENT]);
  const r = clean(input);
  assert.ok(r.ok);
  assert.equal(r.bytes, input);
});

test('pdf: an object listed at a real offset that does not parse, used by the document: unclean when metadata reaches it', () => {
  const base = pdf([CATALOG, PAGES, PAGE, CONTENT, '<</Title 4 0 R>>'], '/Info 5 0 R');
  const s = base.toString('latin1');
  // the page's entry points into the middle of the catalog; "3 0 obj" is still in the file, but
  // even without it a reader could find the page some other way
  const bogus = String(s.indexOf('/Pages 2 0 R')).padStart(10, '0');
  const pageAt = String(s.indexOf('3 0 obj')).padStart(10, '0');
  const moved = Buffer.from(s.replace(`${pageAt} 00000 n `, `${bogus} 00000 n `), 'latin1');
  assert.equal(clean(moved).ok, false);
});

test('pdf: object headers are found where the header regex finds them', () => {
  // The scan replaced a regex that was quadratic on long lines; it must find the same matches
  // (including inside comments, and skipping those inside an earlier match) on any input.
  const GAP = '(?:[\\0\\t\\n\\f\\r ]|%[^\\r\\n]*[\\r\\n])+';
  const re = new RegExp(`(?<![0-9])\\d+${GAP}\\d+${GAP}obj(?![A-Za-z0-9])`, 'g');
  const parts = ['0', '1', '7', '12', ' ', '\n', '\r', '\t', '\f', '\0', '%', 'o', 'b', 'j', 'obj', 'objx', 'x', 'O'];
  let seed = 1;
  const rand = (k: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % k;
  };
  for (let t = 0; t < 30000; t++) {
    let s = '';
    for (let k = 1 + rand(24); k > 0; k--) s += parts[rand(parts.length)];
    const want = [...s.matchAll(re)].map((m) => m.index);
    assert.deepEqual(objectHeaders(latin(s)), want, JSON.stringify(s));
  }
});

test('pdf: an unlisted object header with a long comment between its numbers: unclean', () => {
  // A reader rebuilding the xref could find it; the header scan has no window.
  const hidden = latin(`9 0 %${'x'.repeat(2000)}\nobj\n<</Title(MKHIDDEN)>>\nendobj\n`);
  assert.equal(clean(Buffer.concat([pdf([CATALOG, PAGES, PAGE, CONTENT]), hidden])).ok, false);
});

test('pdf: PNG predictors decode as row-by-row decoding does, also when only the first bytes are read', () => {
  // The reference: each row decoded into its own buffer from the row above (the code it replaced).
  const reference = (data: Buffer, columns: number) => {
    const row = columns + 1;
    if (data.length % row) return 'bad';
    const out = Buffer.alloc((data.length / row) * columns);
    let prev = Buffer.alloc(columns);
    for (let r = 0; r * row < data.length; r++) {
      const f = data[r * row];
      if (f > 4) return 'bad';
      const cur = Buffer.from(data.subarray(r * row + 1, (r + 1) * row));
      for (let i = 0; i < columns; i++) {
        const a = i > 0 ? cur[i - 1] : 0;
        const up = prev[i];
        const c = i > 0 ? prev[i - 1] : 0;
        const pa = Math.abs(up - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + up - 2 * c);
        const add = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
        cur[i] = (cur[i] + add) & 0xff;
      }
      cur.copy(out, r * columns);
      prev = cur;
    }
    return out.toString('hex');
  };
  const budget = { spend() {} };
  const run = (data: Buffer, columns: number, upTo?: number) => {
    try {
      return unpredict(budget, data, columns, upTo).toString('hex');
    } catch {
      return 'bad';
    }
  };
  let seed = 7;
  const rand = (k: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % k;
  };
  for (let t = 0; t < 5000; t++) {
    const columns = 1 + rand(8);
    const rows = rand(10);
    const data = Buffer.alloc(rows * (columns + 1) + (rand(20) ? 0 : 1));
    for (let i = 0; i < data.length; i++) data[i] = rand(256);
    for (let r = 0; r < rows; r++) data[r * (columns + 1)] = rand(20) ? rand(5) : 5 + rand(3);
    const want = reference(data, columns);
    assert.equal(run(data, columns), want);
    const upTo = rand(rows * columns + 2);
    assert.equal(run(data, columns, upTo), want === 'bad' ? 'bad' : want.slice(0, 2 * columns * Math.min(rows, Math.ceil(upTo / columns))));
  }
});

test('pdf: an xref stream that inflates to many predictor rows but lists no entries costs about what inflating it does', () => {
  // A buffer per row made a stream of 1-column rows take far longer than inflating it (16MB, half
  // a second), charged as 1/16 of its length: a chain of them through /Prev blocked the proxy for
  // minutes. Here 8MB, with and without a predictor.
  const zeros = deflateSync(Buffer.alloc(8 * 1024 * 1024), { level: 9 });
  const section = (dp: string) => {
    const head = latin('%PDF-1.7\n1 0 obj\n<</Type/Catalog>>\nendobj\n');
    const obj = Buffer.concat([latin(`2 0 obj\n<</Type/XRef/Size 2/Index[]/W[1 0 0]/Root 1 0 R/Filter/FlateDecode${dp}/Length ${zeros.length}>>\nstream\n`), zeros, latin('\nendstream\nendobj\n')]);
    return Buffer.concat([head, obj, latin(`startxref\n${head.length}\n%%EOF\n`)]);
  };
  const cpu = (b: Buffer) => {
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t = process.cpuUsage();
      clean(b);
      const d = process.cpuUsage(t);
      best = Math.min(best, (d.user + d.system) / 1000);
    }
    return best;
  };
  const plain = cpu(section(''));
  const predicted = cpu(section('/DecodeParms<</Predictor 12/Columns 1>>'));
  assert.ok(predicted < 5 * plain + 50, `${predicted.toFixed(1)}ms with a predictor, ${plain.toFixed(1)}ms without`);
});

test('pdf: a long line of digit-gap-comment fragments is scanned in linear time', () => {
  // `1 %1 %1 %…` without a line break: the header regex ran each comment to the end of the line.
  linearIn((n) => pdf([CATALOG, PAGES, PAGE, stream('', latin('1 %'.repeat(n)))]), 200_000);
});
