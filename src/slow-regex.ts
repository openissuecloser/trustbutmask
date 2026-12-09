// The user's regexes (dictionary, allow; own config and shared files) tried before they are used:
// one whose time grows much faster than its input would hold the single-threaded proxy for minutes
// to hours on one long string (a nested repeat like (a+)+b, or an unbounded \w+ / .* before a
// literal, searched from every position), and every session with it. checkConfig refuses such an
// entry at startup and on a dashboard save, like an invalid regex.
//
// How: the regex runs, compiled as the Detector compiles it, on a head + unit × n + "!", where the
// heads are '' and its literal runs and the units are characters it spells, a baseline for
// \w \d \s . \p{L}, word + mark pairs and short literal runs. Each run is inside a vm with a
// timeout, so a blowup is cut off. Judged by CPU time and by growth, not by a fixed time, so a busy
// or slow machine does not refuse a linear regex: a run that takes over 2 ms at 8000 characters and
// grew more than 6x from 2000 (linear grows 4x, quadratic 16x, a wide bounded window as much while
// it fills) is run at 32000 (16000 when 8000 is already slow), and refused when that grew past what
// a window up to about 7000 wide grows. One too slow to grow (100 ms at 2000, or 8000 not done in
// 3 s) is refused when it grows as a quadratic or worse to 80 ms by 2000, and one at 8000 over
// 1.3 s at once: these times are scaled by the machine's speed, measured on a fixed run. An
// exponential regex uses 300 ms of CPU at 500 characters. The growing stops after 8 s of wall
// time, and an entry not told by then passes (a slow or busy machine may pass a heavy quadratic).
//
// Only repeated shapes are tried, as in scripts/redos-scan.ts: passing does not prove a regex
// linear. A built-in rule is not tried here (redos-scan and regex-check cover those).

import vm from 'node:vm';
import { compileUserRegex, compileWholeRegex, isRegexEntry, type Pattern } from './patterns.ts';
import { ConfigError } from './error-text.ts';
import { pastChar } from './rule-util.ts';

/**
 * The literal runs of a regex source (2+ characters, outside classes, groups' syntax and escapes
 * of letters): what a regex needs to see before it starts working. Also scripts/redos-scan.ts heads.
 */
export function literals(source: string): string[] {
  const out: string[] = [];
  let run = '';
  const flush = () => {
    if (run.length >= 2) out.push(run);
    run = '';
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') {
      const n = source[i + 1] ?? '';
      i++;
      if (/[A-Za-z0-9]/.test(n)) {
        flush(); // \d \w \s \b \u… \x…: a class or an anchor, not a literal
        if (n === 'u' && source[i + 1] === '{') i = source.indexOf('}', i);
        else if (n === 'u') i += 4;
        else if (n === 'x') i += 2;
      } else run += n;
      continue;
    }
    if (c === '[') {
      flush();
      for (i++; i < source.length && source[i] !== ']'; i++) if (source[i] === '\\') i++;
      continue;
    }
    if (c === '(') {
      flush();
      if (source[i + 1] === '?') {
        const m = /^\(\?(?:[:=!]|<[=!]|<[A-Za-z]\w*>|[a-z-]+:)/.exec(source.slice(i));
        if (m) i += m[0].length - 1;
      }
      continue;
    }
    if (c === '{') {
      if (source[i + 1] === '0') run = run.slice(0, -1); // the last character may be absent
      flush();
      i = source.indexOf('}', i);
      continue;
    }
    if ('|)^$.'.includes(c)) {
      flush();
      continue;
    }
    if ('*+?'.includes(c)) {
      run = run.slice(0, -1); // the last character is optional or repeated: not part of the run
      flush();
      continue;
    }
    run += c;
  }
  flush();
  return out;
}

/** Stand-ins for \w \d \s . \p{L} and common separators, besides the characters a pattern spells. */
const BASELINE = ['a', 'A', '1', ' ', '_', '-', '.', '가', '\t'];
/** What may follow a literal before a repeat starts: TKT[-_](?:[A-Z]+[-_]?)+ grows after "TKT-". */
const AFTER_LITERAL = ['-', '_', '.', '/', ' ', '1', 'a'];
const WORD = /[\p{L}\p{N}_]/u;
const MAX_SPELLED = 30;
const MAX_HEADS = 12;
const MAX_UNITS = 80;

