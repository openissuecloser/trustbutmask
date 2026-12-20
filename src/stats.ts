// Hit counts per label, persisted next to the vault. Labels and numbers only: the values
// stay in the encrypted vault, and the dashboard (src/report.ts) joins the two in the proxy.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isHitSource, mergeSources, type SourceHits } from './sources.ts';
import { t } from '../hooks/i18n.mjs';

export interface StatsData {
  since: string;
  hits: Record<string, number>;
  // Images/PDFs sent uninspected (allowBinary), by media type. Sizes only, never content.
  binary?: Record<string, { count: number; bytes: number }>;
  // What became of each image/PDF (FileOutcome): counters by outcome, by "outcome.KIND" (a kind its
  // text showed) or "outcome.reason" (why it could not be read), and by "outcome@media/type".
  // Counts only, never text.
  files?: Record<string, number>;
  // Secrets that went out before they were remembered (a string the ledger resent held them):
  // label → when first seen. Labels only. Kept by the stats reset, which only counts over.
  exposed?: Record<string, string>;
  // Labels the user cleared from that list (keys replaced): a conversation still under way resends
  // the same string every turn, so without these the label would be listed again at once.
  exposedAck?: string[];
  // Which numbering of the secret labels the two above are in (store.ts numberingOf). A kind forgotten
  // whole or every value numbers labels from 1 again; when this differs from the vault's, the two
  // above may name other values and are dropped. Absent: before numberings were kept.
  numbering?: string;
  // Hits by Claude Code session (the X-Claude-Code-Session-Id header, a random UUID): session id →
  // when it first and last masked something, and its own counts per label. Ids and labels only; the
  // dashboard finds the session's folder and title in Claude Code's own files when it shows them.
  sessions?: Record<string, SessionHits>;
  // The hits by where in the request they were (sources.ts): label → source → count, a part of hits.
  // What hits holds beyond it was counted before sources were (an earlier version): source unknown.
  hitSources?: SourceHits;
}

export interface SessionHits {
  first: string;
  last: string;
  hits: Record<string, number>;
  src?: SourceHits; // as hitSources, for this session's hits
}

/** The session ids kept: Claude Code's are UUIDs (anything else is not recorded). */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Sessions kept in the file: the ones that masked something last. Parallel runs make many a day.
export const SESSIONS_MAX = 200;
// Sessions kept on one shadow candidate or one file left out (the dashboard's session filter for those lists).
export const SESSIONS_KEPT = 20;

/** A request's session id as kept (lowercased), or undefined when it is not Claude Code's UUID. */
export const sessionOf = (id: string | null | undefined): string | undefined => (id && SESSION_ID.test(id) ? id.toLowerCase() : undefined);

/** sessions with id added as the latest (moved there if already in), the oldest past SESSIONS_KEPT dropped. */
export function withSession(sessions: string[] | undefined, id: string | undefined): string[] | undefined {
  if (!id) return sessions;
  const out = (sessions ?? []).filter((s) => s !== id);
  out.push(id);
  return out.slice(-SESSIONS_KEPT);
}

/** A loaded session list: UUIDs only, at most SESSIONS_KEPT; undefined when none is left. */
export function validSessionList(x: unknown): string[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out = x.map((s) => (typeof s === 'string' ? sessionOf(s) : undefined)).filter((s): s is string => s !== undefined).slice(-SESSIONS_KEPT);
  return out.length ? out : undefined;
}

// The only labels the two lists hold (written with escapes: hooks block the brackets in source).
const SECRET_LABEL = /^\u27e6SECRET_\d+\u27e7$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Keeps only secret labels. */
export function validAck(x: unknown): string[] | undefined {
  return Array.isArray(x) ? x.filter((l): l is string => typeof l === 'string' && SECRET_LABEL.test(l)) : undefined;
}

