// The current detector's recall on two synthetic Indian PII corpora (docs/i18n.md "인도 측정 자료"),
// each pinned to one revision and SHA-256, used as a check of the rules. No model, no dictionary.
// Counts and shapes only.
//
// usage: node scripts/bench/india-pii.ts [--data indiapii|ylemis] [--shapes] [--json]
//
// - indiapii (default): maskflow-ai/indiapii-bench (CC-BY-4.0), 2,000 records. What the Indian rules
//   were fixed while looking at (CONTRIBUTING "탐지 규칙을 고칠 때"): its numbers after a fix can be
//   inflated. Each entity is a positive or a hard negative (a value shaped like one that is not:
//   a 12-digit number failing Aadhaar's check digit, an invoice number shaped like a PAN).
// - ylemis: Pranshurs/ylemis-india-pii-benchmark (CC0-1.0), 10,000 records in English and Indian
//   languages. Not looked at while fixing the rules: looked at once, after they are done (a rule
//   fixed after looking at it makes it looked-at data too).
// Per label: found (any detected span overlaps it), covered (the detected spans together cover
// every character of it), and the kinds that overlapped. For a hard negative "found" is a false
// positive. "outside" counts detected spans that overlap no gold entity of any label: an upper
// bound on false positives, as neither corpus marks every number. --shapes prints the commonest
// shapes of the values not covered (never the value: a value printed passes through the proxy and
// gets remembered); with --data ylemis, of the labels a rule finds only (the rest are kept unseen).
//
// Exit code 0 after printing, 2 when the data is missing or not the pinned file. Read from
// .cache/in-pii in the main working folder (worktrees share it). Get it, there:
//   mkdir -p .cache/in-pii && cd .cache/in-pii
//   curl -fL -o indiapii-v1.0.jsonl https://huggingface.co/datasets/maskflow-ai/indiapii-bench/resolve/eca9abbc42000198d8ad32c450b3e34a0d4b4171/indiapii-v1.0.jsonl
//   curl -fL -o ylemis-benchmark.jsonl https://huggingface.co/datasets/Pranshurs/ylemis-india-pii-benchmark/resolve/dafb239bab71cd336549de70d3328afc5a1cb652/benchmark.jsonl

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Detector } from '../../src/detect.ts';
import { cacheDir } from '../cache.ts';
import { printHelp, unknownArg } from '../help.ts';
import { checkNode } from '../check-node.mjs';

const argv = process.argv.slice(2);
if (printHelp(argv, import.meta.url)) process.exit(0);
const bad = unknownArg(argv, ['--shapes', '--json'], ['--data']);
const data = argv.includes('--data') ? (argv[argv.indexOf('--data') + 1] ?? '') : 'indiapii';
if (bad !== undefined || !['indiapii', 'ylemis'].includes(data)) {
  console.error(`unknown argument: ${bad ?? `--data ${data || '(no value)'}`}`);
  process.exit(2);
}
checkNode(); // run with plain node, not npm: an old Node changes detection without an error

// The labels some rule here is meant to find. With --data ylemis, --shapes prints these only: the
// shapes of the rest would be seen before a rule for them is written, and they are kept unseen
// for a later bundle's end measurement (docs/i18n.md "인도 측정 자료"). The commonest misses of
// the ruled labels are looked at once, after a bundle is done.
const RULED = new Set(['aadhaar', 'pan', 'gstin', 'voter_id', 'upi_id', 'indian_passport', 'indian_phone', 'email']);
const shapes = argv.includes('--shapes');
const showShapes = (label: string) => shapes && (data !== 'ylemis' || RULED.has(label));

