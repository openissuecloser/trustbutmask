// The current detector's recall on K-PII-Bench Track A (docs/pii-models.md "K-PII-Bench로 규칙 점검"):
// a synthetic Korean PII corpus written by an outside author (CC-BY-4.0), pinned to one revision
// and SHA-256, used as a check of the rules. No model, no dictionary. Counts and shapes only.
//
// usage: node scripts/ner-eval/kpii-bench-rules.ts [--all] [--shapes] [--json]
//
// The default sample is ko-pii's fixed protocol (research/external-protocol.json there): the 500
// documents with the lowest SHA-256 of the UTF-8 doc_id (then doc_id), chosen before looking at
// any result, so the numbers sit next to ko-pii's per-label table. --all runs all 28,142.
//
// Per label: strict (a span of the expected kind equal to the gold span), found (any detected span
// overlaps it), covered (the detected spans together cover every character of it: nothing of it
// is left after masking). "outside" counts detected spans (each occurrence) that overlap no gold
// entity of any label: an upper bound on false positives, as the corpus does not mark every
// number. --shapes prints the commonest shapes of the values not covered (with --json: every shape,
// every label; see `shape`; never the value: a value printed passes through the proxy and gets
// remembered).
//
// Exit code 0 after printing, 2 when the corpus is missing or not the pinned file. It is read from
// .cache/ner-eval in the main working folder (worktrees share it). Download, there:
//   curl -L -o .cache/ner-eval/data/k-pii-bench-test_track_a.jsonl \
//     https://huggingface.co/datasets/woohyun212/k-pii-bench/resolve/844f92f7beba98fa964f957ba324017e82451701/data/test_track_a.jsonl

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Detector, type Kind } from '../../src/detect.ts';
import { cacheDir } from '../cache.ts';
import { printHelp, unknownArg } from '../help.ts';
import { checkNode } from '../check-node.mjs';

const argv = process.argv.slice(2);
if (printHelp(argv, import.meta.url)) process.exit(0);
const bad = unknownArg(argv, ['--all', '--shapes', '--json']);
if (bad) {
  console.error(`unknown argument: ${bad}`);
  process.exit(2);
}
checkNode(); // run with plain node, not npm: an old Node changes detection without an error

const SHA256 = '219c023f69832f9089d59df00368320fc76be81e05ee602cf0909289cd456add';
const POPULATION = 28142;
const SAMPLE = 500;
const path = join(cacheDir('ner-eval'), 'data', 'k-pii-bench-test_track_a.jsonl');
if (!existsSync(path)) {
  console.error(`no ${path}: download it first (see --help)`);
  process.exit(2);
}
const raw = readFileSync(path);
if (createHash('sha256').update(raw).digest('hex') !== SHA256) {
  console.error(`${path} is not the pinned revision (SHA-256 differs)`);
  process.exit(2);
}

// The kinds a label is meant to become; [] = the proxy has no rule for it (names and organizations
// come from shadow mode's model, URLs and birth dates are not masked).
const EXPECT: Record<string, Kind[]> = {
  KR_RRN: ['RRN'], EMAIL_ADDRESS: ['EMAIL'], KR_PHONE_NUMBER: ['PHONE'], KR_LOCATION: ['ADDRESS'],
  KR_BANK_ACCOUNT: ['BANK_ACCOUNT'], KR_PASSPORT: ['PASSPORT'], KR_NHIS: ['HEALTH_INS'],
  KR_VEHICLE_PLATE: ['PLATE'], CREDIT_CARD: ['CARD'], KR_DRIVER_LICENSE: ['DRIVER_LICENSE'],
  IP_ADDRESS: ['PRIVATE_IP', 'PUBLIC_IP', 'IP'], USERNAME: ['HANDLE', 'USERNAME'],
  PERSON: [], ORGANIZATION: [], URL: [], DATE_OF_BIRTH: [], NRP: [],
};

type Entity = { type: string; start: number; end: number; surface: string };
type Doc = { doc_id: string; text: string; entities: Entity[] };
const docs: Doc[] = raw.toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
if (docs.length !== POPULATION) {
  console.error(`expected ${POPULATION} documents, found ${docs.length}`);
  process.exit(2);
}
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const ranked = docs.map((d) => ({ key: sha(d.doc_id), d })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.d.doc_id < b.d.doc_id ? -1 : 1));
const rows = argv.includes('--all') ? docs : ranked.slice(0, SAMPLE).map((x) => x.d);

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

