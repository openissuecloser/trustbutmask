import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkConfig } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import type { Inspection, Span } from '../src/inspect.ts';
import { BlockedError, inspectKey, maskRequest, type InspectContext } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import { MAX_COVERED, placeValues, RedactCache, redactKey, type Rect, type Redaction } from '../src/redact.ts';
import { buildReport } from '../src/report.ts';
import { configFile } from '../src/settings.ts';
import { HitStats } from '../src/stats.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

// "redact" (inspectBinary): an image whose values the boxes cover goes as the covered PNG, a note after it.

const DATA = 'iVBORw0KGgo='; // not a real image: the painting is faked here (test/redact.test.ts paints real ones)
const COVERED = 'Q09WRVJFRA=='; // what the fake painter returns
const KEY = inspectKey('image/png', DATA);
const email = () => 'contact a.tester' + '@' + 'corp.example.com';
/** A reading whose one piece holds the whole text. */
const read = (text: string): Inspection & { text: string; spans: Span[] } => ({ text, spans: [[0, text.length, 10, 10, 200, 30]] });
const image = (extra: Record<string, unknown> = {}) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA }, ...extra });
const body = (blocks: unknown[] = [image(), { type: 'text', text: 'look' }]) => ({ messages: [{ role: 'user', content: blocks }] });
type Block = { type: string; text?: string; source?: { media_type: string; data: string }; cache_control?: unknown; content?: Block[] };
const blocksOf = (b: unknown) => (b as { messages: { content: Block[] }[] }).messages[0].content;

/** A masking context under "redact", the covered picture ready for the boxes placed now unless told otherwise. */
function redactCtx(reading: Inspection, covered?: (rects: Rect[]) => Redaction | undefined) {
  const detector = new Detector({});
  const vault = new Vault();
  const map = new Map<string, Redaction>();
  if ('text' in reading) {
    const rects = placeValues(reading, detector, vault);
    const r = rects && (covered ? covered(rects) : { data: COVERED });
    if (rects?.length && r) map.set(redactKey('image/png', DATA, rects), r);
  }
  const inspect: InspectContext = { mode: 'redact', fail: 'block', results: new Map([[KEY, reading]]), covered: map };
  return { vault, ledger: new Ledger(), detector, allowBinary: true, inspect };
}

test('config: inspectBinary takes "redact"', () => {
  assert.deepEqual(checkConfig({ inspectBinary: 'redact' }, ''), { inspectBinary: 'redact' });
});

test('maskRequest redact: the covered PNG goes in the image\'s place, a note naming the kinds after it', () => {
  const withBreakpoint = body([image({ cache_control: { type: 'ephemeral' } }), { type: 'text', text: 'look' }]);
  const c = redactCtx(read(email()));
  const r = maskRequest(withBreakpoint, c);
  const [img, note, rest] = blocksOf(r.body);
  assert.equal(img.type, 'image');
  assert.deepEqual(img.source, { type: 'base64', media_type: 'image/png', data: COVERED });
  assert.equal(img.cache_control, undefined, 'the breakpoint moves to the note');
  assert.equal(note.type, 'text');
  assert.match(note.text!, /covered parts of the image above with black boxes/);
  assert.match(note.text!, /\(EMAIL\)/);
  assert.ok(!note.text!.includes('@'), 'no value in the note');
  assert.deepEqual(note.cache_control, { type: 'ephemeral' });
  assert.equal(rest.text, 'look');
  assert.ok(!JSON.stringify(r.body).includes(DATA), 'the client\'s bytes do not go');
  const b = r.stats.binary[0];
  assert.equal(b.type, 'image/png');
  assert.equal(b.data, COVERED);
  assert.equal(b.key, Ledger.key(COVERED, 'bin'));
  assert.deepEqual(b.inspected?.covered, { data: COVERED, boxes: 1 });
  assert.equal(b.inspected?.withheld, undefined);
  // The same verdict, the same body (the prompt cache), and counted once.
  const again = maskRequest(withBreakpoint, { ...c, inspect: { ...c.inspect } });
  assert.deepEqual(again.body, r.body);
  assert.equal(again.stats.binary.length, 0);
});

test('maskRequest redact: in a tool result too; clean images and failures go as under strip', () => {
  const inResult = body([{ type: 'tool_result', tool_use_id: 'toolu_1', content: [image()] }]);
  const r = maskRequest(inResult, redactCtx(read(email())));
  const [img, note] = blocksOf(r.body)[0].content!;
  assert.equal(img.source?.data, COVERED);
  assert.equal(note.type, 'text');

  const clean = maskRequest(body(), redactCtx(read('just a chart')));
  assert.equal(blocksOf(clean.body)[0].source?.data, DATA);
  const failed = maskRequest(body(), redactCtx({ error: 'encrypted' }));
  assert.match(blocksOf(failed.body)[0].text!, /left out an image here/);
});

