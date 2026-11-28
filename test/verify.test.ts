import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeFixture } from '../scripts/leak-test.ts';
import { check, failed, FORMS, PLACES, verify } from '../scripts/verify.ts';

test('verify: nothing planted reaches the fake upstream, and every reply restores', async () => {
  const rows = await verify(1);
  assert.equal(rows.length, PLACES.length * Object.keys(FORMS).length);
  const bad = rows.filter(failed).map((r) => `${r.place} · ${r.form}`);
  assert.deepEqual(bad, []);
});

test('verify: a value the proxy does not know is reported as leaked', async () => {
  const fx = makeFixture(2);
  // Drop the codename from the dictionary: the checker must find it in the sent body.
  const missing = fx.values.find((v) => v.kind === 'DICT')!;
  fx.config.dictionary = fx.config.dictionary.filter((t) => t !== missing.value);
  const row = await check(fx, '메시지 문자열', '그대로');
  assert.ok(failed(row) && row.leaked.some((h) => h.startsWith('DICT:')));
});