/** What a pattern is tried on: heads (where it starts working) and units (repeated after the head). */
export function trialInputs(pattern: string): { heads: string[]; units: string[] } {
  // Escapes of letters (\d \p{L} \u{…}) and the syntax characters out; what is left is spelled.
  const spelled = [...new Set(pattern.replace(/\\[pPu]\{[^}]*\}|\\[A-Za-z]/g, '').replace(/[\\()[\]{}|^$*+?]/g, ''))].slice(0, MAX_SPELLED);
  // The baseline first: a pattern spelling many characters (a list of names) must not crowd out \d \s.
  const chars = [...new Set([...BASELINE, ...spelled])];
  const words = chars.filter((c) => WORD.test(c));
  const marks = chars.filter((c) => !WORD.test(c));
  // A word then a mark: a repeat of (\w+\s)+ needs both to grow. The stand-ins for \w and \d first:
  // (?:\d+\s|\d\s)+ grows on "1 ", which no character it spells gives.
  const pairs = [...new Set(['a', '1', ...words.filter((w) => !BASELINE.includes(w)).slice(0, 2)])].flatMap((w) => marks.map((m) => w + m));
  const lits = literals(pattern).map((s) => s.slice(0, 40));
  // A repeat after two literal runs (https?://(…)+ grows after "http" + "://") or after a literal and a mark.
  const joined = lits.length > 1 ? [lits.slice(0, 2).join(''), lits.join('').slice(0, 80)] : [];
  const marked = lits.slice(0, 2).flatMap((l) => AFTER_LITERAL.map((c) => l + c));
  return {
    heads: [...new Set(['', ...lits.slice(0, 3), ...joined, ...marked])].slice(0, MAX_HEADS),
    units: [...new Set([...chars, ...pairs, ...lits.filter((l) => l.length <= 8)])].slice(0, MAX_UNITS),
  };
}

const ctx = vm.createContext({ job: null as null | (() => void) });
const script = new vm.Script('job()');

/** A run's CPU time, and whether the wall time cut it: then what it used until cut, a lower bound. */
interface Run {
  ms: number;
  cut: boolean;
}

/**
 * CPU milliseconds this thread used for one run (another process taking the CPU does not count,
 * as in test/linear.ts, nor V8's GC helper threads), cut off after limitMs of wall time. Every judgment below is by CPU used, never
 * by a wall-time cut alone: a moment the process did not run (a stall, a swap) cut a linear
 * regex's run and refused it once in 184 checks.
 */