const FILES: Record<string, { file: string; sha256: string; records: number }> = {
  indiapii: { file: 'indiapii-v1.0.jsonl', sha256: '93f7058c16909541c3c769e2456baa4f461eb20f75ece7ab8c21b94fc42531b0', records: 2000 },
  ylemis: { file: 'ylemis-benchmark.jsonl', sha256: '7003719c62f451b68ec68280fbccaca12990718ad9ee7aacbcaba66c4c43f914', records: 10000 },
};
const { file, sha256, records } = FILES[data];
const path = join(cacheDir('in-pii'), file);
if (!existsSync(path)) {
  console.error(`no ${path}: get it first (see --help)`);
  process.exit(2);
}
const raw = readFileSync(path);
if (createHash('sha256').update(raw).digest('hex') !== sha256) {
  console.error(`${path} is not the pinned revision (SHA-256 differs)`);
  process.exit(2);
}

// Both write code-point offsets; neither text has a character outside the BMP, so they are UTF-16
// offsets too (checked: a record with one is refused below rather than measured wrong).
type Entity = { start: number; end: number; label?: string; type?: string; value_class?: string };
type Doc = { text: string; entities: Entity[] };
const docs: Doc[] = raw.toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
if (docs.length !== records || docs.some((d) => /[\u{10000}-\u{10ffff}]/u.test(d.text))) {
  console.error(`expected ${records} records with no character outside the BMP`);
  process.exit(2);
}

// Digits one by one (their count is the point), a lower-case run as one a, an upper-case run as up
// to three A, any other letter as L.
const shape = (v: string) =>
  v.replace(/[0-9]/g, '#').replace(/[a-z]+/g, 'a').replace(/[A-Z]+/g, (m) => 'A'.repeat(Math.min(m.length, 3))).replace(/\p{L}/gu, (c) => (/[aA]/.test(c) ? c : 'L'));

type Count = { gold: number; found: number; covered: number; kinds: Record<string, number>; missed: Record<string, number> };
const per: Record<string, Count> = {};
const outside: Record<string, number> = {};
const detector = new Detector();
const t0 = performance.now();
for (const d of docs) {
  const text = d.text;
  const spans: { s: number; e: number; kind: string }[] = [];
  for (const h of detector.detect(text)) {
    if (!h.value) continue;
    for (let at = text.indexOf(h.value); at >= 0; at = text.indexOf(h.value, at + 1)) spans.push({ s: at, e: at + h.value.length, kind: h.kind });
  }
  const gold = d.entities.map((g) => ({ label: (g.label ?? g.type ?? '?') + (g.value_class === 'hard_negative' ? ' (hard negative)' : ''), s: g.start, e: g.end }));
  for (const g of gold) {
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
  console.log(JSON.stringify({ data, records: docs.length, ms: Math.round(ms), labels: Object.fromEntries(labels.map((l) => [l, { ...per[l], missed: showShapes(l) ? per[l].missed : undefined }])), outside }, null, 1));
} else {
  const pct = (n: number, t: number) => `${String(Math.round((n / t) * 1000) / 10).padStart(5)}%`;
  console.log(`${docs.length} records (${data}), ${Math.round(ms)} ms`);
  console.log(`${'label'.padEnd(40)} ${'gold'.padStart(6)}  ${'found'.padStart(6)}  ${'covered'.padStart(7)}  kinds overlapping`);
  for (const l of labels) {
    const c = per[l];
    console.log(`${l.padEnd(40)} ${String(c.gold).padStart(6)}  ${pct(c.found, c.gold)}  ${pct(c.covered, c.gold).padStart(7)}  ${JSON.stringify(c.kinds)}`);
  }
  console.log(`detected spans outside any gold entity: ${JSON.stringify(outside)}`);
  if (shapes) {
    const hidden = labels.filter((l) => !showShapes(l));
    if (hidden.length) console.log(`shapes not printed for labels no rule finds (kept unseen): ${hidden.join(', ')}`);
    for (const l of labels.filter(showShapes)) {
      const top = Object.entries(per[l].missed).sort((a, b) => b[1] - a[1]).slice(0, 10);
      if (top.length) console.log(`missed ${l}: ${top.map(([s, n]) => `${n}× ${s}`).join(' | ')}`);
    }
  }
}
