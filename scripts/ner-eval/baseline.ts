// The current detector as the baseline of docs/pii-models.md: ADDRESS hits (rules) over the
// corpus sets, written like a model's predictions (.cache/ner-eval/pred/baseline/<set>.jsonl).
// No dictionary: a person's name is found only when listed, so PERSON is empty by construction.
// The detector returns values, not offsets: each value is located again in the text.
//
// usage: node scripts/ner-eval/baseline.ts [P1,N3,P2,N1,N2]

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Detector } from '../../src/detect.ts';

const cache = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.cache', 'ner-eval');
const sets = (process.argv[2] ?? 'P1,N3,P2,N1,N2').split(',');
const out = join(cache, 'pred', 'baseline');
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
      if (hit.kind !== 'ADDRESS') continue;
      for (let at = s.text.indexOf(hit.value); at >= 0; at = s.text.indexOf(hit.value, at + 1)) {
        spans.push({ s: at, e: at + hit.value.length, label: 'ADDRESS', raw: 'ADDRESS', score: 1 });
      }
    }
    lines.push(JSON.stringify({ id: s.id, spans, ms: +(performance.now() - t).toFixed(2), chars: s.text.length }));
  }
  writeFileSync(join(out, `${name}.jsonl`), lines.join('\n') + '\n');
  console.log(`baseline ${name}: ${lines.length} samples`);
}
writeFileSync(join(out, 'meta.json'), JSON.stringify({ model: 'baseline', disk_mb: 0, load_s: 0, sets: {} }));