test('maskRequest redact: left out whole when the values cannot all be covered', () => {
  const out = (c: ReturnType<typeof redactCtx>, b = body()) => {
    const r = maskRequest(b, c);
    assert.match(blocksOf(r.body)[0].text!, /left out (?:an image|a PDF) here/);
    assert.ok(!JSON.stringify(r.body).includes(DATA) && !JSON.stringify(r.body).includes(COVERED));
    return r.stats.binary[0].inspected!;
  };
  // No place known: no spans (an EXIF turn), a value in a QR code.
  assert.equal(out(redactCtx({ text: email() })).uncovered, 'unplaced');
  const otp = 'otpauth://totp/Example:a?secret=' + 'JBSWY3DP' + 'EHPK3PXP';
  assert.equal(out(redactCtx({ ...read('Scan with your authenticator app'), qr: [otp] })).uncovered, 'unplaced');
  const pdf = { ...redactCtx(read(email())) };
  pdf.inspect = { ...pdf.inspect, results: new Map([[inspectKey('application/pdf', DATA), read(email())]]) };
  const doc = body([{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: DATA } }]);
  // A PDF goes by the PDFs' own mode (strip under redact when left out): left out, never a cover tried.
  const left = out(pdf, doc);
  assert.equal(left.uncovered, undefined);
  assert.equal(left.withheld, true);
  // Not painted for these boxes (still painting, or boxes placed before this request's values), failed, or too large.
  assert.equal(out(redactCtx(read(email()), () => undefined)).uncovered, 'pending');
  assert.equal(out(redactCtx(read(email()), () => ({ error: 'timeout' }))).uncovered, 'failed');
  assert.equal(out(redactCtx(read(email()), () => ({ data: 'A'.repeat(MAX_COVERED + 4) }))).uncovered, 'too-large');
  // Exactly at the limit goes.
  const edge = 'A'.repeat(MAX_COVERED);
  assert.equal(maskRequest(body(), redactCtx(read(email()), () => ({ data: edge }))).stats.binary[0].inspected?.covered?.data.length, MAX_COVERED);
});

/** app.js whatIn: the refused file types read back from a block reason's ending. */
const whatIn = (() => {
  const src = /\nconst WHAT_IN = [^\n]*\nconst whatIn = [\s\S]*?\n};\n/.exec(readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8'));
  assert.ok(src, 'app.js whatIn not found');
  return new Function(`${src[0]}; return whatIn;`)() as (rest: string) => string | undefined;
})();
/** A refusal's reason past the part the dashboard's REASONS table matches on. */
const restOf = (message: string) => message.replace(/^request contains an image\/PDF (?:whose text holds values to mask|that could not be inspected)/, '');

test('maskRequest: images and PDFs each go by their own mode (inspectBinary, inspectPdf)', () => {
  const PDF = 'JVBERi0xLjQ='; // not a real PDF: the reading is faked
  const doc = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF } };
  const both = body([image(), doc, { type: 'text', text: 'look' }]);
  const ctx = (mode: InspectContext['mode'], pdf?: InspectContext['pdf'], pdfText = email()) => {
    const c = redactCtx(read(email()));
    c.inspect = { ...c.inspect, mode, ...(pdf && { pdf }), results: new Map([[KEY, read(email())], [inspectKey('application/pdf', PDF), read(pdfText)]]) };
    return c;
  };
  const refusalOf = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      if (e instanceof BlockedError) return e;
      throw e;
    }
    return assert.fail('not refused');
  };
  const refusal = (c: ReturnType<typeof ctx>) => refusalOf(() => maskRequest(both, c));
  // Images covered, PDFs left out: the cover goes, the PDF's note in its place.
  const covered = maskRequest(both, ctx('redact', 'strip'));
  const [img, , note] = blocksOf(covered.body);
  assert.equal(img.source?.data, COVERED);
  assert.match(note.text!, /left out a PDF here/);
  // Images left out, PDFs refused: the request is refused for the PDF alone, counted as the one refused.
  const forPdf = refusal(ctx('strip', 'block'));
  assert.deepEqual(forPdf.files?.map((f) => f.type), ['application/pdf']);
  // The texts name the file and the row that lets it be left out instead (no retaking a PDF).
  assert.match(forPdf.message, /\(EMAIL\) in a PDF\.$/);
  assert.equal(whatIn(restOf(forPdf.message)), 'pdf', 'the dashboard reads the same ending back');
  assert.match(forPdf.userMessage!, /^PDF 속 글자에서/);
  assert.match(forPdf.userMessage!, /설정 탭의 값이 보이는 PDF에서 "빼고 보냄"을 고르세요/);
  assert.doesNotMatch(forPdf.userMessage!, /다시 찍어/);
  // A clean PDF under block lets the image be left out.
  const clean = maskRequest(both, ctx('strip', 'block', 'just a chart'));
  assert.match(blocksOf(clean.body)[0].text!, /left out an image here/);
  assert.equal(blocksOf(clean.body)[1].source?.data, PDF);
  // Images refused, PDFs left out: refused for the image alone.
  const forImage = refusal(ctx('block', 'strip'));
  assert.deepEqual(forImage.files?.map((f) => f.type), ['image/png']);
  assert.match(forImage.message, /\(EMAIL\) in an image\.$/);
  assert.equal(whatIn(restOf(forImage.message)), 'image');
  assert.match(forImage.userMessage!, /다시 찍어 보내거나, 대시보드\(.+\) 설정 탭의 값이 보이는 이미지에서 "빼고 보냄"/);
  // Both refused: both named.
  const forBoth = refusal(ctx('block', 'block'));
  assert.match(forBoth.message, /in an image and a PDF\.$/);
  assert.equal(whatIn(restOf(forBoth.message)), 'both');
  // Not read under block: the row to leave it out first, sending unchecked last.
  const unread = ctx('strip', 'block');
  unread.inspect = { ...unread.inspect, results: new Map<string, Inspection>([[KEY, read(email())], [inspectKey('application/pdf', PDF), { error: 'encrypted' }]]) };
  const failed = refusal(unread);
  assert.match(failed.message, /could not be inspected \(.+\) in a PDF, and "inspectFail" is "block"\.$/);
  assert.equal(whatIn(restOf(failed.message)), 'pdf');
  assert.match(failed.userMessage!, /^PDF 속 글자를 검사하지 못해.*값이 보이는 PDF에서 "빼고 보냄"을 고르세요\(검사 없이 보내려면 설정 파일의 "inspectFail"을 "send"로 바꾸세요\)/);
  // PDFs left out of the context: as images, but never covered (block under block, strip otherwise).
  assert.throws(() => maskRequest(body([doc]), ctx('block')), BlockedError);
  assert.match(blocksOf(maskRequest(body([doc]), ctx('redact')).body)[0].text!, /left out a PDF here/);
  // The same bytes as an image and a PDF: refused if either is refused.
  const twice = body([image(), { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: DATA } }]);
  const c2 = ctx('strip', 'block');
  c2.inspect = { ...c2.inspect, results: new Map([[KEY, read(email())], [inspectKey('application/pdf', DATA), read(email())]]) };
  assert.match(refusalOf(() => maskRequest(twice, c2)).message, /in a PDF\.$/, 'named as the type it was refused as');
  // A type the API does not take goes by images, as every file did before PDFs had their own mode.
  const odd = body([{ type: 'image', source: { type: 'base64', media_type: 'image/bmp', data: DATA } }]);
  const c3 = ctx('block', 'strip');
  c3.inspect = { ...c3.inspect, results: new Map([[inspectKey('other', DATA), read(email())]]) };
  assert.throws(() => maskRequest(odd, c3), BlockedError);
  const c4 = ctx('strip', 'block');
  c4.inspect = { ...c4.inspect, results: new Map([[inspectKey('other', DATA), read(email())]]) };
  assert.equal(maskRequest(odd, c4).stats.binary[0].inspected?.withheld, true);
});

