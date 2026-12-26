// The current detector's recall on a synthetic UK PII corpus (docs/i18n.md "영국 측정 자료"),
// pinned to one revision and SHA-256, used as a check of the rules. No model, no dictionary.
// Counts and shapes only.
//
// usage: node scripts/bench/uk-pii.ts [--data tune|held] [--shapes] [--json]
//
// QuantumAiuk/uk-pii-redaction-synthetic (Apache-2.0): chat records whose user message holds UK
// personal data and whose assistant message has it replaced by tags ([NI_NUMBER], [NHS_NUMBER],
// [SORT_CODE], [ACCOUNT_NUMBER], [PHONE] and others); the values are read back by lining the two up.
// - tune (default): train.jsonl, 3,000 records from 90 sentence templates. What the UK rules were
//   fixed while looking at (CONTRIBUTING "탐지 규칙을 고칠 때"): its numbers after a fix can be
//   inflated.
// - held: test_meta.jsonl (200 records, 20 other templates and names) and the two hand-written sets
//   wild_meta.jsonl and wild2_meta.jsonl (30 each), with their values listed. Not looked at while
//   fixing the rules: looked at once, after they are done.
// Per label: found (any detected span overlaps it), covered (the detected spans together cover
// every character of it), and the kinds that overlapped. "outside" counts detected spans that
// overlap no labelled value: an upper bound on false positives. --shapes prints the commonest shapes
// of the values not covered (never the value: a value printed passes through the proxy and gets
// remembered); with --data held, of the labels a rule finds only (the rest are kept unseen).
//
// Exit code 0 after printing, 2 when the data is missing or not the pinned file. Read from
// .cache/uk-pii in the main working folder (worktrees share it). Get it, there:
//   mkdir -p .cache/uk-pii && cd .cache/uk-pii
//   for f in train.jsonl test_meta.jsonl wild_meta.jsonl wild2_meta.jsonl; do curl -fL -o quantum-$f https://huggingface.co/datasets/QuantumAiuk/uk-pii-redaction-synthetic/resolve/750398a543653ca8d26b0765430c563d8f52b1c0/$f; done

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
const data = argv.includes('--data') ? (argv[argv.indexOf('--data') + 1] ?? '') : 'tune';
if (bad !== undefined || !['tune', 'held'].includes(data)) {
  console.error(`unknown argument: ${bad ?? `--data ${data || '(no value)'}`}`);
  process.exit(2);
}
checkNode(); // run with plain node, not npm: an old Node changes detection without an error

// The labels some rule here is meant to find. With --data held, --shapes prints these only: the
// shapes of the rest would be seen before a rule for them is written, and they are kept unseen
// for a later bundle's end measurement (docs/i18n.md "영국 측정 자료"). The commonest misses of
// the ruled labels are looked at once, after a bundle is done.
const RULED = new Set(['NI_NUMBER', 'NHS_NUMBER', 'ACCOUNT_NUMBER', 'PHONE', 'EMAIL']);
const shapes = argv.includes('--shapes');
const showShapes = (label: string) => shapes && (data !== 'held' || RULED.has(label));

const FILES: Record<string, { file: string; sha256: string; records: number }[]> = {
  tune: [{ file: 'quantum-train.jsonl', sha256: 'cc09c119a420bf40aaa6f6672e7b8c468fd3d264df5214cb79b6513d8149a53f', records: 3000 }],
  held: [
    { file: 'quantum-test_meta.jsonl', sha256: 'b1601ce3d6f678794dee9ced59a837e927e29daa69971e11a91509c3594da9e0', records: 200 },
    { file: 'quantum-wild_meta.jsonl', sha256: '833cb91be4f7fc6f7e86ff5c1e7e504dba220b32424188ca9a5085daeedf4346', records: 30 },
    { file: 'quantum-wild2_meta.jsonl', sha256: '0ee4967e4a929da3dfd42978293c5b872711371eebb5d90986b192a892452be5', records: 30 },
  ],
};