/** Keeps only secret label → ISO time; null-prototype like validBinary. */
export function validExposed(x: unknown): Record<string, string> | undefined {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const out: Record<string, string> = Object.create(null);
  for (const [l, t] of Object.entries(x)) {
    if (SECRET_LABEL.test(l) && typeof t === 'string' && ISO_TIME.test(t) && !Number.isNaN(Date.parse(t))) out[l] = t;
  }
  return out;
}

/** Keeps only well-formed sessions (id, two times, label counts); null-prototype like validBinary. */
export function validSessions(x: unknown): Record<string, SessionHits> | undefined {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const out: Record<string, SessionHits> = Object.create(null);
  for (const [id, v] of Object.entries(x)) {
    const e = v as Partial<SessionHits> | null;
    if (!SESSION_ID.test(id) || !e || typeof e.first !== 'string' || typeof e.last !== 'string' || !ISO_TIME.test(e.first) || !ISO_TIME.test(e.last)) continue;
    const hits = validFiles(e.hits);
    // No hits: a session that only had a file held or a name, address or organization found (touch).
    if (!hits) continue;
    const src = validSources(e.src);
    out[id.toLowerCase()] = { first: e.first, last: e.last, hits, ...(src && { src }) };
  }
  return out;
}

/** Keeps only label → known source → positive whole number; undefined when nothing is left. Null-prototype like validBinary. */
export function validSources(x: unknown): SourceHits | undefined {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const out: SourceHits = Object.create(null);
  for (const [l, v] of Object.entries(x)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const by = Object.entries(v).filter(([s, n]) => isHitSource(s) && Number.isSafeInteger(n) && (n as number) > 0);
    if (by.length) out[l] = Object.assign(Object.create(null), Object.fromEntries(by));
  }
  return Object.keys(out).length ? out : undefined;
}

/** Of a SourceHits, only the labels keep accepts; undefined when none is left. */
function keptSources(src: SourceHits | undefined, keep: (label: string) => boolean): SourceHits | undefined {
  if (!src) return undefined;
  const kept = Object.entries(src).filter(([l]) => keep(l));
  return kept.length ? Object.assign(Object.create(null), Object.fromEntries(kept)) : undefined;
}

type BinaryStats = NonNullable<StatsData['binary']>;

/**
 * One image/PDF and what became of it. sent: inspected, nothing found. unchecked: sent without a
 * verdict (inspection off, or it failed and "inspectFail" is "send": failed is "off" or the failure). shown / unread: left out
 * ("strip") because its text showed values / could not be read. blocked: the request was refused.
 * covered: sent with the values its text showed covered ("redact"; key and type: the covered PNG's).
 * key: the file's ledger hash, so one left out on every turn is counted once. type: its media type
 * (one of the API's, or "other").
 */
/** counted: held again with a record of it kept from before (proxy.ts heldOnce): its session goes on the list, the counters not. */
export type FileOutcome = { key: string; outcome: 'sent' | 'unchecked' | 'covered' | 'shown' | 'unread' | 'blocked'; found?: string[]; failed?: string; type?: string; counted?: true };

// Files left out or refused come again with every request while they stay in the conversation.
// Remembered for this run only (a restart counts each once more, as the ledger does for the rest).
const COUNTED_MAX = 5000;

/** Keeps only name → positive whole number; null-prototype like validBinary. */
export function validFiles(x: unknown): Record<string, number> | undefined {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const out: Record<string, number> = Object.create(null);
  for (const [k, v] of Object.entries(x)) if (Number.isSafeInteger(v) && (v as number) > 0) out[k] = v as number;
  return out;
}

/** Keeps only well-formed entries; null-prototype so no type name can reach Object.prototype. */
export function validBinary(b: unknown): BinaryStats | undefined {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return undefined;
  const out: BinaryStats = Object.create(null);
  for (const [t, v] of Object.entries(b)) {
    const e = v as { count?: unknown; bytes?: unknown } | null;
    if (e && typeof e.count === 'number' && typeof e.bytes === 'number') out[t] = { count: e.count, bytes: e.bytes };
  }
  return out;
}

