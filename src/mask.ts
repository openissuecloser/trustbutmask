// Request side: detect → remember → mask → egress check.

import { askedSecrets } from './ask.ts';
import { strongTwin } from './strength.ts';
import { CleanCache, type Category, type CleanedData, type UncleanReason } from './binmeta.ts';
import { BINARY_BUDGET, binaryViews, type Budget } from './binview.ts';
import { changedWindows, decodedForms, decodedTwin, decodeView, hasTerminalCode, hasTwice, MAX_CHANGES, originalSpan, TooManyEscapes, type DecodedView } from './decode.ts';
import { type Basis, hitKinds, IP_KINDS, LABEL_RE, numberDigits, toolNameLabels, type Detector, type Kind } from './detect.ts';
import { ipInteger } from './ip.ts';
import { inspectionHits, type InspectFailure, type Inspection } from './inspect.ts';
import { MAX_COVERED, padded, placeValues, redactKey, type Rect, type Redaction } from './redact.ts';
import { knownPhraseHits, knownPhrases, phraseKey, phraseText } from './mnemonic.ts';
import { protocolString } from './shape.ts';
import { addSourceHits, stringSources, type HitSource, type SourceHits } from './sources.ts';
import type { FileOutcome } from './stats.ts';
import { Ledger, MAX_REGEX, MAX_VALUE, tooLongToMask, type Keep, type Vault } from './vault.ts';
import { cliCommand } from './cli-hint.ts';
import { t } from '../hooks/i18n.mjs';

/**
 * Remember a value found in a request (maskRequest): basis, why it is masked (detect.ts Basis, kept
 * with a new value only); count, whether it counts as found; from, the kinds it stands for when not
 * its own kind alone (vault.ts Entry.from).
 */
type Remember = (value: string, kind: Kind, opts: { basis: Basis; count?: boolean; from?: Kind[] }) => void;

export class BlockedError extends Error {
  /** Shown to the user in Claude Code and written to the log. `message` stays English: it is the reason the dashboard translates by prefix. */
  readonly userMessage: string | undefined;
  /** For the log only, never sent back: where the egress check found what (kinds, positions, no values). */
  readonly diag: string | undefined;
  /** Images/PDFs that caused the refusal (inspection "block"), for the stats and the dashboard. Never logged. */
  files?: BlockedFile[];
  constructor(message: string, userMessage?: string, diag?: string) {
    super(message);
    this.userMessage = userMessage;
    this.diag = diag;
  }
}

export interface MaskContext {
  vault: Vault;
  ledger: Ledger;
  detector: Detector;
  allowBinary?: boolean;
  binaryCleanFail?: 'send' | 'block'; // a file whose metadata could not be cleaned: sent as it is (default) or blocked
  cleanCache?: CleanCache; // metadata cleanup results across requests (one per call when absent)
  // Text read from each file (src/inspect.ts), by the client's base64. Without it nothing is inspected.
  inspect?: InspectContext;
}

export interface InspectContext {
  // An image whose text holds values (config inspectBinary): left out of what is sent, a note to the
  // model in its place ("strip"), or the whole request refused ("block", the default here; server.ts
  // passes "strip"). "redact": one whose values can all be placed goes with them covered
  // (src/redact.ts), the rest as under "strip". pdf: any other file (config inspectPdf), "strip" or
  // "block"; left out: "block" under "block", "strip" otherwise (config.ts pdfMode).
  mode?: 'strip' | 'block' | 'redact';
  pdf?: 'strip' | 'block';
  fail: 'send' | 'block'; // a file with no text (not set up, unreadable, timed out): sent, or treated as above
  results: ReadonlyMap<string, Inspection>; // by inspectKey; a file missing here counts as failed
  // How a missing file fails (default "unavailable"): "pending" when an inspector exists but the
  // file was not queued (allowBinary turned on by a save while the request waited).
  missing?: InspectFailure;
  // "redact": the covered pictures painted before masking, by redactKey (the boxes this request
  // places now). One missing (boxes that changed since, or still painting) leaves the image out.
  covered?: ReadonlyMap<string, Redaction>;
}

/**
 * A file's place in InspectContext.results: its media type with its base64. The same bytes under
 * another type are read again: a file that is both a PNG and a PDF is read as what the API is told.
 */
export const inspectKey = (type: string, data: string): string => `${type}\n${data}`;

/**
 * What inspection made of one file: the values its text holds by kind, and why a reading of it
 * gave no text (failed). Both can be set when the same bytes came as two types.
 */
// withheld: left out of the request under "strip" (a note sent in its place).
// hits: the values themselves, for the dashboard's list of files left out (memory only, never logged
// or saved; the inspector's cache holds the whole text anyway).
// covered: sent with its values covered ("redact"): the PNG that went, and how many boxes.
// uncovered: why one with values could not be ("redact"), left out instead (Uncovered).
export type InspectVerdict = { found: Record<string, number>; failed?: InspectFailure; withheld?: true; hits?: FileHit[]; covered?: { data: string; boxes: number }; uncovered?: Uncovered };

/**
 * Why an image with values was left out under "redact": a value with no known place (a PDF, a
 * turned reading, a QR code, the same bytes as two types), the covered picture not ready (painted
 * while the request waited for boxes that changed since, or still painting: read again next time),
 * over the API's size (MAX_COVERED), or the painting failed. gone: an earlier request sent a value
 * now found unhidden (goneBefore), told as under "strip" rather than covered now.
 */
export type Uncovered = 'unplaced' | 'pending' | 'too-large' | 'failed' | 'gone';

/** A value an image/PDF showed. */
export type FileHit = { kind: string; value: string; also?: string[] };

/** An image/PDF a request was refused for (inspection "block"): what the stats count and the dashboard keeps. */
export type BlockedFile = FileOutcome & { type: string; data: string; counts: Record<string, number>; hits?: FileHit[]; src?: HitSource };
const MAX_HITS = 50;
/** The boxes an image's values sit in now (none: not placed), for goneBefore: what a covered picture hid is told by its boxes. */
const PLACED = new WeakMap<InspectVerdict, readonly Rect[] | undefined>();
/** Every box an image's text sits in (each piece read), for recordBinaries: a box a covered picture left bare went. */
const PIECES = new WeakMap<InspectVerdict, readonly Rect[]>();

export interface MaskStats {
  found: Record<string, number>; // newly seen values per kind
  newLeaves: number;
  reusedLeaves: number;
  postHoc: number; // reused leaves that contain a value learned later (already sent before)
  lateKeys: string[]; // their ledger keys: the proxy counts each such string once (dashboard.ts ActivityTotals.late), since a conversation resends it every turn
  exposed: string[]; // labels of the secrets (SECRET) in those leaves: they went out unmasked, so the keys need replacing
  hits: Record<string, number>; // label occurrences masked in new (not previously sent) strings
  hitSources: SourceHits; // the same occurrences by where in the request they were (sources.ts)
  // Images/PDFs sent uninspected for the first time. data: the base64 that went out (metadata
  // cleaned), key: the ledger key of the client's base64, removed/unclean: the cleanup's verdict.
  // recheck: sent or left out without a verdict, judged again on the next request (RECHECKED); not counted in the stats until judged.
  // sentBefore: left out now (inspected.withheld) but sent by an earlier request, before what it shows was known.
  binary: { type: string; bytes: number; data: string; key: string; removed: Category[]; unclean?: UncleanReason; inspected?: InspectVerdict; recheck?: true; sentBefore?: true; src?: HitSource /* files left out only */ }[];
  covered: CoveredFile[]; // the client's files that went covered ("redact") this request, counted or not
}

/**
 * A client's image that went covered ("redact"), for the dashboard's list (sent-files.ts covered).
 * key, type, data: the client's file as cleaned (data: base64); cover: the covered PNG that went
 * (base64), coverKey its Ledger.key, boxes: how many boxes it covers; found, hits: the values its
 * text showed, all covered.
 */
export type CoveredFile = { type: string; key: string; data: string; cover: string; coverKey: string; boxes: number; found: Record<string, number>; hits: FileHit[]; src?: HitSource };

export interface MaskResult {
  body: unknown;
  labels: Set<string>; // labels present in what was sent: the restore scope
  stats: MaskStats;
  // The string values sent for the first time in this request (not from the ledger), as sent: what
  // shadow mode reads after the request has gone (src/shadow-watch.ts). Keys and numbers left out.
  fresh: Set<string>;
}

// Structural ids (tool_use.id, *_tool_result.tool_use_id) must stay intact. Only at
// those positions: an "id" inside tool input is user data and gets masked. Only a string: an
// object or array there is no id, and left as it was its strings went out unread.
function isIdField(o: Record<string, unknown>, k: string): boolean {
  if (typeof o.type !== 'string' || typeof o[k] !== 'string') return false;
  return (k === 'id' && o.type.endsWith('tool_use')) || (k === 'tool_use_id' && o.type.endsWith('tool_result'));
}

// Protocol structure the API parses: these keys, and the enum-like values of type/role/
// media_type. A dictionary term that is also a common word ("User", "Text", "Content")
// would otherwise rename them and break every request. They carry no user data.
const PROTOCOL_KEYS = new Set([
  'type', 'role', 'content', 'text', 'name', 'id', 'input', 'source', 'media_type', 'data', 'url',
  'cache_control', 'ttl', 'tool_use_id', 'is_error', 'signature', 'thinking', 'citations', 'title',
  'description', 'input_schema', 'tools', 'tool_choice', 'system', 'messages', 'metadata', 'user_id',
  // JSON Schema keywords (tool input_schema)
  '$schema', 'properties', 'required', 'items', 'enum', 'const', 'default', 'format', 'pattern',
  'additionalProperties', 'anyOf', 'oneOf', 'allOf', 'minimum', 'maximum', 'minLength', 'maxLength',
  'minItems', 'maxItems', 'exclusiveMinimum', 'exclusiveMaximum', 'examples', '$ref', '$defs', 'definitions',
]);
const ENUM_FIELDS = new Set(['type', 'role', 'media_type']);
const ENUM_VALUE = /^[a-z][a-z0-9_.+/-]{0,63}$/;

function isProtocolValue(k: string, v: unknown): boolean {
  return ENUM_FIELDS.has(k) && typeof v === 'string' && ENUM_VALUE.test(v);
}

