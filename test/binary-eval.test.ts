import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { parseArgs } from '../scripts/binary-eval.ts';
import { dropToUnicode, type Sample } from '../scripts/binary-eval/corpus.ts';
import { combine, oracleText } from '../scripts/binary-eval/engines.ts';
import { editDistance, fuzzyForm, judgeSample, misreads } from '../scripts/binary-eval/judge.ts';
import { makeFixture } from '../scripts/leak-test.ts';

const fx = makeFixture(1);
const detector = new Detector({ dictionary: fx.config.dictionary, domains: fx.config.domains });

/** A sample showing every value of the files, laid out on one line each. */
function sampleOf(sources: string[]): Sample {
  const values: Sample['values'] = {};
  fx.values.forEach((v, i) => {
    if (sources.includes(v.file) && v.kind !== 'NONE') values[i] = 'intact';
  });
  return { id: 't', type: 'image', file: 't.png', seed: 1, sources, view: 'editor-light', size: 's14x2', variant: 'png', values };
}

test('binary-eval: the fixture text itself is found whole, with no false positives', () => {
  const s = sampleOf(Object.keys(fx.files));
  const r = judgeSample(s, fx, oracleText(s, fx), detector);
  assert.ok(r.values.length > 30);
  assert.deepEqual(r.values.filter((v) => !(v.exact && v.detected)).map((v) => v.kind), []);
  assert.deepEqual(r.falsePositives, {});
});

test('binary-eval: a misread value is not exact, but fuzzy and near; a wrapped one is joined', () => {
  const local = 'bolt' + '.lisa';
  const email = `${local}@corp.example.com`;
  const one = { ...fx, values: [{ kind: 'EMAIL', what: '이메일', file: 'a.txt', value: email }] };
  const s = { ...sampleOf([]), values: { 0: 'intact' as const } };
  // o read as 0: a look-alike, one edit away.
  const r = judgeSample(s, one, `email: b0lt.lisa@corp.example.com`, detector);
  assert.equal(r.values[0].exact, false);
  assert.equal(r.values[0].fuzzy, true);
  assert.equal(r.values[0].near, true);
  assert.deepEqual(r.values[0].misread, [['o', '0']]);
  assert.equal(fuzzyForm('BOLT'), fuzzyForm('b0lt'));
  const wrapped = judgeSample({ ...s, values: { 0: 'wrapped' } }, one, `email: ${local}\n@corp.example.com`, detector);
  assert.equal(wrapped.values[0].exact, false);
  assert.equal(wrapped.values[0].joined, true);
  assert.equal(wrapped.values[0].misread, undefined);
});

test('binary-eval: a hit that is no planted value counts as a false positive', () => {
  const r = judgeSample({ ...sampleOf([]), values: {} }, fx, 'contact: someone@corp.example.com', detector);
  assert.deepEqual(r.falsePositives, { EMAIL: 1 });
});

test('binary-eval: misreads lists the character edits at the closest place', () => {
  assert.deepEqual(misreads('AKIA0', 'xx AKlA0 yy'), [['I', 'l']]);
  assert.deepEqual(misreads('abcd', '..abd..'), [['c', '']]);
  assert.deepEqual(misreads('abcd', 'zab-cd'), [['', '-']]);
  assert.deepEqual(misreads('abc', 'abc'), []);
});

test('binary-eval: editDistance gives up past the limit', () => {
  assert.equal(editDistance('kitten', 'sitting', 5), 3);
  assert.equal(editDistance('kitten', 'sitting', 2), 3);
  assert.equal(editDistance('a', 'abcdef', 2), 3);
});

test('binary-eval: dropToUnicode keeps the length and renames every key', () => {
  const pdf = Buffer.from('<< /ToUnicode 5 0 R >> << /ToUnicode 6 0 R >>');
  const r = dropToUnicode(pdf);
  assert.equal(r.count, 2);
  assert.equal(r.pdf.length, pdf.length);
  assert.ok(!r.pdf.includes('/ToUnicode'));
  assert.ok(pdf.includes('/ToUnicode'), 'the input is left alone');
});

