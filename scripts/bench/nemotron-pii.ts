// The current detector's recall on Nemotron-PII (docs/benchmark.md "탐지: 미국 개인정보"): a
// synthetic English PII corpus by NVIDIA (CC-BY-4.0), both splits pinned to one revision and
// SHA-256, used as a check of the rules. No model, no dictionary. Counts and shapes only.
//
// usage: node scripts/bench/nemotron-pii.ts [--split test|train] [--locale us|intl|all] [--shapes] [--json]
//
// Both splits have 100,000 records; each record carries a locale: us (U.S. conventions) or intl. The
// default is the us half of the test split (50,000 records). The test split is what rules were
// fixed while looking at (CONTRIBUTING "탐지 규칙을 고칠 때"), so a number from test after a fix can
// be inflated; train was not looked at, and is what npm run benchmark and docs/benchmark.md report.
// Rules are fixed from test's --shapes only; train's numbers are looked at once, after the rules are
// done (a rule fixed after looking at train makes train looked-at data too).
// Per label: found (any detected span overlaps it), covered (the detected spans together cover
// every character of it: nothing of it is left after masking), and the kinds that overlapped.
// "outside" counts detected spans (each occurrence) that overlap no gold entity of any label: an
// upper bound on false positives, as the corpus does not mark every number. --shapes prints the
// commonest shapes of the values not covered (see `shape`; never the value: a value printed passes
// through the proxy and gets remembered). --shapes is refused with --split train: shapes come from
// test only, and train's intl half has numbers of countries with no rule yet, whose shapes a later
// bundle must not see before measuring there.
//
// Exit code 0 after printing, 2 when the data is missing or not the pinned file, or for --split
// train with --shapes. The data is read from .cache/nemotron-pii in the main working folder
// (worktrees share it). Get it, there:
//   mkdir -p .cache/nemotron-pii && cd .cache/nemotron-pii
//   for s in test train; do curl -fL -o $s.parquet https://huggingface.co/datasets/nvidia/Nemotron-PII/resolve/b70ffaf5ff39e079776134c5bf4381f00a9fd1ed/data/$s-00000-of-00001.parquet; done
//   for s in test train; do uv run --no-project --with pyarrow python -c "import sys, json, ast, pyarrow.parquet as pq; s = sys.argv[1]; open(s + '.jsonl', 'w', encoding='utf-8').writelines(json.dumps({'uid': r['uid'], 'locale': r['locale'], 'format': r['document_format'], 'text': r['text'], 'spans': ast.literal_eval(r['spans'])}, ensure_ascii=False) + '\n' for r in pq.read_table(s + '.parquet').to_pylist())" $s; done

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Detector } from '../../src/detect.ts';
import { cacheDir } from '../cache.ts';
import { printHelp, unknownArg } from '../help.ts';
import { checkNode } from '../check-node.mjs';

const argv = process.argv.slice(2);
if (printHelp(argv, import.meta.url)) process.exit(0);
const bad = unknownArg(argv, ['--shapes', '--json'], ['--split', '--locale']);
const opt = (name: string, def: string) => (argv.includes(name) ? (argv[argv.indexOf(name) + 1] ?? '') : def);
const split = opt('--split', 'test');
const locale = opt('--locale', 'us');
if (bad !== undefined || !['test', 'train'].includes(split) || !['us', 'intl', 'all'].includes(locale)) {
  const why = bad ?? (!['test', 'train'].includes(split) ? `--split ${split || '(no value)'}` : `--locale ${locale || '(no value)'}`);
  console.error(`unknown argument: ${why}`);
  process.exit(2);
}
if (split === 'train' && argv.includes('--shapes')) {
  console.error('--shapes is for --split test only: train is measured once, without looking at its shapes (see --help)');
  process.exit(2);
}
checkNode(); // run with plain node, not npm: an old Node changes detection without an error

const SHA256: Record<string, string> = {
  test: '53dd2d02840e11bbee8e721782e6980097f8d01ee8317d926d9dab64b64ed872',
  train: 'a11c29439d5d305b40dd3acb2f86e5c0d3c15ba64e5864258941ac1dadbfd7c5',
};
const POPULATION = 100000;
const path = join(cacheDir('nemotron-pii'), `${split}.jsonl`);
if (!existsSync(path)) {
  console.error(`no ${path}: get it first (see --help)`);
  process.exit(2);
}
const raw = readFileSync(path);
if (createHash('sha256').update(raw).digest('hex') !== SHA256[split]) {
  console.error(`${path} is not the pinned revision (SHA-256 differs)`);
  process.exit(2);
}

