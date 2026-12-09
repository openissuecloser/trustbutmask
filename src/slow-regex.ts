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
const WORD = /[\p{L}\p{N}_]/u;
const MAX_HEADS = 5;
const MAX_UNITS = 80;

/** What a pattern is tried on: heads (where it starts working) and units (repeated after the head). */
export function trialInputs(pattern: string): { heads: string[]; units: string[] } {
  // Escapes of letters (\d \p{L} \u{…}) and the syntax characters out; what is left is spelled.
  const spelled = pattern.replace(/\\[pPu]\{[^}]*\}|\\[A-Za-z]/g, '').replace(/[\\()[\]{}|^$*+?]/g, '');
  const chars = [...new Set([...spelled, ...BASELINE])];
  const words = chars.filter((c) => WORD.test(c));
  const marks = chars.filter((c) => !WORD.test(c));
  // A word then a mark: a repeat of (\w+\s)+ needs both to grow. The stand-ins for \w and \d too:
  // CUST-(\d+\s)+X grows on "1 ", which no character it spells gives.
  const pairs = [...new Set([...words.slice(0, 2), 'a', '1'])].flatMap((w) => marks.map((m) => w + m));
  const lits = literals(pattern).map((s) => s.slice(0, 40));
  return {
    heads: [...new Set(['', ...lits])].slice(0, MAX_HEADS),
    units: [...new Set([...chars, ...pairs, ...lits.filter((l) => l.length <= 8)])].slice(0, MAX_UNITS),
  };
}

/** One run past this is a blowup (an exponential regex reaches it within a few dozen characters). */
const LIMIT_MS = 1000;
const ctx = vm.createContext({ job: null as null | (() => void) });
const script = new vm.Script('job()');

/** Milliseconds for one run, best of two (one when fast); Infinity when it runs past the limit. */
function time(run: () => void): number {
  let best = Infinity;
  for (let i = 0; i < 2; i++) {
    ctx.job = run;
    const t = performance.now();
    try {
      script.runInContext(ctx, { timeout: LIMIT_MS });
    } catch (err) {
      // Made in the vm's realm: not an instanceof Error here, so told by its code.
      if ((err as { code?: unknown } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return Infinity;
      throw err;
    } finally {
      ctx.job = null;
    }
    best = Math.min(best, performance.now() - t);
    if (best < 1) break;
  }
  return best;
}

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
  const at = (head: string, unit: string, n: number) => time(run(head + unit.repeat(Math.ceil(n / unit.length)) + '!'));
  try {
    const { heads, units } = trialInputs(pattern);
    for (const head of heads) {
      for (const unit of units) {
        const t2 = at(head, unit, 2000);
        const t8 = t2 === Infinity ? Infinity : at(head, unit, 8000);
        if (t8 !== Infinity && !(t8 > 2 && t8 > 6 * t2)) continue;
        const t32 = t8 === Infinity ? Infinity : at(head, unit, 32000);
        if (t32 === Infinity || (t32 > 30 && t32 > 8 * t8)) return true;
      }
    }
    return false;
  } finally {
    re.lastIndex = 0;
  }
}

// Verdicts by pattern: the settings page reads the config (and the shared files) on every load.
// Booleans only, no compiled regex kept (see the Detector's note on a cache that ran the heap out).
const verdicts = new Map<string, boolean>();
const MAX_VERDICTS = 1000;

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
  if (verdicts.size >= MAX_VERDICTS) verdicts.clear();
  verdicts.set(key, slow);
  return slow;
}

/**
 * Refuses a slow regex entry by list and place, never its text (a dictionary entry is itself the
 * secret). dictionary entries are searched for, allow entries tested against a whole value.
 */
export function checkSlowEntries(entries: readonly Pattern[] | undefined, where: 'dictionary' | 'allow'): void {
  for (const [i, e] of (entries ?? []).entries()) {
    if (!isRegexEntry(e) || !slowEntry(e.pattern, where === 'allow')) continue;
    throw new ConfigError(
      `${where}의 ${i + 1}번째 항목 정규식이 어떤 글에서는 아주 느려집니다(글이 길어질수록 시간이 길이보다 훨씬 빨리 늘어남). 이대로면 긴 글 하나에 프록시가 오래 멈춥니다. 반복(+·*) 안에 다시 반복을 두지 말고, \\w+·.*·[…]+처럼 끝이 없는 반복은 {1,64}처럼 길이 상한을 두거나 앞에 고정 글자를 두세요.`,
    );
  }
}
