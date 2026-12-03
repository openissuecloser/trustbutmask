// `npm run redos-scan -- [--quick] [--json]`: slow-regex check for the detector. Builds inputs of
// the form head + unit × m + tail, where the heads are the literal parts of the built-in rules
// (`ghp_`, `-----BEGIN `, `password`, …) plus a few contexts, and the units are every string of one
// or two pieces from a small alphabet of characters the rules care about. Each input is run
// through Detector.detect (rules and their check functions) at a small and a larger m; an input
// whose time grows much faster than its length is listed. Exit 1 if anything is listed, 2 if the
// scan itself failed.
//
// Listed: an input whose time from 2000 to 8000 characters looks suspect (over 1 ms, more than
// 5×, or more than 0.3 ms above 4×) is run again at 32000; it is listed when 8000 → 32000 grew
// more than 8× and is over 8 ms (linear grows 4×, quadratic 16×) or came out more than 8 ms above
// 4× (a quadratic part hidden under linear work), both sizes measured again best of five. Also
// listed: any size over 30 ms twice, or one input running past 60 s (shown as not finished).
// The 32000 check runs only for inputs suspect at 8000, so a quadratic part that shows only above
// that size is missed.
// Timing is the judge, so run it alone: heavy work alongside doubles the time and gives false hits.
//
// Only repeated shapes are tried: a clean run does not prove the rules linear, it catches the
// kind of blowup found by hand so far (a line read two ways, a value that may end anywhere).
// Inputs are printed escaped and never contain real values; heads are rule literals.

import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { printHelp, unknownArg, unknownArgText } from './help.ts';
import { Detector, ruleSources } from '../src/detect.ts';

/** Characters and short runs the rules branch on: base64, separators, escapes, line numbers, quotes. */
export const PIECES = [
  'a', 'Ab', '1', 'Q1', '/', '+', '=', '-', '_', '.', ':', ': ', ' ', '\t', '\n', '\r\n', '\\n', '\\', '\\\\',
  '"', "'", '`', '@', '#', ';', ',', '→', '12\t', '12→', '(', '[', '<', '%2', '&', '가', '~', '\x1b[0m',
  '" ', '; ', 'X: ', 'QUJD', 'abcd ',
  // A line of words that looks like a header (PuTTY's line loop read the words as base64 lines).
  'X: abcd abcd\n',
];

/** Separators, escapes and line marks: pairs of them caught most blowups so far, so --quick tries those pairs too. */
const SEPARATORS = [' ', '\t', '\n', '\\', '\\n', '\\\\', '→', ';', '"', '/', ':'];

/** Extra contexts the literal parts do not spell out on their own. */
const CONTEXTS = ['', 'password=', 'password: ', 'secret = "', 'Authorization: ', '"auth": "', 'curl -u ', 'postgres://u:', '비밀번호: ', 'ID: '];

/**
 * Whole openings of rules built from several parts (a BEGIN line, a PuTTY first line), which the
 * literal runs only give in pieces. These also get units of three pieces and random longer ones.
 */
export const STRUCTURED = [
  '-----BEGIN ' + 'RSA PRIVATE KEY-----\n',
  '-----BEGIN ' + 'RSA PRIVATE KEY-----\nX: ',
  '-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----\nVersion: x\n\n',
  '---- BEGIN ' + 'SSH2 ENCRYPTED PRIVATE KEY ----\n',
  'PuTTY-User-' + 'Key-File-2: ssh-rsa\n',
  'PuTTY-User-' + 'Key-File-2: ssh-rsa\nPublic-Lines: 1\nQUJD\nPrivate-Lines: 1\n',
  'LS0tLS1CRUdJTi',
  'eyJ',
  'Authorization: Basic ',
  'Bearer ',
  'https://hooks.slack.com/services/',
  'a@',
  '010-',
  '1.2.3.',
  'fe80::',
];