type Gold = { label: string; s: number; e: number };
type Doc = { text: string; gold: Gold[] };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every place each listed value stands in the text. */
function placed(text: string, values: { type: string; value: string }[]): Gold[] {
  const gold: Gold[] = [];
  for (const { type, value } of values) {
    if (!value) continue;
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) gold.push({ label: type, s: at, e: at + value.length });
  }
  return gold;
}

/** A chat record: the user's text, its values read back from the tagged assistant reply. */
function fromChat(line: string): Doc | undefined {
  const messages: { role: string; content: string }[] = JSON.parse(line).messages;
  const text = messages.filter((x) => x.role === 'user').at(-1)?.content ?? '';
  const parts = (messages.at(-1)?.content ?? '').split(/\[([A-Z_]+)\]/);
  const re = new RegExp(`^${parts.map((p, i) => (i % 2 ? '(.+?)' : escape(p))).join('')}$`, 's');
  const m = re.exec(text);
  if (!m) return undefined;
  const values = parts.flatMap((p, i) => (i % 2 ? [{ type: p, value: m[(i + 1) / 2] }] : []));
  return { text, gold: placed(text, values) };
}

const docs: Doc[] = [];
for (const { file, sha256, records } of FILES[data]) {
  const path = join(cacheDir('uk-pii'), file);
  if (!existsSync(path)) {
    console.error(`no ${path}: get it first (see --help)`);
    process.exit(2);
  }
  const raw = readFileSync(path);
  if (createHash('sha256').update(raw).digest('hex') !== sha256) {
    console.error(`${path} is not the pinned revision (SHA-256 differs)`);
    process.exit(2);
  }
  const lines = raw.toString('utf8').trim().split('\n');
  if (lines.length !== records) {
    console.error(`${path}: expected ${records} records`);
    process.exit(2);
  }
  for (const l of lines) {
    const d = data === 'tune' ? fromChat(l) : (({ text, pii }) => ({ text, gold: placed(text, pii) }))(JSON.parse(l));
    if (!d) {
      console.error(`${path}: a record whose reply does not line up with its message`);
      process.exit(2);
    }
    docs.push(d);
  }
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
  for (const g of d.gold) {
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
  for (const x of spans) if (!d.gold.some((g) => x.s < g.e && g.s < x.e)) outside[x.kind] = (outside[x.kind] ?? 0) + 1;
}
const ms = performance.now() - t0;

const labels = Object.keys(per).sort((a, b) => per[b].gold - per[a].gold);
// No process.exit after the JSON: a pipe to stdout is written asynchronously and would be cut.
if (argv.includes('--json')) {
  console.log(JSON.stringify({ data, records: docs.length, ms: Math.round(ms), labels: Object.fromEntries(labels.map((l) => [l, { ...per[l], missed: showShapes(l) ? per[l].missed : undefined }])), outside }, null, 1));
} else {
  const pct = (n: number, t: number) => `${String(Math.round((n / t) * 1000) / 10).padStart(5)}%`;
  console.log(`${docs.length} records (${data}), ${Math.round(ms)} ms`);
  console.log(`${'label'.padEnd(20)} ${'gold'.padStart(6)}  ${'found'.padStart(6)}  ${'covered'.padStart(7)}  kinds overlapping`);
  for (const l of labels) {
    const c = per[l];
    console.log(`${l.padEnd(20)} ${String(c.gold).padStart(6)}  ${pct(c.found, c.gold)}  ${pct(c.covered, c.gold).padStart(7)}  ${JSON.stringify(c.kinds)}`);
  }
  console.log(`detected spans outside any labelled value: ${JSON.stringify(outside)}`);
  if (shapes) {
    const hidden = labels.filter((l) => !showShapes(l));
    if (hidden.length) console.log(`shapes not printed for labels no rule finds (kept unseen): ${hidden.join(', ')}`);
    for (const l of labels.filter(showShapes)) {
      const top = Object.entries(per[l].missed).sort((a, b) => b[1] - a[1]).slice(0, 10);
      if (top.length) console.log(`missed ${l}: ${top.map(([s, n]) => `${n}× ${s}`).join(' | ')}`);
    }
  }
}
