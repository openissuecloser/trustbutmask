// Why a value was masked, on the dashboard: the report's rows carry it (TopRow.basis, variantOf) and
// the opened value row shows it as one fragment (app.js basisText). Values are fake, built from fragments.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BASES, type Kind } from '../src/detect.ts';
import { buildReport } from '../src/report.ts';
import { type Entry, Vault } from '../src/vault.ts';

const L = (kind: string, n: number) => String.fromCodePoint(0x27e6) + `${kind}_${n}` + String.fromCodePoint(0x27e7);

test('report: each row carries the basis it was remembered with, values hidden or not', () => {
  const e = (value: string, kind: Kind, basis?: string, from?: Kind[]): Entry => ({ value, kind, ...(from && { from }), ...(basis !== undefined && { basis }) } as Entry);
  const vault = new Vault([
    e('tbm-old-' + 'value', 'SECRET'), // SECRET_1: before bases were kept
    e('Tbm' + 'Plain1', 'SECRET', 'variant'), // SECRET_2: a written form, no from
    e('dGJt' + 'ZW1haWw', 'SECRET', 'variant', ['EMAIL', 'DICT']), // SECRET_3: a base64 form holding an email
    e(['010', '2345', '6789'].join(''), 'PHONE', 'variant', ['PHONE', 'SECRET']), // PHONE_1: a spelling of its own kind
    e('Tbm' + 'Twin2', 'SECRET', 'variant', ['SECRET', 'PHONE']), // SECRET_4: a twin
    e('VGJt' + 'd29yZA', 'SECRET', 'variant', ['DICT']), // SECRET_5: a base64 form of a word
    e('Tbm' + 'Key3', 'SECRET', 'keyword', ['SECRET', 'EMAIL']), // SECRET_6: not a variant
    e('Tbm' + 'Next4', 'SECRET', 'future-basis'), // SECRET_7: a name a later version wrote
    e('dGJt' + 'b2xk', 'SECRET', undefined, ['EMAIL']), // SECRET_8: an encoded form kept before bases were
    e('Tbm' + 'Key5', 'SECRET', 'format', ['EMAIL']), // SECRET_9: another kind first, not a variant
  ]);
  const labels = vault.entries().map((x) => vault.labelOf(x.value)!);
  const stats = { since: 'x', hits: Object.fromEntries(labels.map((l, i) => [l, 10 - i])) };
  for (const withValues of [false, true]) {
    const rows = new Map(buildReport(stats, vault, { top: 100, withValues }).top.map((r) => [r.label, r]));
    const at = (label: string) => {
      const r = rows.get(label)!;
      return [r.basis, r.variantOf];
    };
    assert.deepEqual(at(L('SECRET', 1)), [undefined, undefined]);
    assert.equal('basis' in rows.get(L('SECRET', 1))!, false);
    assert.deepEqual(at(L('SECRET', 2)), ['variant', undefined]);
    assert.deepEqual(at(L('SECRET', 3)), ['variant', 'EMAIL']);
    assert.deepEqual(at(L('PHONE', 1)), ['variant', undefined]);
    assert.deepEqual(at(L('SECRET', 4)), ['variant', undefined]);
    assert.deepEqual(at(L('SECRET', 5)), ['variant', 'DICT']);
    assert.deepEqual(at(L('SECRET', 6)), ['keyword', undefined]);
    assert.deepEqual(at(L('SECRET', 7)), ['future-basis', undefined]);
    assert.deepEqual(at(L('SECRET', 8)), [undefined, undefined]);
    assert.deepEqual(at(L('SECRET', 9)), ['format', undefined]);
  }
});

// The screen's table and basisText, read from app.js as it ships.
const app = readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');
function slice(start: string, end: string): string {
  const i = app.indexOf(start);
  assert.ok(i >= 0, `${start} not found in app.js`);
  const j = app.indexOf(end, i);
  assert.ok(j > i, `${start}: no end`);
  return app.slice(i, j + end.length);
}
const source = [slice('const KIND_NAMES = {', '\n};'), slice('const kindName =', ';'), slice('const BASIS_TEXT = {', '\n};'), slice('const CHECKSUM_TEXT =', ';'), slice('function basisText(r) {', '\n}')].join('\n');
const { BASIS_TEXT, CHECKSUM_TEXT, basisText } = new Function(`${source}\nreturn { BASIS_TEXT, CHECKSUM_TEXT, basisText };`)() as {
  BASIS_TEXT: Record<string, string>;
  CHECKSUM_TEXT: Record<string, string>;
  basisText: (r: { kind: string; basis?: unknown; variantOf?: string }) => string | null;
};

test('screen: every basis has a line', () => {
  assert.deepEqual(Object.keys(BASIS_TEXT).sort(), [...BASES].sort());
  // Fragments: no period, ending in a noun form with ㅁ under it (찾음, 기억함, 읽음, 마스킹함).
  for (const t of [...Object.values(BASIS_TEXT), ...Object.values(CHECKSUM_TEXT), basisText({ kind: 'SECRET', basis: 'variant', variantOf: 'EMAIL' })!, basisText({ kind: 'NAME', basis: 'machine' })!]) {
    assert.ok(!t.endsWith('.'), t);
    const last = t.codePointAt(t.length - 1)! - 0xac00;
    assert.ok(last >= 0 && last < 11172 && last % 28 === 16, t);
  }
});

test('screen: which line an opened value shows', () => {
  // An older value, or a name a later version wrote: no line.
  for (const b of ['future-basis', undefined, 7, 'toString', '__proto__']) assert.equal(basisText({ kind: 'SECRET', basis: b }), null, String(b));
  assert.equal(basisText({ kind: 'DICT', basis: 'dictionary' }), '마스킹할 단어로 찾음');
  assert.equal(basisText({ kind: 'DOMAIN', basis: 'domain' }), '마스킹할 도메인으로 찾음');
  assert.equal(basisText({ kind: 'EMAIL', basis: 'shape' }), '모양으로 찾음');
  assert.equal(basisText({ kind: 'CARD', basis: 'checksum' }), '검증 숫자로 찾음');
  assert.equal(basisText({ kind: 'RRN', basis: 'both' }), '검증 숫자와 앞뒤 문맥으로 찾음');
  assert.equal(basisText({ kind: 'WALLET', basis: 'checksum' }), '체크섬으로 찾음');
  assert.equal(basisText({ kind: 'SECRET', basis: 'both' }), '체크섬과 앞뒤 문맥으로 찾음');
  assert.equal(basisText({ kind: 'SECRET', basis: 'keyword' }), '앞뒤 문맥으로 찾음');
  // This computer's names: a git name among the people's names says git.
  assert.equal(basisText({ kind: 'USERNAME', basis: 'machine' }), '이 컴퓨터에서 읽음');
  assert.equal(basisText({ kind: 'HOSTNAME', basis: 'machine' }), '이 컴퓨터에서 읽음');
  assert.equal(basisText({ kind: 'NAME', basis: 'machine' }), 'git 설정에서 읽음');
  // Another spelling: of a value of another kind when the report names one.
  assert.equal(basisText({ kind: 'SECRET', basis: 'variant' }), '기억한 값의 다른 모양으로 기억함');
  assert.equal(basisText({ kind: 'SECRET', basis: 'variant', variantOf: 'EMAIL' }), '이메일 값의 다른 모양으로 기억함');
  assert.equal(basisText({ kind: 'SECRET', basis: 'variant', variantOf: 'DICT' }), '단어 값의 다른 모양으로 기억함');
  assert.equal(basisText({ kind: 'DICT', basis: 'variant' }), '기억한 값의 다른 모양으로 기억함');
});
