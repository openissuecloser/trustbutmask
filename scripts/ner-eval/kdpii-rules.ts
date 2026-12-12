// The current detector's recall on KDPII labels (docs/pii-models.md "이름·주소 밖의 활용"): a public
// dialogue PII corpus used as a check of the rules, no model involved. Counts only.
//
// usage: node scripts/ner-eval/kdpii-rules.ts [--json]   (after corpus.py --sets P2 in the main
// working folder, whose .cache/ner-eval worktrees share; prep in docs/pii-models.md "다시 재기")
//
// Exit code 0 after printing, 2 when the corpus is missing. It does not compare with a baseline:
// run it before and after a rule change and compare the two outputs.
//
// A label counts as found when a detected value overlaps its span. "outside" counts detected
// spans (each occurrence, not distinct values) that overlap no KDPII label at all (KDPII marks
// more kinds than the proxy masks, so a value inside an unrelated label is not counted there).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Detector } from '../../src/detect.ts';
import { cacheDir } from '../cache.ts';
import { printHelp, unknownArg } from '../help.ts';
import { checkNode } from '../check-node.mjs';

const argv = process.argv.slice(2);
if (printHelp(argv, import.meta.url)) process.exit(0);
const bad = unknownArg(argv, ['--json']);
if (bad) {
  console.error(`unknown argument: ${bad}`);
  process.exit(2);
}
checkNode(); // run with plain node, not npm: an old Node changes detection without an error
const path = join(cacheDir('ner-eval'), 'corpus', 'P2.jsonl');
if (!existsSync(path)) {
  console.error(`no ${path}: run scripts/ner-eval/corpus.py --sets P2 first`);
  process.exit(2);
}
type Sample = { text: string; gold: { s: number; e: number; label: string }[] };
const rows: Sample[] = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const detector = new Detector();
const total: Record<string, number> = {};
const found: Record<string, Record<string, number>> = {};
let outside = 0;
for (const s of rows) {
  const spans: { s: number; e: number; kind: string }[] = [];
  for (const h of detector.detect(s.text)) {
    for (let at = s.text.indexOf(h.value); at >= 0; at = s.text.indexOf(h.value, at + 1)) spans.push({ s: at, e: at + h.value.length, kind: h.kind });
  }
  for (const g of s.gold) {
    total[g.label] = (total[g.label] ?? 0) + 1;
    const hit = spans.find((x) => x.s < g.e && g.s < x.e);
    if (hit) (found[g.label] ??= {})[hit.kind] = (found[g.label]?.[hit.kind] ?? 0) + 1;
  }
  outside += spans.filter((x) => !s.gold.some((g) => x.s < g.e && g.s < x.e)).length;
}
// The labels the proxy has a kind for (names and nicknames only by a listed term).
const RELEVANT = /^(QT_(PHONE|MOBILE|CARD_NUMBER|ACCOUNT_NUMBER|RESIDENT_NUMBER|ALIEN_NUMBER|PASSPORT_NUMBER|DRIVER_NUMBER|IP|PLATE_NUMBER)|TMI_EMAIL|LC_ADDRESS|PS_NAME)$/;
const relevant = Object.keys(total).filter((l) => RELEVANT.test(l)).sort((a, b) => total[b] - total[a]);
if (argv.includes('--json')) {
  const labels = Object.fromEntries(relevant.map((l) => [l, { gold: total[l], found: Object.values(found[l] ?? {}).reduce((a, b) => a + b, 0), kinds: found[l] ?? {} }]));
  console.log(JSON.stringify({ samples: rows.length, labels, outside }, null, 1));
  process.exit(0);
}
for (const label of relevant) {
  const n = Object.values(found[label] ?? {}).reduce((a, b) => a + b, 0);
  console.log(`${label.padEnd(20)} ${String(n).padStart(4)}/${String(total[label]).padStart(4)} ${String(Math.round((n / total[label]) * 100)).padStart(3)}%  ${JSON.stringify(found[label] ?? {})}`);
}
console.log(`detected spans outside any KDPII label: ${outside}`);
