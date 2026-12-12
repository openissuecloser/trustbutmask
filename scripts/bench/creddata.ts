// `node scripts/bench/creddata.ts [--json] [--repos <n>]`:
// how much of CredData (Samsung's credential dataset: lines of 300-odd public repositories, each
// candidate line labeled a real credential (T), not one (F) or an example or test value (X)) goes
// out masked. Every file goes through an in-process proxy (memory vault, no dictionary or domains)
// much as Claude Code's Read sends it: a tool result of up to 2,000 lines, each after its number and
// a tab (cat -n's form; Read has also written "→" there, which the rules read the same). Lines go
// whole: Read cuts lines over 2,000 characters, so values past that would not go out at all. One proxy per
// repository, files in path order, so values found in a file are remembered for its later files as
// they would be in one project. The masked text that reached the fake upstream is lined up with
// the text sent (each label stands for the vault value it names), which gives the characters that
// were masked and the kind that masked them.
//
// A T value counts as masked when all of it was masked. For a value over several lines (private
// keys, JWK) and a key labeled by its lines only, the key material (runs of 16+ base64 or base64url
// characters) must be masked, not the header or JSON around it; for a "… Multi" row (an ID and its
// secret on different lines), the value at each end of the marked region. An F or X line counts as masked
// when a span of kind SECRET overlaps its value (the whole line when no value is marked): other
// kinds (an email, an IP) are not what the label is about. Also printed: how many values each kind
// masked per million characters of the whole corpus (an upper bound of the cost: the corpus holds
// real addresses and hosts too, rightly masked), and chunks the proxy refused (a detection time
// limit): their values did not go out, but the request failed.
//
// The dataset replaces each real credential with a random one of the same shape (obfuscate_creds.py,
// noise 0), so formats with a checksum the generator does not keep can read as random text.
//
// Data: .cache/creddata/CredData in the main working folder, pinned to commit
// da7d3f84448b0e32c01aace2b1258c1798242e13 (meta/ and snapshot.json), then its download_data.py
// (needs git and Python 3.11; it fetches each repository at a fixed commit):
//   mkdir -p .cache/creddata && cd .cache/creddata
//   curl -L https://codeload.github.com/Samsung/CredData/tar.gz/da7d3f84448b0e32c01aace2b1258c1798242e13 | tar xz
//   mv CredData-da7d3f84448b0e32c01aace2b1258c1798242e13 CredData && cd CredData
//   uv run --no-project --python 3.11 --with GitPython==3.2.1 --with pybase62==1.0.0 \
//     --with tabulate==0.10.0 --with colorama==0.4.6 python download_data.py --data_dir data --jobs 8
//
// Exit 0 after printing, 2 when the data is missing. Values are never printed.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir } from '../cache.ts';
import { printHelp, unknownArg } from '../help.ts';
import { checkNode } from '../check-node.mjs';
import { createProxy } from '../../src/proxy.ts';
import { LABEL_RE, type Kind } from '../../src/detect.ts';
import { isGone, type Slot } from '../../src/vault.ts';

export const CREDDATA_COMMIT = 'da7d3f84448b0e32c01aace2b1258c1798242e13';
export const READ_LINES = 2000;
const CASELESS = new Set<Kind>(['DICT', 'DOMAIN', 'EMAIL']);
const MATERIAL = /[A-Za-z0-9+/=_-]{16,}/g;

interface MetaRow {
  file: string; // relative to the CredData folder
  lineStart: number;
  lineEnd: number;
  truth: 'T' | 'F' | 'X';
  valueStart: number; // -1: none marked
  valueEnd: number;
  categories: string[];
}

/** One CSV line, with quoted fields. */
export function csvFields(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') out.push(cur), (cur = '');
    else cur += c;
  }
  out.push(cur);
  return out;
}

