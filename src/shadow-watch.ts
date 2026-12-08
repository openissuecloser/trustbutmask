// Shadow mode's queue (docs/model-shadow.md "흐름"): after a request has gone out, the strings it
// sent for the first time are read by the detection models (src/shadow.ts) in the background, and what
// looks like a Korean name, an address or an organization's name (the first model), or a secret or an
// internal number (a second model, when set up) that went out unmasked becomes a candidate. Nothing here changes a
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
// - A gate before each model: the first one reads only a string with a run of 3 Hangul syllables
//   (Korean names, addresses and organizations only; the code false positives measured were mostly
//   ASCII; decomposed Hangul, NFD in macOS file names in ls output, does not pass). The second one
//   reads every string: the secrets and numbers it looks for are mostly in code, settings and
//   English text (docs/pii-models.md "이름·주소·조직 밖 유형"). A string no model would read is
//   counted in watch, before queueing.
// - Candidates: a name span that is a 3-4 syllable Hangul word (no two-syllable name: the values
//   that spread when remembered, docs/pii-models.md; a 3-syllable name with a common one-syllable
//   particle or title after it is kept as the name: nameStem), or an address span of one line with
//   Hangul in it, no placeholder (the rules masked it, or a part of it), and a space or a digit (a
//   lone place name such as a district is no address and would spread: ADDRESS_FORM), or an
//   organization span of one line, 3 to 40 characters, with a letter and no placeholder (ORG_FORM),
//   or a secret or an internal number widened to the token it sits in (the model often reads part
//   of one: widen) with no white space or placeholder, a secret of 8 to 64 characters that is no
//   template blank (SECRET_FORM), a number of 5 to 40 with at least 4 digits (ID_FORM): shorter
//   ones (a PIN, a bare 42) remembered would be masked inside other values everywhere;
//   not allowed by the user, with a short context of what was sent around it. Kept across restarts when given a file (src/shadow-store.ts);
//   a value judged not a name (address, organization) is kept only as an HMAC and does not come back.
// - The queue is held to a character budget (oldest dropped and counted): it only watches, so
//   dropping loses candidates, never protection. Nothing of a text goes to the log.

import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Kind } from './detect.ts';
import type { ModelSpan, ShadowResult, SpanKind } from './shadow.ts';
import type { ShadowState } from './shadow-store.ts';
import { notPlaceholder } from './rule-util.ts';
import { sessionOf, withSession } from './stats.ts';

export type ShadowContext = 'prose' | 'code' | 'data' | 'doc' | 'command' | 'other';

export interface ShadowItem {
  text: string;
  context: ShadowContext;
}

export interface ShadowCandidate {
  value: string;
  kind?: Exclude<SpanKind, 'name'>; // what the model read it as: a person's name when absent (files from before addresses)
  context: ShadowContext;
  score: number;
  before: string; // the sent text just before the value (labels and all)
  after: string;
  at: number; // first seen, ms since the epoch
  last: number; // last seen
  seen: number; // sightings
  // The Claude Code sessions (X-Claude-Code-Session-Id) whose requests showed it, the latest last, at
  // most SESSIONS_KEPT (stats.ts): the dashboard's session filter. Absent: seen before sessions were kept, or
  // only in requests without one. A string is read once (#seen), so a session that sends the same
  // text again after another is not added.
  sessions?: string[];
  verdict?: 'name' | 'unsure'; // judged on the dashboard ("not" is not kept: rejected)
}

/**
 * The dashboard's judgment of a candidate (docs/model-shadow.md "대시보드"): apart from masking it.
 * "name" is "the model was right" for an address and an organization too (the word kept from when only names were read).
 */