test('binary-eval: combine joins texts and adds times', () => {
  assert.deepEqual(combine([{ text: 'a', ms: 1 }, { text: 'b', ms: 2.5 }]), { text: 'a\n\f\nb', ms: 3.5 });
});

test('binary-eval: parseArgs', () => {
  assert.deepEqual(parseArgs(['--seeds', '1,2', '--engine', 'oracle,vision', '--only', 'pdf', '--quick', '--json']),
    { seeds: [1, 2], engines: ['oracle', 'vision'], only: 'pdf', quick: true, regen: false, json: true });
  assert.throws(() => parseArgs(['--only', 'doc']));
  assert.throws(() => parseArgs(['--seeds', 'x']));
  assert.throws(() => parseArgs(['--what']));
  assert.throws(() => parseArgs(['--seeds']));
});

test('binary-eval: a value found with a tab or line break inside still counts as detected', () => {
  const i = fx.values.findIndex((v) => v.kind === 'SECRET' && v.value.split(' ').length >= 12);
  const phrase = fx.values[i].value;
  const words = phrase.split(' ');
  // OCR rows: the phrase over two lines, pieces joined with tabs.
  const text = `${words.slice(0, 12).join('\t')}\n${words.slice(12).join(' ')}`;
  const r = judgeSample({ ...sampleOf([]), values: { [i]: 'wrapped' } }, fx, text, detector);
  assert.equal(r.values[0].detected, true);
});

test('binary-eval: the misread first line of a wrapped key is a piece of it, not a false positive', () => {
  const i = fx.values.findIndex((v) => v.kind === 'SECRET' && v.value.length >= 60 && /^[\w-]+$/.test(v.value));
  const key = fx.values[i].value;
  // The first 41 characters, one misread at 30: as the corpus's .env.local screenshots read.
  const piece = key.slice(0, 29) + (key[29] === 'Z' ? 'Y' : 'Z') + key.slice(30, 41);
  const r = judgeSample({ ...sampleOf([]), values: { [i]: 'wrapped' } }, fx, `ANTHROPIC_API_KEY=${piece}`, detector);
  assert.deepEqual(r.falsePositives, {});
  assert.equal(r.values[0].detected, false);
  // Another key of the same format: only the public prefix in common, so still a false positive.
  const other = 'sk-ant-api03-' + 'Zq9Xw2Lm8Rt4Vb7Nc3Kd6Hf1Jg5Ps0Ty' + 'AbCdEfGhIjKlMnOpQrStUv';
  const anthropic = fx.values.findIndex((v) => v.value.startsWith('sk-ant-'));
  const o = judgeSample({ ...sampleOf([]), values: { [anthropic]: 'wrapped' } }, fx, `ANTHROPIC_API_KEY=${other}`, detector);
  assert.deepEqual(o.falsePositives, { SECRET: 1 });
});

test('binary-eval: a misread key found as a key is near, not a false positive', () => {
  const i = fx.values.findIndex((v) => v.value.startsWith('ghp_'));
  const key = fx.values[i].value;
  // Five characters off out of 40: far past one edit, within a third of the length.
  const misread = key.slice(0, 10) + [...key.slice(10, 15)].map((c) => (c === 'Z' ? 'Y' : 'Z')).join('') + key.slice(15);
  const r = judgeSample({ ...sampleOf([]), values: { [i]: 'intact' } }, fx, `GITHUB_TOKEN=${misread}`, detector);
  assert.equal(r.values[0].detected, false);
  assert.equal(r.values[0].near, true);
  assert.deepEqual(r.falsePositives, {});
  assert.equal(r.values[0].misread?.length, 5, 'five edits in 40 characters is within the misread limit (8)');
});