test('dashboard: the refused files are read back from the block reason, none from an older one (app.js whatIn)', () => {
  assert.equal(whatIn(' (EMAIL) in a PDF.'), 'pdf');
  assert.equal(whatIn(' (EMAIL, SECRET) in an image.'), 'image');
  assert.equal(whatIn(' (EMAIL) in an image and a PDF.'), 'both');
  assert.equal(whatIn(' (it is encrypted) in a PDF, and "inspectFail" is "block".'), 'pdf');
  assert.equal(whatIn(' (EMAIL).'), undefined);
});

test('maskRequest redact: a value this request\'s text teaches changes the boxes, so the image is left out this time', () => {
  // A key typed beside its own screenshot: the image text alone holds no context, the message does.
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const reading = read(key);
  const c = redactCtx(reading); // painted for the boxes placed before the message was read: none
  assert.equal(c.inspect.covered!.size, 0);
  const withNote = body([image(), { type: 'text', text: `my password: ${key}` }]);
  const r = maskRequest(withNote, c);
  assert.match(blocksOf(r.body)[0].text!, /left out an image here/);
  assert.equal(r.stats.binary[0].inspected?.uncovered, 'pending');
  // The next turn paints with the key known: covered then.
  const rects = placeValues(reading, c.detector, c.vault)!;
  const next = maskRequest(withNote, { ...c, inspect: { ...c.inspect, covered: new Map([[redactKey('image/png', DATA, rects), { data: COVERED }]]) } });
  assert.equal(blocksOf(next.body)[0].source?.data, COVERED);
});

test('maskRequest redact: a covered image where no note can follow blocks the request, leaving nothing marked as sent', () => {
  const odd = body([{ type: 'image', picture: { type: 'base64', media_type: 'image/png', data: DATA } }, { type: 'text', text: 'look at this' }]);
  const c = redactCtx(read(email()));
  assert.throws(() => maskRequest(odd, c), (e: unknown) => e instanceof BlockedError && /cannot be replaced/.test(e.message));
  assert.equal(c.ledger.get(Ledger.key('look at this')), undefined, 'no string recorded as sent');
  assert.equal(c.ledger.wasSent(Ledger.key(COVERED, 'bin')), false);
});

test('maskRequest redact: an image covered once and left out later is told as gone before', () => {
  // Two pieces: the email, and a key the image text alone does not show as one.
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const text = `${email()} ${key}`;
  const reading: Inspection = { text, spans: [[0, email().length, 10, 10, 200, 30], [email().length + 1, text.length, 210, 10, 400, 30]] };
  const c = redactCtx(reading);
  const first = maskRequest(body(), c);
  assert.equal(blocksOf(first.body)[0].source?.data, COVERED);
  // The next turn teaches the key: the boxes change, the image is left out, and the model is told it went once.
  const next = maskRequest(body([image(), { type: 'text', text: `my password: ${key}` }]), { ...c, inspect: { ...c.inspect } });
  const b = next.stats.binary.find((x) => x.inspected?.withheld)!;
  assert.equal(b.inspected?.uncovered, 'pending');
  assert.equal(b.sentBefore, true);
  assert.match(blocksOf(next.body)[0].text!, /already went out once/);
  // The client's file is not marked as sent: sent later as it is, it is counted then.
  assert.equal(c.ledger.wasSent(Ledger.key(DATA, 'bin')), false);
  // Told as gone once, it stays so when it cannot be read the next time.
  const unread = maskRequest(body(), { ...c, inspect: { ...c.inspect, results: new Map([[KEY, { error: 'timeout' } as Inspection]]) } });
  assert.equal(unread.stats.binary[0].sentBefore, true);
  assert.doesNotMatch(blocksOf(unread.body)[0].text!, /covered by black boxes/);
  // The key forgotten, what shows now sits in the box covered then: covered again.
  const forgot = maskRequest(body(), { ...c, vault: new Vault(), inspect: { ...c.inspect } });
  assert.equal(blocksOf(forgot.body)[0].source?.data, COVERED);
  assert.equal(forgot.stats.binary.some((x) => x.sentBefore || x.inspected?.uncovered), false);
});