type Span = { start: number; end: number; label: string };
type Doc = { uid: string; locale: string; format: string; text: string; spans: Span[] };
const docs: Doc[] = raw.toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
if (docs.length !== POPULATION) {
  console.error(`expected ${POPULATION} records, found ${docs.length}`);
  process.exit(2);
}
const rows = locale === 'all' ? docs : docs.filter((d) => d.locale === locale);

// Python offsets are code points; JS strings are UTF-16. Map code-point offsets to UTF-16 ones.
function unitIndex(text: string): (cp: number) => number {
  const at: number[] = [];
  let u = 0;
  for (const ch of text) {
    at.push(u);
    u += ch.length;
  }
  at.push(u);
  return (cp) => at[cp];
}

// Digits one by one (their count is the point), a lower-case run as one a, an upper-case run as up
// to three A, any other letter as L.
const shape = (v: string) =>
  v.replace(/[0-9]/g, '#').replace(/[a-z]+/g, 'a').replace(/[A-Z]+/g, (m) => 'A'.repeat(Math.min(m.length, 3))).replace(/\p{L}/gu, (c) => (/[aA]/.test(c) ? c : 'L'));

type Count = { gold: number; found: number; covered: number; kinds: Record<string, number>; missed: Record<string, number> };
const per: Record<string, Count> = {};
const outside: Record<string, number> = {};
let mismatched = 0;
const detector = new Detector();
const t0 = performance.now();
for (const d of rows) {
  const text = d.text;
  const u = unitIndex(text);
  const spans: { s: number; e: number; kind: string }[] = [];
  for (const h of detector.detect(text)) {
    if (!h.value) continue;
    for (let at = text.indexOf(h.value); at >= 0; at = text.indexOf(h.value, at + 1)) spans.push({ s: at, e: at + h.value.length, kind: h.kind });
  }
  const gold = d.spans.map((g) => ({ label: g.label, s: u(g.start), e: u(g.end) }));
  for (const g of gold) {
    if (g.s === undefined || g.e === undefined) {
      mismatched++;
      continue;
    }
    const c = (per[g.label] ??= { gold: 0, found: 0, covered: 0, kinds: {}, missed: {} });
    c.gold++;
    const over = spans.filter((x) => x.s < g.e && g.s < x.e);
    if (over.length) {
      c.found++;
      for (const k of new Set(over.map((x) => x.kind))) c.kinds[k] = (c.kinds[k] ?? 0) + 1;
    }
    let reach = g.s;
    for (const x of [...over].sort((a, b) => a.s - b.s)) if (x.s <= reach) reach = Math.max(reach, x.e);
    if (reach >= g.e) c.covered++;
    else {
      const sh = shape(text.slice(g.s, g.e));
      c.missed[sh] = (c.missed[sh] ?? 0) + 1;
    }
  }
  for (const x of spans) if (!gold.some((g) => x.s < g.e && g.s < x.e)) outside[x.kind] = (outside[x.kind] ?? 0) + 1;
}
const ms = performance.now() - t0;

const labels = Object.keys(per).sort((a, b) => per[b].gold - per[a].gold);
// No process.exit after the JSON: a pipe to stdout is written asynchronously and would be cut.
if (argv.includes('--json')) {
  console.log(JSON.stringify({ split, locale, records: rows.length, mismatched, ms: Math.round(ms), labels: Object.fromEntries(labels.map((l) => [l, { ...per[l], missed: argv.includes('--shapes') ? per[l].missed : undefined }])), outside }, null, 1));
} else {
  const pct = (n: number, t: number) => `${String(Math.round((n / t) * 1000) / 10).padStart(5)}%`;
  console.log(`${rows.length} records (${split} split, locale ${locale}), ${Math.round(ms)} ms; gold spans out of range: ${mismatched}`);
  console.log(`${'label'.padEnd(32)} ${'gold'.padStart(6)}  ${'found'.padStart(6)}  ${'covered'.padStart(7)}  kinds overlapping`);
  for (const l of labels) {
    const c = per[l];
    console.log(`${l.padEnd(32)} ${String(c.gold).padStart(6)}  ${pct(c.found, c.gold)}  ${pct(c.covered, c.gold).padStart(7)}  ${JSON.stringify(c.kinds)}`);
  }
  console.log(`detected spans outside any gold entity: ${JSON.stringify(outside)}`);
  if (argv.includes('--shapes')) {
    for (const l of labels) {
      const top = Object.entries(per[l].missed).sort((a, b) => b[1] - a[1]).slice(0, 10);
      if (top.length) console.log(`missed ${l}: ${top.map(([s, n]) => `${n}× ${s}`).join(' | ')}`);
    }
  }
}