function cpuTime(run: () => void, limitMs: number): Run {
  const wall = Math.max(1, Math.ceil(limitMs));
  ctx.job = run;
  const t = process.threadCpuUsage();
  let cut = false;
  try {
    script.runInContext(ctx, { timeout: wall });
  } catch (err) {
    // Made in the vm's realm: not an instanceof Error here, so told by its code.
    if ((err as { code?: unknown } | null)?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw err;
    cut = true;
  } finally {
    ctx.job = null;
  }
  const now = process.threadCpuUsage();
  const ms = (now.user - t.user + now.system - t.system) / 1000;
  return { ms, cut };
}

/** Step 1: every trial input at this size; an exponential regex blows up within a few dozen characters. */
const PROBE = 500;
/** Step 1: CPU ms at PROBE characters that is a blowup (a linear regex takes well under 1 ms). */
const BLOWUP_CPU_MS = 300;
/** Step 1: wall times a run gets to use BLOWUP_CPU_MS, a longer one when the shorter cut it (other processes took the CPU). */
const PROBE_WALLS = [BLOWUP_CPU_MS + 50, 1000, 2000];
/** Wall time for starting step 1's runs, and for step 2 (a trial started in time may run a little over). */
const PROBE_BUDGET_MS = 1000;
const GROW_BUDGET_MS = 2000;
// The times below marked "scaled" were set on an Apple M5 Pro and are scaled by the machine's
// speed (speed()), so a slow machine does not refuse a heavy linear regex a fast one passes.
/** Step 2: a trial input slower than this (scaled) at 2000 characters is tried smaller instead (8000 and up would take seconds). */
const HEAVY_T2_MS = 100;
/** Step 2: 8000 characters this slow (scaled) is grown to 16000 only, not 32000 (a quadratic's 32000 would take seconds). */
const HEAVY_T8_MS = 100;
/**
 * Quadratic or worse growth up to this (scaled) at 2000 characters refuses a trial too heavy to
 * grow further (a quadratic takes 1.3 s at 8000 then). A wide window grows as a quadratic while it
 * fills, so this is what tells a heavy one from a quadratic: 3.6 times the heaviest measured,
 * (?:\p{L}|\p{N}|[-_]){0,3000}@corp at 22 ms; the quadratic \w+.{0,15}@corp takes 113 ms.
 */
const FLOOR_2000_MS = 80;
/** Step 2: 8000 characters this slow (scaled), having grown past GROWTH_8 from 2000, is refused without a bigger size (16000 would take seconds more): FLOOR_2000_MS moved to 8000. */
const OUTRIGHT_T8_MS = 16 * FLOOR_2000_MS;
/**
 * Growth that refuses. Linear grows 4x per 4x of input and quadratic 16x; a wide bounded window
 * .{0,W} grows as a quadratic while it fills (n < W), so 2000 → 8000 only picks a trial for the
 * next size: there a window up to about 8000 wide grows at most 3x per 2x (16000) and 7x per
 * 4x (32000) on a performance core, a quadratic 4x and 16x. Kept to about 7000 wide: on an efficiency core the 16000 /
 * 8000 ratio of an 8000-wide window ranged 2.6 to 3.6 (a refusal 2 times in 26), on a performance
 * core 2.96 to 2.97.
 */
const GROWTH_8 = 6;
const GROWTH_16 = 3.4;
const GROWTH_32 = 8;
/**
 * A trial too heavy to grow from 2000 (or whose 8000 runs past WHOLE_WALL_MS) is tried at 1000 →
 * 2000, or 500 → 1000 when 500 takes SMALL_FROM_500_MS (scaled): refused when it grows past
 * GROWTH_16 (quadratic or worse) to FLOOR_2000_MS, or what a quadratic takes at 1000 then. A cubic
 * slipped between the steps otherwise: \d+\.?\d+% takes 35 ms at 500 characters (under step 1's
 * blowup), 1.6 s at 2000 and 12 s at 4000.
 */
const SMALL_FROM_500_MS = 25;
/** Wall time for a whole run (a denominator), past the budget if need be (scaled). */
const WHOLE_WALL_MS = 3000;
/**
 * Wall time step 2 takes at most, past the budget: a run it cuts before it could tell passes the
 * entry. Telling a heavy wide window from a light quadratic takes a run longer than the window,
 * whose time grows with the machine's slowness: two 16000 runs of \w+.{0,10}@corp took 13 s here
 * and a quadratic 27 s on a machine 8 times slower. So a slow or busy machine may pass one.
 */
const STEP2_MAX_MS = 8000;
/** A numerator's first wall time, as a share of the CPU time it must reach (a longer one when that cut it short of it). */
const NUMERATOR_WALL = 1.15;
/**
 * A grown run past growth × SURE over the 8000s on both its sides, and this long, refuses without a
 * second. Not proof against the thread slowing during that one run only: with the process's QoS
 * switched every 0.3 to 1 s (efficiency and performance cores in turn), a 8000-wide window was
 * refused so; ordinary load and GC did not.
 */
const SURE = 1.1;
const SURE_MIN_MS = 1000;

/**
 * The machine's speed against the one the scaled times were set on: CPU ms of a fixed run (a
 * 2000-wide window filling 4000 characters, to a character the text has: one it lacks could be
 * skipped by a future V8), the least of three, over what it takes there (11 to 12 ms). Under load
 * it slows as a regex does (both 1.2 to 1.3 times with 30 busy processes on 15 cores).
 */
const REF_MS = 11;
const refRe = /.{0,2000}\u203d/gu;
const refText = 'a'.repeat(4000) + '\u203d';
export function speed(): number {
  let least = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = cpuTime(() => {
      refRe.lastIndex = 0;
      while (refRe.exec(refText));
    }, WHOLE_WALL_MS);
    least = Math.min(least, t.ms);
  }
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, least / REF_MS));
}
const SPEED_MIN = 0.5;
const SPEED_MAX = 30;

/**
 * Whether the regex, run as the Detector runs it, grows much faster than its input on one of
 * the trial inputs. whole: a whole-value test (allow, compiled ^(?:…)$); else a search through the
 * text from every position (dictionary, flag g).
 *
 * Step 1 runs every trial input short, for a blowup. Step 2 grows them within a budget, for a
 * quadratic or worse growth. A run that is a ratio's numerator goes only as far as it must to tell
 * (a little over the growth that refuses), so one cut short is judged by what it already used; a
 * denominator is a whole run, as a cut one would make the ratio too big. A run cut before it could
 * tell is not judged, so the budget, STEP2_MAX_MS or a busy machine can make an entry pass, never
 * refuse. A refusal is measured twice, but for a long grown run well past the growth (SURE).
 */
