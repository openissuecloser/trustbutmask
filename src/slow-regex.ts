// The user's regexes (dictionary, allow; own config and shared files) tried before they are used:
// one whose time grows much faster than its input would hold the single-threaded proxy for minutes
// to hours on one long string (a nested repeat like (a+)+b, or an unbounded \w+ / .* before a
// literal, searched from every position), and every session with it. checkConfig refuses such an
// entry at startup and on a dashboard save, like an invalid regex.
//
// How: the regex runs, compiled as the Detector compiles it, on a head + unit × n + "!", where the
// heads are '' and its literal runs and the units are characters it spells, a baseline for
// \w \d \s . \p{L}, word + mark pairs and short literal runs. Each run is inside a vm with a
// timeout, so a blowup is cut off. Judged by growth, not by a fixed time, so a busy machine does
// not refuse a linear regex: a run that takes over 2 ms at 8000 characters and grew more than 6x
// from 2000 (linear grows 4x, quadratic 16x) is run at 32000, and refused when that grew more than
// 8x again and took over 30 ms (or ran past the limit at any size). An exponential regex runs past
// the limit at once.
//
// Only repeated shapes are tried, as in scripts/redos-scan.ts: passing does not prove a regex
// linear. A built-in rule is not tried here (redos-scan and regex-check cover those).

import vm from 'node:vm';
import { compileUserRegex, compileWholeRegex, isRegexEntry, type Pattern } from './patterns.ts';
import { ConfigError } from './error-text.ts';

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

/**
 * CPU milliseconds for one run (another process taking the CPU does not count, as in
 * test/linear.ts); Infinity when it runs past limitMs of wall time.
 */
function cpuTime(run: () => void, limitMs: number): number {
  ctx.job = run;
  const t = process.cpuUsage();
  try {
    script.runInContext(ctx, { timeout: Math.ceil(limitMs) });
  } catch (err) {
    // Made in the vm's realm: not an instanceof Error here, so told by its code.
    if ((err as { code?: unknown } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return Infinity;
    throw err;
  } finally {
    ctx.job = null;
  }
  const d = process.cpuUsage(t);
  return (d.user + d.system) / 1000;
}

/** Wall time a run may take: 40x the size before (linear takes 4x, quadratic 16x), so only a blowup runs past it, busy or not. */
const limitAfter = (ms: number) => Math.max(1000, 40 * ms);
/** Wall time one entry is tried for: past it, what was tried so far decides (a heavy linear regex held a save for many seconds). */
const BUDGET_MS = 2000;

/**
 * True when the regex, run as the Detector runs it, grows much faster than its input on one of
 * the trial inputs. whole: a whole-value test (allow, compiled ^(?:…)$); else a search through the
 * text from every position (dictionary, flag g).
 */
export function slowRegex(re: RegExp, pattern: string, whole: boolean): boolean {
  const run = (text: string) =>
    whole
      ? () => {
          re.test(text);
        }
      : () => {
          re.lastIndex = 0;
          for (let m: RegExpExecArray | null; (m = re.exec(text)); ) if (m[0] === '') re.lastIndex++;
        };
  const start = performance.now();
  try {
    const { heads, units } = trialInputs(pattern);
    for (const head of heads) {
      for (const unit of units) {
        if (performance.now() - start > BUDGET_MS) return false;
        const at = (n: number, limit: number) => cpuTime(run(head + unit.repeat(Math.ceil(n / unit.length)) + '!'), limit);
        const t2 = at(2000, 1000);
        if (t2 === Infinity) return true;
        let t8 = at(8000, limitAfter(t2));
        if (t8 === Infinity) return true;
        if (!(t8 > 2 && t8 > 6 * t2)) continue;
        let t32 = at(32000, limitAfter(t8));
        if (t32 === Infinity) return true;
        if (!(t32 > 30 && t32 > 8 * t8)) continue;
        // Once more before refusing, the lower of each: a refusal stops the proxy from starting.
        t8 = Math.min(t8, at(8000, limitAfter(t2)));
        t32 = Math.min(t32, at(32000, limitAfter(t8)));
        if (t32 === Infinity || (t32 > 30 && t32 > 8 * t8)) return true;
      }
    }
    return false;
  } finally {
    re.lastIndex = 0;
  }
}

// Passes by pattern: the settings page reads the config (and the shared files) on every load. A
// refusal is not kept: tried again on the next read, it cannot outlive a moment of bad timing.
// No compiled regex kept (see the Detector's note on a cache that ran the heap out).
const passed = new Set<string>();
const MAX_PASSED = 1000;

/** Whether one entry's regex is slow, compiled as the Detector compiles it; an invalid one is left to the Detector to refuse. */
function slowEntry(pattern: string, whole: boolean): boolean {
  const key = `${whole ? 'w' : 's'}\u0000${pattern}`;
  if (passed.has(key)) return false;
  let slow: boolean;
  try {
    const re = whole ? compileWholeRegex({ pattern }, '') : compileUserRegex({ pattern }, 'g', '');
    slow = slowRegex(re, pattern, whole);
  } catch {
    // Invalid, or too large to run (V8 compiles on the first run): the Detector refuses it in its
    // own words. Not passed on: V8's message quotes the whole pattern.
    return false;
  }
  if (!slow) {
    if (passed.size >= MAX_PASSED) passed.clear();
    passed.add(key);
  }
  return slow;
}

const SLOW = '정규식이 어떤 글에서는 아주 느려집니다(글이 길어질수록 시간이 길이보다 훨씬 빨리 늘어남). 이대로면 긴 글 하나에 프록시가 오래 멈춥니다.';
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
