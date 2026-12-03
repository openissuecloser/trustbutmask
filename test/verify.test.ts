import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeFixture } from '../scripts/leak-test.ts';
import { check, failed, formatReport, FORMS, PLACES, verify } from '../scripts/verify.ts';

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
  // The report shows only the failing rows, with the seed to rerun.
  const ok = { ...row, leaked: [], partial: [], roundTrip: true, form: '그대로' as const, place: 'system 문자열' as const };
  const report = formatReport([ok, row], 2);
  assert.equal(report.split('\n').filter((l) => l.startsWith('✗')).length, 1);
  assert.ok(!report.includes('✓'));
  assert.match(report, /npm run verify -- --seed 2$/);
  assert.match(formatReport([ok], 2), /^✓ .*1개 모두.*seed 2/);
});