function readMeta(path: string): MetaRow[] {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean);
  const head = csvFields(lines[0]);
  const col = (name: string) => head.indexOf(name);
  const at = { file: col('FilePath'), ls: col('LineStart'), le: col('LineEnd'), gt: col('GroundTruth'), vs: col('ValueStart'), ve: col('ValueEnd'), cat: col('Category') };
  const num = (s: string | undefined) => (s === undefined || s === '' ? -1 : Number(s));
  return lines.slice(1).map((l) => {
    const f = csvFields(l);
    return {
      file: f[at.file],
      lineStart: num(f[at.ls]),
      lineEnd: num(f[at.le]),
      truth: f[at.gt] as MetaRow['truth'],
      valueStart: num(f[at.vs]),
      valueEnd: num(f[at.ve]),
      categories: (f[at.cat] || 'Other').split(':'),
    };
  });
}

/** UTF-16 index of code point `cp` in `s` (CredData's offsets are Python string indexes). */
function utf16At(s: string, cp: number): number {
  if (!/[\uD800-\uDFFF]/.test(s)) return Math.min(cp, s.length);
  let i = 0;
  for (let n = 0; n < cp && i < s.length; n++) i += s.codePointAt(i)! > 0xffff ? 2 : 1;
  return i;
}

/** The label's vault value, by kind and number (labels count each kind's slots, forgotten ones too). */
function labelTable(slots: Slot[]): Map<string, Slot> {
  const n = new Map<string, number>();
  const out = new Map<string, Slot>();
  for (const s of slots) {
    const k = (n.get(s.kind) ?? 0) + 1;
    n.set(s.kind, k);
    out.set(`${s.kind}_${k}`, s);
  }
  return out;
}

export interface Masked {
  /** Per character of the sent text: 0 not masked, else 1 + index into kinds. */
  at: Uint16Array;
  kinds: Kind[];
  /** Labels in the masked text, by kind. */
  counts: Record<string, number>;
}

/**
 * Which characters of `sent` the masked text `out` replaced, or null when the two do not line up.
 * Masking only swaps spans for labels, so the text between labels is the sent text verbatim; a
 * label's span is its vault value where that is what stands there (any case for caseless kinds),
 * otherwise everything up to the next stretch of verbatim text.
 */
export function lineUp(sent: string, out: string, slots: Slot[]): Masked | null {
  const parts = out.split(new RegExp(`(${LABEL_RE.source})`));
  const table = labelTable(slots);
  const kinds: Kind[] = [];
  const at = new Uint16Array(sent.length);
  const counts: Record<string, number> = {};
  if (!sent.startsWith(parts[0])) return null;
  let p = parts[0].length;
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i].slice(1, -1);
    const next = parts[i + 1];
    const slot = table.get(name);
    const kind = (slot?.kind ?? name.replace(/_\d+$/, '')) as Kind;
    counts[kind] = (counts[kind] ?? 0) + 1;
    let end = -1;
    if (slot && !isGone(slot)) {
      const v = slot.value;
      const here = sent.slice(p, p + v.length);
      if (here === v || (CASELESS.has(slot.kind) && here.toLowerCase() === v.toLowerCase())) end = p + v.length;
    }
    if (end < 0 || !sent.startsWith(next, end)) {
      // Not the value as stored (another form of it): up to the verbatim text that follows.
      end = i + 2 >= parts.length && next === '' ? sent.length : next === '' ? -1 : sent.indexOf(next, p + 1);
      if (end < 0) return null;
    }
    let ki = kinds.indexOf(kind);
    if (ki < 0) ki = kinds.push(kind) - 1;
    at.fill(ki + 1, p, end);
    p = end + next.length;
  }
  return p === sent.length ? { at, kinds, counts } : null;
}

/** Claude Code's Read (cat -n's form): line numbers, a tab, the line. */
const numbered = (n: number, line: string) => `${String(n).padStart(6)}\t${line}`;

interface Chunk {
  from: number; // first line, 0-based
  starts: number[]; // offset of each line's text in the sent string
  sent: string;
  masked: Masked | null; // null: not lined up
  refused: boolean;
}

const READ_ID = 'toolu_bench_1';

