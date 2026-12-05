import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeFixture } from '../scripts/leak-test.ts';
import { checkVariant, KNOWN, outcomeOf, SITUATIONS, VARIANT_PLACES, VARIANTS, variantFailed, variants } from '../scripts/variants.ts';

test('variants: outside the known gaps nothing leaks, and every known gap still leaks (seeds 1-5)', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const rows = await variants(seed);
    assert.equal(rows.length, VARIANTS.length * SITUATIONS.length * VARIANT_PLACES.length);
    const bad = rows.filter(variantFailed).map((r) => `${seed} · ${r.variant} · ${r.situation} · ${r.place}`);
    assert.deepEqual(bad, []);
    assert.ok(rows.every((r) => !r.blocked), 'no variant request is refused');
  }
});

test('variants: every known gap names a variant and an item of docs/detection.md "잡지 않는 것"', () => {
  const all = readFileSync(new URL('../docs/detection.md', import.meta.url), 'utf8');
  const from = all.indexOf('\n## 잡지 않는 것\n');
  const doc = all.slice(from, all.indexOf('\n## ', from + 1));
  assert.ok(from >= 0 && doc.length > 100);
  const names = new Set(VARIANTS.map((v) => v.name));
  // Value names must name a kind or a kind/what of the fixture: a typo would quietly stop requiring it.
  const fx = makeFixture(1);
  const valueNames = new Set(fx.values.flatMap((p) => [p.kind, `${p.kind}/${p.what}`]));
  for (const k of KNOWN) {
    assert.ok(names.has(k.variant), k.variant);
    assert.ok(doc.includes(k.doc), k.doc);
    for (const n of [...(k.values ?? []), ...(k.maybe ?? []), ...(k.except ?? [])]) assert.ok(valueNames.has(n), `${k.variant}: ${n}`);
  }
});

test('variants: a leak outside the table fails, and a table entry that no longer leaks fails', async () => {
  const fx = makeFixture(2);
  const upper = VARIANTS.find((v) => v.name === '대문자')!;
  // Drop a dictionary term: its upper-case form must be found in the sent body.
  const term = fx.values.find((v) => v.kind === 'DICT')!;
  const dropped = { ...fx, config: { ...fx.config, dictionary: fx.config.dictionary.filter((t) => t !== term.value) } };
  const leak = await checkVariant(dropped, upper, '처음 봄', '메시지');
  assert.ok(variantFailed(leak) && leak.leaked.some((h) => h.startsWith('DICT:')));
  // A gap the code does not have.
  const fixed = await checkVariant(fx, upper, '처음 봄', '메시지', [{ variant: '대문자', doc: 'x' }]);
  assert.ok(variantFailed(fixed) && fixed.fixed.length === 1);
  // A gap listed for one kind is reported when that kind stops leaking, even if another still does.
  const split = VARIANTS.find((v) => v.name === 'URL 인코딩의 %XX 가운데에 보이지 않는 글자')!;
  const partly = await checkVariant(fx, split, '처음 봄', '메시지', [{ variant: 'URL 인코딩의 %XX 가운데에 보이지 않는 글자', values: ['DICT', 'PHONE'], doc: 'y' }]);
  assert.deepEqual(partly.fixed, ['y (PHONE)']);
});

test('variants: the checker reports a value masked only in part', () => {
  const fx = makeFixture(1);
  const plain = { name: 'x', value: (v: string) => v };
  const encoded = VARIANTS.find((v) => v.name === 'URL 인코딩')!;
  const label = String.fromCodePoint(0x27e6) + 'X_1' + String.fromCodePoint(0x27e7);
  for (const kind of ['WALLET', 'PRIVATE_IP', 'LINK_ID', 'HANDLE', 'EMAIL', 'DICT', 'SECRET']) {
    const p = fx.values.find((v) => v.kind === kind)!;
    const v = p.value;
    // The first characters masked, the rest sent (an email's local part is short: one).
    assert.equal(outcomeOf(plain, p, [`a ${label}${v.slice(kind === 'EMAIL' ? 1 : 3)} b`]), 'partial', kind);
    assert.equal(outcomeOf(plain, p, [`a ${label} b`]), 'masked', kind);
  }
  // A part sent as is is found even when the variant's undo would change it.
  const sas = fx.values.find((v) => v.what.startsWith('Azure'))!;
  const piece = sas.value.slice(Math.max(0, sas.value.indexOf('%') - 5), sas.value.indexOf('%') + 6);
  assert.equal(outcomeOf(encoded, sas, [`a ${label}${piece}${label} b`]), 'partial');
});

test('variants: a refused request fails the check, as in plain verify', () => {
  const row = { variant: 'x', situation: '처음 봄', place: '메시지', changed: 3, checked: 3, masked: 0, leaked: [], partial: [], known: [], fixed: [] } as const;
  assert.equal(variantFailed({ ...row, leaked: [], partial: [], known: [], fixed: [] }), false);
  assert.equal(variantFailed({ ...row, leaked: [], partial: [], known: [], fixed: [], blocked: 'HTTP 400' }), true);
});