export class HitStats {
  #path: string;
  // Memory holds what the file does not (a save failed): the next add saves even with nothing new.
  #dirty = false;
  // FileOutcome keys of files left out or refused, already counted (COUNTED_MAX).
  #counted = new Set<string>();
  data: StatsData;

  /**
   * fresh: the vault is new, so old labels would point at different values. numbering: the vault's
   * numbering of secret labels (store.ts numberingOf); exposed secrets and cleared labels recorded
   * under another are dropped. Left out (tests), nothing is compared. warn: where a startup warning
   * goes (server.ts passes its timed log line).
   */
  constructor(path: string, fresh = false, numbering?: string | null, warn: (line: string) => void = (l) => console.error(l)) {
    this.#path = path;
    this.data = { since: new Date().toISOString(), hits: {}, ...(numbering ? { numbering } : {}) };
    if (fresh) {
      // Now, not at the first hit: a later restart must not load the old counts.
      try {
        this.#save();
      } catch (err) {
        warn(`[warn] ${t('stats.resetFailed', (err as Error).message)}`);
      }
      return;
    }
    // A broken stats file must never stop the proxy: start the counts over instead.
    try {
      const d = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
      if (d && typeof d.since === 'string' && d.hits && typeof d.hits === 'object') {
        this.data = { since: d.since, hits: d.hits };
        const bin = validBinary(d.binary);
        if (bin) this.data.binary = bin;
        const files = validFiles(d.files);
        if (files && Object.keys(files).length) this.data.files = files;
        const sessions = validSessions(d.sessions);
        if (sessions && Object.keys(sessions).length) this.data.sessions = sessions;
        const src = validSources(d.hitSources);
        if (src) this.data.hitSources = src;
        const was = typeof d.numbering === 'string' ? d.numbering : '';
        if (numbering === null) {
          // The numbering file could not be read: whether labels were renumbered is unknown. Keep the
          // warnings (a key may still need replacing) but drop the cleared labels, so a new value
          // under a reused number is never hidden by an old acknowledgement.
          const exp = validExposed(d.exposed);
          if (exp && Object.keys(exp).length) this.data.exposed = exp;
          if (d.exposedAck) warn(`[warn] ${t('stats.ackDropped')}`);
        } else if (numbering === undefined || was === numbering) {
          const exp = validExposed(d.exposed);
          if (exp && Object.keys(exp).length) this.data.exposed = exp;
          const ack = validAck(d.exposedAck);
          if (ack?.length) this.data.exposedAck = ack;
        }
        // Renumbered while the stats could not be saved: the labels there may now be other values.
        else if (d.exposed || d.exposedAck) warn(`[warn] ${t('stats.exposedDropped', path)}`);
        const n = numbering ?? was;
        if (n) this.data.numbering = n;
      }
      else if (d !== undefined) warn(`[warn] ${t('stats.badShape', path)}`);
    } catch {
      warn(`[warn] ${t('stats.readFailed', path)}`);
    }
  }