test('maskRequest redact: an image showing more values than the hits keep is covered again, and told as gone only for one it hid not', () => {
  // 60 emails (past the 50 hits a file keeps), then a key the image text alone does not show as one.
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const parts = [...Array.from({ length: 60 }, (_, i) => `user${i}.tester` + '@' + 'corp.example.com'), key];
  const spans: Span[] = [];
  let at = 0;
  parts.forEach((p, i) => { spans.push([at, at + p.length, 10, 10 + i * 20, 300, 28 + i * 20]); at += p.length + 1; });
  const c = redactCtx({ text: parts.join('\n'), spans });
  for (let turn = 0; turn < 2; turn++) {
    const r = maskRequest(body(), { ...c, inspect: { ...c.inspect } });
    assert.equal(blocksOf(r.body)[0].source?.data, COVERED, `turn ${turn + 1}`);
    assert.equal(r.stats.binary.some((x) => x.sentBefore), false);
  }
  // The key, past the hits kept, is learned: the image is left out and told as gone once.
  const next = maskRequest(body([image(), { type: 'text', text: `my password: ${key}` }]), { ...c, inspect: { ...c.inspect } });
  const b = next.stats.binary.find((x) => x.inspected?.withheld)!;
  assert.equal(b.inspected?.uncovered, 'pending');
  assert.equal(b.sentBefore, true);
});

test('maskRequest redact: a value learned later that sat in a box covered then did not go: covered again', () => {
  // One piece holds the email and a key the image text alone does not show as one: the box covers both.
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const c = redactCtx(read(`login ${email()} ${key}`));
  assert.equal(blocksOf(maskRequest(body(), c).body)[0].source?.data, COVERED);
  // The key is learned: the boxes are the same, so the same picture goes and nothing is told as gone.
  for (let turn = 0; turn < 2; turn++) {
    const r = maskRequest(body([image(), { type: 'text', text: `my password: ${key}` }]), { ...c, inspect: { ...c.inspect } });
    assert.equal(blocksOf(r.body)[0].source?.data, COVERED, `turn ${turn + 2}`);
    assert.equal(r.stats.binary.some((x) => x.sentBefore || x.inspected?.uncovered), false);
  }
});

test('maskRequest redact: a box covered once and later sent bare (its value forgotten) went: told as gone once the value is masked again', () => {
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const text = `${email()} ${key}`;
  const reading: Inspection = { text, spans: [[0, email().length, 10, 10, 200, 30], [email().length + 1, text.length, 210, 10, 400, 30]] };
  const c = redactCtx(reading);
  const teach = { type: 'text', text: `my password: ${key}` };
  // Both boxes, and the email's alone, have their pictures ready.
  const learned = new Vault();
  maskRequest(body([teach]), { ...c, vault: learned, inspect: undefined });
  const covered = new Map(c.inspect.covered);
  covered.set(redactKey('image/png', DATA, placeValues(reading, c.detector, learned)!), { data: COVERED });
  const turn = (vault: Vault, blocks = [image(), teach]) => maskRequest(body(blocks), { ...c, vault, inspect: { ...c.inspect, covered } });
  assert.equal(blocksOf(turn(learned).body)[0].source?.data, COVERED, 'both covered');
  // The key forgotten: only the email's box is covered, the key goes bare.
  const forgot = turn(new Vault(), [image()]);
  assert.equal(blocksOf(forgot.body)[0].source?.data, COVERED);
  // Learned again: the key went once, so the image is left out and told as gone.
  const again = turn(learned);
  const b = again.stats.binary.find((x) => x.inspected?.withheld)!;
  assert.equal(b.inspected?.uncovered, 'gone');
  assert.equal(b.sentBefore, true);
});

test('maskRequest redact: an image covered once and left out later for a failure is not told as gone', () => {
  const c = redactCtx(read(email()));
  maskRequest(body(), c);
  for (const why of [{ error: 'timeout' }, undefined] as const) {
    const rects = placeValues(read(email()), c.detector, c.vault)!;
    const covered = new Map<string, Redaction>(why ? [[redactKey('image/png', DATA, rects), why]] : []);
    const later = maskRequest(body(), { ...c, inspect: { ...c.inspect, covered } });
    const b = later.stats.binary[0];
    assert.equal(b.inspected?.withheld, true);
    assert.equal(b.sentBefore, undefined, 'the email went covered: not gone');
    assert.match(blocksOf(later.body)[0].text!, /sent it to you with those values covered by black boxes/);
  }
  // Not read this time (the inspector failed): nothing found now went.
  const later = maskRequest(body(), { ...c, inspect: { ...c.inspect, results: new Map([[KEY, { error: 'timeout' } as Inspection]]) } });
  const b = later.stats.binary[0];
  assert.equal(b.inspected?.withheld, true);
  assert.equal(b.sentBefore, undefined);
  assert.match(blocksOf(later.body)[0].text!, /could not be checked .*sent it to you with the values it showed covered by black boxes/);
});

