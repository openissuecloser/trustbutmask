// `npm run binary-eval -- [--seeds 1,2] [--engine a,b] [--only image|pdf|qr]
//                         [--quick] [--regen] [--json]`:
// measures how well text extraction engines let the detector find values in images and PDFs (and
// in QR codes shown in them, apart).
// The corpus (scripts/binary-eval/corpus.ts) is the leak-test fixture's fake files rendered by
// headless Chrome in several looks, sizes, encodings and PDF kinds; it is built under
// .cache/binary-eval on first use and reused while seeds and options stay the same. Each engine
// (scripts/binary-eval/engines.ts) turns every file it reads into text, kept under
// .cache/binary-eval/out/<engine>/ for a look; scripts/binary-eval/judge.ts scores the text.
//
// Reported per engine, overall and by encoding, look and size: the share of values whose text came
// out as is (what matching a value already in the vault needs), after joining wrapped lines, and
// forgiving look-alike characters; the share the detector finds fresh, and hits near a misread
// value; false positives; time per file (warm). Values wrapped over two lines by the layout are
// counted apart. Values are never printed.
//
// A measurement, not a test: exit 0 when it ran, 2 when it could not (bad arguments, an engine
// name unknown or unusable here, building the corpus failed (no Chrome), or an engine failed
// every file it read).

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printHelp } from './help.ts';
import { width } from './term.mjs';
import { Detector } from '../src/detect.ts';
import { makeFixture, type Fixture } from './leak-test.ts';
import { buildCorpus, corpusKey, type Manifest, type Sample } from './binary-eval/corpus.ts';
import { combine, engines as allEngines, type Engine, type Extracted } from './binary-eval/engines.ts';
import { judgeSample, type SampleResult, type ValueResult } from './binary-eval/judge.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url));

export interface Args {
  seeds: number[];
  engines: string[] | null;
  only: Sample['type'] | null;
  quick: boolean;
  regen: boolean;
  json: boolean;
}

export function parseArgs(argv: string[]): Args {
  const a: Args = { seeds: [1], engines: null, only: null, quick: false, regen: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    const next = () => {
      const n = argv[++i];
      if (n === undefined) throw new Error(`${v} 뒤에 값이 필요합니다`);
      return n;
    };
    if (v === '--seeds') {
      a.seeds = [...new Set(next().split(','))].map((s) => {
        const n = Number(s);
        if (!Number.isInteger(n) || n < 0) throw new Error(`--seeds는 쉼표로 나눈 0 이상의 정수여야 합니다: ${s}`);
        return n;
      });
    } else if (v === '--engine') a.engines = next().split(',').filter(Boolean);
    else if (v === '--only') {
      const t = next();
      if (t !== 'image' && t !== 'pdf' && t !== 'qr') throw new Error('--only는 image, pdf, qr 중 하나여야 합니다');
      a.only = t;
    } else if (v === '--quick') a.quick = true;
    else if (v === '--regen') a.regen = true;
    else if (v === '--json') a.json = true;
    else throw new Error(`모르는 ${v.startsWith('-') ? '옵션' : '인자'}입니다: ${v}`);
  }
  return a;
}

function readManifest(dir: string): Manifest | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

// ---- aggregation ----

interface Bucket {
  samples: number;
  failed: number;
  intact: ValueResult[];
  wrapped: ValueResult[];
  fp: number;
  ms: number[];
}

const bucket = (): Bucket => ({ samples: 0, failed: 0, intact: [], wrapped: [], fp: 0, ms: [] });

/** A failed sample counts its values as not found: the rates are over every value, not over the files that worked. */
function add(b: Bucket, s: Sample, r: SampleResult | null, ms: number | null): void {
  b.samples++;
  if (!r) {
    b.failed++;
    for (const [k, placement] of Object.entries(s.values)) {
      const v: ValueResult = { index: Number(k), kind: '', placement, exact: false, joined: false, fuzzy: false, detected: false, near: false };
      (placement === 'wrapped' ? b.wrapped : b.intact).push(v);
    }
    return;
  }
  for (const v of r.values) (v.placement === 'wrapped' ? b.wrapped : b.intact).push(v);
  b.fp += Object.values(r.falsePositives).reduce((x, y) => x + y, 0);
  if (ms !== null) b.ms.push(ms);
}