// Digits one by one (their count is the point), a lower-case run as one a (an email's shape becomes
// a@a.a, which no rule takes for an address), an upper-case run as up to three A (AA####### and
// A######## are different passport shapes), a Hangul word as its last syllable after … (…시 …구
// …로: an address's levels, not its names).
const shape = (v: string) =>
  v.replace(/[0-9]/g, '#').replace(/[a-z]+/g, 'a').replace(/[A-Z]+/g, (m) => 'A'.repeat(Math.min(m.length, 3))).replace(/[가-힣]+/g, (m) => `…${m.at(-1)}`);

type Count = { gold: number; strict: number; found: number; covered: number; kinds: Record<string, number>; missed: Record<string, number> };
const per: Record<string, Count> = {};
const outside: Record<string, number> = {};
let mismatched = 0;
const detector = new Detector();
const t0 = performance.now();
for (const d of rows) {
  const text = d.text;
  const u = unitIndex(text);
  const spans: { s: number; e: number; kind: Kind }[] = [];
  for (const h of detector.detect(text)) {
    if (!h.value) continue;
    for (let at = text.indexOf(h.value); at >= 0; at = text.indexOf(h.value, at + 1)) spans.push({ s: at, e: at + h.value.length, kind: h.kind });
  }
  const gold = d.entities.map((g) => ({ ...g, s: u(g.start), e: u(g.end) }));
  for (const g of gold) {
    if (text.slice(g.s, g.e) !== g.surface) mismatched++;
    const c = (per[g.type] ??= { gold: 0, strict: 0, found: 0, covered: 0, kinds: {}, missed: {} });
    c.gold++;
    const over = spans.filter((x) => x.s < g.e && g.s < x.e);
    if (over.some((x) => x.s === g.s && x.e === g.e && (EXPECT[g.type] ?? []).includes(x.kind))) c.strict++;
    if (over.length) {
      c.found++;
      for (const k of new Set(over.map((x) => x.kind))) c.kinds[k] = (c.kinds[k] ?? 0) + 1;
    }
    let reach = g.s;
    for (const x of [...over].sort((a, b) => a.s - b.s)) if (x.s <= reach) reach = Math.max(reach, x.e);
    if (reach >= g.e) c.covered++;
    else {
      const sh = shape(g.surface);
      c.missed[sh] = (c.missed[sh] ?? 0) + 1;
    }
  }
  for (const x of spans) if (!gold.some((g) => x.s < g.e && g.s < x.e)) outside[x.kind] = (outside[x.kind] ?? 0) + 1;
}
const ms = performance.now() - t0;

const labels = Object.keys(per).sort((a, b) => (EXPECT[b]?.length ? 1 : 0) - (EXPECT[a]?.length ? 1 : 0) || per[b].gold - per[a].gold);
if (argv.includes('--json')) {
  console.log(JSON.stringify({ documents: rows.length, mismatched, ms: Math.round(ms), labels: Object.fromEntries(labels.map((l) => [l, { ...per[l], missed: argv.includes('--shapes') ? per[l].missed : undefined }])), outside }, null, 1));
  process.exit(0);
}
const pct = (n: number, t: number) => `${String(Math.round((n / t) * 1000) / 10).padStart(5)}%`;
console.log(`${rows.length} documents (${argv.includes('--all') ? 'all' : `lowest SHA-256(doc_id), ko-pii protocol`}), ${Math.round(ms)} ms; gold spans not matching their surface: ${mismatched}`);
console.log(`${'label'.padEnd(18)} ${'gold'.padStart(5)}  ${'strict'.padStart(6)}  ${'found'.padStart(6)}  ${'covered'.padStart(7)}  kinds overlapping`);
for (const l of labels) {
  const c = per[l];
  const mark = EXPECT[l]?.length ? '' : '  (no rule)';
  console.log(`${l.padEnd(18)} ${String(c.gold).padStart(5)}  ${pct(c.strict, c.gold)}  ${pct(c.found, c.gold)}  ${pct(c.covered, c.gold).padStart(7)}  ${JSON.stringify(c.kinds)}${mark}`);
}
console.log(`detected spans outside any gold entity: ${JSON.stringify(outside)}`);
if (argv.includes('--shapes')) {
  for (const l of labels.filter((x) => EXPECT[x]?.length)) {
    const top = Object.entries(per[l].missed).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (top.length) console.log(`missed ${l}: ${top.map(([s, n]) => `${n}× ${s}`).join(' | ')}`);
  }
}
