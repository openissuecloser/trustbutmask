// `npm run benchmark -- [--json] [--only paths,variants,kpii,kdpii,nemotron,india,uk,india-held,uk-held,creddata]`:
// the measurements behind docs/benchmark.md, with no API call. Each part:
//   paths     npm run verify, seeds 1-5: the leak-test fixture at every place a request carries
//             text, as written and encoded, plus the restore round trip and the second turn
//   variants  npm run verify -- --variants, seeds 1-5: the same values in other forms; leaks the
//             docs list (variants.ts KNOWN) are counted apart from the rest
//   kpii      K-PII-Bench Track A (scripts/ner-eval/kpii-bench-rules.ts): ko-pii's 500-document
//             sample and all 28,142 documents
//   kdpii     KDPII test set (scripts/ner-eval/kdpii-rules.ts)
//   nemotron  Nemotron-PII (scripts/bench/nemotron-pii.ts): the U.S. records of its train split, the
//             one rules were not fixed by (fix by the test split's --shapes; while fixing, leave this
//             part out with --only and look at train once the rules are done)
//   india     indiapii-bench (scripts/bench/india-pii.ts): the Indian corpus the rules were fixed
//             by, so its numbers are inflated; a check that a change keeps them, run while fixing
//   uk        QuantumAiuk train (scripts/bench/uk-pii.ts): the UK corpus the rules were fixed by, as
//             india
//   india-held
//             ylemis (india-pii.ts --data ylemis): the Indian corpus no rule was fixed by, whose
//             numbers docs/benchmark.md sums up; as nemotron, leave it out with --only while fixing
//             and look once a bundle is done (maskara, kept for the next bundle's end, has no part yet)
//   uk-held   QuantumAiuk test and the two hand-written sets (uk-pii.ts --data held): as india-held;
//             about 20 values a type, so its numbers swing
//   creddata  CredData (scripts/bench/creddata.ts): real credentials in public code, through the
//             proxy as Read results; takes minutes
// A part whose data is not downloaded (its script exits 2) is skipped with how to get it (each
// script's --help). leak-test (a real Claude Code session, API cost) is not run here: npm run leak-test.
//
// Exit 0 after printing; 1 when a paths or variants check failed (a leak, an error, a round trip
// that did not restore, or a variants failure: a blocked request, a listed limit that no longer
// leaks, a variant that changed no value); 2 when a part could not run (printed: the command and its
// exit code, not the child's error, which can quote what it read; verify's own exit-2 message is the
// one exception, about fake values only). Values are never printed.

import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printHelp, unknownArg } from './help.ts';
import type { Row } from './verify.ts';
import { variantFailed, type VariantRow } from './variants.ts';
import { creddataReady, creddataRoot, formatCredData, type CredDataResult } from './bench/creddata.ts';

export const PARTS = ['paths', 'variants', 'kpii', 'kdpii', 'nemotron', 'india', 'uk', 'india-held', 'uk-held', 'creddata'] as const;
type Part = (typeof PARTS)[number];
export const SEEDS = [1, 2, 3, 4, 5];
const HERE = fileURLToPath(new URL('.', import.meta.url));

export interface PathsResult {
  seeds: number[];
  requests: number; // place × form × seed
  checked: number; // values looked for, summed over requests
  leaked: number;
  partial: number;
  roundTripFailed: number;
  errors: number;
}

export function runPaths(seeds = SEEDS): PathsResult {
  const r: PathsResult = { seeds, requests: 0, checked: 0, leaked: 0, partial: 0, roundTripFailed: 0, errors: 0 };
  for (const seed of seeds) {
    for (const row of seedRows<Row>(seed, [])) {
      r.requests++;
      r.checked += row.masked + row.leaked.length + row.partial.length;
      r.leaked += row.leaked.length;
      r.partial += row.partial.length;
      if (!row.roundTrip) r.roundTripFailed++;
      if (row.error) r.errors++;
    }
  }
  return r;
}

export interface VariantsResult {
  seeds: number[];
  variants: number;
  rows: number; // variant × situation × place × seed
  checked: number;
  leaked: number; // not listed in KNOWN
  known: number; // listed limits (docs/detection.md "잡지 않는 것")
  fixed: number; // KNOWN entries that no longer leak
  blocked: number;
  failedRows: number;
}

