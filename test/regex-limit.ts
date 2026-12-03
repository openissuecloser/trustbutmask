// Regex entries too large to run, found on the machine running the tests. Under the u flag V8
// fails a repeated "." or class with a stack overflow while compiling, at a length that depends on
// the CPU: about 1.4k "." on Apple Silicon (on two-byte text; 1.7k on one-byte), more than 2k on
// x64. A fixed length passed on one and failed on the other, so the tests look for the length
// here. A literal run past 32,766 characters is "too large" everywhere and stays fixed in the tests.
import { Detector } from '../src/detect.ts';

const MAX = 1 << 16;

/** Whether V8 itself fails the regex on a one-byte or a two-byte text (the Detector's own check). */
function fails(source: string, flags: string): boolean {
  try {
    for (const text of ['', 'Ā']) new RegExp(source, flags).exec(text);
    return false;
  } catch {
    return true;
  }
}

/**
 * The first doubling of `unit` (from 256 repeats) that a Detector refuses as a `key` regex entry.
 * Throws if none up to MAX is refused, so a Detector that stopped checking still fails the test,
 * and if V8 runs the one refused, so one that refused too much does too.
 */
export function refusedEntry(unit: string, key: 'dictionary' | 'allow' = 'dictionary'): string {
  for (let n = 256; n <= MAX; n *= 2) {
    const pattern = unit.repeat(n);
    try {
      new Detector({ [key]: [{ pattern, regex: true }] });
    } catch {
      const failsHere = key === 'dictionary' ? fails(pattern, 'gu') : fails(`^(?:${pattern})$`, 'u');
      if (!failsHere) throw new Error(`a ${key} entry of ${n} × ${JSON.stringify(unit)} that runs was refused`);
      return pattern;
    }
  }
  throw new Error(`no ${key} entry of ${JSON.stringify(unit)} was refused`);
}

/**
 * A run of `unit` that a dictionary regex (flags gu) runs on one-byte text and fails on two-byte
 * text, or undefined if this machine has none (the two limits may meet).
 */
export function twoByteOnlyEntry(unit: string): string | undefined {
  const failsOn = (n: number, text: string) => {
    try {
      new RegExp(unit.repeat(n), 'gu').exec(text);
      return false;
    } catch {
      return true;
    }
  };
  let lo = 1;
  let hi = 2;
  while (!failsOn(hi, 'Ā')) {
    lo = hi;
    hi *= 2;
    if (hi > MAX) return undefined;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (failsOn(mid, 'Ā')) hi = mid;
    else lo = mid;
  }
  return failsOn(hi, '') ? undefined : unit.repeat(hi);
}
