import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { heads, literals, randomUnits, scanHeads, slow, STRUCTURED, suspect, units } from '../scripts/redos-scan.ts';

test('redos-scan units: every string of 1..k pieces', () => {
  assert.deepEqual(units(['a', 'b'], 2), ['a', 'b', 'aa', 'ab', 'ba', 'bb']);
  assert.deepEqual(randomUnits(['a', 'b'], 3), randomUnits(['a', 'b'], 3)); // same seed, same run
  assert.ok(randomUnits(['x'], 6).every((u) => u.length >= 4 && u.length <= 6));
});

test('redos-scan literals: runs outside classes, group syntax, escapes and quantified characters', () => {
  assert.deepEqual(literals(String.raw`\bgh[pousr]_[A-Za-z0-9]{36,}\b`), ['gh']);
  assert.deepEqual(literals(String.raw`(?<![\w-])sbp_(?:oauth_|v0_)?[a-f0-9]{40}`), ['sbp_', 'oauth_', 'v0_']);
  assert.deepEqual(literals(String.raw`https:\/\/hooks\.slack\.com\/x`), ['https://hooks.slack.com/x']);
  assert.deepEqual(literals('abcd?ef'), ['abc', 'ef']);
  assert.deepEqual(literals('abc{0,2}d'), ['ab']);
  // Heads include the contexts and the structured openings.
  const hs = heads();
  assert.ok(hs.includes('') && STRUCTURED.every((h) => hs.includes(h)) && hs.includes('github_pat_'));
});

test('redos-scan judging: linear growth passes, quadratic and blowups are listed', () => {
  assert.equal(slow(0.5, 2), false); // 4×: linear
  assert.equal(slow(2, 32), true); // 16×: quadratic
  assert.equal(slow(0.01, 5), false); // too small to judge
  assert.equal(suspect(0.2, 0.8), false); // linear
  assert.equal(suspect(0.2, 1.2), true); // over 1 ms
  assert.equal(suspect(0.15, 0.95), true); // 0.35 ms above 4×: a quadratic part under the linear work
  // A detector whose cost grows with the square of the input is caught; the real one on a plain head is not.
  let sink = 0;
  const quadratic = {
    detect: (t: string) => {
      for (let i = 0; i < (t.length * t.length) / 4; i++) sink += i & 1;
      return [];
    },
  };
  assert.equal(scanHeads(quadratic as unknown as Detector, ['x'], ['x']).length, 1);
  assert.ok(sink >= 0);
  assert.deepEqual(scanHeads(new Detector(), ['plain '], ['a', ' ']), []);
});
