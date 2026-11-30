// Timing checks that do not depend on how fast the machine is.
//
// A fixed budget ("under 1500 ms") failed on slow CI runners (Intel macOS took 5 to 25 times
// what a laptop takes) while the code was fine. What these tests guard is growth: a regex or a
// loop that turns quadratic on hostile input. So the work runs at size n/4 and at size n, and the
// time ratio decides: linear work takes about 4 times as long, quadratic about 16.
import assert from 'node:assert/strict';

const GROWTH = 4;
// Between linear (4, a little more with GC and caches) and quadratic (16).
const MAX_RATIO = 10;
// Work this quick at full size cannot be a stall worth catching, whatever the ratio says
// (timer noise dominates a few milliseconds).
const FLOOR_MS = 50;
// Up to this many timed runs of each size; a clear pass stops after two.
const ROUNDS = 4;
const STALL_MS = 5000;

// CPU time of this process, not wall time: npm test runs files in parallel, and wall time counts
// the moments another file had the CPU (that made linear work look 20 to 40 times slower at full size).
const time = (f: () => unknown): number => {
  const t = process.cpuUsage();
  f();
  const d = process.cpuUsage(t);
  return (d.user + d.system) / 1000;
};

/**
 * Asserts that `build(n)`'s work grows about linearly. `build` makes the input for size `n` and
 * returns the work to time; making the input is not timed. Sizes are n/4 and n, so pick n at
 * the size the test used to time against a budget.
 */
export function assertLinear(build: (n: number) => () => unknown, n: number, label = ''): void {
  const small = build(Math.max(1, Math.round(n / GROWTH)));
  const big = build(n);
  small(); // warm up the JIT, so the first timed run is not the slow one
  // Runs alternate between the sizes, and the fastest run of each is compared: what is left of
  // the load (caches, memory bandwidth shared with other processes) is then least.
  let s = Infinity;
  let b = Infinity;
  for (let round = 0; round < ROUNDS; round++) {
    s = Math.min(s, time(small));
    b = Math.min(b, time(big));
    if (b < FLOOR_MS) return;
    // A stall seconds long is clear at once; running it again only makes the failing job longer.
    if (b > STALL_MS && b / Math.max(s, 1) >= MAX_RATIO) break;
    if (round > 0 && b / Math.max(s, 1) < MAX_RATIO) return;
  }
  assert.fail(`${label ? label + ': ' : ''}${Math.round(s)}ms at n/${GROWTH}, ${Math.round(b)}ms at n (×${(b / Math.max(s, 1)).toFixed(1)}, over ×${MAX_RATIO})`);
}