test('maskRequest redact: an image that went as it was is left out, not covered, once a value in it is known', () => {
  const c = redactCtx(read('just a chart'));
  const first = maskRequest(body(), c);
  assert.equal(blocksOf(first.body)[0].source?.data, DATA, 'nothing found: sent as it was');
  // The value is learned elsewhere (another session, a word added): painted for the boxes, yet left out.
  const secret = 'Tq9' + '!zLm4#Vb2xRw8';
  c.vault.add(secret, 'SECRET', { basis: 'keyword' });
  const reading = read(`chart ${secret}`);
  const rects = placeValues(reading, c.detector, c.vault)!;
  const later = maskRequest(body(), { ...c, inspect: { ...c.inspect, results: new Map([[KEY, reading]]), covered: new Map([[redactKey('image/png', DATA, rects), { data: COVERED }]]) } });
  const b = later.stats.binary[0];
  assert.equal(b.inspected?.uncovered, 'gone');
  assert.equal(b.sentBefore, true);
  assert.match(blocksOf(later.body)[0].text!, /already went out once/);
  assert.ok(!JSON.stringify(later.body).includes(COVERED));
});

test('maskRequest redact: one image covered again with new boxes is counted once', () => {
  const key = 'Tq9' + '!zLm4#Vb2xRw8';
  const text = `${email()} ${key}`;
  const reading: Inspection = { text, spans: [[0, email().length, 10, 10, 200, 30], [email().length + 1, text.length, 210, 10, 400, 30]] };
  const vault = new Vault();
  vault.add(key, 'SECRET', { basis: 'keyword' });
  const detector = new Detector({});
  const both = placeValues(reading, detector, vault)!;
  const c = { ...redactCtx(reading), vault };
  c.inspect = { ...c.inspect, covered: new Map([[redactKey('image/png', DATA, both), { data: COVERED }]]) };
  assert.equal(maskRequest(body(), c).stats.binary.length, 1);
  // The key forgotten (a new vault): fewer boxes, a new picture, not a new file, and nothing told as gone.
  const fresh = new Vault();
  const one = placeValues(reading, detector, fresh)!;
  assert.notDeepEqual(one, both);
  const next = maskRequest(body(), { ...c, vault: fresh, inspect: { ...c.inspect, covered: new Map([[redactKey('image/png', DATA, one), { data: 'T1RIRVI=' }]]) } });
  assert.equal(blocksOf(next.body)[0].source?.data, 'T1RIRVI=');
  assert.equal(next.stats.binary.length, 0);
});

test('RedactCache: kept by key, failures that may pass not kept, the oldest dropped past its size', async () => {
  const cache = new RedactCache(10);
  let paints = 0;
  const paint = (r: Redaction) => () => (paints++, Promise.resolve(r));
  assert.deepEqual(await cache.get('a', paint({ data: 'xxxx' })), { data: 'xxxx' });
  assert.deepEqual(await cache.get('a', paint({ data: 'other' })), { data: 'xxxx' });
  assert.equal(paints, 1);
  await cache.get('t', paint({ error: 'timeout' }));
  await cache.get('t', paint({ error: 'timeout' }));
  assert.equal(paints, 3, 'a timeout is tried again');
  await cache.get('u', paint({ error: 'unreadable' }));
  await cache.get('u', paint({ error: 'unreadable' }));
  assert.equal(paints, 4, 'an unreadable file is not');
  await cache.get('b', paint({ data: 'yyyyyyyy' })); // 4 + 8 > 10: "a" goes
  await new Promise((r) => setImmediate(r));
  await cache.get('a', paint({ data: 'xxxx' }));
  assert.equal(paints, 6);
  // A timeout is tried again once, then kept: an image that never finishes stops holding requests up.
  await cache.get('s', paint({ error: 'timeout' }));
  await cache.get('s', paint({ error: 'timeout' }));
  await cache.get('s', paint({ error: 'timeout' }));
  assert.equal(paints, 8);
  // A picture over the API's limit is kept as that, not as the picture, and not painted again.
  const big = new RedactCache();
  assert.deepEqual(await big.get('x', paint({ data: 'A'.repeat(MAX_COVERED + 1) })), { error: 'over-limit' });
  assert.deepEqual(await big.get('x', paint({ data: 'A'.repeat(MAX_COVERED + 1) })), { error: 'over-limit' });
  assert.equal(paints, 9);
});

test('maskRequest redact: a picture over the limit, or one the painter refused as too large, leaves the image out as too large', () => {
  for (const error of ['over-limit', 'too-large'] as const) {
    const r = maskRequest(body(), redactCtx(read(email()), () => ({ error })));
    assert.equal(r.stats.binary[0].inspected?.uncovered, 'too-large', error);
  }
  const r = maskRequest(body(), redactCtx(read(email()), () => ({ error: 'unreadable' })));
  assert.equal(r.stats.binary[0].inspected?.uncovered, 'failed');
});