type Fn = (s: string, isKey: boolean) => string;
/** JSON numbers: may return a label string in place of the number. */
// at = the enclosing tool_use id (numbers are masked only inside client tool inputs);
// '' when the id is missing or not a string: masked, but never reused from the ledger.
type NumFn = (n: number, at: string) => unknown;
// Inside a tool input: the tool_use id for client tools, null for server tools.
type Data = string | null | false;

function isOpaque(o: Record<string, unknown>): boolean {
  // thinking blocks: Anthropic output, signed — must stay byte-identical.
  if (o.type === 'thinking' || o.type === 'redacted_thinking') return true;
  // base64 image/document source
  return o.type === 'base64' && typeof o.data === 'string';
}

/**
 * `data` = inside a tool input: free-form JSON written by the model, so a "type" or "role"
 * there is user data ({"type": "<listed domain>"}), not protocol, and is masked. Numbers are
 * masked only in client tool_use inputs (data = its id): elsewhere they are protocol
 * (budget_tokens, schema maximum, citation offsets), and server tools (server_tool_use,
 * mcp_tool_use) are validated by the API, so a label string there could reject the request.
 */
export function walk(node: unknown, fn: Fn, num?: NumFn, data: Data = false): unknown {
  if (typeof node === 'string') return fn(node, false);
  if (typeof node === 'number') return num && typeof data === 'string' ? num(node, data) : node;
  if (Array.isArray(node)) return node.map((n) => walk(n, fn, num, data));
  if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    const proto = data === false; // protocol position, not inside a tool input
    // A base64 source: only its data is left as it is. Its other keys are walked as data, like a
    // server tool's input (a key the API does not know could carry text; an object under one that
    // looks like a source again is no file anything here reads, so its data is text too).
    const base64 = proto && o.type === 'base64' && typeof o.data === 'string';
    if (proto && !base64 && isOpaque(o)) return o;
    const toolInput = proto && typeof o.type === 'string' && o.type.endsWith('tool_use');
    // fromEntries, not assignment: a "__proto__" key must stay a key.
    return Object.fromEntries(
      Object.entries(o).map(([k, v]) => [
        PROTOCOL_KEYS.has(k) ? k : fn(k, true),
        proto && (isIdField(o, k) || isProtocolValue(k, v) || (base64 && k === 'data')) ? v : walk(v, fn, num, !proto ? data : toolInput && k === 'input' ? inputData(o) : base64 ? null : false),
      ]),
    );
  }
  return node;
}

function inputData(o: Record<string, unknown>): Data {
  // Named, not "anything but tool_use": an unknown future type is masked like a client tool.
  if (o.type === 'server_tool_use' || o.type === 'mcp_tool_use') return null;
  return typeof o.id === 'string' ? o.id : '';
}

// Top-level protocol values (model, max_tokens, stream, ...) are never masked, so a value learned
// from content (say a model name in a test file) cannot break every request. Everything
// user-controlled (system, messages, tools, metadata) is nested and walked. A string is sent as it is
// only under a key that takes a string (shape.ts TOP_FORMS, not system); under any other key, unknown
// or taking another form, it is masked (fail closed: it could carry user text). A number, boolean or
// null is sent as it is anywhere (a label would change its type); shape.ts reports a form not listed.
function walkBody(body: unknown, fn: Fn, num?: NumFn): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return walk(body, fn, num);
  const keep = (k: string, v: unknown) => (v === null || typeof v !== 'object') && (typeof v !== 'string' || protocolString(k));
  return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, keep(k, v) ? v : walk(v, fn, num)]));
}

// Numbers in a tool input ({"rrn": 9001011234567}) are masked only when the whole number
// (sign aside) is a known value: matching inside one (a phone number in a timestamp) would
// turn an id into "12⟦…⟧". The label replaces the number as a string ("-⟦…⟧" if negative).
// String(n) is what JSON.parse kept; integers past 2^53 that a double cannot hold exactly are already rounded and not caught.
// The ledger key includes the tool_use id: a number sent as-is in one call must not stay
// exempt in another call once it becomes a known value.
const numKey = (at: string, s: string) => Ledger.key(`${at}\u0000${s}`, 'num');
const splitSign = (s: string): [string, string] => (s.startsWith('-') ? ['-', s.slice(1)] : ['', s]);

// A number is masked only when it is a known value as a whole: looked up, not masked (mask() would
// join two values overlapping in it into a run and remember that). keep: and still protected.
function wholeLabel(vault: Vault, s: string, keep: Keep | undefined): string | null {
  const l = vault.labelOf(s);
  return l === undefined || (keep && !keep(vault.get(l)!)) ? null : l;
}

// media_type is client-controlled and ends up in the log and in the unencrypted stats file:
// only the types the API accepts are named, anything else is "other".
export const MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']);

/**
 * Base64 sources (images, PDFs) that pass uninspected: the same positions walk() treats as
 * opaque, so not thinking blocks and not tool inputs (model-written JSON there is masked).
 */
export function binaries(node: unknown, out: { type: string; data: string }[] = [], top = true): { type: string; data: string }[] {
  // The body itself is never one (walkBody walks its values): start from them.
  if (top && node && typeof node === 'object' && !Array.isArray(node)) {
    for (const v of Object.values(node)) binaries(v, out, false);
    return out;
  }
  if (Array.isArray(node)) for (const n of node) binaries(n, out, false);
  else if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (isOpaque(o)) {
      if (o.type === 'base64') out.push({ type: typeof o.media_type === 'string' && MEDIA_TYPES.has(o.media_type) ? o.media_type : 'other', data: o.data as string });
      return out;
    }
    const toolInput = typeof o.type === 'string' && o.type.endsWith('tool_use');
    for (const [k, v] of Object.entries(o)) if (!(toolInput && k === 'input')) binaries(v, out, false);
  }
  return out;
}

/**
 * The decoded twin to remember beside value (decode.ts decodedTwin), or undefined. Secrets only:
 * a percent-encoded password is what is remembered with its escapes as written (learn.ts, a
 * connection string). A dictionary term or domain's twin would have to follow the settings in
 * every forget path (a term taken out, 마스킹하지 않기), and its other forms are a documented miss. The
 * twin must look like a password on its own (strength.ts strongTwin): a %20 between two words
 * passes as written, and its twin would mask the phrase everywhere. Also proxy.ts learnTwins.
 */
export function twinOf(value: string, kind: Kind): string | undefined {
  if (kind !== 'SECRET') return undefined;
  const twin = decodedTwin(value);
  return twin !== undefined && strongTwin(twin) ? twin : undefined;
}

// Around each change in a decoded string, how far detection looks. Longer than any value a rule
// finds in context (emails, keys, URLs with a password), so a value next to an escape is whole.
const WINDOW_MARGIN = 1024;