function readRequest(path: string, text: string) {
  return {
    model: 'claude-bench',
    max_tokens: 16,
    messages: [
      { role: 'user', content: '파일을 읽어 주세요.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: READ_ID, name: 'Read', input: { file_path: path } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: READ_ID, content: text }] },
    ],
  };
}

const REPLY = { id: 'msg_bench', type: 'message', role: 'assistant', model: 'claude-bench', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };

/** Sends each file of one repository, in Read chunks, through one fresh proxy. */
async function sendRepo(files: { rel: string; lines: string[] }[]): Promise<Map<string, Chunk[]>> {
  let slots: Slot[] = [];
  let body = '';
  const proxy = createProxy({
    upstream: 'https://bench.invalid',
    log: () => {},
    store: { load: () => [], save: (s) => void (slots = s) },
    fetch: (async (_url: string, init: RequestInit) => {
      body = String(init.body);
      return Response.json(REPLY);
    }) as typeof fetch,
  });
  const out = new Map<string, Chunk[]>();
  for (const f of files) {
    const chunks: Chunk[] = [];
    for (let from = 0; from < f.lines.length; from += READ_LINES) {
      const starts: number[] = [];
      let sent = '';
      const end = Math.min(f.lines.length, from + READ_LINES);
      for (let i = from; i < end; i++) {
        if (i > from) sent += '\n';
        const row = numbered(i + 1, f.lines[i]);
        starts.push(sent.length + row.length - f.lines[i].length);
        sent += row;
      }
      body = '';
      const res = await proxy.handle(
        new Request('http://localhost/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(readRequest(`/repo/${f.rel}`, sent)) }),
      );
      await res.text();
      let masked: Masked | null = null;
      if (res.ok && body) {
        const content = JSON.parse(body).messages?.[2]?.content?.[0]?.content;
        if (typeof content === 'string') masked = lineUp(sent, content, slots);
      }
      chunks.push({ from, starts, sent, masked, refused: !res.ok });
    }
    out.set(f.rel, chunks);
  }
  return out;
}

/** The sent-string ranges of a labeled region: [chunk, from, to] per line. */
function regions(row: MetaRow, lines: string[], chunks: Chunk[]): { chunk: Chunk; from: number; to: number }[] | null {
  const out: { chunk: Chunk; from: number; to: number }[] = [];
  for (let ln = row.lineStart; ln <= row.lineEnd; ln++) {
    const text = lines[ln - 1];
    if (text === undefined) return null;
    let a = 0;
    let b = text.length;
    if (row.valueStart >= 0) {
      if (ln === row.lineStart) a = utf16At(text, row.valueStart);
      if (ln === row.lineEnd && row.valueEnd >= 0) b = utf16At(text, row.valueEnd);
    }
    const chunk = chunks[Math.floor((ln - 1) / READ_LINES)];
    const base = chunk.starts[ln - 1 - chunk.from];
    out.push({ chunk, from: base + a, to: base + Math.max(a, b) });
  }
  return out;
}

export interface Tally {
  rows: number;
  masked: number;
  part: number; // some of it masked, not all
  refused: number; // in a chunk the proxy refused
  unscored: number; // file missing, label beyond the file, or the masked text did not line up
}

const tally = (): Tally => ({ rows: 0, masked: 0, part: 0, refused: 0, unscored: 0 });

export interface CredDataResult {
  commit: string;
  repos: number;
  files: number;
  chars: number;
  truth: Tally; // T rows
  truthNoUuid: Tally;
  byCategory: Record<string, Tally>; // T rows, each counted under every category it names
  falseRows: Tally; // F rows: masked = a SECRET span overlaps
  exampleRows: Tally; // X rows
  perMillion: Record<string, number>; // labels per million characters sent, by kind
  chunks: number;
  refusedChunks: number;
  unalignedChunks: number;
  ms: number;
}

/** Scores one T row: 'masked' | 'part' | 'none'. */
type Verdict = 'masked' | 'part' | 'none' | 'refused' | 'unscored';

/**
 * The two values of a "… Multi" row (an ID and its secret on different lines): CredData marks the
 * first from ValueStart and the second up to ValueEnd, so the region between them holds the code
 * around them. Only the token at each end is scored.
 */
function multiEnds(regs: { chunk: Chunk; from: number; to: number }[]): { chunk: Chunk; from: number; to: number }[] {
  const first = regs[0];
  const last = regs[regs.length - 1];
  // Scanned by hand: a regex anchored at the end ([^…]*$) retries from every start, quadratic on
  // a long minified line.
  let a = first.from;
  while (a < first.to && !/[\s'"`,;]/.test(first.chunk.sent[a])) a++;
  let b = last.to;
  while (b > last.from && !/[\s'"`,;:=]/.test(last.chunk.sent[b - 1])) b--;
  return [
    { chunk: first.chunk, from: first.from, to: a },
    { chunk: last.chunk, from: b, to: last.to },
  ];
}

function truthVerdict(row: MetaRow, regs: { chunk: Chunk; from: number; to: number }[]): Verdict {
  const multi = row.valueStart >= 0 && row.lineStart !== row.lineEnd && row.categories.some((c) => c.endsWith(' Multi'));
  if (multi) regs = multiEnds(regs);
  const material = !multi && (row.valueStart < 0 || row.lineStart !== row.lineEnd);
  let total = 0;
  let hit = 0;
  for (const r of regs) {
    const m = r.chunk.masked!;
    if (material) {
      const text = r.chunk.sent.slice(r.from, r.to);
      for (const x of text.matchAll(MATERIAL)) {
        for (let i = r.from + x.index; i < r.from + x.index + x[0].length; i++) (total++, m.at[i] && hit++);
      }
    } else {
      for (let i = r.from; i < r.to; i++) {
        if (/\s/.test(r.chunk.sent[i])) continue;
        total++;
        if (m.at[i]) hit++;
      }
    }
  }
  if (total === 0) return 'none';
  return hit === total ? 'masked' : hit ? 'part' : 'none';
}

function secretOverlaps(regs: { chunk: Chunk; from: number; to: number }[]): boolean {
  for (const r of regs) {
    const m = r.chunk.masked!;
    const secret = m.kinds.indexOf('SECRET') + 1;
    if (!secret) continue;
    for (let i = r.from; i < r.to; i++) if (m.at[i] === secret) return true;
  }
  return false;
}

/** Text files under dir, relative to root, sorted. */
function walkFiles(dir: string, root: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, root, out);
    else if (st.isFile() && !/licen|copying/i.test(name)) out.push(relative(root, p));
  }
  return out;
}

export function creddataRoot(): string {
  return join(cacheDir('creddata'), 'CredData');
}

export function creddataReady(root = creddataRoot()): boolean {
  return existsSync(join(root, 'meta')) && existsSync(join(root, 'data'));
}

export async function runCredData(opts: { root?: string; repos?: number } = {}): Promise<CredDataResult> {
  const root = opts.root ?? creddataRoot();
  const started = Date.now();
  const metas = readdirSync(join(root, 'meta')).filter((n) => n.endsWith('.csv')).sort();
  const res: CredDataResult = {
    commit: CREDDATA_COMMIT, repos: 0, files: 0, chars: 0, truth: tally(), truthNoUuid: tally(), byCategory: {},
    falseRows: tally(), exampleRows: tally(), perMillion: {}, chunks: 0, refusedChunks: 0, unalignedChunks: 0, ms: 0,
  };
  const labels: Record<string, number> = {};
  for (const meta of metas.slice(0, opts.repos ?? metas.length)) {
    const repo = meta.replace(/\.csv$/, '');
    const dir = join(root, 'data', repo);
    const rows = readMeta(join(root, 'meta', meta));
    const rels = existsSync(dir) ? walkFiles(dir, root) : [];
    const files = rels.map((rel) => ({ rel, lines: readFileSync(join(root, rel), 'utf8').split('\n') }));
    const sent = await sendRepo(files);
    res.repos++;
    res.files += files.length;
    for (const f of files) {
      for (const c of sent.get(f.rel)!) {
        res.chunks++;
        res.chars += c.sent.length;
        if (c.refused) res.refusedChunks++;
        else if (!c.masked) res.unalignedChunks++;
        else for (const [k, n] of Object.entries(c.masked.counts)) labels[k] = (labels[k] ?? 0) + n;
      }
    }
    const linesOf = new Map(files.map((f) => [f.rel, f.lines]));
    for (const row of rows) {
      const lines = linesOf.get(row.file);
      const chunks = sent.get(row.file);
      const regs = lines && chunks ? regions(row, lines, chunks) : null;
      const buckets: Tally[] =
        row.truth === 'T'
          ? [res.truth, ...(row.categories.includes('UUID') ? [] : [res.truthNoUuid]), ...row.categories.map((c) => (res.byCategory[c] ??= tally()))]
          : row.truth === 'F'
            ? [res.falseRows]
            : [res.exampleRows];
      let verdict: Verdict;
      if (!regs) verdict = 'unscored';
      else if (regs.some((r) => r.chunk.refused)) verdict = 'refused';
      else if (regs.some((r) => !r.chunk.masked)) verdict = 'unscored';
      else if (row.truth === 'T') verdict = truthVerdict(row, regs);
      else verdict = secretOverlaps(regs) ? 'masked' : 'none';
      for (const b of buckets) {
        b.rows++;
        if (verdict !== 'none') b[verdict]++;
      }
    }
  }
  for (const [k, n] of Object.entries(labels)) res.perMillion[k] = Math.round((n / res.chars) * 1e6 * 10) / 10;
  res.ms = Date.now() - started;
  return res;
}

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-');

export function formatCredData(r: CredDataResult): string {
  const scored = (t: Tally) => t.rows - t.unscored;
  const line = (name: string, t: Tally) =>
    `${name.padEnd(30)} ${String(t.rows).padStart(6)} ${String(scored(t)).padStart(6)}  masked ${pct(t.masked, scored(t)).padStart(6)}  part ${pct(t.part, scored(t)).padStart(6)}  refused ${t.refused}`;
  const out = [
    `CredData ${r.commit.slice(0, 8)}: ${r.repos} repositories, ${r.files} files, ${(r.chars / 1e6).toFixed(1)}M characters, ${r.chunks} Read chunks (${r.refusedChunks} refused, ${r.unalignedChunks} not lined up), ${Math.round(r.ms / 1000)} s`,
    `${'rows'.padStart(37)} scored`,
    line('T (real credentials)', r.truth),
    line('T without UUID', r.truthNoUuid),
    line('F (not credentials): SECRET', r.falseRows),
    line('X (examples, tests): SECRET', r.exampleRows),
    '',
    'T by category (a row counts under each category it names):',
  ];
  for (const [c, t] of Object.entries(r.byCategory).sort((a, b) => b[1].rows - a[1].rows)) out.push(line(`  ${c}`, t));
  out.push('', 'labels per million characters sent:');
  for (const [k, n] of Object.entries(r.perMillion).sort((a, b) => b[1] - a[1])) out.push(`  ${k.padEnd(14)} ${n}`);
  return out.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (printHelp(argv, import.meta.url)) process.exit(0);
  const bad = unknownArg(argv, ['--json'], ['--repos']);
  if (bad) {
    console.error(`unknown argument: ${bad}`);
    process.exit(2);
  }
  checkNode();
  if (!creddataReady()) {
    console.error(`no CredData at ${creddataRoot()}: download it first (see --help)`);
    process.exit(2);
  }
  const i = argv.indexOf('--repos');
  const r = await runCredData({ repos: i >= 0 ? Number(argv[i + 1]) : undefined });
  console.log(argv.includes('--json') ? JSON.stringify(r, null, 2) : formatCredData(r));
}
