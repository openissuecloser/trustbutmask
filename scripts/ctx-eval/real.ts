// node scripts/ctx-eval/real.ts [--per N] [--seed N] [--prompts] [--skip <substring>]... [--exclude <corpus>]... [--out <file>] [<projects folder>]
// (from the repository root)
//
// Real-text sample for the contextual-secret judge (docs/context-block.md "실제 글"): the strings a
// request would carry for the first time, taken from Claude Code's own transcripts
// (~/.claude/projects/<project>/<session>.jsonl, top level only: subagent transcripts left out),
// masked the way the proxy masks them, so the judge sees what it would see in use.
//
// Sets: U (user-side messages: what the user typed, and also task notifications, IDE notes and the
// summaries Claude Code sends after compacting a conversation), R (tool results), A (assistant
// text), W (every string value of tool inputs: file contents written, commands and agent prompts,
// and short values such as paths and search patterns). Meta messages (command output, hook notes),
// attachments, thinking and images are left out. Each distinct string counts once per set (a
// judged string is remembered), sampled uniformly per set (--per, default 400, seed 1). --exclude
// leaves out the strings of an earlier corpus, in whichever set they appear: a later sample that must
// not reuse texts already looked at, as a seed alone would draw many of the same strings again.
//
// --prompts keeps only what the user typed (docs/context-block.md "직접 쓴 프롬프트"): set U without
// the texts Claude Code itself puts there (HARNESS below: summaries, task notifications, command
// output, IDE notes; slash-command calls go too, with the arguments typed after them, and shell
// commands typed after !), and all of it unless --per is given.
//
// Masking: maskRequest with the user's config (TRUSTBUTMASK_CONFIG or the default path: dictionary,
// domains, allow, include, skipKinds), a memory vault shared by the sample and a fresh ledger: values
// found in the text or the dictionary are masked; values the real vault learned elsewhere are not. A
// string the proxy would refuse (a refused value, or detection cut off by its time limit) is counted
// ("refused") and left out.
//
// Writes .cache/ctx-eval/real/corpus.jsonl in the main working folder (or --out): a .jsonl file that
// does not exist yet (an existing sample is never overwritten), one line per string, {"id", "set",
// "text", "chars"}, for run.py --corpus, and <name>.meta.json beside it (corpus.meta.json for
// corpus.jsonl): the options and each set's count of distinct strings, excluded ones included
// (label.py weights by them). The sample is drawn from all the transcripts, so it changes as soon as
// one of them does. Texts stay on this computer: never commit the output. Prints counts only.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readConfig, readTeamFiles, teamDetector } from '../../src/config.ts';
import { DetectTimeout } from '../../src/detect.ts';
import { BlockedError, maskRequest } from '../../src/mask.ts';
import { Ledger, Vault } from '../../src/vault.ts';
import { cacheDir } from '../cache.ts';

type SetName = 'U' | 'R' | 'A' | 'W';
const SETS: SetName[] = ['U', 'R', 'A', 'W'];

const argv = process.argv.slice(2);
let per = 400;
let perGiven = false;
let prompts = false;
let seed = 1;
let out = join(cacheDir('ctx-eval'), 'real', 'corpus.jsonl');
const skip: string[] = [];
const exclude = new Set<string>();
let root = join(homedir(), '.claude', 'projects');
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--per') {
    per = Number(argv[++i]);
    perGiven = true;
  } else if (a === '--prompts') prompts = true;
  else if (a === '--seed') seed = Number(argv[++i]);
  else if (a === '--out') out = argv[++i];
  else if (a === '--skip') skip.push(argv[++i]);
  else if (a === '--exclude') {
    for (const l of readFileSync(argv[++i], 'utf8').split('\n')) if (l.trim()) exclude.add(JSON.parse(l).id.split('-')[1]);
  }
  else if (a === '--help' || a === '-h') {
    process.stdout.write(readFileSync(new URL(import.meta.url), 'utf8').split('\n\n')[0].replace(/^\/\/ ?/gm, '') + '\n');
    process.exit(0);
  } else if (a.startsWith('--')) {
    console.error(`unknown option ${a}`);
    process.exit(2);
  } else root = a;
}
if (prompts && !perGiven) per = Number.MAX_SAFE_INTEGER;
if (!Number.isInteger(per) || per < 1 || !Number.isInteger(seed)) {
  console.error('--per and --seed take whole numbers');
  process.exit(2);
}
if (!out.endsWith('.jsonl')) {
  console.error('--out takes a .jsonl file (its .meta.json goes beside it)');
  process.exit(2);
}
// A sample cannot be drawn again once old transcripts are cleaned up, and labels refer to it.
if (existsSync(out)) {
  console.error(`${out} exists: give a new --out (or delete it yourself)`);
  process.exit(2);
}