export function maskRequest(body: unknown, ctx: MaskContext): MaskResult {
  const { vault, ledger, detector } = ctx;
  // The remembered values still protected (config "skipKinds"); undefined: all of them.
  const keep = detector.keep;
  const slotsBefore = vault.slotCount;
  // addNote turns a string system into blocks and appends to an array; any other shape (null aside,
  // which holds nothing) would be overwritten by the note and a request the API rejects would go through.
  const system = (body as { system?: unknown } | null)?.system;
  if (system != null && typeof system !== 'string' && !Array.isArray(system)) {
    throw new BlockedError(
      'request system field is neither a string nor an array.',
      t('block.systemShape'),
    );
  }
  // The same positions walk() leaves alone: base64 inside a tool input is model-written JSON,
  // masked like any string, so it does not block.
  const bins = binaries(body);
  if (!ctx.allowBinary && bins.length > 0) {
    throw new BlockedError(
      'request contains a base64 image/PDF, and images/PDFs are set not to be sent ("allowBinary": false). Remove it from the conversation (/rewind or /clear) or set "allowBinary": true.',
      t('block.binaryOff', cliCommand('dashboard', '--open')),
    );
  }

  const cleaned = cleanBinaries(bins, ctx);

  const stats: MaskStats = { found: {}, newLeaves: 0, reusedLeaves: 0, postHoc: 0, lateKeys: [], exposed: [], hits: {}, hitSources: Object.create(null) as SourceHits, binary: [], covered: [] };
  // Where each string sits (sources.ts), worked out at the first hit or file left out or blocked
  // (a request with neither builds none). Pass 2 and recordBinaries read the client's body as it came (swapBinaries copies).
  let sources: Map<string, HitSource> | undefined;
  const sourceOf = (s: string): HitSource => (sources ??= stringSources(body)).get(s) ?? 'other';
  const hashes = new Map<string, string>();
  const seen = new Set<string>();

  // Pass 1: learn every value in new strings first, so masking below is consistent
  // across the whole request.
  // A value string match cannot mask (vault.ts canMask): the request is refused. Too long
  // (MAX_VALUE), or no room left in the match regex (MAX_REGEX).
  // The values this request added go, unlike on other refusals: kept (and saved), one text with
  // many values would fill the room in the regex for good, and every later request bringing a new
  // value would be refused. Nothing is in the ledger yet and no label has gone out.
  const refuse = (value: string) => {
    vault.truncate(slotsBefore);
    if (tooLongToMask(value)) {
      return new BlockedError(
        `a value to mask is too long (over ${MAX_VALUE} characters as JSON)`,
        t('block.valueTooLong'),
      );
    }
    return new BlockedError(
      `values to mask are too many (over ${MAX_REGEX} characters together with the remembered ones)`,
      t('block.tooManyValues', cliCommand('dashboard', '--open')),
    );
  };
  // basis: why it is masked (detect.ts Basis), kept with a new value. count: counted as found.
  // from: the kinds a written form stands for (vault.ts Entry.from), when not its own kind.
  const remember: Remember = (value, kind, { basis, count = true, from }) => {
    // A kind the user left out (config "skipKinds") is not remembered: it goes out as written, and
    // remembered it would still refuse a request (too long, no room in the match regex).
    // Nor settled for the request (seen), whoever marked it: another string may show it as a kind
    // still protected (askedSecrets, the phrase and number spellings mark it first).
    if (!detector.protects(from ?? kind, value)) {
      seen.delete(value);
      return;
    }
    // Before it reaches the vault: remembered, it would be left out of the match regex.
    if (!vault.canMask(value)) throw refuse(value);
    const before = vault.size;
    vault.add(value, kind, { basis, from });
    if (count && vault.size > before) stats.found[kind] = (stats.found[kind] ?? 0) + 1;
    // Its decoded twin too (twinOf), not counted: the same value. Not when the allow list exempts
    // it (forgetAllowed would forget it again), and left out with no room in the match regex, as
    // learnTwins does: the written value is masked either way.
    // It stands for what the value does (from): a password that is also a dictionary term keeps the
    // term's protection in its decoded spelling. Known but left unprotected: the kinds are merged.
    // Known and left out of the regexes (no room): merged all the same, so a request holding it is
    // refused (leftOutIn) rather than sent, as for any value still protected.
    const twin = twinOf(value, kind);
    if (twin !== undefined && !detector.allows(twin) && !vault.kept(twin, keep) && (vault.has(twin) || vault.canMask(twin))) {
      // Another spelling of the value: not found by the value's basis (it may be a password's).
      vault.add(twin, kind, { basis: 'variant', from: detector.derivedFrom(kind, from, value) });
    }
  };
  const encoded: Encoded[] = [];
  const fresh: string[] = []; // strings masked anew below (not reused from the ledger)
  const freshNums: string[] = []; // tool input numbers masked anew (digits, no sign)
  const budget: Budget = { left: BINARY_BUDGET };
  const learn = (s: string, whole: boolean) => {
    const hits: string[] = [];
    for (const h of detector.detect(s)) {
      const kinds = hitKinds(h);
      // A value of a kind left unprotected goes out as written: not remembered, not settled for the
      // request (seen), as another string may show it as a kind still protected (a password that is
      // a phone number, there written alone). Its run is decoded (below): a token left unprotected
      // may hold a value of a kind still protected (a JWT's email).
      if (!detector.protects(kinds, h.value)) continue;
      hits.push(h.value);
      if (seen.has(h.value) || (whole && h.value !== s)) continue;
      seen.add(h.value);
      remember(h.value, h.kind, { basis: h.basis, count: !h.form, from: h.kinds ? kinds : undefined });
    }
    if (whole) return;
    // A known value string match cannot mask (left out of every regex, so findAll and learnEncoded
    // do not see it either), found again or not: as written or in a decoded copy.
    const left = (t: string) => {
      const [e] = vault.leftOutIn(t, keep);
      if (e) throw refuse(e.value);
    };
    left(s);
    fresh.push(s);
    // Base64, hex and dumps (binview.ts), except a run a rule took whole (a Basic credential, a JWT,
    // a key block): one whose base64 pieces all lie in such a value (a set, so linear).
    const pieces = new Set<string>();
    for (const v of hits) for (const m of v.matchAll(B64_PIECE)) pieces.add(m[0]);
    const binary = binaryViews(s, budget, (from, to) => {
      const found = s.slice(from, to).match(B64_PIECE);
      return found !== null && found.every((p) => pieces.has(p));
    });
    // With %25XX, the once view too (decode.ts): a remembered value with %XX in it, in text
    // URL-encoded once more, is only there.
    const views = [[decodeViewOrBlock(s), false], [hasTwice(s) ? decodeViewOrBlock(s, false, true) : undefined, false], [hasTerminalCode(s) ? decodeViewOrBlock(s, true) : undefined, false], ...binary.map((v) => [v, true] as const)] as const;
    for (const [view, isBinary] of views) {
      if (!view) continue;
      left(view.text);
      encoded.push({ s, view, windows: changedWindows(view, WINDOW_MARGIN), binary: isBinary });
    }
  };
  walkBody(
    body,
    (s, isKey) => {
      if (!isKey) {
        let k = hashes.get(s);
        if (k === undefined) hashes.set(s, (k = Ledger.key(s)));
        if (ledger.get(k) !== undefined) return s;
      }
      learn(s, false);
      return s;
    },
    (n, at) => {
      const s = String(n);
      if (at === '' || ledger.get(numKey(at, s)) === undefined) {
        learn(splitSign(s)[1], true);
        freshNums.push(splitSign(s)[1]);
      }
      return n;
    },
  );
  // A secret typed into AskUserQuestion's "Other" box (ask.ts), in a result not sent before.
  for (const { text, value } of askedSecrets(body, detector)) {
    if (seen.has(value) || ledger.get(hashes.get(text) ?? Ledger.key(text)) !== undefined) continue;
    seen.add(value);
    remember(value, 'SECRET', { basis: 'keyword' }); // the question is the words around it
  }

  learnEncoded(encoded, ctx, seen, remember);
  // After the finds in decoded copies (a phrase first seen URL-encoded is known by then), before
  // the written forms (which then cover the phrases found in decoded copies here).
  learnKnownPhrases(fresh, encoded, ctx, seen, remember);
  learnKnownNumbers([...fresh, ...freshNums], encoded, ctx, seen, remember);
  learnWrittenForms(encoded, ctx, remember);
  // Runs of overlapping values (vault.mask joins them into one label), learned after every find so
  // the match regex is built once. Not counted as found: values already counted, written together.
  vault.learnRuns(fresh, keep);
  // A run remembered with no room left in the regexes: refused before anything else can refuse
  // (and keep it), as a value is. Pass 2's own runs are checked after it (leftRun).
  const leftRun = () => {
    const run = vault.leftOutSince(slotsBefore);
    if (run !== undefined) throw refuse(run);
  };
  leftRun();

  // Files judged with this request's values known (a key typed in the message and shown in its
  // screenshot is caught on that very turn), and before pass 2 writes anything to the ledger: a
  // refusal here, by "block" or by a file to leave out that cannot be replaced, marks nothing as
  // sent. What was learned stays learned, as with any other refused request (but refuse()).
  const inspected = checkInspections(bins, ctx, cleaned, sourceOf);
  if ([...inspected.values()].some((v) => v.withheld || v.covered)) swapBinaries(body, cleaned, inspected);

  // Scope: labels standing in for values actually present in the client's body. A label
  // the client sent as text (model output it got back unrestored) adds nothing: otherwise
  // a label guessed in one conversation could become restorable through another
  // conversation's ledger entry. walk() skips thinking, so labels there add nothing either.
  const labels = new Set<string>();
  const exposed = new Set<string>();
  // The labels already in s are gathered once: s.includes per label in sent was length × labels,
  // and a long string repeating one value froze the proxy. Labels cannot overlap (no bracket
  // inside one), so "a match of LABEL_RE in s" is the same as "a substring of s".
  //
  // A label that s holds as text and sent holds too. In text the model wrote (written: a reply
  // sent back as the ledger recorded it) it is the same text, left unrestored: no value, never in
  // scope. In what this proxy masked from s, the text itself went as its LITERAL, so the label
  // left in sent stands for a value s holds as well (a note quoting the label of a value beside
  // it): in scope, or the reply's label for that value came back unrestored. Only with that
  // LITERAL in sent, so text that somehow went as it was still adds nothing.
  const scoped = (s: string, sent: string, written = false) => {
    if (sent === s) return sent;
    const found = sent.match(LABEL_RE);
    if (!found) return sent;
    const had = s.includes('\u27e6') ? new Set(s.match(LABEL_RE)) : undefined;
    if (!had) for (const l of found) labels.add(l);
    else {
      const inSent = new Set(found);
      for (const l of inSent) {
        if (had.has(l)) {
          const literal = written ? undefined : vault.labelOf(l);
          if (literal === undefined || !inSent.has(literal)) continue;
        }
        labels.add(l);
      }
    }
    return sent;
  };

  // Pass 2: reuse exactly what was sent before; mask the rest.
  const reused = new Set<string>();
  const reusedNums = new Set<string>();
  const pending: [string, string | null][] = [];
  const sentFresh = new Set<string>();
  const maskNum = (n: number, at: string): unknown => {
    const s = String(n);
    const [sign, abs] = splitSign(s);
    const k = numKey(at, s);
    // No id: every id-less call would share one key, so a number sent as-is in one would stay
    // exempt in the others. Masked fresh each time instead.
    const prev = at === '' ? undefined : ledger.get(k);
    if (prev !== undefined) {
      if (prev === null) {
        reusedNums.add(k);
        const late = wholeLabel(vault, abs, keep);
        if (late) {
          stats.postHoc++;
          stats.lateKeys.push(k);
          if (vault.get(late)?.kind === 'SECRET') exposed.add(late);
        }
        return n;
      }
      return scoped(s, prev);
    }
    const label = wholeLabel(vault, abs, keep);
    if (at !== '') pending.push([k, label && sign + label]);
    if (!label) return n;
    countHits(abs, label, stats, 'out'); // numbers are masked only in tool inputs
    return scoped(s, sign + label);
  };
  // An error in pass 2 after vault.mask remembered a run with no room: that run goes too.
  const guarded = <T>(f: () => T): T => {
    try {
      return f();
    } catch (err) {
      if (vault.leftOutSince(slotsBefore) !== undefined) vault.truncate(slotsBefore);
      throw err;
    }
  };
  const out = guarded(() => walkBody(body, (s, isKey) => {
    if (isKey) return scoped(s, vault.mask(s, keep));
    const k = hashes.get(s)!;
    const prev = ledger.get(k);
    if (prev !== undefined) {
      const sent = prev ?? s;
      stats.reusedLeaves++;
      reused.add(sent);
      const json = JSON.stringify(sent);
      if (vault.leaks(json, keep)) {
        stats.postHoc++;
        stats.lateKeys.push(k);
        // By a hash of what was sent: the client's string when sent unchanged (k), else the masked one.
        for (const l of vault.leakedSecrets(json, prev === null ? k : Ledger.key(sent), keep)) exposed.add(l);
      }
      return scoped(s, sent, ledger.written(k));
    }
    stats.newLeaves++;
    const masked = vault.mask(s, keep);
    if (masked !== s) countHits(s, masked, stats, sourceOf(s));
    pending.push([k, masked === s ? null : masked]);
    sentFresh.add(masked);
    return scoped(s, masked);
  }, maskNum));

  // A run vault.mask remembered with no room left: masked here, but kept it would refuse every
  // later request holding it.
  leftRun();
  checkEgress(out, vault, reused, reusedNums, keep);
  // Only now: a blocked request must not leave its output in the ledger, or a retry
  // would reuse it and skip the egress check.
  for (const [k, v] of pending) ledger.set(k, v);
  stats.exposed = [...exposed];
  recordBinaries(bins, cleaned, inspected, ledger, stats, sourceOf);
  return { body: swapBinaries(addNote(safeToolNames(out)), cleaned, inspected, ledger), labels, stats, fresh: sentFresh };
}

