// Why a value was masked, on the dashboard: the report's rows carry it (TopRow.basis, variantOf) and
// the opened value row shows it as one sentence (src/dashboard/text-ko.js basis.text, app.js basisLine). Values are fake, built from fragments.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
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

// The screen's text table (src/dashboard/text-ko.js) and basisLine, read from app.js as it ships.
const app = readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');
const textKo = readFileSync(new URL('../src/dashboard/text-ko.js', import.meta.url), 'utf8');
// The page's text table (src/dashboard/text-ko.js), and app.js t() over it.
const TEXT = runInNewContext(`${textKo}\n;TEXT`) as Record<string, unknown>;
function t(key: string, ...args: unknown[]): unknown {
  const v = TEXT[key];
  assert.ok(v !== undefined, `no text for ${key}`);
  return typeof v === 'function' ? v(...args) : v;
}
/** A constant inside the table's closure (an object literal ending at its own indentation). */
const tableConst = (name: string) => {
  const i = textKo.indexOf(`const ${name} = {`);
  assert.ok(i >= 0, `${name} not found in text-ko.js`);
  return new Function(`${textKo.slice(i, textKo.indexOf('\n  };', i) + 5)}\nreturn ${name};`)() as Record<string, unknown>;
};
const KIND_NAMES = tableConst('KIND_NAMES') as Record<string, string>;
const BASIS_TEXT = tableConst('BASIS_TEXT');
const BASIS_NONE = t('basis.none') as string;
const basisText = (r: Row) => t('basis.text', r.basis, r.kind, r.variantOf) as string | null;
const EXPOSED_WHY = t('exposed.why') as string;
const css = readFileSync(new URL('../src/dashboard/app.css', import.meta.url), 'utf8');
function slice(start: string, end: string): string {
  const i = app.indexOf(start);
  assert.ok(i >= 0, `${start} not found in app.js`);
  const j = app.indexOf(end, i);
  assert.ok(j > i, `${start}: no end`);
  return app.slice(i, j + end.length);
}
const source = [
  slice('function basisLine(r) {', '\n}'),
].join('\n');
type Row = { kind: string; basis?: unknown; variantOf?: string; missing?: boolean };
const { basisLine } = new Function(
  't',
  `${source}\nreturn { basisLine };`,
)(t) as {
  basisLine: (r: Row) => { text: string; none: boolean } | null;
};