export type ShadowVerdict = 'name' | 'not' | 'unsure';
/** Counts kept per context: each judgment, and how many were masked. The precision measure: no values. */
export const TALLY_KEYS = ['name', 'not', 'unsure', 'masked'] as const;
export type ShadowTally = Partial<Record<ShadowContext, Partial<Record<(typeof TALLY_KEYS)[number], number>>>>;
/** The kind a candidate is counted under. */
export const kindOf = (c: Pick<ShadowCandidate, 'kind'>): SpanKind => c.kind ?? 'name';
/** The vault kind 가리기 remembers a candidate as (docs/model-shadow.md "대시보드"): the hint on the dashboard is shown as that kind's. */
export const SHADOW_MASK_KIND = { name: 'NAME', address: 'ADDRESS', org: 'ORG', secret: 'SECRET', id: 'INTERNAL_ID' } as const satisfies Record<SpanKind, Kind>;
const emptyTally = (): Record<SpanKind, ShadowTally> => ({ name: {}, address: {}, org: {}, secret: {}, id: {} });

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
// A 4-syllable span ending in a common particle, title or calling ending is taken as a 3-syllable
// name with it on (김가짜님, 김가짜는, 김민준아), kept as the name, which is what 가리기 should
// remember: the longer form masked alone would leave the bare name going out. A particle that has
// two forms is cut only after the syllable its form goes with (은·을·과·아 after a final consonant,
// 는·를·와·가·야 after none): a 4-syllable name ending in the other form stays whole (남궁지은,
// 남궁서아, 올리비아). 이 is cut after either: the copula 이다·이고 follows a vowel too. 만 has
// one form, and 요 is cut after either as speech puts it after a final consonant too (김가준요?).
// 나 is cut after no final consonant (이나 after one makes five syllables, no candidate), 로 after
// none or ㄹ (으로 after the others, five syllables too). A name still ending in a form that fits
// (a two-syllable surname with 민아) is cut to 3 syllables: masked that way it still covers the
// name, and more besides, the safe side. A 3-syllable span (a two-syllable name with 아, 야 or 이
// on it) is left as it is: a two-syllable name is not kept.
const PARTICLE_ANY = new Set('님씨이의도에께랑만요');
const PARTICLE_FINAL = new Set('은을과아');
const PARTICLE_OPEN = new Set('는를와가야나');
const RIEUL = 8; // ㄹ, as a final consonant: (syllable - 0xAC00) % 28
function nameStem(span: string): string | undefined {
  if (span.length !== 4) return undefined;
  const last = span[3]!;
  const final = (span.codePointAt(2)! - 0xac00) % 28;
  const fits = PARTICLE_ANY.has(last) || (final ? PARTICLE_FINAL : PARTICLE_OPEN).has(last) || (last === '로' && (!final || final === RIEUL));
  return fits ? span.slice(0, 3) : undefined;
}
// An address candidate: one line, 5 to 60 characters, Hangul in it, no placeholder bracket (U+27E6,
// U+27E7: a span over what the rules masked), and a space or a digit (서울 강남구, 테헤란로 123; not
// 강남구 alone). 60: shadow-store keeps values up to 64.
const ADDRESS_FORM = /^(?=[^\n\r]{5,60}$)(?=.*[가-힣])(?=.*[\s\d])[^\u27e6\u27e7\n\r]+$/;
// An organization candidate: one line, 3 to 40 characters, a Hangul or Latin letter in it, no
// placeholder bracket. Two characters (KT, LG) left out as two-syllable names are: remembered, a
// value that short is masked inside other words too.
const ORG_FORM = /^(?=[^\n\r]{3,40}$)(?=.*[가-힣A-Za-z])[^\u27e6\u27e7\n\r]+$/;
// A secret candidate: 8 to 64 characters, no white space or placeholder bracket (and no template
// blank: notPlaceholder). An internal number: 5 to 40 characters, at least 4 digits. Shorter values
// (a 4-digit PIN, an id of 42) remembered would be masked inside other numbers and words everywhere.
const SECRET_FORM = /^[^\s\u27e6\u27e7]{8,64}$/;
const ID_FORM = /^(?=(?:\D*\d){4})[^\s\u27e6\u27e7]{5,40}$/;
// Where widen stops: white space, quotes, the marks around a value in settings, JSON, code and URLs
// (= : , ; < > ( ) [ ] { } & @ / ? #) and Hangul (비밀번호는 …입니다). The marks of a URL or a
// setting may be inside a password the model read whole (p@ss#1): only white space, quotes,
// brackets, Hangul and a placeholder inside refuse it (TOKEN_BREAK). Measured on the synthetic set
// (docs/pii-models.md): of the second model's secret spans, 69% covered the whole value as read,
// 81% after these steps (most of the rest longer than 64, a JWT the rules mask); its numbers 82%,
// 100%.
const TOKEN_STOP = /[\s"'`=:,;<>()[\]{}&@/?#가-힣\u27e6\u27e7]/;
const TOKEN_BREAK = /[\s"'`<>()[\]{}가-힣\u27e6\u27e7]/;
/**
 * A secret or number span widened to the token around it: the model often reads part of one (a
 * password's last characters left out). Its edges are first trimmed of the stop marks (a quote or
 * bracket read with it); a break still inside (a span over "${A}b") is the caller's to refuse.
 */
function widen(text: string, s: number, e: number): [number, number] {
  while (s < e && TOKEN_STOP.test(text[s]!)) s++;
  while (e > s && TOKEN_STOP.test(text[e - 1]!)) e--;
  while (s > 0 && !TOKEN_STOP.test(text[s - 1]!)) s--;
  while (e < text.length && !TOKEN_STOP.test(text[e]!)) e++;
  return [s, e];
}
const MAX_TEXT = 200_000; // shadow.py's own limit: a longer string is not read
const AROUND = 30;

/** What the proxy and the dashboard use of a ShadowWatch (tests pass parts of it). */
export type ShadowHooks = Partial<Pick<ShadowWatch, 'watch' | 'forgetAll' | 'prune' | 'candidates' | 'idOf' | 'byId' | 'judge' | 'masked' | 'tally' | 'stats' | 'problem'>>;

type Queued = { item: ShadowItem; allows: ((value: string) => boolean) | undefined; key: string; session?: string; readers: ShadowReader[] };

/** A detection model as the queue uses it (src/shadow.ts ShadowModel). */
export interface ShadowReader {
  spans(text: string): Promise<ShadowResult>;
  readonly setupProblem?: string;
}

export interface ShadowWatchOptions {
  /** The first model: names, addresses and organizations, reading only strings with a Hangul run. */
  model: ShadowReader;
  /** A second model, when set up: secrets and internal numbers, reading every string. */
  second?: ShadowReader;
  /** Characters the queue may hold before dropping the oldest. */
  maxQueued?: number;
  /** Strings remembered as read (by hash) before the memory starts over. */
  maxSeen?: number;
  /** Candidates kept in memory (the newest; the same value once, its first sighting). */
  maxCandidates?: number;
  now?: () => number;
  /**
   * Where the candidates are kept across restarts (src/shadow-store.ts ShadowFile with the vault's
   * key), and the key rejected values are kept under as an HMAC. Without one they live in memory.
   */
  persist?: { load(): ShadowState; save(state: ShadowState): void; remove(): void };
  /** Default: an HMAC under a key made for this process (memory-only, as the candidates then are). */
  rejectMac?: (value: string) => string;
  /**
   * How long a sighting of a known candidate (its last-seen time and count) may wait before it is
   * written: new candidates are written when the queue empties, 모두 잊기, a judgment and a prune
   * at once. 0: sightings at once too.
   */
  saveDelayMs?: number;
  /** Candidates not seen for this long are dropped at load (default 90 days). */
  maxAgeMs?: number;
  log?: (line: string) => void;
  /**
   * Told the session of a request a candidate came from (or was seen again in), once per burst read (when the queue empties):
   * server.ts puts it on the stats' session list (HitStats.touch), so the dashboard can filter the
   * candidates to a session that masked nothing. A throw is logged by name and lost.
   */
  onSession?: (session: string) => void;
}

/** Counts only, never values: what the queue did since the process started. */
export interface ShadowWatchStats {
  queued: number; // strings taken in
  read: number; // read by the model
  gated: number; // left unread by every model (no Hangul run, and no second model)
  tooLong: number;
  dropped: number; // dropped from a full queue (strings)
  droppedChars: number;
  failed: Record<string, number>; // by the model's failure code
  candidates: number; // new candidate values
  byContext: Partial<Record<ShadowContext, number>>; // candidate sightings by context
}

export class ShadowWatch {
  readonly #opts: Required<Omit<ShadowWatchOptions, 'persist' | 'onSession' | 'second'>> & Pick<ShadowWatchOptions, 'persist' | 'onSession' | 'second'>;
  readonly #rejected = new Set<string>();
  #tally: Record<SpanKind, ShadowTally> = emptyTally();
  // Ids the dashboard names candidates by: an HMAC under a key of this run, so an id says nothing of
  // the value, and sorting by it is an order of its own (random, stable while the run lasts).
  readonly #idKey = randomBytes(32);
  #dirty = false;
  #saveFailed = false;
  #saveTimer: NodeJS.Timeout | undefined;
  #fresh = false; // a new candidate since the queue was last empty
  // Bumped by forgetAll: a result read for a string queued before it is dropped, not taken.
  #generation = 0;
  // The allow list in force after the last settings save (prune): strings queued before it carry
  // the allows of their own request, older.
  #allowsNow: ((value: string) => boolean) | undefined;
  readonly #queue: Queued[] = [];
  #queuedChars = 0;
  readonly #seen = new Set<string>();
  readonly #candidates = new Map<string, ShadowCandidate>();
  #running: Promise<void> | undefined;
  readonly stats: ShadowWatchStats = { queued: 0, read: 0, gated: 0, tooLong: 0, dropped: 0, droppedChars: 0, failed: {}, candidates: 0, byContext: {} };

  constructor(opts: ShadowWatchOptions) {
    const processKey = randomBytes(32);
    this.#opts = {
      maxQueued: 2_000_000,
      maxSeen: 100_000,
      maxCandidates: 500,
      now: Date.now,
      maxAgeMs: 90 * 86_400_000,
      log: () => {},
      rejectMac: (v) => createHmac('sha256', processKey).update(v, 'utf8').digest('base64'),
      saveDelayMs: 30_000,
      ...opts,
    };
    if (!opts.persist) return;
    let state: ShadowState;
    try {
      state = opts.persist.load();
    } catch (err) {
      // Observation only: a file this key cannot read (a key restored from elsewhere, a broken
      // write) starts the candidates over rather than stopping anything.
      this.#opts.log(`[shadow] 후보 파일을 읽지 못해 비우고 시작합니다(${(err as Error)?.name ?? 'Error'}).`);
      state = { candidates: [], rejected: [] };
      this.#dirty = true;
    }
    const oldest = this.#opts.now() - this.#opts.maxAgeMs;
    for (const r of state.rejected) this.#rejected.add(r);
    this.#tally = { name: state.tally ?? {}, address: state.addressTally ?? {}, org: state.orgTally ?? {}, secret: state.secretTally ?? {}, id: state.idTally ?? {} };
    for (const c of state.candidates) {
      if (c.last < oldest || this.#isRejected(c.value)) {
        this.#dirty = true;
        continue;
      }
      this.#candidates.set(c.value, c);
    }
    while (this.#candidates.size > this.#opts.maxCandidates) this.#candidates.delete(this.#candidates.keys().next().value!);
    this.#save();
  }

  /** The candidates found so far, oldest first. */
  candidates(): ShadowCandidate[] {
    return [...this.#candidates.values()];
  }

  /** Why a detection model cannot read until the user acts (ShadowModel.setupProblem), as it stands now: the first model's, else the second's. */
  problem(): string | undefined {
    return this.#opts.model.setupProblem ?? this.#opts.second?.setupProblem;
  }

  /** The dashboard's name for a candidate: no value in it. */
  idOf(value: string): string {
    return createHmac('sha256', this.#idKey).update(value, 'utf8').digest('base64url').slice(0, 22);
  }

  /** The candidate with this id, if still kept. */
  byId(id: string): ShadowCandidate | undefined {
    for (const c of this.#candidates.values()) if (this.idOf(c.value) === id) return c;
    return undefined;
  }

  /** Judgments of one kind's candidates counted by context since the candidates were last forgotten. */
  tally(kind: SpanKind): ShadowTally {
    return structuredClone(this.#tally[kind]);
  }

  #count(c: ShadowCandidate, key: (typeof TALLY_KEYS)[number]): void {
    const row = (this.#tally[kindOf(c)][c.context] ??= {});
    row[key] = (row[key] ?? 0) + 1;
  }

  #tallied(): boolean {
    return Object.values(this.#tally).some((t) => Object.keys(t).length > 0);
  }

  /**
   * A judgment: "not" drops the value and keeps only its HMAC (reject); "name" and "unsure" stay on
   * the candidate. Counted by context once per candidate (a changed mind moves the count). False: no such candidate.
   */
  judge(value: string, verdict: ShadowVerdict): boolean {
    const c = this.#candidates.get(value);
    if (!c) return false;
    const row = (this.#tally[kindOf(c)][c.context] ??= {});
    if (c.verdict) row[c.verdict] = Math.max(0, (row[c.verdict] ?? 1) - 1);
    this.#count(c, verdict);
    if (verdict === 'not') {
      this.reject(value);
      return true;
    }
    this.#candidates.set(value, { ...c, verdict });
    this.#dirty = true;
    this.#save();
    return true;
  }

  /** The value is now remembered (가리기): it goes from the candidates, counted. */
  masked(value: string): void {
    const c = this.#candidates.get(value);
    if (!c) return;
    this.#count(c, 'masked');
    this.#candidates.delete(value);
    this.#dirty = true;
    this.#save();
  }

  /**
   * Every candidate and rejection forgotten (모두 잊기), what is queued or being read too, and the
   * file deleted (an empty state written if it cannot be). Unless the file is gone, a restart
   * brings back what was not.
   */
  forgetAll(): void {
    this.#generation++;
    this.#queue.length = 0;
    this.#queuedChars = 0;
    this.#candidates.clear();
    this.#rejected.clear();
    this.#tally = emptyTally();
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    if (!this.#opts.persist) return;
    try {
      this.#opts.persist.remove();
    } catch {
      // Not deleted: an empty state written over it, or a restart would bring the old one back.
      // When that fails too the caller hears of it (proxy.ts logs it), and the next save tries again.
      try {
        this.#opts.persist.save({ candidates: [], rejected: [], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} });
      } catch (err) {
        this.#dirty = true;
        throw err;
      }
    }
    this.#dirty = false;
    this.#saveFailed = false;
  }

  /** Drops the candidates the user said not to mask (the allow list in force after a settings save). */
  prune(allows: (value: string) => boolean): void {
    this.#allowsNow = allows;
    for (const v of [...this.#candidates.keys()]) {
      let drop = false;
      try {
        drop = allows(v);
      } catch {
        // kept: judged again at the next save
      }
      if (drop) {
        this.#candidates.delete(v);
        this.#dirty = true;
      }
    }
    this.#save();
  }

  /** "이름 아님", "주소 아님", "조직 아님", "비밀값 아님" or "내부 번호 아님": the value goes, and is kept only as an HMAC so it does not come back. */
  reject(value: string): void {
    this.#candidates.delete(value);
    this.#rejected.add(this.#opts.rejectMac(value));
    this.#dirty = true;
    this.#save();
  }

  #isRejected(value: string): boolean {
    return this.#rejected.size > 0 && this.#rejected.has(this.#opts.rejectMac(value));
  }

  /** A sighting of a known candidate: written within saveDelayMs, with whatever else changed by then. */
  #saveSoon(): void {
    if (!this.#opts.saveDelayMs) return this.#save();
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = undefined;
      this.#save();
    }, this.#opts.saveDelayMs);
    this.#saveTimer.unref();
  }

  /** Writes the state when it changed; a failure is said once and tried again at the next change. */
  #save(): void {
    if (!this.#dirty || !this.#opts.persist) return;
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    // A long run drops what it has not seen for maxAgeMs too, not only a start.
    const oldest = this.#opts.now() - this.#opts.maxAgeMs;
    for (const [v, c] of this.#candidates) if (c.last < oldest) this.#candidates.delete(v);
    try {
      if (!this.#candidates.size && !this.#rejected.size && !this.#tallied()) this.#opts.persist.remove();
      else this.#opts.persist.save({ candidates: this.candidates(), rejected: [...this.#rejected], tally: this.#tally.name, addressTally: this.#tally.address, orgTally: this.#tally.org, secretTally: this.#tally.secret, idTally: this.#tally.id });
      this.#dirty = false;
      this.#saveFailed = false;
    } catch (err) {
      if (!this.#saveFailed) this.#opts.log(`[shadow] 후보 파일을 저장하지 못했습니다(${(err as NodeJS.ErrnoException)?.code ?? (err as Error)?.name ?? 'Error'}). 다음에 다시 저장합니다.`);
      this.#saveFailed = true;
    }
  }

  /**
   * Takes the strings of one sent request and reads them in the background. Never throws, never
   * waits. allows: whether the user said not to mask a value (the request's Detector.allows).
   * Strings no model would read (too long; no Hangul run, when there is no second model) are
   * counted and left here, before hashing or queueing: without the second model an ASCII build log
   * must not push a Korean message out of the queue.
   * session: the Claude Code session that sent them (a UUID, lowercased; anything else is not kept).
   */
  watch(items: readonly ShadowItem[], allows?: (value: string) => boolean, session?: string): void {
    const sid = sessionOf(session);
    for (const item of items) {
      const readers = HANGUL_RUN.test(item.text) ? [this.#opts.model] : [];
      if (this.#opts.second) readers.push(this.#opts.second);
      if (!readers.length) {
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
      this.#queue.push({ item, allows, key, readers, ...(sid && { session: sid }) });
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
    const sessions = new Set<string>(); // told once each when the queue is empty: one stats write per burst
    while ((next = this.#queue.shift())) {
      const { item, allows, session, readers } = next;
      this.#queuedChars -= item.text.length;
      const generation = this.#generation;
      let read = false;
      for (const reader of readers) {
        let r: ShadowResult;
        try {
          r = await reader.spans(item.text);
          if (!r || typeof r !== 'object') r = { error: 'internal' };
        } catch {
          r = { error: 'internal' };
        }
        // Forgotten while it was being read.
        if (generation !== this.#generation) {
          sessions.clear(); // 모두 잊기 emptied the stats' sessions too: those read before it stay forgotten
          break;
        }
        if ('error' in r) {
          this.stats.failed[r.error] = (this.stats.failed[r.error] ?? 0) + 1;
          continue;
        }
        read = true;
        let took = false;
        for (const span of r.spans) took = this.#take(item, span, allows, session) || took;
        if (session && took) sessions.add(session);
      }
      if (read) this.stats.read++;
    }
    for (const session of sessions) {
      try {
        this.#opts.onSession?.(session);
      } catch (err) {
        this.#opts.log(`[shadow] 세션 기록을 남기지 못했습니다(${(err as Error)?.name ?? 'Error'}).`);
      }
    }
    // New candidates at once when the queue is empty (a burst of strings is one write, not one per
    // name); sightings of known ones within saveDelayMs.
    if (this.#fresh) {
      this.#fresh = false;
      this.#save();
    }
  }

  #take(item: ShadowItem, span: ModelSpan, allows: ((value: string) => boolean) | undefined, session?: string): boolean {
    if (span.kind === 'secret' || span.kind === 'id') {
      const [s, e] = widen(item.text, span.s, span.e);
      span = { ...span, s, e };
    }
    const span4 = item.text.slice(span.s, span.e);
    let stem: string | undefined;
    if (span.kind === 'secret') {
      if (!SECRET_FORM.test(span4) || TOKEN_BREAK.test(span4) || !notPlaceholder(span4)) return false;
    } else if (span.kind === 'id') {
      if (!ID_FORM.test(span4) || TOKEN_BREAK.test(span4)) return false;
    } else if (span.kind === 'address') {
      if (!ADDRESS_FORM.test(span4)) return false;
    } else if (span.kind === 'org') {
      if (!ORG_FORM.test(span4)) return false;
    } else {
      if (!NAME.test(span4)) return false;
      stem = nameStem(span4);
      if (stem) span = { ...span, e: span.s + 3 };
    }
    const value = stem ?? span4;
    try {
      if (allows?.(value) || this.#allowsNow?.(value) || (stem && (allows?.(span4) || this.#allowsNow?.(span4)))) return false;
    } catch {
      return false; // a settings change mid-way: this one is skipped, not guessed
    }
    if (this.#isRejected(value)) return false;
    this.stats.byContext[item.context] = (this.stats.byContext[item.context] ?? 0) + 1;
    this.#dirty = true;
    const known = this.#candidates.get(value);
    if (known) {
      // Seen again: the newest, so a value that keeps coming is not the one pushed out.
      this.#candidates.delete(value);
      const sessions = withSession(known.sessions, session);
      this.#candidates.set(value, { ...known, last: this.#opts.now(), seen: known.seen + 1, ...(sessions && { sessions }) });
      this.#saveSoon();
      return true;
    }
    this.stats.candidates++;
    this.#candidates.set(value, {
      value,
      ...(span.kind !== 'name' && { kind: span.kind }),
      context: item.context,
      score: span.score,
      before: own(item.text.slice(Math.max(0, span.s - AROUND), span.s)),
      after: own(item.text.slice(span.e, span.e + AROUND)),
      at: this.#opts.now(),
      last: this.#opts.now(),
      seen: 1,
      ...(session && { sessions: [session] }),
    });
    if (this.#candidates.size > this.#opts.maxCandidates) this.#candidates.delete(this.#candidates.keys().next().value!);
    this.#fresh = true;
    return true;
  }
}

/** A copy of its own: V8 keeps a slice of 13+ characters pointing into the whole string, which would hold every sent text a candidate came from. */
const own = (s: string) => Buffer.from(s, 'utf16le').toString('utf16le');