/** Every string of 1..k pieces. */
export function units(pieces: string[], k: number): string[] {
  const out: string[] = [];
  let level = [''];
  for (let i = 0; i < k; i++) {
    level = level.flatMap((u) => pieces.map((p) => u + p));
    out.push(...level);
  }
  return out;
}

/**
 * The literal runs of a regex source (2+ characters, outside classes, groups' syntax and escapes
 * of letters): what a rule needs to see before it starts working.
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

/** The heads to try: the contexts, the structured openings, then rule literals (deduplicated, at most 40 characters). */
export function heads(): string[] {
  const lits = ruleSources().flatMap(literals).map((s) => s.slice(0, 40));
  return [...new Set([...CONTEXTS, ...STRUCTURED, ...lits])];
}

/** Random strings of 4 to 6 pieces (a fixed seed: the same run every time). */
export function randomUnits(pieces: string[], count: number, seed = 1): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    let u = '';
    const len = 4 + (i % 3);
    for (let j = 0; j < len; j++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      u += pieces[(seed >>> 16) % pieces.length];
    }
    out.push(u);
  }
  return out;
}

export interface Slow {
  head: string;
  unit: string;
  tail: string;
  /** Milliseconds at the small and the large size. */
  small: number;
  large: number;
  chars: number;
}

/** Lengths to grow an input through: small first, so a blowup stops the input before it hangs the scan. */
const LENGTHS = [4, 8, 12, 16, 24, 32, 48, 64, 80, 96, 128, 192, 256, 512, 2000, 8000];
/** Measured too when 8000 characters already look suspect: a mild quadratic shows there for sure. */
const CONFIRM = 32000;
const TAILS = ['', '!', '\n!'];
/** Over this at any size, the input is slow (an exponential blowup shows here long before 8000 characters). */
const LIMIT = 30;

/** Slow when the larger size costs over 8 ms and grew more than 8× on 4× the length (linear grows 4×, quadratic 16×). */
export function slow(small: number, large: number): boolean {
  return large > 8 && large > 8 * Math.max(small, 0.2);
}

/**
 * Worth measuring at CONFIRM: over 1 ms at 8000 characters, grown more than 5× from 2000, or more
 * than 0.3 ms above 4× (a quadratic part small next to the linear work still shows in the excess).
 */
export function suspect(small: number, large: number): boolean {
  return large > 1 || large > 5 * Math.max(small, 0.05) || large - 4 * small > 0.3;
}

/** Slow by the excess over linear too: 32000 characters costing more than 8 ms above 4× the 8000 ones. */
function slowExcess(small: number, large: number): boolean {
  return slow(small, large) || large - 4 * small > 8;
}

/** The shortest of `runs` timings (at most 2 unless asked): a GC pause or a busy core only makes one run longer. */
function time(d: Detector, text: string, runs = 2): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    d.detect(text);
    best = Math.min(best, performance.now() - t);
    if (best < 1 && runs === 2) break; // fast enough: no need to rule out a pause
  }
  return best;
}

/**
 * Scans every unit after each head; returns the slow inputs. onInput gets the index of each unit
 * before it runs (a hang report, and where to go on after one); onSlow each slow input when found.
 */