const pct = (vs: ValueResult[], f: (v: ValueResult) => boolean) => (vs.length ? `${Math.round((vs.filter(f).length / vs.length) * 100)}%` : '-');
function quantile(xs: number[], q: number): string {
  if (!xs.length) return '-';
  const s = [...xs].sort((a, b) => a - b);
  const v = s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return v < 10 ? v.toFixed(1) : String(Math.round(v));
}

const COLUMNS = ['샘플', '실패', '값', '그대로', '이어붙임', '헷갈림허용', '탐지', '근접', '막힘', '끊긴값', '끊긴값막힘', '오탐', 'ms p50', 'ms p95'];
function row(label: string, b: Bucket): string[] {
  return [label, String(b.samples), String(b.failed), String(b.intact.length), pct(b.intact, (v) => v.exact), pct(b.intact, (v) => v.joined),
    pct(b.intact, (v) => v.fuzzy), pct(b.intact, (v) => v.detected), pct(b.intact, (v) => v.near), pct(b.intact, (v) => v.detected || v.near),
    String(b.wrapped.length), pct(b.wrapped, (v) => v.detected || v.near), String(b.fp), quantile(b.ms, 0.5), quantile(b.ms, 0.95)];
}

function table(head: string[], rows: string[][]): string {
  const ws = head.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i]))));
  const line = (r: string[]) => r.map((c, i) => (i === 0 ? c + ' '.repeat(ws[i] - width(c)) : ' '.repeat(ws[i] - width(c)) + c)).join('  ');
  return [line(head), ...rows.map(line)].join('\n');
}