/**
 * Tool names are masked like any string, but the API rejects a name outside [a-zA-Z0-9_-]:
 * labels there go out as -KIND_N- (restore.ts turns them back). Every place that names a tool
 * gets the same form, or a reference would not match its definition: tools[] and tool_choice,
 * *tool_use blocks, tool_reference blocks (ToolSearch results, tool_addition/removal), objects
 * with an input_schema (tool definitions inside messages), exclude_tools lists. Tool inputs are
 * model-written data and thinking blocks are signed: left alone. After the egress check, which
 * this cannot affect (it only reshapes labels).
 */
function safeToolNames(node: unknown, key = '', inTools = false): unknown {
  if (Array.isArray(node)) {
    if (key === 'exclude_tools') return node.map((n) => (typeof n === 'string' ? toolNameLabels(n) : n));
    return node.map((n) => safeToolNames(n, '', key === 'tools'));
  }
  if (!node || typeof node !== 'object') return node;
  const o = node as Record<string, unknown>;
  if (isOpaque(o)) return o;
  const use = typeof o.type === 'string' && o.type.endsWith('tool_use');
  const tool = inTools || key === 'tool_choice' || use || o.type === 'tool_reference' || 'input_schema' in o;
  return Object.fromEntries(
    Object.entries(o).map(([k, v]) => [
      k,
      tool && (k === 'name' || k === 'tool_name') && typeof v === 'string' ? toolNameLabels(v) : use && k === 'input' ? v : safeToolNames(v, k),
    ]),
  );
}

/** The decoded view of s (terminal: the one with color codes taken out too; once: %25XX read as "%XX", decode.ts). */
function decodeViewOrBlock(s: string, terminal = false, once = false): DecodedView | undefined {
  try {
    return decodeView(s, MAX_CHANGES, terminal, once);
  } catch (err) {
    if (!(err instanceof TooManyEscapes)) throw err;
    throw new BlockedError(
      'too many separate escapes to inspect in one string',
      t('block.tooManyEscapes'),
    );
  }
}

/** binary: a base64, hex or dump view (binview.ts), whose written forms are kept as SECRET (learnWrittenForms). */
type Encoded = { s: string; view: DecodedView; windows: [number, number][]; binary?: boolean };
/** A run of base64 characters (B64_SEGMENT in binview.ts, without its edges). */
const B64_PIECE = /[A-Za-z0-9+/_-]{4,}/g;
/** A written form longer than this (a dump of a big key) is remembered line by line. */
const SPLIT_FORM = 4096;

/**
 * Values written encoded (alice%40…, &#64;, a zero-width space inside a term, terminal color codes
 * inside): detected in the decoded view and, for color codes, the terminal view besides it (each
 * an entry of its own here), then (learnWrittenForms) the original written form is remembered as a value of its own, so string
 * masking, the egress check and restoring (byte for byte) work on it unchanged. Only the
 * windows around the changes are scanned. Written forms are added after every find (and the known seed phrases between them), so the
 * vault's match regex is built once here, not once per string.
 */
function learnEncoded(
  encoded: Encoded[],
  { vault, detector }: MaskContext,
  seen: Set<string>,
  remember: Remember,
): void {
  for (const { s, view, windows } of encoded) {
    for (const [a, b] of windows) {
      const text = view.text.slice(a, b);
      // A match touching a cut edge may be the piece of a longer value the window cut off:
      // learned, that piece would be masked everywhere. A value there is 1024 units from any
      // change, so written plainly, and pass 1 found it whole in the original.
      const away = (start: number, end: number) => (a === 0 || start > 0) && (b === view.text.length || end < text.length);
      for (const h of detector.detect(text, away)) {
        // Of a kind left unprotected: not settled for the request, as in pass 1 (maskRequest learn).
        const kinds = hitKinds(h);
        if (!detector.protects(kinds, h.value)) continue;
        const also = h.kinds ? kinds : undefined;
        if (seen.has(h.value)) continue;
        // A rule that reads the escape itself (social.ts SLASH: instagram.com\/name; sig=…%2B…) found
        // the written form whole in pass 1: the decoded one is the same value, not another to count.
        // Still remembered: written plainly later (a key seen first URL-encoded), it must be masked.
        const at = text.indexOf(h.value);
        if (at >= 0) {
          const [from, to] = originalSpan(view, a + at, a + at + h.value.length);
          if (seen.has(s.slice(from, to))) {
            seen.add(h.value);
            remember(h.value, h.kind, { basis: h.basis, count: false, from: also });
            continue;
          }
        }
        seen.add(h.value);
        remember(h.value, h.kind, { basis: h.basis, count: !h.form, from: also });
      }
    }
  }
}

/** A written form as one value, or, past SPLIT_FORM, its lines (a short last piece kept with the one before). */
function linesOf(raw: string): string[] {
  if (raw.length <= SPLIT_FORM) return [raw];
  // The line breaks (real, or escaped in a JSON string) stay outside the values, so masking keeps
  // the lines apart; a short piece is kept with the one before, break and all.
  const parts = raw.split(/(\r?\n|(?:\\r)?\\n)/);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i];
    if (out.length && (line.length < 16 || out[out.length - 1].length < 16)) out[out.length - 1] += parts[i - 1] + line;
    else out.push(line);
  }
  return out.filter((p) => p !== '');
}

/** How each value found in a decoded copy (or already known) is written there, remembered as such. */
function learnWrittenForms(encoded: Encoded[], { vault, detector }: MaskContext, remember: Remember): void {
  const written: [string, Kind, Kind[] | undefined][] = [];
  // The kinds a form stands for: the value's (its own `from` for a form of a form), and DICT when
  // only the user's lists keep it protected (Detector.listed): a form is no term itself, and must
  // stay masked while the value is.
  const standsFor = (m: { kind: Kind; from?: Kind[] }): Kind[] => {
    const kinds = m.from ?? [m.kind];
    return detector.skipped.size && kinds.every((k) => detector.skipped.has(k)) ? [...kinds, 'DICT'] : kinds;
  };
  for (const { s, view, windows, binary } of encoded) {
    for (const [a, b] of windows) {
      // findAll, not find: a value overlapping another in the view needs its written form too, or
      // the rest of it goes out after the first one's label. Values still protected only.
      for (const m of vault.findAll(view.text.slice(a, b), detector.keep)) {
        if (m.kind === 'LITERAL') continue; // decoded label-shaped text is not a label
        const [from, to] = originalSpan(view, a + m.index, a + m.index + m.value.length);
        const raw = s.slice(from, to);
        // Not a form the allow list exempts, written or decoded: it would be forgotten again at
        // every save or start. Not counted as found: it is the same value written another way.
        if (raw === m.value || detector.allows(raw) || detector.allows(m.value)) continue;
        // A base64, hex or dump form is kept as SECRET whatever it decodes to: the kinds with
        // bounds (an address's digits, this computer's names) would not match it inside a run of
        // base64 or hex, and a dump line may hold another value too (restored least, as a secret).
        // What it decodes to is kept beside it (`from`): it is protected while that kind is.
        // A long one (a dump of a big key) line by line, so no single value outgrows MAX_VALUE.
        const kinds = standsFor(m);
        if (binary) for (const part of linesOf(raw)) written.push([part, 'SECRET', kinds]);
        else written.push([raw, m.kind, kinds.length === 1 && kinds[0] === m.kind ? undefined : kinds]);
      }
    }
  }
  // Each form again even when known: a form remembered before `from` was kept learns what it holds.
  for (const [raw, kind, from] of written) remember(raw, kind, { basis: 'variant', count: false, from });
}

/**
 * A remembered seed phrase written again another way (a JSON array, one word a line): its words in
 * the same order are the same secret, but no string match finds them and a short phrase is detected
 * only beside a sign (mnemonic.ts). Remembered as written, like an encoded form: not counted. In a
 * decoded copy too (a URL-encoded array): the decoded words are remembered here and
 * learnWrittenForms, which runs next, remembers how they were written. Not a form the allow list
 * exempts: it would be learned again at every request after being forgotten at every save. A layout
 * exempt as written is exempt alone; the words one space apart exempt (phraseText) exempt every
 * layout, and proxy.ts forgetAllowed forgets them all then.
 */
function learnKnownPhrases(
  fresh: string[],
  encoded: Encoded[],
  { vault, detector }: MaskContext,
  seen: Set<string>,
  remember: Remember,
): void {
  // As written or decoded (proxy.ts forgetAllowed forgets by decodedForms too), or its words one space apart.
  const exempt = (v: string) => decodedForms(v).some((x) => detector.allows(x)) || detector.allows(phraseText(v) ?? v);
  // The phrase check first: exempt (allow regexes) only for the few remembered phrases.
  // Still protected (config "skipKinds"): a phrase left out goes out in any layout.
  const known = knownPhrases(vault.entries().filter((e) => e.kind === 'SECRET' && phraseKey(e.value) !== null && (!detector.keep || detector.keep(e)) && !exempt(e.value)).map((e) => e.value));
  if (known.keys.size === 0) return;
  for (const text of [...fresh, ...encoded.map((e) => e.view.text)]) {
    for (const h of knownPhraseHits(text, known)) {
      if (seen.has(h.value) || vault.kept(h.value, detector.keep) || exempt(h.value)) continue;
      seen.add(h.value);
      // Another layout of a phrase still protected: with the password switch off only its lists
      // or other kinds keep it, which a layout does not show (DICT keeps it as the phrase is).
      remember(h.value, 'SECRET', { basis: 'variant', count: false, from: detector.skipped.has('SECRET') ? ['SECRET', 'DICT'] : undefined });
    }
  }
}

