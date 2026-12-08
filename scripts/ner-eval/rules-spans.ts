// What the current rules already find, every kind, written like a model's predictions
// (.cache/ner-eval/pred/rules/<set>.jsonl, label = the rule's Kind). kinds.py reads it to count
// the gold values the rules miss: a model is worth running only for those. No dictionary or
// learned values. The detector returns values, not offsets: each value is located again.
//
// usage: node scripts/ner-eval/rules-spans.ts [P3,N4,P2]

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Detector } from '../../src/detect.ts';

const cache = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.cache', 'ner-eval');
const sets = (process.argv[2] ?? 'P3,N4,P2').split(',');
const out = join(cache, 'pred', 'rules');
mkdirSync(out, { recursive: true });
const detector = new Detector();

for (const name of sets) {
  const path = join(cache, 'corpus', `${name}.jsonl`);
  if (!existsSync(path)) continue;
  const lines: string[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue;
    const s = JSON.parse(line) as { id: string; text: string };
    const t = performance.now();
    const spans: { s: number; e: number; label: string; raw: string; score: number }[] = [];
    for (const hit of detector.detect(s.text)) {
      if (!hit.value) continue;
      for (let at = s.text.indexOf(hit.value); at >= 0; at = s.text.indexOf(hit.value, at + 1)) {
        spans.push({ s: at, e: at + hit.value.length, label: hit.kind, raw: hit.kind, score: 1 });
      }
    }
    lines.push(JSON.stringify({ id: s.id, spans, ms: +(performance.now() - t).toFixed(2), chars: s.text.length }));
  }
  writeFileSync(join(out, `${name}.jsonl`), lines.join('\n') + '\n');
  console.log(`rules ${name}: ${lines.length} samples`);
}
writeFileSync(join(out, 'meta.json'), JSON.stringify({ model: 'rules', disk_mb: 0, load_s: 0, sets: {} }));