/** An engine that failed every file it read did not run (Vision inside the Claude Code sandbox, a broken helper): exit 2, not a 0% result. */
function deadEngines(results: Map<string, Map<string, Extracted | Error>>): boolean {
  let dead = false;
  for (const [name, m] of results) {
    if (m.size && [...m.values()].every((r) => r instanceof Error)) {
      console.error(`${name}: 모든 파일에서 실패했습니다(첫 오류: ${(m.values().next().value as Error).message})`);
      dead = true;
    }
  }
  return dead;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const log = (s: string) => (args.json ? process.stderr : process.stdout).write(s + '\n');
  const cache = join(REPO, '.cache', 'binary-eval');
  const dir = join(cache, 'corpus');
  mkdirSync(cache, { recursive: true });

  let manifest = readManifest(dir);
  if (args.regen || manifest?.key !== corpusKey(args.seeds, args.quick)) {
    log(`말뭉치 만드는 중(시드 ${args.seeds.join(',')}${args.quick ? ', 빠르게' : ''})…`);
    try {
      manifest = await buildCorpus({ dir, cache, seeds: args.seeds, quick: args.quick, log });
    } catch (e) {
      console.error(`말뭉치를 만들지 못했습니다: ${(e as Error).message}`);
      return 2;
    }
  }
  const samples = manifest.samples.filter((s) => !args.only || s.type === args.only);
  const fixtures = new Map<number, Fixture>(manifest.seeds.map((s) => [s, makeFixture(s)]));
  const detectors = new Map([...fixtures].map(([s, fx]) => [s, new Detector({ dictionary: fx.config.dictionary, domains: fx.config.domains })]));

  let list = await allEngines(cache, log);
  if (args.engines) {
    const unknown = args.engines.filter((n) => !list.some((e) => e.name === n));
    if (unknown.length) {
      console.error(`여기서 쓸 수 없는 엔진: ${unknown.join(', ')} (있는 엔진: ${list.map((e) => e.name).join(', ')})`);
      return 2;
    }
    const want = new Set(args.engines);
    for (const e of list) if (want.has(e.name)) for (const p of e.of ?? []) want.add(p);
    list = list.filter((e) => want.has(e.name));
  }

  const results = new Map<string, Map<string, Extracted | Error>>();
  const outDir = join(cache, 'out');
  rmSync(outDir, { recursive: true, force: true });
  try {
    for (const e of list) {
      const got = new Map<string, Extracted | Error>();
      results.set(e.name, got);
      const mine = samples.filter((s) => e.reads.has(s.type));
      if (!mine.length) continue;
      log(`${e.name}: ${mine.length}개${e.of ? ` (${e.of.join(' + ')})` : ''}`);
      // One call first, not timed: the first call loads the models (times are per file, warm).
      if (e.run) await e.run(mine[0], join(dir, mine[0].file), fixtures.get(mine[0].seed)!).catch(() => {});
      for (const s of mine) {
        let r: Extracted | Error;
        if (e.of) {
          // The parts that worked: one failed part leaves the other's text.
          const parts = e.of.map((n) => results.get(n)?.get(s.id)).filter((p): p is Extracted => p !== undefined && !(p instanceof Error));
          r = parts.length ? combine(parts) : new Error('every part failed');
        } else {
          try {
            r = await e.run!(s, join(dir, s.file), fixtures.get(s.seed)!);
          } catch (err) {
            r = err as Error;
          }
        }
        got.set(s.id, r);
        if (!(r instanceof Error)) {
          const f = join(outDir, e.name, `${s.id}.txt`);
          mkdirSync(dirname(f), { recursive: true });
          writeFileSync(f, r.text);
        }
      }
    }
  } finally {
    for (const e of new Set(list.map((e) => e.close).filter(Boolean))) await e!();
  }

  // Score and aggregate.
  const judged = new Map<string, Map<string, SampleResult | null>>();
  for (const [name, got] of results) {
    const m = new Map<string, SampleResult | null>();
    for (const s of samples) {
      const r = got.get(s.id);
      if (r === undefined) continue;
      m.set(s.id, r instanceof Error ? null : judgeSample(s, fixtures.get(s.seed)!, r.text, detectors.get(s.seed)!));
    }
    judged.set(name, m);
  }

  if (args.json) {
    const out = [...judged].map(([engine, m]) => ({
      engine,
      samples: [...m].map(([id, r]) => {
        const x = results.get(engine)!.get(id)!;
        return { id, ms: x instanceof Error ? null : x.ms, error: x instanceof Error ? x.message : undefined, ...(r && { values: r.values, falsePositives: r.falsePositives }) };
      }),
    }));
    process.stdout.write(JSON.stringify({ corpus: { version: manifest.version, seeds: manifest.seeds, quick: manifest.quick, notes: manifest.notes }, engines: out }, null, 1) + '\n');
    return deadEngines(results) ? 2 : 0;
  }

  const byId = new Map(samples.map((s) => [s.id, s]));
  const group = (name: string, key: (s: Sample) => string | null) => {
    const m = new Map<string, Bucket>();
    for (const [id, r] of judged.get(name)!) {
      const s = byId.get(id)!;
      const k = key(s);
      if (k === null) continue;
      const b = m.get(k) ?? (m.set(k, bucket()), m.get(k)!);
      const x = results.get(name)!.get(id)!;
      add(b, s, r, x instanceof Error ? null : x.ms);
    }
    return m;
  };

  const lines: string[] = [];
  const types = [...new Set(samples.map((s) => s.type))];
  lines.push('', `말뭉치: 시드 ${manifest.seeds.join(',')}, 이미지 ${samples.filter((s) => s.type === 'image').length}개, PDF ${samples.filter((s) => s.type === 'pdf').length}개, QR 코드 ${samples.filter((s) => s.type === 'qr').length}개`);
  lines.push('그대로: 값이 글자 그대로 나옴(기억한 값의 문자열 일치에 필요) / 이어붙임: 공백·줄바꿈을 빼면 나옴 / 헷갈림허용: 0·O, 1·l·I 등도 같게 봄');
  lines.push('탐지: 탐지기가 처음 보는 값으로 찾음 / 근접: 못 찾았지만 같은 유형으로 몇 글자 다른 값을 찾음 / 끊긴값: 화면에서 두 줄로 나뉜 값(앞 열들에서 뺌)');
  for (const t of types) {
    lines.push('', `## ${t === 'image' ? '이미지' : t === 'pdf' ? 'PDF' : 'QR 코드(화면·PDF 쪽)'}: 엔진별`);
    const rows = [...judged.keys()].flatMap((name) => {
      const b = group(name, (s) => (s.type === t ? 'all' : null)).get('all');
      return b ? [row(name, b)] : [];
    });
    lines.push(table(['엔진', ...COLUMNS], rows));
    const dims: [string, (s: Sample) => string][] = t === 'image'
      ? [['변형(14px@2x 기준)', (s) => (s.size === 's14x2' ? s.variant : '')], ['화면 모양(PNG)', (s) => (s.variant === 'png' ? s.view : '')], ['크기(PNG)', (s) => (s.variant === 'png' ? s.size : '')]]
      : t === 'qr'
        ? [['내용(PNG, PDF 쪽)', (s) => (s.variant === 'png' || s.variant === 'pdf' ? s.view : '')], ['모듈 크기(PNG)', (s) => (s.variant === 'png' ? s.size : '')], ['변형(모듈 4px 기준)', (s) => (s.size === 'm4x1' ? s.variant : '')]]
        : [['PDF 종류', (s) => `${s.variant}/${s.view}`]];
    for (const name of judged.keys()) {
      if (name === 'oracle' || !samples.some((s) => s.type === t && results.get(name)!.has(s.id))) continue;
      for (const [title, key] of dims) {
        const g = group(name, (s) => (s.type === t && key(s) ? key(s) : null));
        if (g.size < 2 && t !== 'pdf') continue;
        lines.push('', `### ${name}: ${title}`, table(['', ...COLUMNS], [...g].sort(([a], [b]) => a.localeCompare(b)).map(([k, b]) => row(k, b))));
      }
    }
    // Detection by kind.
    const kinds = new Map<string, Map<string, ValueResult[]>>();
    for (const [name, m] of judged) {
      for (const [id, r] of m) {
        if (!r || byId.get(id)!.type !== t) continue;
        for (const v of r.values) {
          if (v.placement !== 'intact') continue;
          const k = kinds.get(v.kind) ?? (kinds.set(v.kind, new Map()), kinds.get(v.kind)!);
          (k.get(name) ?? (k.set(name, []), k.get(name)!)).push(v);
        }
      }
    }
    const names = [...judged.keys()].filter((n) => samples.some((s) => s.type === t && results.get(n)!.has(s.id)));
    lines.push('', `### 유형별 탐지(그대로/탐지), 안 끊긴 값`, table(['유형', ...names], [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([k, m]) =>
      [k, ...names.map((n) => (m.get(n) ? `${pct(m.get(n)!, (v) => v.exact)}/${pct(m.get(n)!, (v) => v.detected)}` : '-'))])));
  }
  // Misread characters, per engine: what stage 4 (look-alike matching) would have to forgive. Not
  // QR samples: a code decodes whole or not at all, so a value missing there is no misreading.
  const show = (c: string) => (c === '' ? '∅' : c === ' ' ? '␠' : c === '\t' ? '⇥' : c === '\n' ? '↵' : c);
  for (const name of judged.keys()) {
    if (name === 'oracle') continue;
    const counts = new Map<string, number>();
    let values = 0;
    let far = 0;
    for (const [id, r] of judged.get(name)!) {
      if (byId.get(id)!.type === 'qr') continue;
      for (const v of r?.values ?? []) {
        if (v.farMisread) far++;
        if (!v.misread) continue;
        values++;
        for (const [a, b] of v.misread) counts.set(`${show(a)}→${show(b)}`, (counts.get(`${show(a)}→${show(b)}`) ?? 0) + 1);
      }
    }
    if (!values) continue;
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 24);
    lines.push('', `### ${name}: 몇 글자만 다르게 나온 값 ${values}개에서 바뀐 글자(많은 순, ∅는 빠지거나 더해진 글자. 많이 다른 값 ${far}개는 뺌)`, top.map(([k, n]) => `${k} ${n}`).join('  '));
  }
  const errs = [...results].flatMap(([n, m]) => [...m].filter(([, r]) => r instanceof Error).map(([id, r]) => `${n} ${id}: ${(r as Error).message}`));
  if (errs.length) lines.push('', `## 실패 ${errs.length}건`, ...errs.slice(0, 20));
  if (manifest.notes.length) lines.push('', '## 말뭉치 메모', ...manifest.notes.slice(0, 20));
  lines.push('', `추출한 글: ${join('.cache', 'binary-eval', 'out')}/<엔진>/`);
  console.log(lines.join('\n'));
  return deadEngines(results) ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