export function runVariants(seeds = SEEDS): VariantsResult {
  const names = new Set<string>();
  const r: VariantsResult = { seeds, variants: 0, rows: 0, checked: 0, leaked: 0, known: 0, fixed: 0, blocked: 0, failedRows: 0 };
  for (const seed of seeds) {
    for (const row of seedRows<VariantRow>(seed, ['--variants'])) {
      names.add(row.variant);
      r.rows++;
      r.checked += row.checked;
      r.leaked += row.leaked.length + row.partial.length;
      r.known += row.known.length;
      r.fixed += row.fixed.length;
      if (row.blocked) r.blocked++;
      if (variantFailed(row)) r.failedRows++;
    }
  }
  r.variants = names.size;
  return r;
}

/**
 * A script's --json output, or why it was skipped (exit 2: its own stderr, the download hint or for
 * verify its own error message; nothing else from a child is printed). Each runs in a
 * process of its own, as when run alone: on Node 26.13.1, verify's five seeds and then --variants in
 * one process masked a line-split key that --variants alone leaves (a KNOWN limit), in two runs of
 * three: once the process had made enough regex code, V8 compiled a regex modifier group with the
 * wrong case (nodejs/node#66277, fixed in Node 26.14.0; ABOUT_SECRET in src/detect.ts no longer has
 * the shape). A part run alone still does not depend on what the others ran before it.
 */
function script(rel: string, args: string[], okCodes = [0]): { ok: true; data: any } | { ok: false; why: string } {
  const p = spawnSync(process.execPath, [join(HERE, rel), ...args, '--json'], { encoding: 'utf8', maxBuffer: 256 << 20 });
  const run = `${rel} ${args.join(' ')}`.trim();
  if (p.status !== null && okCodes.includes(p.status)) {
    try {
      return { ok: true, data: JSON.parse(p.stdout) };
    } catch {
      throw new Error(`output is not JSON: ${failText(run, p.status, p.signal, p.error)}`);
    }
  }
  // Exit 2 is the scripts' own "data missing" (or not the pinned file) message, with how to get it.
  // Anything else (an exception, a signal) is a failed measurement, not a skipped one.
  if (p.status === 2) return { ok: false, why: (p.stderr ?? '').trim() || 'exit 2' };
  throw new Error(failText(run, p.status, p.signal, p.error));
}

/**
 * Why a child failed, without its stderr: an error message can quote the text being read (V8's
 * JSON.parse error quotes its input, a corpus line), which printed here would go into the session,
 * and picking a name or a place out of stderr was fooled by messages of several lines. The command
 * (to run on its own in a terminal, not through a session, to see the error), then the spawn error
 * (ENOBUFS: output over maxBuffer), the exit code or the signal.
 */
export function failText(run: string, status: number | null, signal: string | null, error?: Error): string {
  const spawn = error && ((error as NodeJS.ErrnoException).code ?? error.name);
  const end = [spawn, status !== null ? `exit ${status}` : signal && `signal ${signal}`].filter(Boolean).join(' ');
  return `${run}: ${end || 'failed'} (run node scripts/${run} in a terminal to see the error)`;
}

/** verify's rows for one seed (exit 1, a failed check, still prints them). */
function seedRows<T>(seed: number, args: string[]): T[] {
  const r = script('verify.ts', ['--seed', String(seed), ...args], [0, 1]);
  if (!r.ok) throw new Error(`${['verify.ts', '--seed', seed, ...args].join(' ')}: ${r.why}`);
  return r.data.rows;
}

export interface BenchResult {
  date: string;
  node: string;
  paths?: PathsResult;
  variants?: VariantsResult;
  kpii?: { sample?: any; all?: any; skipped?: string };
  kdpii?: { data?: any; skipped?: string };
  nemotron?: { data?: any; skipped?: string };
  india?: { data?: any; skipped?: string };
  uk?: { data?: any; skipped?: string };
  indiaHeld?: { data?: any; skipped?: string };
  ukHeld?: { data?: any; skipped?: string };
  creddata?: CredDataResult | { skipped: string };
}