export function scanHeads(
  d: Detector,
  hs: string[],
  us: string[],
  onHead?: () => void,
  onInput?: (head: string, unit: number) => void,
  onSlow?: (s: Slow) => void,
): Slow[] {
  const found: Slow[] = [];
  const report = (s: Slow) => (found.push(s), onSlow?.(s));
  for (const head of hs) {
    for (const [ui, unit] of us.entries()) {
      onInput?.(head, ui);
      tails: for (const tail of TAILS) {
        const at = (len: number) => Math.max(1, Math.ceil(len / unit.length));
        const times: number[] = [];
        for (const len of LENGTHS) {
          const t = time(d, head + unit.repeat(at(len)) + tail);
          times.push(t);
          if (t > LIMIT) {
            // Once more, best of five: a busy core is not a blowup.
            const again = time(d, head + unit.repeat(at(len)) + tail, 5);
            if (again <= LIMIT) continue;
            report({ head, unit, tail, small: times.at(-2) ?? 0, large: again, chars: head.length + unit.length * at(len) });
            break tails;
          }
        }
        const [small, large] = times.slice(-2);
        if (!suspect(small, large)) continue;
        // 4× longer again: linear stays near 4×, quadratic is 16×, and it rules out a pause in one run.
        const longer = head + unit.repeat(at(CONFIRM)) + tail;
        if (!slowExcess(large, time(d, longer))) continue;
        // Both sizes again, best of five: with every core busy one timing can be several times too long.
        const a = time(d, head + unit.repeat(at(LENGTHS.at(-1)!)) + tail, 5);
        const b = time(d, longer, 5);
        if (slowExcess(a, b)) {
          report({ head, unit, tail, small: a, large: b, chars: longer.length });
          break;
        }
      }
    }
    onHead?.();
  }
  return found;
}

/** A configured detector too: dictionary terms and domains add generated regexes. */
function detector(): Detector {
  return new Detector({ dictionary: ['Acme Widgets', 'zentrox', { pattern: 'CUST-\\d{6}', regex: true }], domains: ['corp.example'] });
}

if (!isMainThread) {
  const { hs, us } = workerData as { hs: string[]; us: string[] };
  scanHeads(
    detector(),
    hs,
    us,
    () => parentPort!.postMessage({ progress: 1 }),
    (head, unit) => parentPort!.postMessage({ input: { head, unit } }),
    (slow) => parentPort!.postMessage({ slow }),
  );
  parentPort!.postMessage({ done: true });
}

const show = (s: string) => JSON.stringify(s);

/** An input still running after this long is reported and its worker stopped. */
const HANG = 60_000;

/** Exit 0 when nothing is slow, 1 when something is, 2 when the scan itself failed (as fp-scan). */
export async function main(argv = process.argv.slice(2)): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  const bad = unknownArg(argv, ['--quick', '--json']);
  if (bad !== undefined) {
    console.error(unknownArgText(bad, 'npm run redos-scan -- [--quick] [--json]'));
    return 2;
  }
  try {
    return await scan(argv);
  } catch (err) {
    console.error(`점검하지 못했습니다: ${(err as Error).message}`);
    return 2;
  }
}