test('proxy redact: paints once, sends the covered PNG, logs and counts it as covered', async () => {
  const sent: string[] = [];
  const lines: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const painted: { type: string; rects: readonly Rect[] }[] = [];
  const redact = async (type: string, _data: string, rects: readonly Rect[]): Promise<Redaction> => (painted.push({ type, rects }), { data: COVERED });
  const stats = new HitStats(join(tempDir('trustbutmask-'), 'stats.json'));
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: (l) => lines.push(l), allowBinary: true, inspectBinary: 'redact', inspector, redact, stats });
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) });
  assert.equal((await proxy.handle(post())).status, 200);
  assert.equal((await proxy.handle(post())).status, 200);
  assert.equal(painted.length, 1, 'painted once, kept for the next turn');
  assert.equal(painted[0].type, 'image/png');
  assert.equal(sent.length, 2);
  assert.equal(sent[0], sent[1], 'the same bytes every turn');
  assert.ok(!sent[0].includes(DATA));
  assert.ok(sent[0].includes(COVERED));
  assert.match(sent[0], /black boxes/);
  assert.ok(lines.some((l) => l.includes('(text:EMAIL+1)(covered:1)')), lines.join('\n'));
  const files = buildReport(stats.data, new Vault(), { top: 10, withValues: false }).files;
  assert.deepEqual(files.map((f) => [f.outcome, f.count]), [['covered', 1]]);
  assert.deepEqual(files[0].kinds, [{ kind: 'EMAIL', count: 1 }]);
});

test('proxy redact: a file left out unread, then read and covered, turns its record held until read again into a covered one', async () => {
  const token = 'a'.repeat(64);
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  let reading: Inspection = { error: 'timeout' };
  const inspector = { inspect: async (): Promise<Inspection> => reading };
  const redact = async (): Promise<Redaction> => ({ data: COVERED });
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'redact', inspector, redact, dashboardToken: token });
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) });
  const held = async () => (await (await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }))).json()).proxy.heldFiles as { pending?: true; outcome: string }[];
  await proxy.handle(post());
  const first = await held();
  assert.equal(first[0]?.pending, true, JSON.stringify(first));
  reading = read(email());
  await proxy.handle(post());
  const covered = await held();
  assert.deepEqual(covered.map((f) => [f.outcome, f.pending]), [['covered', undefined]]);
  // Unread once more: what was made of it stays (covered, not pending again), and covered again it is one record.
  reading = { error: 'timeout' };
  await proxy.handle(post());
  assert.deepEqual((await held()).map((f) => [f.outcome, f.pending]), [['covered', undefined]]);
  reading = read(email());
  await proxy.handle(post());
  assert.deepEqual((await held()).map((f) => [f.outcome, f.pending]), [['covered', undefined]]);
});