export async function runBenchmark(parts: readonly Part[] = PARTS): Promise<BenchResult> {
  const r: BenchResult = { date: new Date().toLocaleDateString('sv'), node: process.version };
  if (parts.includes('paths')) r.paths = runPaths();
  if (parts.includes('variants')) r.variants = runVariants();
  if (parts.includes('kpii')) {
    const sample = script('ner-eval/kpii-bench-rules.ts', []);
    const all = sample.ok ? script('ner-eval/kpii-bench-rules.ts', ['--all']) : sample;
    r.kpii = sample.ok && all.ok ? { sample: sample.data, all: all.data } : { skipped: !sample.ok ? sample.why : !all.ok ? all.why : '' };
  }
  if (parts.includes('kdpii')) {
    const k = script('ner-eval/kdpii-rules.ts', []);
    r.kdpii = k.ok ? { data: k.data } : { skipped: k.why };
  }
  if (parts.includes('nemotron')) {
    const n = script('bench/nemotron-pii.ts', ['--split', 'train']);
    r.nemotron = n.ok ? { data: n.data } : { skipped: n.why };
  }
  if (parts.includes('india')) {
    const n = script('bench/india-pii.ts', ['--data', 'indiapii']);
    r.india = n.ok ? { data: n.data } : { skipped: n.why };
  }
  if (parts.includes('uk')) {
    const n = script('bench/uk-pii.ts', ['--data', 'tune']);
    r.uk = n.ok ? { data: n.data } : { skipped: n.why };
  }
  if (parts.includes('india-held')) {
    const n = script('bench/india-pii.ts', ['--data', 'ylemis']);
    r.indiaHeld = n.ok ? { data: n.data } : { skipped: n.why };
  }
  if (parts.includes('uk-held')) {
    const n = script('bench/uk-pii.ts', ['--data', 'held']);
    r.ukHeld = n.ok ? { data: n.data } : { skipped: n.why };
  }
  if (parts.includes('creddata')) {
    if (!creddataReady()) r.creddata = { skipped: `no CredData at ${creddataRoot()}: see node scripts/bench/creddata.ts --help` };
    else {
      const c = script('bench/creddata.ts', []);
      r.creddata = c.ok ? c.data : { skipped: c.why };
    }
  }
  return r;
}

// The labels of values the rules are meant to mask (docs/benchmark.md "탐지: 미국 개인정보"); the
// corpus marks many more (names, dates, occupations) that no rule looks for.
const NEMOTRON_LABELS = ['ssn', 'tax_id', 'phone_number', 'fax_number', 'email', 'account_number', 'credit_debit_card', 'health_plan_beneficiary_number', 'ipv4', 'ipv6', 'mac_address', 'password', 'api_key'];

// The labels of the Indian and UK corpora the rules are meant to mask (docs/benchmark.md "탐지: 인도·영국
// 개인정보"); a hard negative (a value shaped like one that is not) is printed apart, its "found" a
// false positive.
const INDIA_LABELS = ['AADHAAR', 'PAN', 'GSTIN', 'VOTER_ID', 'UPI_VPA', 'INDIAN_PASSPORT', 'INDIAN_MOBILE', 'BANK_ACCOUNT_IN'];
const UK_LABELS = ['NI_NUMBER', 'NHS_NUMBER', 'ACCOUNT_NUMBER', 'EMAIL']; // its phones are all Ofcom drama numbers: no UK mobile misses to count (other phone rules mask 13.2% in train, 15.4% held)
// ylemis names its labels in lower case; its account_id is an internal ID (acct_…), not a bank account.
const INDIA_HELD_LABELS = ['aadhaar', 'pan', 'gstin', 'voter_id', 'upi_id', 'indian_passport', 'indian_phone', 'email'];

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-');

function formatLabels(labels: Record<string, { gold: number; strict?: number; found?: number; covered?: number }>, key: 'covered' | 'found'): string[] {
  return Object.entries(labels)
    .filter(([, v]) => v.gold > 0)
    .map(([l, v]) => `  ${l.padEnd(30)} ${String(v.gold).padStart(6)}  ${pct(v[key] ?? 0, v.gold).padStart(6)}`);
}

