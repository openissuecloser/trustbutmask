// Shadow mode's queue (docs/model-shadow.md "흐름"): after a request has gone out, the strings it
// sent for the first time are read by the name model (src/shadow.ts) in the background, and what
// looks like a Korean name that went out unmasked becomes a candidate. Nothing here changes a
// request: the proxy hands the masked body over (on a later turn of the event loop, as the
// upstream call starts) and never waits on this.
//
// - What is read: the sent form (rules' values are labels in it already), only strings masked for
//   the first time (MaskResult.fresh), each string once (by hash) for as long as the process runs:
//   a ledger rebuilt after a settings save sends the whole conversation as new again, which would
//   read it all and count it all twice. count_tokens and a request whose sending failed are handed
//   over too: the ledger takes their strings, so the message request that resends them has them as
//   old, and they would never be read.
// - Context by deterministic signals only: prose (system, user and assistant text), a tool's
//   result by its tool_use (Read by the file's extension: code, data or document; Bash a command's
//   output; anything else other). Tool inputs are not read (written by the model from what it was
//   given).
// - A gate before the model: a string with no run of 3 Hangul syllables is not read (first stage:
//   Korean names only; the code false positives measured were mostly ASCII). Counted in watch,
//   before queueing. Decomposed Hangul (NFD, macOS file names in ls output) does not pass: not read.
// - Candidates: a span that is a 3-4 syllable Hangul word (no two-syllable name: the values that
//   spread when remembered, docs/pii-models.md; a 3-syllable name with a one-syllable particle or
//   title still passes as 4), not allowed by the user, with a short
//   context of what was sent around it. Kept in memory here; storing and judging them is the next step.
// - The queue is held to a character budget (oldest dropped and counted): it only watches, so
//   dropping loses candidates, never protection. Nothing of a text goes to the log.

import { createHash } from 'node:crypto';
import type { NameSpan, ShadowResult } from './shadow.ts';

export type ShadowContext = 'prose' | 'code' | 'data' | 'doc' | 'command' | 'other';

export interface ShadowItem {
  text: string;
  context: ShadowContext;
}

export interface ShadowCandidate {
  value: string;
  context: ShadowContext;
  score: number;
  before: string; // the sent text just before the value (labels and all)
  after: string;
  at: number; // first seen, ms since the epoch
}