export function slowRegex(re: RegExp, pattern: string, whole: boolean): boolean {
  const run = (text: string) =>
    whole
      ? () => {
          re.test(text);
        }
      : () => {
          re.lastIndex = 0;
          for (let m: RegExpExecArray | null; (m = re.exec(text)); ) if (m[0] === '') re.lastIndex = pastChar(text, m.index);
        };
  // Ends in a character outside Latin-1: on an all-Latin-1 string V8 fails at once a regex that
  // needs a character beyond it, so \w+팀 ran linear on ASCII units and passed.
  const input = (head: string, unit: string, n: number) => run(head + unit.repeat(Math.ceil(n / unit.length)) + '\u203d');
  // Whether ms is past a scaled time; the machine's speed is taken only when it may matter.
  let measured: number | undefined;
  const scale = () => (measured ??= speed());
  const over = (ms: number, time: number) => ms >= time * SPEED_MIN && ms >= time * scale();
  // Whether a run uses `need` CPU ms, given a longer wall time when a shorter one cut it first.
  const reaches = (r: () => void, need: number): boolean => {
    for (const wall of PROBE_WALLS) {
      const t = cpuTime(r, wall);
      if (t.ms >= need) return true;
      if (!t.cut) return false;
    }
    return false;
  };
  try {
    const { heads, units } = trialInputs(pattern);
    const trials = heads.flatMap((head) => units.map((unit) => [head, unit] as const));
    let start = performance.now();
    for (const [head, unit] of trials) {
      if (performance.now() - start > PROBE_BUDGET_MS) break;
      const r = input(head, unit, PROBE);
      if (reaches(r, BLOWUP_CPU_MS) && reaches(r, BLOWUP_CPU_MS)) return true;
    }
    start = performance.now();
    const end = start + STEP2_MAX_MS;
    const left = () => GROW_BUDGET_MS - (performance.now() - start);
    const capped = (wall: number) => Math.min(wall, end - performance.now());
    // A numerator: CPU ms of a run, cut a little after it could use `enough` (again, longer, when it
    // was cut short of it: other processes took the CPU). Running it to the end would only spend
    // STEP2_MAX_MS: past `enough` it refuses as it is.
    const upTo = (r: () => void, enough: number) => {
      const t = cpuTime(r, capped(enough * NUMERATOR_WALL + 10));
      return t.cut && t.ms < enough ? cpuTime(r, capped(enough * 3 + 10)) : t;
    };
    // A denominator: a whole run's CPU ms, or undefined.
    const wholeRun = (r: () => void) => {
      const t = cpuTime(r, capped(WHOLE_WALL_MS * Math.max(1, scale())));
      return t.cut ? undefined : t.ms;
    };
    // Too heavy to grow: whether it grows from size to twice past GROWTH_16 and to the floor, measured twice.
    const small = (head: string, unit: string) => {
      const r500 = input(head, unit, PROBE);
      const t500 = wholeRun(r500);
      if (t500 === undefined) return false;
      // Step 1's blowup, for a trial its budget left out that ends within the wall time (one that
      // does not passes above), and to keep the runs below short. Once more, as far as it must.
      if (t500 >= BLOWUP_CPU_MS) return upTo(r500, BLOWUP_CPU_MS).ms >= BLOWUP_CPU_MS;
      const size = over(t500, SMALL_FROM_500_MS) ? 500 : 1000;
      const floor = FLOOR_2000_MS * ((2 * size) / 2000) ** 2 * scale();
      const past = (t: number) => Math.max(GROWTH_16 * t, floor);
      const t = size === 500 ? t500 : wholeRun(input(head, unit, size));
      if (t === undefined) return false;
      const r = input(head, unit, 2 * size);
      if (!(upTo(r, past(t) + 1).ms > past(t))) return false;
      // Once more, against a denominator measured next to it (one from seconds before, on a faster
      // core or with more of the CPU, made a window's growth look like a quadratic's).
      const again = wholeRun(input(head, unit, size));
      if (again === undefined) return false;
      return upTo(r, past(again) + 1).ms > past(again);
    };
    for (const [head, unit] of trials) {
      if (left() < HEAVY_T2_MS) break;
      const r2 = input(head, unit, 2000);
      let a = cpuTime(r2, capped(3 * HEAVY_T2_MS));
      // On a slow machine, HEAVY_T2_MS scaled may be past the wall time that cut it.
      if (a.cut && scale() > 1) a = cpuTime(r2, capped(3 * HEAVY_T2_MS * scale()));
      if (a.cut || over(a.ms, HEAVY_T2_MS)) {
        if (small(head, unit)) return true;
        continue;
      }
      const t2 = a.ms;
      const r8 = input(head, unit, 8000);
      // Within the budget it runs whole, to be the next size's denominator.
      const b = cpuTime(r8, capped(Math.max(left(), (Math.max(GROWTH_8 * t2, 2) + 1) * 3 + 10)));
      if (!(b.ms > 2 && b.ms > GROWTH_8 * t2)) continue;
      const t8 = b.cut ? wholeRun(r8) : b.ms;
      if (t8 === undefined) {
        if (small(head, unit)) return true;
        continue;
      }
      if (over(t8, OUTRIGHT_T8_MS)) {
        const again8 = wholeRun(r8);
        if (again8 !== undefined && over(again8, OUTRIGHT_T8_MS) && again8 > GROWTH_8 * t2) return true;
        continue;
      }
      const [n, growth] = over(t8, HEAVY_T8_MS) ? [16000, GROWTH_16] : [32000, GROWTH_32];
      const rn = input(head, unit, n);
      const tn = upTo(rn, growth * t8 * SURE + 1).ms;
      if (!(tn > 30 && tn > growth * t8)) continue;
      // Against the 8000s on both sides of it: the lower of two refused a wide window when the
      // thread slowed between them (the CPU shared under load). A long run well past both refuses
      // at once (two of them would not fit STEP2_MAX_MS on a slow machine); else once more, against
      // an 8000 measured next to it (a pause in one run made 52x of a linear 4x).
      const again8 = wholeRun(r8);
      if (again8 === undefined) continue;
      if (tn > growth * Math.max(t8, again8) * SURE && tn >= SURE_MIN_MS) return true;
      const againN = upTo(rn, growth * again8 + 1).ms;
      if (againN > 30 && againN > growth * again8) return true;
    }
    return false;
  } finally {
    re.lastIndex = 0;
  }
}

