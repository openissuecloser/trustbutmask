import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertLinear } from './linear.ts';

// Work proportional to n (or n²) over an array, so the time has nothing to do with the code under test.
const linearWork = (n: number) => {
  const a = Array.from({ length: n * 200 }, (_, i) => i);
  return () => a.reduce((s, x) => s + (x % 7), 0);
};
const quadraticWork = (n: number) => () => {
  let s = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) s += (i ^ j) & 1;
  return s;
};

test('assertLinear: linear work passes', () => {
  assertLinear(linearWork, 40_000);
});

test('assertLinear: quadratic work fails, with both times in the message', () => {
  assert.throws(() => assertLinear(quadraticWork, 16_000, 'nested loop'), /^AssertionError.*nested loop: \d+ms at n\/4, \d+ms at n \(×[\d.]+, over ×10\)/s);
});

test('assertLinear: quick work passes whatever the ratio (timer noise)', () => {
  assertLinear(quadraticWork, 300);
});
