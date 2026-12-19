import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { t } from '../hooks/i18n.mjs';
import { defaultInspectorVenv } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import { checkSpans, Inspector, type Inspection, type Span } from '../src/inspect.ts';
import { coverRects, placeValues, redactImage, type Rect } from '../src/redact.ts';
import { Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

// A piece's box padded as redact.ts does: half its height on the sides, 0.3 above and below.
const padded = (x0: number, y0: number, x1: number, y1: number): Rect => {
  const h = y1 - y0;
  return [Math.max(0, x0 - 0.5 * h), Math.max(0, y0 - 0.3 * h), x1 + 0.5 * h, y1 + 0.3 * h];
};

// "user\tzq7wk3\n9mfx9\tok": four pieces on two rows.
const TEXT = 'user\tzq7wk3\n9mfx9\tok';
const SPANS: Span[] = [
  [0, 4, 10, 10, 50, 30],
  [5, 11, 100, 10, 160, 30],
  [12, 17, 10, 50, 60, 70],
  [18, 20, 100, 50, 120, 70],
];

test('coverRects: the pieces holding any part of each place a value appears, padded', () => {
  assert.deepEqual(coverRects(TEXT, SPANS, ['zq7wk3']), [padded(100, 10, 160, 30)]);
  // Wrapped over two lines (as the tidied text joins it): both pieces.
  assert.deepEqual(coverRects(TEXT, SPANS, ['zq7wk39mfx9']), [padded(100, 10, 160, 30), padded(10, 50, 60, 70)]);
  // White space and letter case aside; a part of a piece covers the piece.
  assert.deepEqual(coverRects(TEXT, SPANS, ['ZQ7 WK']), [padded(100, 10, 160, 30)]);
  // Over a tab: both cells.
  assert.deepEqual(coverRects(TEXT, SPANS, ['user zq']), [padded(10, 10, 50, 30), padded(100, 10, 160, 30)]);
  // No values: nothing to cover.
  assert.deepEqual(coverRects(TEXT, SPANS, []), []);
  // Padding stops at the picture's top and left edge.
  assert.deepEqual(coverRects('ab', [[0, 2, 2, 1, 20, 21]], ['ab']), [[0, 0, 30, 27]]);
});

test('coverRects: every place a value appears, overlapping ones too', () => {
  const text = 'aa\tx\naaa';
  const spans: Span[] = [[0, 2, 0, 0, 10, 10], [3, 4, 20, 0, 30, 10], [5, 6, 0, 20, 10, 30], [6, 8, 10, 20, 20, 30]];
  assert.deepEqual(coverRects(text, spans, ['AA']), [padded(0, 0, 10, 10), padded(0, 20, 10, 30), padded(10, 20, 20, 30)]);
});

test('coverRects: a piece sharing a run of a value with it is covered too (a copy cut short or misread)', () => {
  // A run as long as the piece, the value or 6, whichever is least, and 3 at least.
  const pieces = ['key', 'ABCDEFGHIJKL1234', 'short', 'abcdefgh', 'xABCDEy', 'L12', 'zKL', '34', 'ijkl-1234'];
  const text = pieces.join('\n');
  const spans: Span[] = [];
  for (let i = 0, at = 0; i < pieces.length; at += pieces[i].length + 1, i++) spans.push([at, at + pieces[i].length, 0, i * 20, 100, i * 20 + 10]);
  const covered = (values: string[]) => coverRects(text, spans, values)?.map((r) => pieces[(r[1] + 3) / 20]);
  // Cut short (letter case aside), all of a short piece; not 5 of a 7-long piece, 2 of a 3-long one,
  // nor a piece of 2. 'ijkl-1234' shares "ijkl" only, 4 of the 6 asked for.
  assert.deepEqual(covered(['ABCDEFGHIJKL1234']), ['ABCDEFGHIJKL1234', 'abcdefgh', 'L12']);
  // A value shorter than the run asked for shares one only by showing whole (in any case: "kl").
  assert.deepEqual(covered(['ABCDEFGHIJKL1234', 'KL']), ['ABCDEFGHIJKL1234', 'abcdefgh', 'L12', 'zKL', 'ijkl-1234']);
});

test('coverRects: a value it cannot place leaves nothing to cover (the image is then left out)', () => {
  // Not in the text as read (a form the detector decoded, a QR code's content).
  assert.equal(coverRects(TEXT, SPANS, ['zq7wk3', 'a@b']), undefined);
  // A part outside every span (a turned reading): one place unknown is enough.
  const text = 'key zq7wk3\nzq7wk3';
  assert.equal(coverRects(text, [[0, 10, 0, 0, 100, 20]], ['zq7wk3']), undefined);
  assert.equal(coverRects(text, [[0, 10, 0, 0, 100, 20], [11, 17, 0, 30, 60, 50]], ['zq7wk3'])?.length, 2);
  // Only white space: no place.
  assert.equal(coverRects(TEXT, SPANS, [' ']), undefined);
});

test('coverRects: linear in the text and in the places found', () => {
  assertLinear((n) => {
    const text = 'a'.repeat(n);
    const spans: Span[] = [[0, n, 0, 0, 10, 10]];
    const value = 'a'.repeat(Math.max(1, n >> 2));
    return () => coverRects(text, spans, [value]);
  }, 400_000, 'self-overlapping value');
  assertLinear((n) => {
    const text = 'ab\t'.repeat(n);
    const spans: Span[] = Array.from({ length: n }, (_, i) => [i * 3, i * 3 + 2, i, 0, i + 1, 1] as const);
    return () => coverRects(text, spans, ['ab', 'b', 'zz'.repeat(8)]);
  }, 100_000, 'many pieces');
  // Many values in a dense screen (a log full of addresses): one pass, not one per value.
  assertLinear((n) => {
    const values = Array.from({ length: n }, (_, i) => `v${i.toString(36)}q`);
    const text = values.join('\t');
    const spans: Span[] = [];
    for (let i = 0, at = 0; i < n; at += values[i].length + 1, i++) spans.push([at, at + values[i].length, i, 0, i + 1, 1]);
    return () => coverRects(text, spans, values);
  }, 40_000, 'many values');
  // Runs shared with long values in long pieces: each run looked up once.
  assertLinear((n) => {
    const text = 'abcdefgh'.repeat(n >> 3);
    return () => coverRects(text + '\tq', [[0, text.length, 0, 0, 10, 10], [text.length + 1, text.length + 2, 0, 20, 10, 30]], [text.slice(0, n >> 1) + 'q', 'q']);
  }, 400_000, 'long runs');
});

// A two-factor setup code with a made-up key (the RFC 6238 example kind), as in test/inspect.test.ts.
const OTP = 'otpauth://totp/Example:tester?secret=' + 'JBSWY3DP' + 'EHPK3PXP' + '&issuer=Example';

test('placeValues: boxes for the values the text shows; the image left out when a QR code holds one or a value has no place', () => {
  const det = new Detector({});
  const vault = new Vault();
  vault.add('Project Nimbus', 'DICT', { basis: 'shape' });
  const text = 'Project Nimbus\tok';
  const spans: Span[] = [[0, 14, 0, 0, 100, 20], [15, 17, 200, 0, 220, 20]];
  assert.deepEqual(placeValues({ text, spans }, det, vault), [padded(0, 0, 100, 20)]);
  assert.deepEqual(placeValues({ text: 'nothing', spans: [[0, 7, 0, 0, 10, 10]] }, det, vault), []);
  // A code holding no value beside: still covered.
  assert.deepEqual(placeValues({ text, spans, qr: ['https://www.example.org/menu'] }, det, vault), [padded(0, 0, 100, 20)]);
  // A code holding a value, the same value shown as text too: the code has no place to cover.
  assert.equal(placeValues({ text, spans, qr: ['https://example.org/?q=Project%20Nimbus'] }, det, vault), undefined);
  assert.equal(placeValues({ text: 'scan', spans: [[0, 4, 0, 0, 10, 10]], qr: [OTP] }, det, new Vault()), undefined);
  // No spans (a PDF, an EXIF turn), or the value only in a turned reading after the upright one.
  assert.equal(placeValues({ text }, det, vault), undefined);
  assert.equal(placeValues({ text: 'ok\nProject Nimbus', spans: [[0, 2, 0, 0, 10, 10]] }, det, vault), undefined);
});

test('placeValues: a value found only where the tidied text joins a wrapped row is checked for, not taken as covered', () => {
  // A CSV row wrapped behind a line number ("3\t"): tidyOcr joins it, the text as read does not.
  // The same card shown again below is covered; the wrapped one would go, so the image is left out.
  const card = '4111-1111-' + '1111-1111';
  const text = `id,name,card,passport,note\n1,kim,4111-1111-\n3\t1111-1111,M7,a\nsee ${card}`;
  // A piece per line and per cell after a tab, one under another.
  const lines = (t: string) => {
    const out: Span[] = [];
    let at = 0;
    for (const piece of t.split(/([\n\t])/)) {
      if (piece && piece !== '\n' && piece !== '\t') out.push([at, at + piece.length, 0, out.length * 20, 100, out.length * 20 + 10]);
      at += piece.length;
    }
    return out;
  };
  const spans = lines(text);
  const det = new Detector({});
  // Placed where it shows whole; the wrapped halves share a run of it (the measured rule ①).
  assert.equal(coverRects(text, spans, [card])?.length, 3);
  assert.equal(placeValues({ text, spans }, det, new Vault()), undefined);
  // Covering the row that shows it whole breaks the table, so read again the tidied text no longer
  // joins the wrapped one: left out all the same (a row above it, or the header holding a value).
  const above = `id,name,card,passport,note\n2,lee,${card},M8,b\n1,kim,4111-1111-\n3\t1111-1111,M7,a`;
  assert.equal(placeValues({ text: above, spans: lines(above) }, det, new Vault()), undefined);
  const vault = new Vault();
  vault.add('Nimbus', 'DICT', { basis: 'shape' });
  const header = `id,name,card,Nimbus,note\n1,kim,4111-1111-\n3\t1111-1111,M7,a\nsee ${card}`;
  assert.equal(placeValues({ text: header, spans: lines(header) }, det, vault), undefined);
  // Shown only whole: covered.
  const plain = `see ${card}`;
  assert.deepEqual(placeValues({ text: plain, spans: [[0, plain.length, 0, 0, 100, 10]] }, det, new Vault()), [padded(0, 0, 100, 10)]);
});

// inspector.py rows() on its own (standard library only): pieces with letters outside the BMP and
// Korean, placed in UTF-16 code units as JavaScript counts.
const ROWS = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import inspector as I
boxes = [[[0, 0], [40, 0], [40, 10], [0, 10]], [[60, 1], [99, 1], [99, 11], [60, 11]], [[0, 30], [50, 30], [50, 40], [0, 40]], [[70, 30], [80, 30], [80, 40], [70, 40]]]
spans = []
text = I.rows(boxes, ["\U0001d538b", "계좌", "x\U0001f600y", ""], spans)
print(json.dumps({"text": text, "spans": spans}))
`;
const unitPython = existsSync(join(defaultInspectorVenv(), 'bin', 'python')) ? join(defaultInspectorVenv(), 'bin', 'python') : 'python3';
test('inspector rows(): each piece placed in the text in UTF-16 code units, with its box', { skip: spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python' }, () => {
  const r = spawnSync(unitPython, ['-I', '-B', '-c', ROWS, join(import.meta.dirname, '..', 'inspector')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { text, spans } = JSON.parse(r.stdout) as { text: string; spans: number[][] };
  assert.equal(text, '\u{1d538}b\t계좌\nx\u{1f600}y\t');
  // An empty piece (read as nothing) has no span; the others cut back to what was read.
  assert.deepEqual(spans.map(([s, e]) => text.slice(s, e)), ['\u{1d538}b', '계좌', 'x\u{1f600}y']);
  assert.deepEqual(spans.map((s) => s.slice(2)), [[0, 0, 40, 10], [60, 1, 99, 11], [0, 30, 50, 40]]);
  assert.deepEqual(checkSpans(spans, text)?.length, 3);
});

test('checkSpans: spans in order inside the text, or none at all', () => {
  assert.deepEqual(checkSpans([[0, 2, 1, 2, 3, 4], [3, 5, 0, 0, 1.5, 2]], 'ab\tcd'), [[0, 2, 1, 2, 3, 4], [3, 5, 0, 0, 1.5, 2]]);
  assert.deepEqual(checkSpans([], ''), []);
  for (const bad of [
    undefined,
    'x',
    [[0, 2, 1, 2, 3]], // five numbers
    [[0, 6, 0, 0, 1, 1]], // past the text
    [[1, 1, 0, 0, 1, 1]], // empty
    [[3, 5, 0, 0, 1, 1], [0, 2, 0, 0, 1, 1]], // out of order
    [[0, 2, 0, 0, 1, 1], [1, 3, 0, 0, 1, 1]], // overlapping
    [[0.5, 2, 0, 0, 1, 1]],
    [[0, 2, -1, 0, 1, 1]],
    [[0, 2, 5, 0, 1, 1]], // x1 before x0
    [[0, 2, 0, 3, 1, 3]], // no height: nothing would be painted
    [[0, 2, 2, 0, 2, 1]], // no width
    [[0, 2, 0, 0, 1, Infinity]],
    [[0, 2, 0, 0, 1, '1']],
  ]) assert.equal(checkSpans(bad, 'ab\tcd'), undefined, JSON.stringify(bad));
});

// A stand-in for redact.py: Node reading the request line, answering with what `reply` makes of it.
function fake(reply: string, opts: { timeoutMs?: number; maxReply?: number } = {}) {
  const code = `let s='';process.stdin.on('data',(d)=>s+=d);process.stdin.on('end',()=>{const req=JSON.parse(s);${reply}});`;
  return { launch: () => ({ command: process.execPath, args: ['-e', code], env: {} }), ...opts };
}

test('redactImage: the request goes on one line, and the reply is the picture or a known code', async () => {
  const ok = await redactImage(fake(`process.stdout.write(JSON.stringify({data: req.type + ' ' + req.data + ' ' + JSON.stringify(req.rects)}) + '\\n')`), 'image/png', 'QUJD', [[1, 2, 3, 4]]);
  assert.deepEqual(ok, { data: 'image/png QUJD [[1,2,3,4]]' });
  assert.deepEqual(await redactImage(fake(`console.log('{"error":"turned"}')`), 'image/png', 'QUJD', []), { error: 'turned' });
  assert.deepEqual(await redactImage(fake(`console.log('{"error":"no-such-code"}')`), 'image/png', 'QUJD', []), { error: 'internal' });
  assert.deepEqual(await redactImage(fake(`console.log('{"data":""}')`), 'image/png', 'QUJD', []), { error: 'internal' });
});

test('redactImage: a process that fails, hangs or says too much is a failure, never a picture', async () => {
  assert.deepEqual(await redactImage(fake(`console.log('not json')`), 'image/png', 'QUJD', []), { error: 'crashed' });
  assert.deepEqual(await redactImage(fake(`process.exit(1)`), 'image/png', 'QUJD', []), { error: 'crashed' });
  assert.deepEqual(await redactImage(fake(`setInterval(()=>{},1000)`, { timeoutMs: 300 }), 'image/png', 'QUJD', []), { error: 'timeout' });
  assert.deepEqual(await redactImage(fake(`console.log(JSON.stringify({data:'x'.repeat(100)}))`, { maxReply: 50 }), 'image/png', 'QUJD', []), { error: 'too-large' });
  assert.deepEqual(await redactImage({ launch: () => ({ why: 'python' }) }, 'image/png', 'QUJD', []), { error: 'unavailable' });
  const logged: string[] = [];
  const thrown = await redactImage({ launch: () => { throw new TypeError('x'); }, log: (l) => logged.push(l) }, 'image/png', 'QUJD', []);
  assert.deepEqual(thrown, { error: 'unavailable' });
  assert.deepEqual(logged, ['[redact] TypeError']);
  assert.deepEqual(await redactImage({ launch: () => ({ command: '/nonexistent/python', args: [], env: {} }) }, 'image/png', 'QUJD', []), { error: 'unavailable' });
  // Something that is not a Launch fails this image only, not every one queued after it.
  // @ts-expect-error a launch giving null, as a broken caller could
  assert.deepEqual(await redactImage({ launch: () => null, log: () => {} }, 'image/png', 'QUJD', []), { error: 'internal' });
  assert.deepEqual(await redactImage(fake(`console.log('{"error":"turned"}')`), 'image/png', 'QUJD', []), { error: 'turned' });
});

test('redactImage: only the script\'s own lines of its error output are logged, anything else once in a fixed wording', async () => {
  const logged: string[] = [];
  // Its own line written in two parts (two chunks): still its own line. The last one has no newline.
  const script = `process.stderr.write('red');setTimeout(()=>{process.stderr.write('act: ValueError\\nthe file says hunter2\\nmore of it\\nredact: last');console.log('{"error":"internal"}')},100)`;
  const opts = { ...fake(script), log: (l: string) => logged.push(l) };
  assert.deepEqual(await redactImage(opts, 'image/png', 'QUJD', []), { error: 'internal' });
  assert.deepEqual(logged, ['[redact] redact: ValueError', `[redact] ${t('redact.otherLines')}`, '[redact] redact: last']);
});

// The real inspector and redact.py (npm run inspector-setup), on a picture the venv's Pillow draws
// with made-up text: skipped where it is not set up (CI).
const python = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
const FIND = 'import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in ("rapidocr", "onnxruntime", "cv2", "PIL", "numpy")))';
const venvComplete = existsSync(python) && spawnSync(python, ['-I', '-c', FIND]).status === 0;
const INSPECTOR = join(import.meta.dirname, '..', 'inspector');
const { TRUSTBUTMASK_SANDBOX: _sandbox, ...plainEnv } = process.env;
const redactPy = { launch: () => ({ command: python, args: ['-I', '-B', join(INSPECTOR, 'redact.py')], env: plainEnv as Record<string, string> }) };
const VALUE = 'TK48291573';
// Two lines, the value apart from its label so OCR reads it as a piece of its own.
const DRAW = String.raw`
import base64, io, sys
from PIL import Image, ImageDraw, ImageFont
f = ImageFont.load_default(size=28)
# RGBA: grey text on a transparent background, read over white and over black alike.
clear = sys.argv[1] == "RGBA"
im = Image.new(sys.argv[1], (560, 130), (0, 0, 0, 0) if clear else "white")
ink = (128, 128, 128, 255) if clear else "black"
d = ImageDraw.Draw(im)
d.text((16, 20), "token", fill=ink, font=f)
d.text((300, 20), "${VALUE}", fill=ink, font=f)
d.text((16, 76), "hello world", fill=ink, font=f)
b = io.BytesIO()
exif = Image.Exif()
if len(sys.argv) > 2:
    exif[0x0112] = 6
im.save(b, sys.argv[1] == "RGB" and "JPEG" or "PNG", **({"exif": exif.tobytes()} if len(sys.argv) > 2 else {}))
print(base64.b64encode(b.getvalue()).decode())
`;
const draw = (...args: string[]) => spawnSync(python, ['-I', '-B', '-c', DRAW, ...args], { encoding: 'utf8' }).stdout.trim();
// The colours of the picture's pixels inside a box (min and max of all channels), by the venv's Pillow.
const PIXELS = String.raw`
import base64, io, sys
from PIL import Image
src = Image.open(io.BytesIO(base64.b64decode(sys.stdin.read())))
im = src.convert("RGB")
box = tuple(int(v) for v in sys.argv[1:5])
lo, hi = 255, 0
for x in range(box[0], box[2]):
    for y in range(box[1], box[3]):
        for c in im.getpixel((x, y)):
            lo, hi = min(lo, c), max(hi, c)
print(src.format, lo, hi, ",".join(sorted(src.info)))
`;
// [format, darkest, lightest, the info keys Pillow found (metadata)]
const pixels = (png: string, box: number[]) => spawnSync(python, ['-I', '-B', '-c', PIXELS, ...box.map(String)], { input: png, encoding: 'utf8' }).stdout.replace(/\n$/, '').split(' ');

test('redact: the real inspector places a value, redact.py covers it, and a second reading no longer finds it', { skip: !venvComplete && 'inspector not set up' }, async (t) => {
  const offline = 'http://127.0.0.1:9';
  const inspector = new Inspector({ command: python, args: ['-I', '-B', join(INSPECTOR, 'inspector.py')], env: { ...plainEnv, HTTP_PROXY: offline, HTTPS_PROXY: offline, http_proxy: offline, https_proxy: offline } });
  t.after(() => inspector.close());
  const png = draw('L');
  const read = await inspector.inspect('image/png', png);
  if ('error' in read) return t.skip(`inspector not usable: ${read.error}`);
  assert.ok(read.text.includes(VALUE), 'read as drawn');
  assert.ok(read.spans && read.spans.length >= 3, 'every line piece placed');
  const rects = coverRects(read.text, read.spans!, [VALUE]);
  assert.equal(rects?.length, 1);
  const out = await redactImage(redactPy, 'image/png', png, rects!);
  if (!('data' in out)) return assert.fail(JSON.stringify(out));
  const again: Inspection = await inspector.inspect('image/png', out.data);
  assert.ok('text' in again && !again.text.replace(/\s/g, '').toLowerCase().includes(VALUE.slice(2)), 'covered');
  assert.ok('text' in again && /hello/.test(again.text) && /token/.test(again.text), 'the rest still reads');
  // Inside the box: black only. A PNG, whatever came in.
  const [x0, y0, x1, y1] = rects![0].map(Math.round);
  assert.deepEqual(pixels(out.data, [x0 + 1, y0 + 1, x1 - 1, y1 - 1]), ['PNG', '0', '0', '']);

  // Transparent: read over white and over black, each reading's pieces placed in the joined text.
  const clear = draw('RGBA');
  const both = await inspector.inspect('image/png', clear);
  if ('error' in both) return assert.fail(both.error);
  const [first, second] = both.text.split('\n').reduce<number[]>((at, l, i, all) => (l.includes(VALUE) ? [...at, all.slice(0, i).join('\n').length + (i ? 1 : 0) + l.indexOf(VALUE)] : at), []);
  assert.ok(first !== undefined && second !== undefined, 'read over both backgrounds');
  for (const at of [first, second]) assert.ok(both.spans!.some(([s, e]) => s <= at && at + VALUE.length <= e), `placed at ${at}`);
  const twice = coverRects(both.text, both.spans!, [VALUE]);
  assert.ok(twice && twice.length === 2, JSON.stringify(twice));
  const covered = await redactImage(redactPy, 'image/png', clear, twice);
  if (!('data' in covered)) return assert.fail(JSON.stringify(covered));
  const third = await inspector.inspect('image/png', covered.data);
  assert.ok('text' in third && !third.text.includes(VALUE.slice(2)) && /hello/.test(third.text), 'covered over both');

  // An EXIF turn: the boxes are not where a viewer shows them, so no spans at all.
  const turned = await inspector.inspect('image/jpeg', draw('RGB', 'turned'));
  assert.ok('text' in turned && !('spans' in turned), JSON.stringify('text' in turned && Object.keys(turned)));
});

// redact.py fits() on its own: a profile goes on the PNG only for the colour space it is written in.
const FITS = String.raw`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("r", sys.argv[1])
R = importlib.util.module_from_spec(spec)
spec.loader.exec_module(R)
head = lambda space: bytes(16) + space + bytes(108)
print(json.dumps([R.fits(head(b"RGB "), "RGB"), R.fits(head(b"RGB "), "RGBA"), R.fits(head(b"CMYK"), "RGB"), R.fits(head(b"GRAY"), "RGB"), R.fits(head(b"GRAY"), "L"), R.fits(head(b"RGB "), "L"), R.fits(b"short", "RGB"), R.fits(None, "RGB")]))
`;
test('redact.py: a colour profile is kept only when it fits the mode written (no CMYK profile on an RGB PNG)', { skip: spawnSync(unitPython, ['-c', '']).status !== 0 && 'no Python' }, () => {
  const r = spawnSync(unitPython, ['-I', '-B', '-c', FITS, join(INSPECTOR, 'redact.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [true, true, false, false, true, false, false, false]);
});

test('redact.py: a JPEG goes back a PNG; a picture with an EXIF turn, a bad request or a file it does not read are refused', { skip: !venvComplete && 'inspector not set up' }, async () => {
  const jpeg = draw('RGB');
  const out = await redactImage(redactPy, 'image/jpeg', jpeg, [[0, 0, 20, 20], [-5, -5, 9e9, 3]]);
  if (!('data' in out)) return assert.fail(JSON.stringify(out));
  assert.deepEqual(pixels(out.data, [0, 0, 20, 20]).slice(0, 3), ['PNG', '0', '0']);
  // The same bytes for the same input (the prompt cache sees the same image each turn).
  const twice = await redactImage(redactPy, 'image/jpeg', jpeg, [[0, 0, 20, 20], [-5, -5, 9e9, 3]]);
  assert.deepEqual(twice, out);
  assert.deepEqual(await redactImage(redactPy, 'image/jpeg', draw('RGB', 'turned'), [[0, 0, 5, 5]]), { error: 'turned' });
  assert.deepEqual(await redactImage(redactPy, 'image/png', 'bm90IGFuIGltYWdl', []), { error: 'unreadable' });
  assert.deepEqual(await redactImage(redactPy, 'image/png', '%%%', []), { error: 'bad-request' });
  assert.deepEqual(await redactImage(redactPy, 'image/tiff', jpeg, []), { error: 'bad-request' });
  assert.deepEqual(await redactImage(redactPy, 'image/png', draw('L'), [[0, 0, 1, Number.NaN]]), { error: 'bad-request' });
});