/**
 * A remembered number written again with other separators (110-123-456789 as 110123456789 or
 * 110.123.456789): the same value, but no string match finds it, and a number found only beside a
 * word (an account) is not found again without it. Whole digit groups in a row whose digits are a
 * remembered number's are remembered as written, under its kind, not counted: the whole run, or
 * some of its groups when other numbers are written on beside it with a separator too (2024 <number>,
 * <number>-202412.pdf, a statement row). Not inside a group: a number inside a longer group of digits
 * is another number (once remembered, a spelling is masked anywhere). In decoded copies too (after
 * %20, an encoded separator): learnWrittenForms, which runs next, remembers how it was written. Not
 * a form the allow list exempts (Detector.allows takes any spelling of an allowed number). Each start
 * group adds groups up to the longest remembered number's digits: linear in the text.
 */
function learnKnownNumbers(
  fresh: string[],
  encoded: Encoded[],
  { vault, detector }: MaskContext,
  seen: Set<string>,
  remember: Remember,
): void {
  // A spelling is remembered under the number's kind and every kind it was found as (Entry.from):
  // a password that is an account number stays protected as an account number (config "skipKinds").
  type Of = { kind: Kind; from?: Kind[] };
  const known = new Map<string, Of>();
  // Digit counts of the known numbers: a slice is looked up only at one of them (a long run of
  // short groups would otherwise build and look up every slice up to the longest).
  const lengths = new Set<number>();
  let longest = 0;
  // A remembered IPv4 address as one integer (10.20.30.40 as 169090600: ping, inet_aton, a log or
  // a database column that stores it so), 8 digits or more: the same address. A short one
  // (0.0.1.2 as 258) is too much like any number.
  const ints = new Map<string, Of>();
  for (const e of vault.entries()) {
    // A number left out (config "skipKinds") goes out in any spelling.
    if (detector.keep && !detector.keep(e)) continue;
    if (IP_KINDS.has(e.kind)) {
      const n = ipInteger(e.value);
      if (n !== null && n.length >= 8 && !detector.allows(e.value)) ints.set(n, { kind: e.kind, from: detector.derivedFrom(e.kind, e.from, e.value) });
      continue;
    }
    // Not an address: its digits run together are no other spelling of it (a timestamp could be).
    if (e.kind === 'LITERAL') continue;
    const d = numberDigits(e.value);
    // Zeros only: no one's number, and as a key its groupings would be found in every zero run
    // (a UUID, a PDF xref line). The value itself is still masked as written.
    if (d === null || known.has(d) || !/[1-9]/.test(d)) continue;
    known.set(d, { kind: e.kind, from: detector.derivedFrom(e.kind, e.from, e.value) });
    lengths.add(d.length);
    longest = Math.max(longest, d.length);
  }
  if (known.size === 0 && ints.size === 0) return;
  for (const text of [...fresh, ...encoded.map((e) => e.view.text)]) {
    // The integer in hex (0xa000005, 0x0A000005: inet_aton and ping take it, C and Python print
    // it), as written, when its value is a remembered address's integer.
    if (ints.size > 0 && (text.includes('0x') || text.includes('0X'))) {
      for (const h of text.matchAll(/(?<![0-9A-Za-z_])0[xX][0-9A-Fa-f]{1,8}(?![0-9A-Za-z_])/g)) {
        const ip = ints.get(String(parseInt(h[0], 16)));
        if (ip === undefined || seen.has(h[0]) || vault.kept(h[0], detector.keep) || detector.allows(h[0])) continue;
        seen.add(h[0]);
        remember(h[0], ip.kind, { basis: 'variant', count: false, from: ip.from });
      }
    }
    for (const m of text.matchAll(/(?<!\d)\d+(?:[-. \u00a0+]\d+)*(?![\d]|[-.+]\d)/g)) {
      const run = m[0];
      const groups = [...run.matchAll(/\d+/g)];
      // The integer as one whole group: other numbers may be written beside it (ping -c 3 N,
      // nc N 22, N.0). Also a group of a longer grouped number (110-N, v1.N.2) that equals it
      // exactly by chance: 8-10 digits equal to a remembered address, not seen; left as is.
      if (ints.size > 0) {
        for (const g of groups) {
          const ip = ints.get(g[0]);
          if (ip === undefined || seen.has(g[0]) || vault.kept(g[0], detector.keep) || detector.allows(g[0])) continue;
          seen.add(g[0]);
          remember(g[0], ip.kind, { basis: 'variant', count: false, from: ip.from });
        }
      }
      if (known.size === 0) continue;
      // Digits of the run without separators, and where each group's digits start in them.
      const all = groups.map((g) => g[0]).join('');
      const at: number[] = [];
      for (let k = 0, n = 0; k < groups.length; n += groups[k][0].length, k++) at.push(n);
      at.push(all.length);
      for (let i = 0; i < groups.length; i++) {
        for (let j = i; j < groups.length && at[j + 1] - at[i] <= longest; j++) {
          const len = at[j + 1] - at[i];
          const of = len >= 9 && lengths.has(len) ? known.get(all.slice(at[i], at[j + 1])) : undefined;
          if (of === undefined) continue;
          const value = run.slice(groups[i].index, groups[j].index + groups[j][0].length);
          // numberDigits: not an address (four parts of up to 255) cut out of a longer run.
          // Known but left unprotected (config "skipKinds"): again, so the number's kinds join its own.
          if (numberDigits(value) === null || seen.has(value) || vault.kept(value, detector.keep) || detector.allows(value)) continue;
          seen.add(value);
          remember(value, of.kind, { basis: 'variant', count: false, from: of.from });
        }
      }
    }
  }
}

/**
 * Egress: no known value may appear in any position masking applies to (the same walk:
 * not opaque blocks, ids, protocol fields), except reused (already-sent) strings.
 */
function checkEgress(out: unknown, vault: Vault, reused: Set<string>, reusedNums: Set<string>, keep: Keep | undefined): void {
  const checked: string[] = [];
  const numKinds: Kind[] = [];
  walkBody(
    out,
    (s, isKey) => {
      if (isKey || !reused.has(s)) checked.push(s);
      return s;
    },
    (n, at) => {
      const s = String(n);
      const l = at !== '' && reusedNums.has(numKey(at, s)) ? null : wholeLabel(vault, splitSign(s)[1], keep);
      const kind = l ? vault.get(l)?.kind : undefined;
      if (kind && kind !== 'LITERAL') numKinds.push(kind);
      return n;
    },
  );
  if (numKinds.length > 0 || vault.leaks(JSON.stringify(checked), keep)) {
    throw new BlockedError(
      'egress check found an unmasked known value (proxy bug). Request blocked.',
      t('block.egress'),
      egressDiag(out, vault, checked, numKinds, keep),
    );
  }
}

const DIAG_SITES = 3;

// Block and content types the API defines, and JSON Schema's types: only these are named in a
// diagnosis path. Any other "type" (inside a schema default, a citation, a future block) may be
// user text, so it shows as "(?)".
const DIAG_TYPES = new Set([
  'text', 'image', 'document', 'search_result', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking',
  'server_tool_use', 'mcp_tool_use', 'mcp_tool_result', 'web_search_tool_result', 'web_fetch_tool_result',
  'code_execution_tool_result', 'bash_code_execution_tool_result', 'text_editor_code_execution_tool_result',
  'tool_reference', 'tool_search_tool_result', 'compaction', 'tool_addition', 'tool_removal', 'container_upload', 'base64', 'url', 'file', 'content', 'ephemeral', 'enabled', 'disabled',
  'char_location', 'page_location', 'content_block_location', 'web_search_result_location', 'search_result_location',
  'auto', 'any', 'tool', 'none', 'custom', 'object', 'string', 'number', 'integer', 'boolean', 'array', 'null',
]);

/** A length as a range: the exact length of a string that is one value would be the value's length. */
const lenRange = (n: number): string =>
  n < 16 ? '<16' : n < 64 ? '16-63' : n < 256 ? '64-255' : n < 1024 ? '256-1023' : n < 4096 ? '1k-4k' : '4k+';

/**
 * What the egress check found, for reproducing the bug from a log line without a dump: per
 * string, the kinds found, where it sits in the request, its length range, about where in it the
 * value starts, and what is right before and after the value (a label, a letter or digit, the
 * string's edge, or something else such as a space or an escaped line break: overlaps and word
 * boundaries are the usual causes). No value, no part of one: the path names only protocol keys
 * and known block types outside tool inputs, anything else is "*" or "(?)". One scan of the same
 * text leaks() read (a regex per string would stall the proxy on a long conversation). A failure
 * here must not hide the block, so it gives way to a short note.
 */
export function egressDiag(out: unknown, vault: Vault, checked: string[], numKinds: Kind[], keep?: Keep): string {
  try {
    const strings = [...new Set(checked)];
    // The array leaks() saw, with each string's span in it (labels as NUL, as leaks() reads them).
    const forms = strings.map((s) => JSON.stringify(s).replace(new RegExp(LABEL_RE.source, 'g'), '\u0000'));
    const starts: number[] = [];
    let at = 1;
    for (const f of forms) {
      starts.push(at);
      at += f.length + 1;
    }
    const { text, spots } = vault.leakSpots(`[${forms.join(',')}]`, keep);
    const found = new Map<number, typeof spots>(); // string index → its spots, in order
    let i = 0;
    for (const spot of spots) {
      while (i + 1 < starts.length && starts[i + 1] <= spot.index) i++;
      found.set(i, [...(found.get(i) ?? []), spot]);
    }
    const parts: string[] = [];
    for (const [n, hits] of found) {
      if (parts.length >= DIAG_SITES) break;
      const first = hits[0];
      const open = starts[n]; // the string's opening quote
      const close = open + forms[n].length - 1;
      const inner = close - open - 1;
      const pos = inner > 0 ? Math.round(((first.index - open - 1) / inner) * 100) : 0;
      const before = side(text, first.index, open, close, true);
      const after = side(text, first.index + first.length, open, close, false);
      parts.push(
        `${sitePath(out, strings[n]) ?? '?'} kinds=${countKinds(hits.map((h) => h.kind))} len=${lenRange(strings[n].length)} at=${pos}% before=${before} after=${after}`,
      );
    }
    const head = [`strings=${found.size}`];
    if (numKinds.length > 0) head.push(`numbers=${countKinds(numKinds)}`);
    if (found.size === 0 && numKinds.length === 0) head.push('unlocated');
    return [head.join(' '), ...parts].join('; ');
  } catch {
    return 'diag failed';
  }
}