test('proxy redact: a covered image is listed for the dashboard with the values covered, its boxes, and the picture that went', async () => {
  const token = 'a'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
  const fetch = (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch;
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const redact = async (): Promise<Redaction> => ({ data: COVERED });
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'redact', inspector, redact, dashboardToken: token });
  const post = () => proxy.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-claude-code-session-id': '11111111-1111-4111-8111-111111111111' }, body: JSON.stringify(body()) }));
  const snap = async (values = false) => (await (await proxy.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api${values ? '?values=1' : ''}`, { headers: page }))).json()).proxy;
  await post();
  await post();
  let p = await snap();
  assert.equal(p.heldFiles.length, 1);
  const f = p.heldFiles[0];
  assert.deepEqual([f.outcome, f.boxes, f.times, f.found, f.hits.map((h: { kind: string }) => h.kind), f.sessions], ['covered', 1, 2, { EMAIL: 1 }, ['EMAIL'], ['11111111-1111-4111-8111-111111111111']]);
  assert.equal(f.hits[0].value, undefined, 'no value with values hidden');
  assert.equal(f.coverBytes, Buffer.from(COVERED, 'base64').length);
  assert.deepEqual([p.keptFiles, p.keptCovers], [[f.id], [f.id]]);
  assert.equal((await snap(true)).heldFiles[0].hits[0].value, email().split(' ').pop());
  // The picture that went, as a PNG; the image as it came, as its own type.
  const cover = await proxy.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api/file?id=${f.id}&cover=1`, { headers: page }));
  assert.equal(cover.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), Buffer.from(COVERED, 'base64'));
  const orig = await proxy.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api/file?id=${f.id}`, { headers: page }));
  assert.equal(orig.status, 200);
  assert.notDeepEqual(Buffer.from(await orig.arrayBuffer()), Buffer.from(COVERED, 'base64'));
  // Not a secret sent whole: nothing on the exposed warning.
  p = await snap();
  assert.deepEqual(p.fileSecrets ?? [], []);
});

test('proxy redact: without a painter, or with inspection under another mode, nothing is painted', async () => {
  const sent: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  let painted = 0;
  const redact = async (): Promise<Redaction> => (painted++, { data: COVERED });
  const post = () => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) });
  await createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'redact', inspector }).handle(post());
  await createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector, redact }).handle(post());
  assert.equal(painted, 0);
  for (const s of sent) {
    assert.ok(!s.includes(DATA) && !s.includes(COVERED));
    assert.match(s, /left out an image here/);
  }
});

test('maskRequest: an image covered under "redact" and left out under "strip" after a switch is told as covered before, not as gone', () => {
  const c = redactCtx(read(email()));
  assert.equal(blocksOf(maskRequest(body(), c).body)[0].source?.data, COVERED);
  // The same ledger, the mode switched (proxy.ts modeOf): only the covered picture went.
  const strip = maskRequest(body(), { ...c, inspect: { ...c.inspect, mode: 'strip' } });
  const b = strip.stats.binary[0];
  assert.equal(b.inspected?.withheld, true);
  assert.equal(b.sentBefore, undefined);
  const note = blocksOf(strip.body)[0].text!;
  assert.match(note, /covered by black boxes/);
  assert.doesNotMatch(note, /already went out once/);
});

test('proxy redact: the dashboard switches images between strip, redact and block, and PDFs between strip and block, while running; off takes a restart', async () => {
  const path = join(tempDir('trustbutmask-'), 'config.json');
  writeFileSync(path, JSON.stringify({ allowBinary: true }));
  const token = 'c'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
  const sent: string[] = [];
  const fetch = (async (_u: string, init: RequestInit) => (sent.push(String(init.body)), Response.json({ content: [] }))) as typeof globalThis.fetch;
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const redact = async (): Promise<Redaction> => ({ data: COVERED });
  const make = (mode: 'strip' | 'block' | 'off', painter = true) =>
    createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allowBinary: true, inspectBinary: mode, inspector, ...(painter && { redact }), dashboardToken: token, configFile: configFile(path) });
  const api = (proxy: ReturnType<typeof make>) => {
    const view = async () => (await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers: page }))).json();
    const save = async (change: object) => {
      const v = await view();
      return proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, ...change } }) }));
    };
    const post = (b = body()) => proxy.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }));
    return { view, save, post };
  };
  const file = () => JSON.parse(readFileSync(path, 'utf8'));
  const t = api(make('strip'));
  assert.deepEqual([(await t.view()).redactable, (await t.view()).inspecting, (await t.view()).unreadBlocks], [true, 'strip', true]);
  await t.post();
  assert.match(sent.at(-1)!, /left out an image here/);

  assert.equal((await t.save({ inspectBinary: 'redact' })).status, 200);
  assert.equal(file().inspectBinary, 'redact');
  assert.equal((await t.view()).inspecting, 'redact');
  await t.post();
  assert.ok(sent.at(-1)!.includes(COVERED), 'covered from the next request, without a restart');

  // Back: left out again, told as covered before (only the covered picture went), and the defaults leave the file.
  assert.equal((await t.save({ inspectBinary: 'strip' })).status, 200);
  assert.deepEqual(file(), {});
  await t.post();
  assert.match(sent.at(-1)!, /left out an image here/);
  assert.doesNotMatch(sent.at(-1)!, /already went out once/);

  // Block: the request with such an image is refused from the next request, then back.
  assert.equal((await t.save({ inspectBinary: 'block' })).status, 200);
  // PDFs stay as they were: written out, a file without it would have them follow images.
  assert.deepEqual(file(), { inspectBinary: 'block', inspectPdf: 'strip' });
  assert.equal((await t.post()).status, 400);
  assert.equal((await t.save({ inspectBinary: 'strip', inspectPdf: 'strip' })).status, 200);
  // Once written it stays, even as what images give it: a later hand edit of inspectBinary must not move it.
  assert.deepEqual(file(), { inspectPdf: 'strip' });

  // PDFs on their own: refused under block while images are still left out.
  const pdf = body([{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: DATA } }]);
  assert.equal((await t.post(pdf)).status, 200);
  assert.match(sent.at(-1)!, /left out a PDF here/);
  assert.equal((await t.save({ inspectPdf: 'block' })).status, 200);
  assert.deepEqual(file(), { inspectPdf: 'block' });
  assert.equal((await t.post(pdf)).status, 400);
  assert.equal((await t.post()).status, 200);
  assert.match(sent.at(-1)!, /left out an image here/);
  assert.equal((await t.save({ inspectPdf: 'strip' })).status, 200);

  // Off is read at startup: refused, nothing written.
  const off = await t.save({ inspectBinary: 'off' });
  assert.equal(off.status, 400);
  assert.match(await off.text(), /다시 시작/);
  assert.deepEqual(file(), { inspectPdf: 'strip' });

  // Started under "block": strip and redact can be chosen as well.
  const b = api(make('block'));
  assert.deepEqual([(await b.view()).redactable, (await b.view()).inspecting], [true, 'block']);
  // Without a painter: redact is refused, the others still switch.
  const n = api(make('strip', false));
  assert.equal((await n.view()).redactable, false);
  assert.equal((await n.save({ inspectBinary: 'redact' })).status, 400);
  assert.equal((await n.save({ inspectBinary: 'block' })).status, 200);
  assert.equal((await n.save({ inspectBinary: 'strip' })).status, 200);
  // Started with the check off: nothing switches.
  const o = api(make('off'));
  assert.equal((await o.view()).inspecting, false);
  for (const mode of ['redact', 'block']) assert.equal((await o.save({ inspectBinary: mode })).status, 400, mode);
  // The file's own strip rides along, not run.
  assert.equal((await o.save({ inspectBinary: 'strip' })).status, 200);
  assert.equal((await o.view()).inspecting, false);
});

test('proxy redact: a hand edit to redact waits as a pending change that masks less; one to block or a PDF mode waits as one that does not; off is left to a restart', async () => {
  const path = join(tempDir('trustbutmask-'), 'config.json');
  writeFileSync(path, JSON.stringify({}));
  const token = 'd'.repeat(64);
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const proxy = createProxy({ upstream: 'https://api.anthropic.com', fetch: (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch, log: () => {}, allowBinary: true, inspectBinary: 'strip', inspector, redact: async () => ({ data: COVERED }), dashboardToken: token, configFile: configFile(path) });
  const pending = async () => (await (await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }))).json()).pendingFile;
  assert.equal(await pending(), null);
  writeFileSync(path, JSON.stringify({ inspectBinary: 'redact' }));
  assert.deepEqual(await pending(), { changed: ['inspectBinary'], weaker: true });
  writeFileSync(path, JSON.stringify({ inspectBinary: 'block', inspectPdf: 'strip' }));
  assert.deepEqual(await pending(), { changed: ['inspectBinary'], weaker: false });
  // Block left to follow by PDFs: both change.
  writeFileSync(path, JSON.stringify({ inspectBinary: 'block' }));
  assert.deepEqual(await pending(), { changed: ['inspectBinary', 'inspectPdf'], weaker: false });
  writeFileSync(path, JSON.stringify({ inspectPdf: 'block' }));
  assert.deepEqual(await pending(), { changed: ['inspectPdf'], weaker: false });
  writeFileSync(path, JSON.stringify({ inspectBinary: 'off' }));
  assert.equal(await pending(), null);
});

test('proxy redact: a save without inspectBinary (a page loaded before it could choose one) keeps the file\'s', async () => {
  const path = join(tempDir('trustbutmask-'), 'config.json');
  writeFileSync(path, JSON.stringify({ inspectBinary: 'redact' }));
  const token = 'e'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const proxy = createProxy({ upstream: 'https://api.example.test', fetch: (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch, log: () => {}, allowBinary: true, inspectBinary: 'redact', inspector, redact: async () => ({ data: COVERED }), dashboardToken: token, configFile: configFile(path) });
  const v = await (await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers: page }))).json();
  const { inspectBinary: _left, ...old } = v.settings;
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...old, dictionary: ['Falcon'] } }) }));
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { dictionary: ['Falcon'], inspectBinary: 'redact' });
});

test('proxy redact: an off in the file waits for a restart through saves: kept in the file, not run, not logged, not pending', async () => {
  const path = join(tempDir('trustbutmask-'), 'config.json');
  writeFileSync(path, JSON.stringify({}));
  const token = 'f'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
  const lines: string[] = [];
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const proxy = createProxy({ upstream: 'https://api.anthropic.com', fetch: (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch, log: (l) => lines.push(l), allowBinary: true, inspectBinary: 'strip', inspector, redact: async () => ({ data: COVERED }), dashboardToken: token, configFile: configFile(path) });
  const get = async (p: string) => (await proxy.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/${p}`, { headers: page }))).json();
  writeFileSync(path, JSON.stringify({ inspectBinary: 'off' }));
  let v = await get('api/config');
  assert.equal(v.applied, true, 'nothing a save would apply');
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, dictionary: ['Falcon'] } }) }));
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { inspectBinary: 'off', dictionary: ['Falcon'] });
  v = await get('api/config');
  assert.deepEqual([v.running.inspectBinary, v.inspecting], ['strip', 'strip']);
  assert.ok(!lines.some((l) => l.includes('inspectBinary')), lines.join('\n'));
  assert.equal((await get('api')).pendingFile, null);
});

