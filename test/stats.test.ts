import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { HitStats } from '../src/stats.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

// Labels built from escapes: a literal label in this file would itself get masked/restored
// by a proxy the editor's own traffic passes through.
const L = (kind: string, n: number) => `\u27e6${kind}_${n}\u27e7`;

const req = (...texts: string[]) => ({
  model: 'claude-x',
  messages: texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: t }] })),
});

test('hits count only new strings, not the history resent every turn', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: ['jenkins-prod'] }) };
  const t1 = 'mail hong@corp.example.com about jenkins-prod and jenkins-prod';
  assert.deepEqual(maskRequest(req(t1), ctx).stats.hits, { [L('EMAIL', 1)]: 1, [L('DICT', 1)]: 2 });
  // Turn 2 resends turn 1 unchanged: only the new message counts.
  assert.deepEqual(maskRequest(req(t1, 'ok', 'cc hong@corp.example.com'), ctx).stats.hits, { [L('EMAIL', 1)]: 1 });
  // A label the client sent as text is not a hit (it becomes a LITERAL, which is not counted).
  assert.deepEqual(maskRequest(req(t1, 'ok', 'cc hong@corp.example.com', 'done', `see ${L('EMAIL', 1)} jenkins-prod`), ctx).stats.hits, { [L('DICT', 1)]: 1 });
});

test('hit stats accumulate on disk with labels only; a fresh vault starts over', () => {
  const path = join(tempDir('trustbutmask-'), 'stats.json');
  const s = new HitStats(path);
  s.add({ [L('EMAIL', 1)]: 2 });
  s.add({});
  new HitStats(path).add({ [L('EMAIL', 1)]: 1, [L('DICT', 1)]: 3 });
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(saved.hits, { [L('EMAIL', 1)]: 3, [L('DICT', 1)]: 3 });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(new HitStats(path, true).data.hits, {});
});

test('reset and setHits leave memory as it was when the file cannot be written', () => {
  const dir = tempDir('trustbutmask-');
  const s = new HitStats(join(dir, 'stats.json'));
  s.add({ [L('EMAIL', 1)]: 2 });
  const before = structuredClone(s.data);
  chmodSync(dir, 0o500); // the temporary file cannot be created
  try {
    assert.throws(() => s.reset());
    assert.throws(() => s.setHits({}));
    assert.deepEqual(s.data, before);
  } finally {
    chmodSync(dir, 0o700);
  }
});

test('a broken or reset stats file never stops the proxy', (t) => {
  const warn = t.mock.method(console, 'error', () => {});
  const dir = tempDir('trustbutmask-');
  const path = join(dir, 'stats.json');
  for (const junk of ['', '{"since":"x","hits":{', '{}', '[]']) {
    writeFileSync(path, junk);
    const s = new HitStats(path);
    s.add({ [L('EMAIL', 1)]: 1 });
    assert.deepEqual(s.data.hits, { [L('EMAIL', 1)]: 1 }, junk);
  }
  // fresh writes immediately, so a restart before the next hit does not bring old counts back.
  new HitStats(path, true);
  assert.deepEqual(new HitStats(path).data.hits, {});
  assert.equal(warn.mock.callCount(), 4, 'each broken file is reported');
});

test('a raw value next to its own label text still counts', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  maskRequest(req('first dev@fakecorp.example.net'), ctx);
  const r = maskRequest(req('first dev@fakecorp.example.net', 'ok', `${L('EMAIL', 1)} is dev@fakecorp.example.net`), ctx);
  assert.deepEqual(r.stats.hits, { [L('EMAIL', 1)]: 1 });
});

const typeSize = (bin: { type: string; bytes: number }[]) => bin.map(({ type, bytes }) => ({ type, bytes }));

test('images and PDFs sent uninspected are counted once, by type and size', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector(), allowBinary: true };
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(4000) } };
  const pdf = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'B'.repeat(800) } };
  const m: any[] = [{ role: 'user', content: [img, { type: 'text', text: 'look' }] }];
  assert.deepEqual(typeSize(maskRequest({ model: 'm', messages: m }, ctx).stats.binary), [{ type: 'image/png', bytes: 3000 }]);
  // Resent with the history: not counted again; a new PDF is.
  m.push({ role: 'assistant', content: 'ok' }, { role: 'user', content: [pdf] });
  assert.deepEqual(typeSize(maskRequest({ model: 'm', messages: m }, ctx).stats.binary), [{ type: 'application/pdf', bytes: 600 }]);

  const path = join(tempDir('trustbutmask-'), 'stats.json');
  const s = new HitStats(path);
  s.add({}, [{ type: 'image/png', bytes: 3000 }]);
  s.add({}, [{ type: 'image/png', bytes: 1000 }]);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).binary, { 'image/png': { count: 2, bytes: 4000 } });
});

test('binary stats: odd media types, tool inputs and broken files are handled', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector(), allowBinary: true };
  const src = (media_type: string, data: string) => ({ type: 'base64', media_type, data });
  const r = maskRequest(
    {
      model: 'm',
      messages: [
        { role: 'user', content: [{ type: 'image', source: src('__proto__', 'QUJD') }, { type: 'image', source: src('x\nforged', 'REVG') }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { blob: src('image/png', 'R0hJ') } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: src('image/png', 'QQ==') }] }] },
      ],
    },
    ctx,
  );
  // tool input is model-written JSON (masked, not opaque); padding is not counted as bytes.
  assert.deepEqual(typeSize(r.stats.binary), [{ type: 'other', bytes: 3 }, { type: 'other', bytes: 3 }, { type: 'image/png', bytes: 1 }]);

  const path = join(tempDir('trustbutmask-'), 'stats.json');
  for (const binary of ['x', [], { 'image/png': 5 }, { 'image/png': null }, { 'image/png': { count: '1', bytes: '2' } }]) {
    writeFileSync(path, JSON.stringify({ since: 'x', hits: {}, binary }));
    const s = new HitStats(path);
    s.add({ [L('EMAIL', 1)]: 1 }, [{ type: 'image/png', bytes: 10 }]);
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(saved.hits, { [L('EMAIL', 1)]: 1 }, JSON.stringify(binary));
    assert.deepEqual(saved.binary, { 'image/png': { count: 1, bytes: 10 } }, JSON.stringify(binary));
  }
  new HitStats(path).add({}, [{ type: '__proto__', bytes: 1 }]);
  assert.equal(({} as any).count, undefined);
});

test('a file left out again with a record of it puts its session on the list without counting it again', () => {
  const s = new HitStats(join(tempDir('tbm-stats-'), 'stats.json'));
  const A = '22222222-2222-4222-8222-222222222222';
  const B = '33333333-3333-4333-8333-333333333333';
  s.add({}, [], [], [{ key: 'k', outcome: 'shown', found: ['EMAIL'] }], A);
  s.add({}, [], [], [{ key: 'k', outcome: 'shown', found: ['EMAIL'], counted: true }], B);
  assert.equal(s.data.files?.shown, 1);
  assert.deepEqual(Object.keys(s.data.sessions ?? {}).sort(), [A, B]);
});