/**
 * What is next to a value in the JSON-escaped text: before (the character ending at i) or after
 * (the one starting at i). An escape (\n, \", \u0000 for a raw NUL) is "other", not the letter it
 * is written with; the string's own quotes are "edge"; a label (NUL) is "label".
 */
function side(text: string, i: number, open: number, close: number, before: boolean): string {
  if (before ? i - 1 <= open : i >= close) return 'edge';
  if (before) {
    const head = text.slice(Math.max(open + 1, i - 6), i);
    const escaped = (end: string) => {
      const k = text.slice(open + 1, i - end.length).match(/\\*$/)![0].length; // backslashes before the escape's body
      return k % 2 === 1;
    };
    if (/\\u[0-9a-fA-F]{4}$/.test(head) && escaped(head.match(/u[0-9a-fA-F]{4}$/)![0])) return 'other';
    if (escaped(text[i - 1])) return 'other';
  }
  const c = text[before ? i - 1 : i];
  return c === '\u0000' ? 'label' : c === '\\' ? 'other' : /[A-Za-z0-9]/.test(c) ? 'word' : 'other';
}

const countKinds = (kinds: Kind[]): string => {
  const n = new Map<Kind, number>();
  for (const k of kinds) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n].sort(([a], [b]) => a.localeCompare(b)).map(([k, c]) => (c > 1 ? `${k}x${c}` : k)).join(',');
};

/**
 * The first place target sits in the body, as messages[].content[](tool_result).text, or
 * ".{key}" when it is a key. Skips what the egress check skips (thinking blocks, base64 data).
 * Only protocol keys outside tool inputs are named, and a type only when DIAG_TYPES has it
 * ("(?)" otherwise); everything else is "*".
 */
function sitePath(node: unknown, target: string, path = '', inInput = false): string | undefined {
  if (typeof node === 'string') return node === target ? path || '(body)' : undefined;
  if (Array.isArray(node)) {
    for (const n of node) {
      const p = sitePath(n, target, `${path}[]`, inInput);
      if (p) return p;
    }
    return undefined;
  }
  if (!node || typeof node !== 'object') return undefined;
  const o = node as Record<string, unknown>;
  if (!inInput && isOpaque(o)) return undefined;
  const type = inInput || typeof o.type !== 'string' ? '' : DIAG_TYPES.has(o.type) ? `(${o.type})` : '(?)';
  const toolUse = !inInput && typeof o.type === 'string' && o.type.endsWith('tool_use');
  const base = `${path}${type}${path ? '.' : ''}`;
  for (const [k, v] of Object.entries(o)) {
    if (k === target) return `${base}{key}`;
    const p = sitePath(v, target, `${base}${!inInput && PROTOCOL_KEYS.has(k) ? k : '*'}`, inInput || (toolUse && k === 'input'));
    if (p) return p;
  }
  return undefined;
}

type Cleaned = Map<string, CleanedData & { key: string }>; // by the client's base64

// The reason in the log's English; the user's text has its own (hooks/text-ko.mjs block.unclean).
const UNCLEAN_TEXT: Record<UncleanReason, string> = {
  'unknown-format': 'a format it cannot clean',
  malformed: 'a file structure it cannot parse',
  encrypted: 'an encrypted PDF',
  packed: 'PDF metadata inside a compressed object stream',
  unsupported: 'PDF metadata in an encoding it cannot overwrite',
};

/**
 * Metadata cleanup of the files that pass uninspected (src/binmeta.ts), before anything is
 * learned: a file left unclean blocks here when the user chose so, leaving no ledger entry.
 */
function cleanBinaries(bins: { data: string }[], ctx: MaskContext): Cleaned {
  const cleaned: Cleaned = new Map();
  if (!ctx.allowBinary || bins.length === 0) return cleaned;
  const cache = ctx.cleanCache ?? new CleanCache();
  for (const b of bins) {
    if (cleaned.has(b.data)) continue;
    const key = Ledger.key(b.data, 'bin');
    cleaned.set(b.data, { ...cache.get(key, b.data), key });
  }
  const unclean = [...cleaned.values()].find((c) => c.unclean);
  if (unclean?.unclean && ctx.binaryCleanFail === 'block') {
    throw new BlockedError(
      `request contains an image/PDF whose metadata could not be cleaned (${UNCLEAN_TEXT[unclean.unclean]}), and "binaryCleanFail" is "block".`,
      t('block.unclean', unclean.unclean),
    );
  }
  return cleaned;
}

type Inspected = Map<string, InspectVerdict>; // by the client's base64

// Failures read again on the next request with a verdict likely then: inspect.ts TRANSIENT plus
// "pending", less "unavailable" and "models-missing" (they last until the user sets up, and would
// log the file on every turn). A file sent with one ("inspectFail": "send") is not marked as sent
// (recordBinaries, kept out of the stats meanwhile), so the verdict a later request gets is still
// logged and counted once. That request is blocked if values were found: every file is judged on
// every request, sent before or not.
const RECHECKED: ReadonlySet<InspectFailure> = new Set(['pending', 'timeout', 'crashed', 'internal']);

/**
 * Of two failures, the one a resend is least likely to clear: a lasting one, then one read again,
 * then a reading still going on. The block message names it, and must not promise that a resend
 * will pass while another file (or the other reading of the same bytes) keeps the request blocked.
 */
function lasting(a: InspectFailure | undefined, b: InspectFailure): InspectFailure {
  const rank = (f: InspectFailure) => (f === 'pending' ? 0 : RECHECKED.has(f) ? 1 : 2);
  return a === undefined || rank(b) > rank(a) ? b : a;
}

// The reason in the log's English and in withheldNote (what goes upstream); the user's text has its
// own (hooks/text-ko.mjs block.inspectFailed).
const FAILED_TEXT: Record<InspectFailure, string> = {
  unavailable: 'the inspector is not set up',
  pending: 'it is still being read',
  timeout: 'it took too long',
  'too-slow': 'it took too long twice',
  crashed: 'the inspector stopped',
  'bad-request': 'a malformed file',
  'unsupported-type': 'a file type it cannot read',
  unreadable: 'a file it cannot open',
  'too-large': 'an image, or a PDF page or text, too large to read',
  animated: 'an animated image',
  encrypted: 'an encrypted PDF',
  'too-many-pages': 'a PDF with too many pages',
  attachment: 'a PDF with an attached file it cannot read',
  // No command here: withheldNote puts it in what goes upstream, the same for the same verdict (the
  // prompt cache). The user's text gets the command where the refusal is made.
  'models-missing': 'an OCR model is missing; set up the inspector again',
  internal: 'an inspector error',
};

/** The kind of file a refusal of checkInspections is for: the block text names the row to change. */
export type RefusedWhat = 'image' | 'pdf' | 'both';
/** In the block reason, after the kinds or the failure (src/dashboard/app.js whatIn reads it back). */
const WHAT_EN: Record<RefusedWhat, string> = { image: 'an image', pdf: 'a PDF', both: 'an image and a PDF' };

/**
 * The verdict on each file's text (config "inspectBinary"), after this request's values are learned
 * and before the ledger is written: a block leaves no ledger entry, so the file is judged again on
 * the next request while it stays in the conversation. Only kinds go into the reasons, never values.
 */
