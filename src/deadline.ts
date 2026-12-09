// A time limit on detection. Detection runs on the one thread, with no limit of its own: a regex that
// backtracks (a built-in rule a text makes slow, or a user's dictionary or allow entry that the check
// when settings are read did not catch, src/slow-regex.ts) would stall every request. A call made
// through guarded() runs under vm's timeout, which interrupts a regex too, and is cut at the limit.
// The stall is not gone: it lasts up to the limit.
//
// The limit is a job's (a request, a scan of files, the allow tests of a start or save: withinDeadline) when one is running, so a
// request of many strings cannot stall many times over, and the call's own (the shorter). Callers decide what a
// cut means, on the safe side: detection that was cut found nothing it can vouch for (Detector.detect
// throws DetectTimeout), an allow test that was cut exempts nothing (Detector.allows says no).
//
// vm facts this leans on (measured, Node 24-26): the timeout cuts a regex while it backtracks; the
// cut code's catch and finally blocks do not run (so code inside cannot swallow a cut, and state it
// would reset is reset by the caller); the timeout error is the context's (instanceof Error false:
// told by its code); timeout must be a whole number of at least 1; a main-realm function run there
// returns main-realm values; a call costs about 35 µs (the timeout's watchdog thread, started per call:
// 0.3 µs without a timeout).
//
// That cost is not charged to the job: its time runs on a clock that leaves out each call's own
// overhead (work()), so a request of many small strings is not refused for the calls alone. The
// stall a job can make is its time plus about 35 µs a call, and the calls grow with its size.

import vm from 'node:vm';

/** maxMs: the most budget() gives, however long the text (none when left out). Fixed limits (a learn scan's 60 s) are their own. */
export type Timing = { baseMs: number; perCharMs: number; maxMs?: number };

/**
 * Normal text detects at up to about 350 ns a character (measured on Claude Code requests and
 * package sources): 5 µs a character is over ten times that, plus a second for a short text, GC and a
 * busy machine. A request of 1.6 MB gets 10 s; its detection takes about half a second.
 *
 * At most 30 s: the time counts a request's whole body, base64 files included, so 64 MB (the body
 * limit, src/server.ts) would get over five minutes, every session stalled behind it. A request
 * of a million tokens is about 4 MB of text and masks in one to one and a half seconds; 64 MB of
 * text alone in about 20 s.
 */
export const DEFAULT_TIMING: Timing = { baseMs: 2000, perCharMs: 0.005, maxMs: 30_000 };

let timing: Timing | null = DEFAULT_TIMING;
let until: number | undefined; // the running job's deadline (work())
let given = Infinity; // the time the job that set `until` was given, ms
// A guarded call was cut at the running job's deadline: its time is up, whatever the clock says (the
// watchdog fires in whole milliseconds, on its own clock, and can fire a hair before `until`).
let spent = false;
let inside = false;
let cut = 0;
let overhead = 0; // ms the guarded calls spent outside their fn
let ran: number | undefined; // ms the last guarded fn ran, when it ended

/** The clock jobs run on: wall time less the guarded calls' own overhead. */
const work = () => performance.now() - overhead;

const context = vm.createContext({ job: null as (() => unknown) | null });
const script = new vm.Script('job()');

/** Sets the timing (null: no limit, for the check scripts that time detection themselves); returns the one before. */
export function setTiming(t: Timing | null): Timing | null {
  const was = timing;
  timing = t;
  return was;
}

/** The time a job or call over `chars` characters gets, in ms; Infinity with no limit. */
export function budget(chars: number): number {
  return timing ? Math.min(timing.baseMs + chars * timing.perCharMs, timing.maxMs ?? Infinity) : Infinity;
}

/** How many calls were cut in this process: a caller compares before and after to learn whether any was. */
export function cuts(): number {
  return cut;
}

/** Runs fn as a job of `ms`: guarded calls inside share its deadline (the nearer, inside another job). */
export function withinDeadline<T>(ms: number, fn: () => T): T {
  const outer = until;
  const outerGiven = given;
  const outerSpent = spent;
  let own = false;
  if (Number.isFinite(ms)) {
    const mine = work() + ms;
    if (outer === undefined || mine < outer) {
      until = mine;
      given = ms;
      // spent stays: an outer whose time is spent leaves none to an inner job, however near its deadline.
      own = true;
    }
  }
  try {
    return fn();
  } finally {
    until = outer;
    given = outerGiven;
    // A job inside that kept the outer deadline shares its state: a cut there spent the outer's time.
    if (own) spent = outerSpent;
  }
}

/** Whether the running job's deadline has passed, or a call was cut at it (false outside a job). */
export function expired(): boolean {
  return until !== undefined && (spent || work() >= until);
}

/**
 * done: false when cut; `given` is the time the limit that cut it allowed in all (the job's, or the
 * call's own), `left` the time this call had of it, so a caller can tell a part that ran most of
 * it (the cause) from one that ran when the time was running out. byJob: the job's deadline was the
 * nearer limit, and the job's time is spent: expired() says so after, and no guarded call starts.
 */
export type Guarded<T> = { done: true; value: T } | { done: false; given: number; left: number; byJob: boolean };

/**
 * fn within `ms` and the running job's time left, the shorter; { done: false } when cut, or not
 * started because the job's time is up. Inside another guarded call it runs as it is: the outer
 * limit holds. An error fn throws comes through.
 */
export function guarded<T>(ms: number, fn: () => T): Guarded<T> {
  if (inside || !timing) return { done: true, value: fn() };
  const now = work();
  const over = until !== undefined && spent;
  const jobFirst = over || (until !== undefined && until <= now + ms);
  const limit = jobFirst ? given : ms;
  // Not (now + ms) - now: that comes out a hair over ms, rounded up to the next millisecond.
  const left = Math.ceil(Math.min((until ?? Infinity) - now, ms));
  if (over || left < 1) {
    cut++;
    return { done: false, given: limit, left: 0, byJob: jobFirst };
  }
  // fn's own time, measured inside (not set when the call is cut: the cut skips the finally).
  context.job = () => {
    const from = performance.now();
    try {
      return fn();
    } finally {
      ran = performance.now() - from;
    }
  };
  ran = undefined;
  inside = true;
  const start = performance.now();
  try {
    // A limit past what setTimeout takes (about 24.8 days) is no limit.
    const timeout = Math.min(left, 2 ** 31 - 1);
    return { done: true, value: script.runInContext(context, { timeout }) as T };
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw err;
    cut++;
    if (jobFirst) spent = true;
    return { done: false, given: limit, left, byJob: jobFirst };
  } finally {
    if (ran !== undefined) overhead += Math.max(0, performance.now() - start - ran);
    context.job = null;
    inside = false;
  }
}