  /**
   * exposed: labels of secrets that went out before they were remembered; the first time is kept.
   * One the user already cleared (exposedAck) is not listed again.
   * files: what became of each image/PDF; one left out or refused is counted once per run.
   * session: the Claude Code session that sent the request (SESSION_ID), its hits counted apart too.
   * sources: the same hits by where in the request they were (mask.ts MaskStats.hitSources).
   */
  add(hits: Record<string, number>, binary: { type: string; bytes: number }[] = [], exposed: string[] = [], files: FileOutcome[] = [], session?: string, sources?: SourceHits): void {
    const entries = Object.entries(hits);
    const ack = this.data.exposedAck;
    const fresh = exposed.filter((l) => !this.data.exposed?.[l] && !ack?.includes(l));
    const newFiles = files.filter((f) => {
      if (f.outcome === 'sent' || f.outcome === 'unchecked' || f.outcome === 'covered') return true; // the ledger already counts these once
      if (f.counted) return false;
      const k = `${f.outcome}\n${f.key}`;
      if (this.#counted.has(k)) return false;
      if (this.#counted.size >= COUNTED_MAX) this.#counted.clear();
      this.#counted.add(k);
      return true;
    });
    // A file left out or refused puts its session on the list even with nothing masked (each
    // request again, like a hit, so its last time moves).
    const sid = session && SESSION_ID.test(session) ? session.toLowerCase() : undefined;
    const held = sid !== undefined && files.some((f) => f.outcome !== 'sent' && f.outcome !== 'unchecked' && f.outcome !== 'covered');
    if (!entries.length && !binary.length && !fresh.length && !newFiles.length && !held && !this.#dirty) return;
    if (fresh.length) {
      const exp = (this.data.exposed ??= Object.create(null) as Record<string, string>);
      const now = new Date().toISOString();
      for (const l of fresh) exp[l] = now;
    }
    for (const [l, n] of entries) this.data.hits[l] = (this.data.hits[l] ?? 0) + n;
    const bySource = sources && Object.keys(sources).length ? sources : undefined;
    if (bySource) mergeSources((this.data.hitSources ??= Object.create(null) as SourceHits), bySource);
    if (sid && (entries.length || held)) this.#addSession(sid, entries, bySource);
    if (binary.length) {
      const bin = (this.data.binary ??= Object.create(null) as NonNullable<StatsData['binary']>);
      for (const b of binary) {
        const t = (bin[b.type] ??= { count: 0, bytes: 0 });
        t.count++;
        t.bytes += b.bytes;
      }
    }
    if (newFiles.length) {
      const c = (this.data.files ??= Object.create(null) as Record<string, number>);
      const bump = (k: string) => void (c[k] = (c[k] ?? 0) + 1);
      for (const f of newFiles) {
        bump(f.outcome);
        for (const kind of new Set(f.found ?? [])) bump(`${f.outcome}.${kind}`);
        if (f.failed && !f.found?.length) bump(`${f.outcome}.${f.failed}`);
        if (f.type) bump(`${f.outcome}@${f.type}`);
      }
    }
    // Memory first here (counts arrive with every request), so a failed save leaves it dirty and the
    // next add saves again: an exposed secret is not to wait for a restart to vanish.
    this.#dirty = true;
    this.#save();
    this.#dirty = false;
  }

  /**
   * Puts a session on the list with nothing counted, or moves its last time: the shadow model found
   * a name, address or organization in its request (shadow-watch.ts onSession), so the dashboard can filter the
   * candidates to it even when nothing was masked.
   */
  touch(session: string | undefined): void {
    const sid = session && SESSION_ID.test(session) ? session.toLowerCase() : undefined;
    if (!sid) return;
    this.#addSession(sid, []);
    this.#dirty = true;
    this.#save();
    this.#dirty = false;
  }

  #addSession(id: string, entries: [string, number][], bySource?: SourceHits): void {
    const all = (this.data.sessions ??= Object.create(null) as Record<string, SessionHits>);
    const now = new Date().toISOString();
    const s = (all[id] ??= { first: now, last: now, hits: Object.create(null) as Record<string, number> });
    s.last = now;
    for (const [l, n] of entries) s.hits[l] = (s.hits[l] ?? 0) + n;
    if (bySource) mergeSources((s.src ??= Object.create(null) as SourceHits), bySource);
    const ids = Object.keys(all);
    if (ids.length > SESSIONS_MAX) {
      // The oldest by last hit go; ISO times in one zone sort as strings.
      for (const old of ids.sort((a, b) => all[a].last.localeCompare(all[b].last)).slice(0, ids.length - SESSIONS_MAX)) delete all[old];
    }
  }

  /**
   * Keep only these counts (after forgetting a kind, whose labels now mean other values), and of the
   * exposed secrets and cleared labels only those keepExposed accepts: a label numbered again would
   * otherwise stand for a new value, listed as exposed although it is not, or not listed although it is.
   * numbering: the vault's numbering now, when it changed.
   */
  setHits(hits: Record<string, number>, keepExposed: (label: string) => boolean = () => true, numbering?: string): void {
    const { exposed, exposedAck, numbering: was, sessions, hitSources, ...rest } = this.data;
    const kept = Object.entries(exposed ?? {}).filter(([l]) => keepExposed(l));
    const counted = (l: string) => Object.hasOwn(hits, l);
    const src = keptSources(hitSources, counted);
    // A session's counts follow the totals: a label dropped there was forgotten, and may come back meaning another value.
    const keptSessions: Record<string, SessionHits> = Object.create(null);
    for (const [id, se] of Object.entries(sessions ?? {})) {
      const h = Object.entries(se.hits).filter(([l]) => counted(l));
      if (!h.length && Object.keys(se.hits).length) continue;
      const { src: seSrc, ...seRest } = se;
      const s = keptSources(seSrc, counted);
      keptSessions[id] = { ...seRest, hits: Object.assign(Object.create(null), Object.fromEntries(h)), ...(s && { src: s }) };
    }
    const withSessions = Object.keys(keptSessions).length ? { sessions: keptSessions } : {};
    const ack = (exposedAck ?? []).filter(keepExposed);
    const lists: Pick<StatsData, 'exposed' | 'exposedAck' | 'numbering'> = {
      ...(kept.length ? { exposed: Object.assign(Object.create(null), Object.fromEntries(kept)) } : {}),
      ...(ack.length ? { exposedAck: ack } : {}),
      ...((numbering ?? was) ? { numbering: numbering ?? was } : {}),
    };
    this.#replace({ ...rest, hits, ...withSessions, ...(src && { hitSources: src }), ...lists }, { ...rest, ...(sessions ? { sessions } : {}), ...(hitSources && { hitSources }), ...lists });
  }

  /**
   * Start the counts over (the dashboard's reset). The vault, and so every label, is kept, and so
   * is the list of exposed secrets: a warning to act on, not a count. all: that list too (every
   * value forgotten, so its labels will mean other values), and the cleared labels with it.
   */
  reset(all = false, numbering?: string): void {
    const { exposed, exposedAck } = all ? {} : this.data;
    const n = numbering ?? this.data.numbering;
    const lists = { ...(exposed ? { exposed } : {}), ...(exposedAck ? { exposedAck } : {}), ...(n ? { numbering: n } : {}) };
    const { exposed: _e, exposedAck: _a, numbering: _n, ...rest } = this.data;
    this.#replace({ since: new Date().toISOString(), hits: {}, ...lists }, { ...rest, ...lists });
    this.#counted.clear();
  }

  /**
   * Empty the list of exposed secrets (the user replaced the keys). Counts and values stay. Its
   * labels are kept as cleared, so the strings a conversation keeps resending do not list them again.
   */
  clearExposed(): void {
    const { exposed, exposedAck, ...rest } = this.data;
    const ack = [...new Set([...(exposedAck ?? []), ...Object.keys(exposed ?? {})])];
    this.#replace(ack.length ? { ...rest, exposedAck: ack } : rest);
  }

  /**
   * The file first, then memory: a failed save leaves both as they were. Memory changed first
   * would show the change until a restart brought the old counts back, and after a kind was
   * forgotten they would land on its renumbered labels, that is on other values.
   * onFail: what memory takes when the save fails, for lists that must not wait (dirty, so the next
   * add saves it): exposed secrets and cleared labels a renumbering made stale would bury a new one.
   */
  #replace(data: StatsData, onFail?: StatsData): void {
    try {
      this.#save(data);
    } catch (err) {
      if (onFail) {
        this.data = onFail;
        this.#dirty = true;
      }
      throw err;
    }
    this.data = data;
    this.#dirty = false;
  }

  #save(data: StatsData = this.data): void {
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, this.#path);
  }
}