export function formatBenchmark(r: BenchResult): string {
  const out = [`측정일 ${r.date}, Node ${r.node}`];
  if (r.paths) {
    const p = r.paths;
    out.push(
      '',
      `[경로] 시드 ${p.seeds.join('·')}, 요청 ${p.requests}개, 확인한 값 ${p.checked}개`,
      `  유출 ${p.leaked}, 일부 유출 ${p.partial}, 복원 불일치 ${p.roundTripFailed}, 오류 ${p.errors}`,
    );
  }
  if (r.variants) {
    const v = r.variants;
    out.push(
      '',
      `[변형] 시드 ${v.seeds.join('·')}, 변형 ${v.variants}가지 × 상황 2 × 자리 2, 확인한 값 ${v.checked}개`,
      `  문서에 없는 유출 ${v.leaked}, 문서에 적힌 한계로 샌 값 ${v.known}, 고쳐진 한계 ${v.fixed}, 차단 ${v.blocked}`,
    );
  }
  if (r.kpii) {
    if (r.kpii.skipped !== undefined) out.push('', `[K-PII-Bench] 건너뜀: ${r.kpii.skipped}`);
    else {
      out.push('', `[K-PII-Bench] 표본 ${r.kpii.sample.documents}건 / 전체 ${r.kpii.all.documents}건: 정답 수, 다 마스킹한 비율(전체)`);
      out.push(...formatLabels(r.kpii.all.labels, 'covered'));
      out.push(`  정답 밖에서 잡은 자리: 표본 ${JSON.stringify(r.kpii.sample.outside ?? {})}, 전체 ${JSON.stringify(r.kpii.all.outside ?? {})}`);
    }
  }
  if (r.kdpii) {
    if (r.kdpii.skipped !== undefined) out.push('', `[KDPII] 건너뜀: ${r.kdpii.skipped}`);
    else {
      out.push('', `[KDPII] 대화 ${r.kdpii.data.samples}개: 정답 수, 찾은 비율`);
      out.push(...formatLabels(r.kdpii.data.labels, 'found'));
      out.push(`  라벨 밖에서 잡은 자리: ${r.kdpii.data.outside}`);
    }
  }
  if (r.nemotron) {
    if (r.nemotron.skipped !== undefined) out.push('', `[Nemotron-PII] 건너뜀: ${r.nemotron.skipped}`);
    else {
      const n = r.nemotron.data;
      out.push('', `[Nemotron-PII] ${n.split} 세트의 미국 문서 ${n.records}건: 정답 수, 다 마스킹한 비율`);
      out.push(...formatLabels(Object.fromEntries(Object.entries(n.labels as Record<string, { gold: number; covered: number }>).filter(([l]) => NEMOTRON_LABELS.includes(l))), 'covered'));
      out.push(`  라벨 밖에서 잡은 자리: ${JSON.stringify(n.outside)}`);
    }
  }
  for (const [name, part, keep, held] of [
    ['indiapii-bench', r.india, INDIA_LABELS, false],
    ['QuantumAiuk tune', r.uk, UK_LABELS, false],
    ['ylemis', r.indiaHeld, INDIA_HELD_LABELS, true],
    ['QuantumAiuk held', r.ukHeld, UK_LABELS, true],
  ] as const) {
    if (!part) continue;
    if (part.skipped !== undefined) out.push('', `[${name}] 건너뜀: ${part.skipped}`);
    else {
      const labels = part.data.labels as Record<string, { gold: number; found: number; covered: number }>;
      const kind = held ? '규칙을 고칠 때 보지 않은 자료' : '규칙을 고치며 본 자료라 부풀려진 수치';
      out.push('', `[${name}] ${part.data.records}건(${kind}): 정답 수, 다 마스킹한 비율`);
      out.push(...formatLabels(Object.fromEntries(Object.entries(labels).filter(([l]) => (keep as readonly string[]).includes(l))), 'covered'));
      const negatives = Object.entries(labels).filter(([l]) => l.endsWith('(hard negative)'));
      if (negatives.length) out.push(`  잡으면 안 되는 값(hard negative) ${negatives.reduce((a, [, v]) => a + v.gold, 0)}개 중 잡은 것: ${negatives.reduce((a, [, v]) => a + v.found, 0)}`);
      out.push(`  라벨 밖에서 잡은 자리: ${JSON.stringify(part.data.outside)}`);
    }
  }
  if (r.creddata) {
    if ('skipped' in r.creddata) out.push('', `[CredData] 건너뜀: ${r.creddata.skipped}`);
    else out.push('', '[CredData]', formatCredData(r.creddata));
  }
  return out.join('\n');
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  const bad = unknownArg(argv, ['--json'], ['--only']);
  if (bad !== undefined) {
    console.error(`unknown argument: ${bad}`);
    return 2;
  }
  const i = argv.indexOf('--only');
  const parts = i >= 0 ? (argv[i + 1] ?? '').split(',') : [...PARTS];
  const unknown = parts.find((p) => !(PARTS as readonly string[]).includes(p));
  if (unknown !== undefined) {
    console.error(`--only takes ${PARTS.join(',')}: ${unknown}`);
    return 2;
  }
  try {
    const r = await runBenchmark(parts as Part[]);
    console.log(argv.includes('--json') ? JSON.stringify(r, null, 2) : formatBenchmark(r));
    const leak = (r.paths && (r.paths.leaked || r.paths.partial || r.paths.roundTripFailed || r.paths.errors)) || (r.variants && r.variants.failedRows);
    return leak ? 1 : 0;
  } catch (err) {
    // From script(): failText (no child output) or verify's own exit-2 message; else an error of this
    // process (aggregating, formatting), whose message holds no values.
    console.error(`측정하지 못했습니다: ${(err as Error).message}`);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