test('proxy: started with the check off, a PDF mode in the file waits for the restart: not pending, kept as written by a save', async () => {
  const path = join(tempDir('trustbutmask-'), 'config.json');
  writeFileSync(path, JSON.stringify({ inspectBinary: 'off' }));
  const token = 'h'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
  const proxy = createProxy({ upstream: 'https://api.anthropic.com', fetch: (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch, log: () => {}, allowBinary: false, inspectBinary: 'off', dashboardToken: token, configFile: configFile(path) });
  const get = async (p: string) => (await proxy.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/${p}`, { headers: page }))).json();
  writeFileSync(path, JSON.stringify({ inspectBinary: 'strip', inspectPdf: 'block' }));
  assert.equal((await get('api')).pendingFile, null);
  const v = await get('api/config');
  assert.equal(v.inspecting, false);
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, dictionary: ['Falcon'] } }) }));
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { inspectPdf: 'block', dictionary: ['Falcon'] }); // strip is the default, left out
});

test('proxy: an off in the file leaves the PDFs as they run: not pending, not changed by a save, not written unless the save changed it', async () => {
  const path = join(tempDir('trustbutmask-'), 'config.json');
  writeFileSync(path, JSON.stringify({ inspectBinary: 'block' }));
  const token = 'g'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
  const inspector = { inspect: async (): Promise<Inspection> => read(email()) };
  const proxy = createProxy({ upstream: 'https://api.anthropic.com', fetch: (async () => Response.json({ content: [] })) as unknown as typeof globalThis.fetch, log: () => {}, allowBinary: true, inspectBinary: 'block', inspector, redact: async () => ({ data: COVERED }), dashboardToken: token, configFile: configFile(path) });
  const get = async (p: string) => (await proxy.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/${p}`, { headers: page }))).json();
  writeFileSync(path, JSON.stringify({ inspectBinary: 'off' }));
  assert.equal((await get('api')).pendingFile, null);
  let v = await get('api/config');
  assert.equal(v.settings.inspectPdf, 'block');
  const res = await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, dictionary: ['Falcon'] } }) }));
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { inspectBinary: 'off', dictionary: ['Falcon'] });
  v = await get('api/config');
  assert.deepEqual([v.running.inspectBinary, v.running.inspectPdf], ['block', 'block']);
  // One the save changes is written, even as what off would give: put back to block, the file keeps it.
  const strip = await proxy.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, inspectPdf: 'strip' } }) }));
  assert.equal(strip.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { inspectBinary: 'off', dictionary: ['Falcon'], inspectPdf: 'strip' });
  assert.equal((await get('api/config')).running.inspectPdf, 'strip');
});
