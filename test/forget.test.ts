import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetKind, forgetLabels } from '../src/forget.ts';
import { isGone, Vault } from '../src/vault.ts';

const L = (s: string) => String.fromCodePoint(0x27e6) + s + String.fromCodePoint(0x27e7);

test('forgetKind drops one kind; other labels and their hits stay', () => {
  const entries = [
    { value: 'alpha', kind: 'DICT' as const },
    { value: 'bravo', kind: 'ADDRESS' as const },
    { value: 'charlie', kind: 'DICT' as const },
    { value: 'delta', kind: 'ADDRESS' as const },
  ];
  const r = forgetKind(entries, 'ADDRESS', { [L('ADDRESS_1')]: 2, [L('DICT_2')]: 1 });
  assert.deepEqual(r.kept.map((e) => (isGone(e) ? null : e.value)), ['alpha', 'charlie']);
  assert.deepEqual([...r.labels], [L('ADDRESS_1'), L('ADDRESS_2')]);
  assert.deepEqual(r.hits, { [L('DICT_2')]: 1 });
  assert.equal(r.droppedHits, 1);
  const v = new Vault(r.kept);
  assert.equal(v.get(L('DICT_2'))?.value, 'charlie', 'labels of other kinds unchanged');
  assert.equal(forgetKind(entries, 'NAME').labels.size, 0);
});

test('forgetKind also drops stats labels of the kind that never reached the vault', () => {
  const r = forgetKind([{ value: 'alpha', kind: 'DICT' }], 'ADDRESS', { [L('ADDRESS_9')]: 4, [L('DICT_1')]: 1 });
  assert.deepEqual(r.hits, { [L('DICT_1')]: 1 });
});

test('forgetLabels forgets one value and keeps every other label, its place staying used', () => {
  const slots = [
    { value: 'alpha', kind: 'DICT' as const },
    { value: 'bravo', kind: 'DICT' as const },
    { value: 'charlie', kind: 'DICT' as const },
    { value: 'delta', kind: 'EMAIL' as const },
  ];
  const r = forgetLabels(slots, [L('DICT_2'), L('DICT_9')], { [L('DICT_2')]: 3, [L('DICT_3')]: 1 });
  assert.deepEqual([...r.labels], [L('DICT_2')], 'an unknown label is ignored');
  assert.deepEqual(r.hits, { [L('DICT_3')]: 1 });
  const v = new Vault(r.kept);
  assert.equal(v.get(L('DICT_2')), undefined);
  assert.equal(v.get(L('DICT_3'))?.value, 'charlie', 'later labels keep their numbers');
  assert.equal(v.size, 3);
  // Survives a save and load, and the forgotten value comes back under a new number.
  const again = new Vault(JSON.parse(JSON.stringify(v.slots())));
  assert.equal(again.get(L('DICT_3'))?.value, 'charlie');
  assert.equal(again.add('bravo', 'DICT', { basis: 'shape' }), L('DICT_4'));
  assert.equal(again.get(L('DICT_2')), undefined, 'an old label never comes to mean another value');
  // A copy (the preview) numbers alike.
  assert.equal(new Vault(again.slots()).add('echo', 'DICT', { basis: 'shape' }), L('DICT_5'));
});

test('forgetKind drops the forgotten places of the kind too, and its numbers start over', () => {
  const slots = forgetLabels([{ value: 'alpha', kind: 'DICT' as const }, { value: 'delta', kind: 'EMAIL' as const }], [L('DICT_1')]).kept;
  const r = forgetKind(slots, 'DICT');
  assert.deepEqual(r.kept, [{ value: 'delta', kind: 'EMAIL' }]);
  assert.equal(new Vault(r.kept).add('bravo', 'DICT', { basis: 'shape' }), L('DICT_1'));
});