/** The strings in a tool input, at any depth. */
function inputStrings(v: unknown, outList: string[]): void {
  if (typeof v === 'string') outList.push(v);
  else if (Array.isArray(v)) for (const x of v) inputStrings(x, outList);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) inputStrings(x, outList);
}

/** A tool_result's content: a string or text blocks. */
function resultStrings(c: unknown, outList: string[]): void {
  if (typeof c === 'string') outList.push(c);
  else if (Array.isArray(c)) for (const b of c) if (b && typeof b === 'object' && (b as { type?: string }).type === 'text') outList.push(String((b as { text?: unknown }).text ?? ''));
}

// How the user-side texts Claude Code writes itself begin; the rest of set U is what the user typed.
// label.py has the same list (HARNESS) for its count of typed prompts: change both.
const HARNESS = ['This session is being continued', '<task-notification', '<command-', '<local-command', '<bash-', '[Request interrupted', '<system-reminder', '<ide_', 'Caveat:', 'Another Claude session', '[SYSTEM'];
const typed = (s: string) => !HARNESS.some((p) => s.trimStart().startsWith(p));

const found: Record<SetName, Map<string, string>> = { U: new Map(), R: new Map(), A: new Map(), W: new Map() };
const add = (set: SetName, s: string) => {
  if (!s.trim()) return;
  if (prompts && (set !== 'U' || !typed(s))) return;
  const h = createHash('sha256').update(s).digest('hex').slice(0, 16);
  if (!found[set].has(h)) found[set].set(h, s);
};

let files = 0;
for (const project of readdirSync(root).sort()) {
  if (skip.some((s) => project.includes(s))) continue;
  const dir = join(root, project);
  if (!statSync(dir).isDirectory()) continue;
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.jsonl')) continue;
    files++;
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      let d: { type?: string; isMeta?: boolean; message?: { content?: unknown } };
      try {
        d = JSON.parse(line);
      } catch {
        continue;
      }
      if (d.isMeta || (d.type !== 'user' && d.type !== 'assistant')) continue;
      const content = d.message?.content;
      if (typeof content === 'string') {
        if (d.type === 'user') add('U', content);
        continue;
      }
      if (!Array.isArray(content)) continue;
      for (const b of content as { type?: string; text?: unknown; content?: unknown; input?: unknown }[]) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && typeof b.text === 'string') add(d.type === 'user' ? 'U' : 'A', b.text);
        else if (b.type === 'tool_result') {
          const list: string[] = [];
          resultStrings(b.content, list);
          for (const s of list) add('R', s);
        } else if (b.type === 'tool_use') {
          const list: string[] = [];
          inputStrings(b.input, list);
          for (const s of list) add('W', s);
        }
      }
    }
  }
}

// Seeded shuffle (mulberry32), so a sample is the same on every run over the same transcripts.
function rng(s: number): () => number {
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cfg = readConfig(process.env.TRUSTBUTMASK_CONFIG || undefined);
const ctx = { vault: new Vault(), ledger: new Ledger(), detector: teamDetector(cfg, readTeamFiles(cfg.include)) };
const rows: string[] = [];
const distinct: Record<string, number> = {};
const report: string[] = [];
for (const set of prompts ? (['U'] as SetName[]) : SETS) {
  // distinct counts every string, excluded ones too: label.py weights by how common a set is in use
  distinct[set] = found[set].size;
  const all = [...found[set].entries()].filter(([h]) => !exclude.has(h));
  const r = rng(seed);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  let refused = 0;
  let kept = 0;
  const totalChars = all.reduce((n, [, s]) => n + s.length, 0);
  for (const [h, s] of all) {
    if (kept >= per) break;
    let text: string;
    try {
      const res = maskRequest({ model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: s }] }] }, ctx);
      text = ((res.body as { messages: { content: { text: string }[] }[] }).messages[0].content[0]).text;
    } catch (err) {
      if (!(err instanceof BlockedError) && !(err instanceof DetectTimeout)) throw err;
      refused++;
      continue;
    }
    rows.push(JSON.stringify({ id: `${set}-${h}`, set, text, chars: text.length }));
    kept++;
  }
  report.push(`${set}: ${found[set].size} distinct strings (${found[set].size - all.length} excluded), ${totalChars} chars left; sampled ${kept}, refused by masking ${refused}`);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, rows.join('\n') + '\n', { mode: 0o600 });
writeFileSync(out.slice(0, -'.jsonl'.length) + '.meta.json', JSON.stringify({ root, skip, excluded: exclude.size, per: prompts && !perGiven ? 'all' : per, seed, prompts, distinct }, null, 1) + '\n', { mode: 0o600 });
console.log(`${files} transcripts`);
for (const l of report) console.log(l);
console.log(`wrote ${rows.length} texts to ${out}`);