const DATA_EXT = new Set(['json', 'jsonl', 'ndjson', 'csv', 'tsv', 'yml', 'yaml', 'xml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'sql', 'env']);
const DOC_EXT = new Set(['md', 'markdown', 'txt', 'rst', 'adoc', 'org', 'log', 'html', 'htm', 'tex']);

function readContext(input: unknown): ShadowContext {
  const path = (input as { file_path?: unknown } | null)?.file_path;
  if (typeof path !== 'string') return 'other';
  const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase();
  if (name === '.env' || name.startsWith('.env.')) return 'data';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return 'other';
  const ext = name.slice(dot + 1);
  return DATA_EXT.has(ext) ? 'data' : DOC_EXT.has(ext) ? 'doc' : 'code';
}

function toolContext(tool: { name: string; input: unknown } | undefined): ShadowContext {
  if (!tool) return 'other';
  if (tool.name === 'Read') return readContext(tool.input);
  if (tool.name === 'Bash') return 'command';
  return 'other';
}

/**
 * The strings of a sent body worth reading, with their context: only those in `fresh` (sent for
 * the first time). Walks system, then every message's text and tool results; anything else is left.
 */
export function shadowTexts(body: unknown, fresh: ReadonlySet<string>): ShadowItem[] {
  const out: ShadowItem[] = [];
  if (!fresh.size || typeof body !== 'object' || body === null) return out;
  const add = (text: unknown, context: ShadowContext) => {
    if (typeof text === 'string' && fresh.has(text)) out.push({ text, context });
  };
  const b = body as { system?: unknown; messages?: unknown };
  if (typeof b.system === 'string') add(b.system, 'prose');
  else if (Array.isArray(b.system)) for (const blk of b.system) add((blk as { text?: unknown } | null)?.text, 'prose');
  if (!Array.isArray(b.messages)) return out;
  // Every tool call by id first: a result names its call, sent in an earlier message.
  const tools = new Map<string, { name: string; input: unknown }>();
  for (const m of b.messages) {
    const content = (m as { content?: unknown } | null)?.content;
    if (!Array.isArray(content)) continue;
    for (const blk of content) {
      const c = blk as { type?: unknown; id?: unknown; name?: unknown; input?: unknown } | null;
      if (c?.type === 'tool_use' && typeof c.id === 'string' && typeof c.name === 'string') tools.set(c.id, { name: c.name, input: c.input });
    }
  }
  for (const m of b.messages) {
    const content = (m as { content?: unknown } | null)?.content;
    if (typeof content === 'string') {
      add(content, 'prose');
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const blk of content) {
      const c = blk as { type?: unknown; text?: unknown; tool_use_id?: unknown; content?: unknown } | null;
      if (c?.type === 'text') add(c.text, 'prose');
      else if (c?.type === 'tool_result') {
        const context = toolContext(typeof c.tool_use_id === 'string' ? tools.get(c.tool_use_id) : undefined);
        if (typeof c.content === 'string') add(c.content, context);
        else if (Array.isArray(c.content)) for (const part of c.content) if ((part as { type?: unknown } | null)?.type === 'text') add((part as { text?: unknown }).text, context);
      }
    }
  }
  return out;
}

const HANGUL_RUN = /[가-힣]{3}/;
const NAME = /^[가-힣]{3,4}$/;
const MAX_TEXT = 200_000; // shadow.py's own limit: a longer string is not read
const AROUND = 30;

type Queued = { item: ShadowItem; allows: ((value: string) => boolean) | undefined; key: string };

export interface ShadowWatchOptions {
  model: { names(text: string): Promise<ShadowResult> };
  /** Characters the queue may hold before dropping the oldest. */
  maxQueued?: number;
  /** Strings remembered as read (by hash) before the memory starts over. */
  maxSeen?: number;
  /** Candidates kept in memory (the newest; the same value once, its first sighting). */
  maxCandidates?: number;
  now?: () => number;
}

/** Counts only, never values: what the queue did since the process started. */
export interface ShadowWatchStats {
  queued: number; // strings taken in
  read: number; // read by the model
  gated: number; // left unread: no Hangul run
  tooLong: number;
  dropped: number; // dropped from a full queue (strings)
  droppedChars: number;
  failed: Record<string, number>; // by the model's failure code
  candidates: number; // new candidate values
  byContext: Partial<Record<ShadowContext, number>>; // candidate sightings by context
}

export class ShadowWatch {
  readonly #opts: Required<ShadowWatchOptions>;
  readonly #queue: Queued[] = [];
  #queuedChars = 0;
  readonly #seen = new Set<string>();
  readonly #candidates = new Map<string, ShadowCandidate>();
  #running: Promise<void> | undefined;
  readonly stats: ShadowWatchStats = { queued: 0, read: 0, gated: 0, tooLong: 0, dropped: 0, droppedChars: 0, failed: {}, candidates: 0, byContext: {} };

  constructor(opts: ShadowWatchOptions) {
    this.#opts = { maxQueued: 2_000_000, maxSeen: 100_000, maxCandidates: 500, now: Date.now, ...opts };
  }

  /** The candidates found so far, oldest first. In memory only. */
  candidates(): ShadowCandidate[] {
    return [...this.#candidates.values()];
  }

  /**
   * Takes the strings of one sent request and reads them in the background. Never throws, never
   * waits. allows: whether the user said not to mask a value (the request's Detector.allows).
   * Strings the model would not read (no Hangul run, too long) are counted and left here, before
   * hashing or queueing: an ASCII build log must not push a Korean message out of the queue.
   */
  watch(items: readonly ShadowItem[], allows?: (value: string) => boolean): void {
    for (const item of items) {
      if (!HANGUL_RUN.test(item.text)) {
        this.stats.gated++;
        continue;
      }
      if (item.text.length > MAX_TEXT) {
        this.stats.tooLong++;
        continue;
      }
      const key = createHash('sha256').update(item.text).digest('base64');
      if (this.#seen.has(key)) continue;
      if (this.#seen.size >= this.#opts.maxSeen) this.#seen.clear();
      this.#seen.add(key);
      this.stats.queued++;
      this.#queue.push({ item, allows, key });
      this.#queuedChars += item.text.length;
      while (this.#queuedChars > this.#opts.maxQueued && this.#queue.length > 1) {
        const old = this.#queue.shift()!;
        this.#queuedChars -= old.item.text.length;
        // Not read: the same string coming again is taken again.
        this.#seen.delete(old.key);
        this.stats.dropped++;
        this.stats.droppedChars += old.item.text.length;
      }
    }
    if (this.#queue.length && !this.#running) {
      this.#running = this.#drain()
        .catch(() => void (this.stats.failed.internal = (this.stats.failed.internal ?? 0) + 1))
        .finally(() => (this.#running = undefined));
    }
  }

  /** Resolves when the queue is empty (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.#running) await this.#running;
  }

  async #drain(): Promise<void> {
    let next: Queued | undefined;
    while ((next = this.#queue.shift())) {
      const { item, allows } = next;
      this.#queuedChars -= item.text.length;
      let r: ShadowResult;
      try {
        r = await this.#opts.model.names(item.text);
        if (!r || typeof r !== 'object') r = { error: 'internal' };
      } catch {
        r = { error: 'internal' };
      }
      if ('error' in r) {
        this.stats.failed[r.error] = (this.stats.failed[r.error] ?? 0) + 1;
        continue;
      }
      this.stats.read++;
      for (const span of r.names) this.#take(item, span, allows);
    }
  }

  #take(item: ShadowItem, span: NameSpan, allows: ((value: string) => boolean) | undefined): void {
    const value = item.text.slice(span.s, span.e);
    if (!NAME.test(value)) return;
    try {
      if (allows?.(value)) return;
    } catch {
      return; // a settings change mid-way: this one is skipped, not guessed
    }
    this.stats.byContext[item.context] = (this.stats.byContext[item.context] ?? 0) + 1;
    const known = this.#candidates.get(value);
    if (known) {
      // Seen again: the newest, so a value that keeps coming is not the one pushed out.
      this.#candidates.delete(value);
      this.#candidates.set(value, known);
      return;
    }
    this.stats.candidates++;
    this.#candidates.set(value, {
      value,
      context: item.context,
      score: span.score,
      before: own(item.text.slice(Math.max(0, span.s - AROUND), span.s)),
      after: own(item.text.slice(span.e, span.e + AROUND)),
      at: this.#opts.now(),
    });
    if (this.#candidates.size > this.#opts.maxCandidates) this.#candidates.delete(this.#candidates.keys().next().value!);
  }
}

/** A copy of its own: V8 keeps a slice of 13+ characters pointing into the whole string, which would hold every sent text a candidate came from. */
const own = (s: string) => Buffer.from(s, 'utf16le').toString('utf16le');