test('screen: every basis has a sentence, for every kind', () => {
  assert.deepEqual(Object.keys(BASIS_TEXT).sort(), [...BASES].sort());
  // A polite sentence (화면 문구 말투) with a period, the kind's name filled in: nothing left blank.
  for (const basis of BASES) {
    for (const kind of Object.keys(KIND_NAMES)) {
      for (const variantOf of [undefined, 'EMAIL']) {
        const t = basisText({ kind, basis, variantOf })!;
        assert.match(t, /(?:습니다|입니다)\.$/, `${basis} ${kind}: ${t}`);
        assert.doesNotMatch(t, /undefined|null|\$\{|EMAIL/, `${basis} ${kind}: ${t}`);
        if (!KIND_NAMES[kind].includes(kind)) assert.ok(!t.includes(kind), `${basis} ${kind}: ${t}`); // the name, not the code
      }
    }
  }
});

test('screen: a value with no reason kept says so, faintly; one with a reason unknown here shows none', () => {
  assert.deepEqual(basisLine({ kind: 'SECRET' }), { text: '마스킹한 까닭은 남아 있지 않습니다.', none: true });
  assert.deepEqual(basisLine({ kind: 'EMAIL', basis: 'shape' }), { text: '이메일 모양으로 찾아 마스킹했습니다.', none: false });
  // The type an encoded form holds goes through app.js too.
  assert.deepEqual(basisLine({ kind: 'SECRET', basis: 'variant', variantOf: 'EMAIL' }), { text: '이메일 값이 든 인코딩된 모양이라 마스킹했습니다.', none: false });
  // A name a later version wrote: a reason is kept, so "none kept" would be untrue.
  for (const b of ['future-basis', 7, 'toString', '__proto__']) assert.equal(basisLine({ kind: 'SECRET', basis: b }), null, String(b));
  // A value no longer remembered: its row says it is forgotten.
  assert.equal(basisLine({ kind: 'SECRET', missing: true }), null);
  assert.match(BASIS_NONE, /습니다\.$/);
  // The opened row uses it, the faint class for none.
  assert.match(app, /const why = basisLine\(r\);\s*if \(why\) box\.append\(el\('p', \{ class: why\.none \? 'basisline none' : 'basisline', text: why\.text \}\)\);/);
  assert.match(css, /\.basisline\.none \{ color: var\(--muted\); \}/);
});

test('screen: the exposed line states only what happened, then the reason line says why', () => {
  assert.equal(EXPOSED_WHY, '처음 나갈 때는 비밀로 찾지 못했다가 나중에 기억한 값입니다.');
  // No guessed cause: a candidate, or a known key form missed at a boundary, came later too.
  assert.doesNotMatch(EXPOSED_WHY, /문맥/);
  for (const f of [app, textKo]) assert.ok(!/처음 나갈 때는 \$\{(?:EXPOSED_WHY|t\('exposed\.why'\))\}/.test(f), 'the badge would say 처음 나갈 때는 twice');
  assert.equal(app.split('비밀로 찾지 못했다가').length, 1, 'none in app.js');
  assert.equal(textKo.split('비밀로 찾지 못했다가').length, 2, 'one copy, the table\'s constant');
});

test('screen: which line an opened value shows', () => {
  // An older value, or a name a later version wrote: no reason sentence.
  for (const b of ['future-basis', undefined, 7, 'toString', '__proto__']) assert.equal(basisText({ kind: 'SECRET', basis: b }), null, String(b));
  assert.equal(basisText({ kind: 'DICT', basis: 'dictionary' }), '설정의 마스킹할 단어로 찾아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'DOMAIN', basis: 'domain' }), '설정의 마스킹할 도메인으로 찾아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'EMAIL', basis: 'shape' }), '이메일 모양으로 찾아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'CARD', basis: 'checksum' }), '카드번호의 검증 숫자가 맞아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'BRN', basis: 'both' }), '한국 사업자번호의 검증 숫자가 맞고 앞뒤 문맥도 있어 마스킹했습니다.');
  assert.equal(basisText({ kind: 'WALLET', basis: 'checksum' }), '지갑 주소의 체크섬이 맞아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'SECRET', basis: 'checksum' }), '시드 문구·지갑 키의 체크섬이 맞아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'SECRET', basis: 'both' }), '시드 문구의 체크섬이 맞고 앞뒤 문맥도 있어 마스킹했습니다.');
  assert.equal(basisText({ kind: 'SECRET', basis: 'format' }), '알려진 키 형식에 맞아 마스킹했습니다.');
  assert.equal(basisText({ kind: 'BANK_ACCOUNT', basis: 'keyword' }), '앞뒤 문맥을 보고 계좌번호 값으로 마스킹했습니다.');
  assert.equal(basisText({ kind: 'SECRET', basis: 'learned' }), '파일에서 가져오기가 읽어 기억한 값입니다.');
  assert.equal(basisText({ kind: 'NAME', basis: 'candidate' }), '놓친 값 후보에서 마스킹하기를 눌러 기억한 값입니다.');
  assert.equal(basisText({ kind: 'DICT', basis: 'run' }), '기억한 값끼리 겹쳐 있어 하나로 마스킹했습니다.');
  // This computer's names.
  assert.equal(basisText({ kind: 'USERNAME', basis: 'machine' }), '이 컴퓨터의 사용자명이나 git 설정에 적힌 이름이라 마스킹했습니다.');
  assert.equal(basisText({ kind: 'HOSTNAME', basis: 'machine' }), '이 컴퓨터의 PC 이름이라 마스킹했습니다.');
  assert.equal(basisText({ kind: 'NAME', basis: 'machine' }), 'git 설정에 적힌 이름이라 마스킹했습니다.');
  // Another spelling: an encoded form names the kind of the value it holds.
  assert.equal(basisText({ kind: 'SECRET', basis: 'variant' }), '이미 기억한 값을 다르게 쓴 모양이라 마스킹했습니다.');
  assert.equal(basisText({ kind: 'SECRET', basis: 'variant', variantOf: 'EMAIL' }), '이메일 값이 든 인코딩된 모양이라 마스킹했습니다.');
  assert.equal(basisText({ kind: 'SECRET', basis: 'variant', variantOf: 'DICT' }), '단어 값이 든 인코딩된 모양이라 마스킹했습니다.');
});