function checkInspections(bins: { type: string; data: string }[], ctx: MaskContext, cleaned: Cleaned, sourceOf: (data: string) => HitSource): Inspected {
  const out: Inspected = new Map();
  const ins = ctx.inspect;
  if (!ins || !ctx.allowBinary) return out;
  const done = new Set<string>();
  const types = new Map<string, string>(); // the type each file came as first, for the files refused
  const readings = new Map<string, { type: string; r: Inspection }[]>(); // each file's readings, for covering
  for (const b of bins) {
    const k = inspectKey(b.type, b.data);
    if (done.has(k)) continue;
    done.add(k);
    const r: Inspection = ins.results.get(k) ?? { error: ins.missing ?? 'unavailable' };
    readings.set(b.data, [...(readings.get(b.data) ?? []), { type: b.type, r }]);
    // The same bytes under two types keep both outcomes: what either reading found, and a failure
    // of either. One reading failing must not hide what the other found.
    const v = out.get(b.data) ?? { found: {} };
    if ('text' in r) {
      const hits = inspectionHits(r.text, ctx.detector, ctx.vault, r.qr);
      const counts: Record<string, number> = {};
      for (const h of hits) counts[h.kind] = (counts[h.kind] ?? 0) + 1;
      for (const [kind, n] of Object.entries(counts)) v.found[kind] = Math.max(v.found[kind] ?? 0, n);
      // Both readings' values, once each (as inspectionHits: without white space), with every kind
      // either found it as.
      const key = (h: FileHit) => h.value.replace(/\s+/g, '');
      const known = new Map((v.hits ?? []).map((h) => [key(h), h]));
      const more: FileHit[] = [];
      for (const h of hits) {
        const was = known.get(key(h));
        if (!was) more.push(h);
        else {
          const kinds = [h.kind, ...(h.also ?? [])].filter((k) => k !== was.kind && !was.also?.includes(k));
          if (kinds.length) Object.assign(was, { also: [...(was.also ?? []), ...kinds] });
        }
      }
      if (more.length) v.hits = [...(v.hits ?? []), ...more].slice(0, MAX_HITS);
    }
    else v.failed = lasting(v.failed, r.error);
    out.set(b.data, v);
    if (!types.has(b.data)) types.set(b.data, b.type);
  }
  // Each file by what it came as: a PDF as PDFs go (inspectPdf), anything else as images go
  // (inspectBinary), as every file did before PDFs had their own mode (a type the API does not
  // take, binaries' "other", cannot be covered and is left out under redact). The same bytes under
  // two types are refused if either type is, and are never covered (coverOf: placed only when
  // read once, as an image).
  const imageMode = ins.mode ?? 'block';
  const pdf = ins.pdf ?? (imageMode === 'block' ? 'block' : 'strip');
  const modes = new Map<string, 'strip' | 'block' | 'redact'>();
  for (const [data, rs] of readings) {
    const each = rs.map((x) => (x.type === 'application/pdf' ? pdf : imageMode));
    modes.set(data, each.includes('block') ? 'block' : each.includes('redact') ? 'redact' : 'strip');
  }
  for (const [data, v] of out) {
    const mode = modes.get(data);
    if (mode === 'redact') {
      if (!Object.keys(v.found).length) continue;
      // Where its values sit now: to cover them, and to tell whether a value now found showed in a
      // picture covered before (goneBefore).
      const rs = readings.get(data)!;
      PLACED.set(v, placedNow(rs, ctx));
      const r = rs.length === 1 ? rs[0].r : undefined;
      if (r && 'text' in r && r.spans) PIECES.set(v, r.spans.map(padded));
      const c = coverOf(data, rs, PLACED.get(v), ins);
      const was = cleaned.get(data);
      // Gone before with a value now found showing (sent as it was, or covered before that value
      // was known): left out as under "strip", so the model and the dashboard are told it went.
      if ('data' in c && was && goneBefore(ctx.ledger, was.key, v)) v.uncovered = 'gone';
      else if ('data' in c) v.covered = c;
      else v.uncovered = c.why;
    }
    else if (mode === 'strip' && ctx.ledger) {
      // Switched from "redact" while running (proxy.ts modeOf): a picture covered before is told as
      // gone only for a value outside the boxes covered then, as under "redact" (goneBefore).
      const was = cleaned.get(data);
      if (Object.keys(v.found).length && was && ctx.ledger.wasSent(coverMark(was.key))) PLACED.set(v, placedNow(readings.get(data) ?? [], ctx));
    }
  }
  // Nothing is refused for these: swapBinaries puts a note where each such file was, or the covered picture.
  for (const [data, v] of out) {
    if (modes.get(data) === 'block') continue;
    if ((Object.keys(v.found).length && !v.covered) || (v.failed && ins.fail === 'block')) v.withheld = true;
  }
  const refusing = [...out].filter(([data]) => modes.get(data) === 'block');
  if (!refusing.length) return out;
  /**
   * The files that caused the refusal, counted in the stats as refused (by ledger hash, as recordBinaries).
   * Not one that would have been left out (its own mode is strip or redact): judged again on the next request.
   */
  const refused = (err: BlockedError, pick: (v: InspectVerdict) => FileOutcome | undefined): BlockedError => {
    err.files = refusing.flatMap(([data, v]): BlockedFile[] => {
      const c = cleaned.get(data);
      const f = c === undefined ? undefined : pick(v);
      // The cleaned bytes, as a file that went is kept: the dashboard never shows more than would have gone.
      return f && c ? [{ ...f, key: c.key, type: types.get(data)!, data: c.data, counts: { ...v.found }, ...(v.hits && { hits: v.hits }), src: sourceOf(data) }] : [];
    });
    return err;
  };
  // Which kind of file the refusal is for (the types refused as they came), so the text names the
  // 설정 tab row to change: images and PDFs each have their own.
  const whatOf = (files: [string, InspectVerdict][]): RefusedWhat => {
    const as = new Set(files.flatMap(([data]) => (readings.get(data) ?? [])
      .filter((x) => (x.type === 'application/pdf' ? pdf : imageMode) === 'block')
      .map((x) => (x.type === 'application/pdf' ? 'pdf' : 'image'))));
    return as.size === 2 ? 'both' : as.has('pdf') ? 'pdf' : 'image';
  };
  const dashboard = () => cliCommand('dashboard', '--open');
  const kinds = new Set<string>();
  for (const [, v] of refusing) for (const k of Object.keys(v.found)) kinds.add(k);
  if (kinds.size) {
    const codes = [...kinds].sort();
    const what = whatOf(refusing.filter(([, v]) => Object.keys(v.found).length));
    throw refused(new BlockedError(
      `request contains an image/PDF whose text holds values to mask (${codes.join(', ')}) in ${WHAT_EN[what]}.`,
      t('block.fileValues', codes, what, dashboard()),
    ), (v) => (Object.keys(v.found).length ? { key: '', outcome: 'blocked', found: Object.keys(v.found) } : undefined));
  }
  if (ins.fail === 'block') {
    const failed = refusing.reduce<InspectFailure | undefined>((a, [, v]) => (v.failed ? lasting(a, v.failed) : a), undefined);
    if (failed) {
      // A file still being read (or read again next time) may pass on the next attempt; the others stay
      // failed: the text says which (pending, read again, or blocked while it stays).
      const next = failed === 'pending' ? 'pending' : RECHECKED.has(failed) ? 'again' : 'stays';
      // Not one read again next time (RECHECKED): it is judged on a later request, and counted then.
      const what = whatOf(refusing.filter(([, v]) => v.failed));
      throw refused(new BlockedError(
        `request contains an image/PDF that could not be inspected (${FAILED_TEXT[failed]}) in ${WHAT_EN[what]}, and "inspectFail" is "block".`,
        // The commands as they are now (src/cli-hint.ts): read only when refusing, not for every withheld file.
        t('block.inspectFailed', failed, next, cliCommand('inspector-setup'), what, dashboard()),
      ), (v) => (v.failed && !RECHECKED.has(v.failed) ? { key: '', outcome: 'blocked', failed: v.failed } : undefined));
    }
  }
  return out;
}

/**
 * The covered picture of a file whose text showed values ("redact"), or why there is none. Only an
 * image read once (one media type), whose every value the boxes placed now cover (placeValues, with
 * this request's detector and vault: values learned from its own text included), painted before
 * masking for these same boxes. Throws DetectTimeout as placeValues does: the request is refused,
 * as for any detection cut short.
 */
function coverOf(data: string, rs: { type: string; r: Inspection }[], rects: readonly Rect[] | undefined, ins: InspectContext): { data: string; boxes: number } | { why: Uncovered } {
  // None to paint while values were found: they are in a QR code or elsewhere unplaced (never sent as is).
  if (!rects?.length) return { why: 'unplaced' };
  const done = ins.covered?.get(redactKey(rs[0].type, data, rects));
  if (!done) return { why: 'pending' };
  if ('error' in done) return { why: done.error === 'over-limit' || done.error === 'too-large' ? 'too-large' : 'failed' };
  if (done.data.length > MAX_COVERED) return { why: 'too-large' };
  return { data: done.data, boxes: rects.length };
}

/** The boxes a file's values sit in (placeValues): one image read once only; none if not placed. */
function placedNow(rs: { type: string; r: Inspection }[], ctx: MaskContext): readonly Rect[] | undefined {
  if (rs.length !== 1 || !rs[0].type.startsWith('image/')) return undefined;
  const { r } = rs[0];
  return 'text' in r ? placeValues(r, ctx.detector, ctx.vault) : undefined;
}

/** The outgoing body with each cleaned file's base64 in place of the client's, at the positions binaries() reads. */
// Files left out under "strip" also go: the block holding each is replaced by withheldNote. A file
// covered ("redact") goes as its covered PNG, followed by coveredNote.
function swapBinaries(node: unknown, cleaned: Cleaned, inspected: Inspected, ledger?: Ledger): unknown {
  const withheld = [...inspected.values()].some((v) => v.withheld || v.covered);
  if (!withheld && ![...cleaned].some(([data, c]) => c.data !== data)) return node;
  // assistant: inside an assistant message (a PDF a server tool fetched, web_fetch_tool_result),
  // where the API expects a document, not text: left unreplaced, so the check below refuses it.
  // listed: an element of a content array, where a covered image and its note can stand as two blocks.
  const swap = (n: unknown, assistant = false, listed = false): unknown => {
    if (Array.isArray(n)) return n.flatMap((x) => {
      const r = swap(x, assistant, true);
      return r instanceof Covered ? r.blocks : [r];
    });
    if (!n || typeof n !== 'object') return n;
    const o = n as Record<string, unknown>;
    if (o.role === 'assistant') assistant = true;
    const src = o.source as Record<string, unknown> | undefined;
    if (withheld && !assistant && src && typeof src === 'object' && !Array.isArray(src) && isOpaque(src) && src.type === 'base64') {
      const v = inspected.get(src.data as string);
      if (v?.withheld) {
        const c = cleaned.get(src.data as string);
        const gone = !!c && !!ledger && goneBefore(ledger, c.key, v);
        return withheldNote(o, v, src.media_type, gone || (!!c && !!ledger?.wasSent(coverMark(c.key)) && 'covered'));
      }
      if (v?.covered && listed && o.type === 'image') {
        const { cache_control, ...block } = o;
        const note = coveredNote(v);
        return new Covered([
          { ...block, source: { ...src, media_type: 'image/png', data: v.covered.data } },
          // A cache breakpoint on the image moves to the note after it: the same prefix, and one more block.
          { ...note, ...(cache_control !== undefined && { cache_control }) },
        ]);
      }
    }
    if (isOpaque(o)) {
      // A withheld file anywhere but a user-side block's source: no block to replace, so nothing goes
      // out. A covered one too: nowhere to put its note (and the client's bytes must not go).
      const v = o.type === 'base64' ? inspected.get(o.data as string) : undefined;
      if (v?.withheld || v?.covered) {
        throw new BlockedError(
          'request contains an image/PDF to leave out, in a place it cannot be replaced.',
          t('block.withheldPlace'),
        );
      }
      const c = o.type === 'base64' ? cleaned.get(o.data as string) : undefined;
      return c && c.data !== o.data ? { ...o, data: c.data } : o;
    }
    const toolInput = typeof o.type === 'string' && o.type.endsWith('tool_use');
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toolInput && k === 'input' ? v : swap(v, assistant)]));
  };
  // From the body's values, as binaries() reads them.
  if (!node || typeof node !== 'object' || Array.isArray(node)) return swap(node);
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, swap(v)]));
}

/** A covered image and the note after it, in place of the client's one block (swapBinaries). */
class Covered {
  readonly blocks: Record<string, unknown>[];
  constructor(blocks: Record<string, unknown>[]) {
    this.blocks = blocks;
  }
}

/** How the notes TrustButMask puts in a user message begin (src/prompts.ts leaves them out). */
export const NOTE_START = '[A local privacy proxy (TrustButMask) ';

/**
 * The text block sent after a covered image: tells the model that black boxes hide values, so it
 * neither reads them as part of the picture nor guesses what they hide. Only kinds, never values;
 * the same verdict gives the same text (the prompt cache).
 */