async function scan(argv: string[]): Promise<number> {
  const quick = argv.includes('--quick');
  const json = argv.includes('--json');
  const hs = heads();
  // Every head with units of up to two pieces (in --quick: one piece, and pairs of separators); the
  // structured openings also with three pieces and random longer ones, where a line can be read two ways.
  const base = quick ? [...new Set([...units(PIECES, 1), ...units(SEPARATORS, 2)])] : units(PIECES, 2);
  const deep = quick ? [] : [...units(PIECES, 3).filter((u) => !base.includes(u)), ...randomUnits(PIECES, 20000)];
  const jobs = [...hs.map((h) => ({ h, us: base })), ...(deep.length ? STRUCTURED.map((h) => ({ h, us: deep })) : [])];
  const n = Math.max(1, Math.min(availableParallelism() - 1, 8));
  const tty = process.stderr.isTTY;
  const started = performance.now();
  let done = 0;
  const total = jobs.reduce((sum, j) => sum + j.us.length, 0);
  // Split each job's units into chunks so the long structured jobs spread over the threads too.
  const chunks = jobs.flatMap(({ h, us }) => {
    const size = Math.ceil(us.length / (us === base ? 1 : n * 4));
    return Array.from({ length: Math.ceil(us.length / size) }, (_, i) => ({ hs: [h], us: us.slice(i * size, (i + 1) * size) }));
  });
  // A terminal gets a counter in place; piped output (logs, CI) a line per tenth, so a long run shows it is alive.
  let shown = 0;
  const progress = (k: number) => {
    if (tty) process.stderr.write(`\r${k}/${chunks.length}`);
    else if (Math.min(10, Math.floor((k * 10) / chunks.length)) > shown) {
      shown = Math.min(10, Math.floor((k * 10) / chunks.length)); // a hung chunk's rest is queued again as one more
      const mins = ((performance.now() - started) / 60_000).toFixed(1);
      process.stderr.write(`점검 중… ${k}/${chunks.length} (${shown * 10}%, ${mins}분)\n`);
    }
  };
  const queue = [...chunks];
  const found: Slow[] = [];
  const live = new Set<Worker>();
  try {
    await Promise.all(
      Array.from({ length: n }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) await run(job);
      }),
    );
  } catch (err) {
    // One failure fails the scan: stop starting chunks and stop the running ones.
    queue.length = 0;
    for (const w of live) void w.terminate();
    throw err;
  }
  /**
   * One chunk in a worker; its slow inputs are collected as they come. An input running past HANG
   * is reported and its worker stopped, and the units after it go back on the queue.
   */
  function run(job: { hs: string[]; us: string[] }) {
    return new Promise<void>((ok, fail) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: job });
      live.add(w);
      let current = -1;
      let settled = false;
      const finish = (f: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        live.delete(w);
        f();
      };
      let timer = setTimeout(hang, HANG);
      function hang() {
        finish(() => {
          found.push({ head: job.hs[0], unit: job.us[current] ?? '', tail: '?', small: NaN, large: HANG, chars: 0 });
          if (current + 1 < job.us.length) queue.push({ hs: job.hs, us: job.us.slice(current + 1) });
          ok();
        });
        void w.terminate();
      }
      w.on('message', (m: { progress?: number; input?: { head: string; unit: number }; slow?: Slow; done?: boolean }) => {
        if (settled) return;
        clearTimeout(timer);
        timer = setTimeout(hang, HANG);
        if (m.input) current = m.input.unit;
        else if (m.slow) found.push(m.slow);
        else if (m.done) finish(ok);
        else progress(++done);
      });
      w.on('error', (err) => finish(() => fail(err)));
      w.on('exit', (code) => finish(() => fail(new Error(`작업 스레드가 결과 없이 끝났습니다(${code}).`))));
    });
  }
  if (tty) process.stderr.write('\r\x1b[K');
  const secs = ((performance.now() - started) / 1000).toFixed(0);
  if (json) console.log(JSON.stringify({ heads: hs.length, inputs: total, seconds: Number(secs), found }, null, 2));
  else {
    console.log(`머리 ${hs.length}개 × 조각 ${base.length}개${deep.length ? `, 여러 부분 머리 ${STRUCTURED.length}개 × 조각 ${deep.length}개` : ''}, ${secs}초.`);
    if (!found.length) console.log('느려지는 입력을 찾지 못했습니다.');
    for (const f of found) {
      const t = Number.isNaN(f.small) ? `${HANG / 1000}초 넘게 끝나지 않음(끝 미상)` : `${f.small.toFixed(1)}ms → ${f.large.toFixed(1)}ms`;
      console.log(`- 머리 ${show(f.head)} 뒤 ${show(f.unit)} 반복, 끝 ${show(f.tail)} (${f.chars}자): ${t}`);
    }
    if (found.length) {
      console.log('다른 무거운 작업 없이 다시 돌려 같은 입력이 또 나오는지 확인하세요(함께 돌린 작업이 있으면 가짜 느림이 나올 수 있습니다).');
      console.log('또 나오면 위 입력을 늘려 가며 Detector.detect 시간을 재서 규칙을 찾아 고치고, test/linear.ts assertLinear로 시험을 넣으세요.');
    }
  }
  return found.length ? 1 : 0;
}

if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