// Verdicts by pattern, for this process: the overview polls the config every few seconds (and the
// settings page reads it and the shared files on every load), so a refused entry left in the file
// would be tried again on every poll, holding the request thread each time (a refusal can take
// seconds). Kept until a restart, a pass under heavy load too: trying it again would hold the
// request thread again, and changes nothing that runs. Oldest out first past the cap (clearing
// them all made every poll try a config of more entries again). No compiled regex kept (see the
// Detector's note on a cache that ran the heap out).
const verdicts = new Map<string, boolean>();
const MAX_VERDICTS = 2000;

/** Whether one entry's regex is slow, compiled as the Detector compiles it; an invalid one is left to the Detector to refuse. */
function slowEntry(pattern: string, whole: boolean): boolean {
  const key = `${whole ? 'w' : 's'}\u0000${pattern}`;
  const known = verdicts.get(key);
  if (known !== undefined) return known;
  let slow: boolean;
  try {
    const re = whole ? compileWholeRegex({ pattern }, '') : compileUserRegex({ pattern }, 'g', '');
    slow = slowRegex(re, pattern, whole);
  } catch {
    // Invalid, or too large to run (V8 compiles on the first run): the Detector refuses it in its
    // own words. Not passed on: V8's message quotes the whole pattern.
    return false;
  }
  if (verdicts.size >= MAX_VERDICTS) verdicts.delete(verdicts.keys().next().value!);
  verdicts.set(key, slow);
  return slow;
}

const SLOW = '정규식이 어떤 글에서는 아주 느려집니다(글이 길어질수록 시간이 길이보다 훨씬 빨리 늘어남). 이대로면 긴 글 하나에 TrustButMask가 오래 멈춥니다.';
const FIX: Record<'dictionary' | 'allow', string> = {
  dictionary:
    '반복(+·*) 안에 다시 반복을 두지 마세요. 앞에 고정 글자가 없는 \\w+·.*·[…]+는 모든 자리에서 끝까지 읽으므로 {1,64}처럼 길이 상한을 두거나, 고정 글자나 \\b·(?<![…]) 같은 시작 경계를 앞에 두세요. 이메일·호스트 이름은 마스킹할 도메인(domains)에 넣어도 됩니다.',
  allow: '반복(+·*) 안에 다시 반복을 두지 마세요.',
};

/**
 * Refuses a slow regex entry by list and place, never its text (a dictionary entry is itself the
 * secret). dictionary entries are searched for, allow entries tested against a whole value.
 */
export function checkSlowEntries(entries: readonly Pattern[] | undefined, where: 'dictionary' | 'allow'): void {
  for (const [i, e] of (entries ?? []).entries()) {
    if (!isRegexEntry(e) || !slowEntry(e.pattern, where === 'allow')) continue;
    throw new ConfigError(`${where}의 ${i + 1}번째 항목 ${SLOW} ${FIX[where]}`);
  }
}