function coveredNote(v: InspectVerdict): Record<string, unknown> {
  const kinds = Object.keys(v.found).sort();
  return {
    type: 'text',
    text:
      `${NOTE_START}covered parts of the image above with black boxes: text in them showed values that must not be sent (${kinds.join(', ')}). ` +
      'The rest of the image is as the user sees it. Do not guess what the boxes hide; if it is needed, ask the user to share it as text.]',
  };
}

/**
 * The text block sent where a withheld file was: tells the model what happened, so it says so
 * instead of answering as if it had seen the file. Only kinds and the failure, never values; the
 * same verdict gives the same text, so the prompt cache holds turn after turn (a kind first known
 * later, or a reading that finishes, changes it once). A cache breakpoint on the file's block
 * stays on the note. sentBefore: an earlier request sent it (recordBinaries reads the same ledger),
 * so the model is not told to say it never went.
 */
// sentBefore "covered": an earlier message sent it covered, every value now found hidden then.
function withheldNote(block: Record<string, unknown>, v: InspectVerdict, mediaType: unknown, sentBefore: boolean | 'covered' = false): Record<string, unknown> {
  const what = mediaType === 'application/pdf' ? 'a PDF' : 'an image';
  const kinds = Object.keys(v.found).sort();
  const why = kinds.length
    ? `text in it shows values that must not be sent (${kinds.join(', ')})`
    : `its text could not be checked (${FAILED_TEXT[v.failed!]})`;
  const later = !kinds.length && v.failed && RECHECKED.has(v.failed) ? ' It is checked again with the next message and sent then if nothing is found.' : '';
  const tell = !sentBefore
    ? 'Tell the user it was not sent to you'
    : sentBefore === 'covered'
      ? `An earlier message sent it to you with ${kinds.length ? 'those values' : 'the values it showed'} covered by black boxes. Tell the user it is left out this time`
      : kinds.length
      ? 'An earlier message sent it to you before those values were known; it is left out from now on. Tell the user it already went out once and is not sent again'
      : 'An earlier message sent it to you. Tell the user it went out once before and is left out this time';
  const text =
    `${NOTE_START}left out ${what} here from this message: ${why}. The user still sees it on their side.${later} ` +
    `${tell}, and if it is needed, ask them to share it again without those values or as text.]`;
  return { type: 'text', text, ...(block.cache_control !== undefined && { cache_control: block.cache_control }) };
}

/** A file's note in the ledger of a box a covered picture of it hid (none: that one went). */
const coverMark = (key: string, box?: Rect): string => Ledger.key(`cover\n${key}\n${box ? box.join(',') : ''}`, 'bin');
/** A file's note in the ledger of a box once covered that a later covered picture left bare: it went. */
const bareMark = (key: string, box: Rect): string => Ledger.key(`bare\n${key}\n${box.join(',')}`, 'bin');
/** A file's note in the ledger that it was told as gone before (goneBefore): kept so on a turn it cannot be read. */
const goneMark = (key: string): string => Ledger.key(`gone\n${key}`, 'bin');

/**
 * Whether an earlier request sent the file left out now: as it was, or covered while a value now
 * found showed in it (learned since). Told by boxes, not values: a value learned since that sat in
 * a box covered then (beside another value) did not go. A file only ever sent covered, every box
 * its values sit in now covered then, did not go: left out for a failure or for boxes not ready, it
 * is not told as gone (nor listed as exposed). Values that cannot be placed now are taken as gone.
 */
function goneBefore(ledger: Ledger, key: string, v: InspectVerdict): boolean {
  if (ledger.wasSent(key)) return true;
  // Not read this time (nothing found now): as told the last time it was judged gone, else not gone.
  if (!ledger.wasSent(coverMark(key)) || !Object.keys(v.found).length) return ledger.wasSent(goneMark(key));
  const boxes = PLACED.get(v);
  return !boxes?.length || boxes.some((b) => !ledger.wasSent(coverMark(key, b)) || ledger.wasSent(bareMark(key, b)));
}

const base64Bytes = (s: string) => Math.floor((s.length * 3) / 4) - s.match(/=*$/)![0].length;

/**
 * Images/PDFs that pass uninspected (allowBinary): count each once, not on every resend.
 * The ledger remembers what was sent; the prefix keeps these keys apart from text strings.
 */
function recordBinaries(bins: { type: string; data: string }[], cleaned: Cleaned, inspected: Inspected, ledger: Ledger, stats: MaskStats, sourceOf: (data: string) => HitSource): void {
  const seen = new Set<string>();
  for (const b of bins) {
    const c = cleaned.get(b.data);
    if (!c || seen.has(c.key)) continue;
    const v = inspected.get(b.data);
    // Covered ("redact"): what went is the covered PNG, counted once by its own key. The client's
    // file is not marked as sent; the boxes covered are noted, so one left out later is told as gone
    // before only for a value outside them (goneBefore).
    if (v?.covered) {
      seen.add(c.key);
      // Counted once per file (by its mark), not once per covered picture: new boxes make a new one.
      const mark = coverMark(c.key);
      const counted = ledger.wasCounted(mark);
      ledger.markSent(mark);
      const boxes = PLACED.get(v) ?? [];
      for (const box of boxes) ledger.markSent(coverMark(c.key, box), false);
      // A box covered before and bare in this picture (its value forgotten or no longer masked): the
      // value in it went now, so it is not told as covered once that value is masked again.
      const now = new Set(boxes.map((b) => b.join(',')));
      for (const box of PIECES.get(v) ?? []) if (!now.has(box.join(',')) && ledger.wasSent(coverMark(c.key, box))) ledger.markSent(bareMark(c.key, box), false);
      const key = Ledger.key(v.covered.data, 'bin');
      stats.covered.push({ type: b.type, key: c.key, data: c.data, cover: v.covered.data, coverKey: key, boxes: v.covered.boxes, found: { ...v.found }, hits: v.hits ?? [], src: sourceOf(b.data) });
      if (counted) continue;
      stats.binary.push({ type: 'image/png', bytes: base64Bytes(v.covered.data), data: v.covered.data, key, removed: c.removed, inspected: v });
      continue;
    }
    // Left out ("strip"): listed on every request that leaves it out, sent before or not (a key
    // learned since can turn a file that went out into one left out), and never marked as sent,
    // so a file that later passes is counted and kept once it really goes.
    if (v?.withheld) {
      seen.add(c.key);
      const sentBefore = goneBefore(ledger, c.key, v);
      // Told as gone: not told as covered on a later turn it cannot be read.
      if (sentBefore) ledger.markSent(goneMark(c.key), false);
      // Left out only for a failure read again next time: not counted until judged, as one sent so.
      // One whose covered picture was not ready ("redact") was left out with values all the same: counted.
      const recheck = !Object.keys(v.found).length && !!v.failed && RECHECKED.has(v.failed);
      stats.binary.push({ type: b.type, bytes: base64Bytes(c.data), data: c.data, key: c.key, removed: c.removed, unclean: c.unclean, inspected: v, ...(sentBefore && { sentBefore: true as const }), ...(recheck && { recheck: true as const }), src: sourceOf(b.data) });
      continue;
    }
    if (ledger.wasCounted(c.key)) continue;
    seen.add(c.key);
    const recheck = !!(v?.failed && RECHECKED.has(v.failed));
    // Read again next time ("send" with a failure): it went all the same (withheldNote), counted once judged.
    ledger.markSent(c.key, !recheck);
    stats.binary.push({ type: b.type, bytes: base64Bytes(c.data), data: c.data, key: c.key, removed: c.removed, unclean: c.unclean, ...(v && { inspected: v }), ...(recheck && { recheck: true as const }) });
  }
}

// Only new strings are counted: Claude Code resends the whole conversation every turn,
// and reused strings would count the same value once per turn. Labels the client sent as
// text never survive into masked (they become LITERALs), so nothing needs subtracting.
function countHits(s: string, masked: string, stats: MaskStats, src: HitSource): void {
  const local = new Map<string, number>();
  for (const l of masked.match(LABEL_RE) ?? []) local.set(l, (local.get(l) ?? 0) + 1);
  // LITERAL: label-shaped text the client sent, escaped so it is not mistaken for a label. Not sensitive.
  for (const l of local.keys()) if (l.startsWith('\u27e6LITERAL_')) local.delete(l);
  for (const [l, n] of local) stats.hits[l] = (stats.hits[l] ?? 0) + n;
  addSourceHits(stats.hitSources, local, src);
}

// Without this the model treats labels as redactions and refuses to "reveal" them.
// Constant text (cache-stable) and no digits, so it never matches LABEL_RE.
export const SYSTEM_NOTE =
  'Note: a local privacy proxy (TrustButMask) replaces sensitive values (emails, phone numbers, ID/card/account numbers, ' +
  'secrets, IPs, domains, internal names) with placeholders like ⟦EMAIL_N⟧ before they reach you. Placeholders in ' +
  'your replies and in local file edits are turned back into the real values; in other tools some stay placeholders by ' +
  'policy (secrets are never restored into Bash or file-reading tools; network commands get only masked hosts, and only ' +
  'when every host they reach is masked; nothing is restored into web or MCP tools). ' +
  'Treat each placeholder as the real value: use it where the value belongs, copied exactly, including the ⟦ ⟧ ' +
  'brackets, capitals and underscore. Never replace a placeholder with a guessed, example, mock or localhost value, and ' +
  'never guess what other placeholder numbers stand for. Do not transform a placeholder (encode, hash, measure, split, ' +
  'reverse, or search for part of it): only the whole placeholder is turned back into the value. The same placeholder ' +
  'always stands for the same value, though different placeholders may be spellings of one value. If a tool call is ' +
  'blocked because of a placeholder, do not retry it in another form: reference the value indirectly (an environment ' +
  'variable, or reading it from its file) if that fits the task, otherwise ask the user. Seeing placeholders again ' +
  'after re-reading a file or output is expected, not a sign that it is broken.';

function addNote(body: unknown): unknown {
  const b = body as { system?: unknown; messages?: unknown };
  if (!b || typeof b !== 'object' || !Array.isArray(b.messages)) return body;
  const note = { type: 'text', text: SYSTEM_NOTE };
  if (Array.isArray(b.system)) return { ...b, system: [...b.system, note] };
  if (typeof b.system === 'string') return { ...b, system: [{ type: 'text', text: b.system }, note] };
  return { ...b, system: [note] };
}
