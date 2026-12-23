// Images and PDFs inspection kept from going (left out, or their request refused), and images that
// went covered ("redact": outcome covered, the covered picture kept beside the client's), so the
// dashboard can show them. Files that went as they were are not kept (one held before is only marked
// as sent since).
//
// Two parts with two lives:
// - The record (what was held, when, where, and of each value its label or an HMAC, kind and
//   length): written to held-files.json when a store is given (src/held-store.ts), so the list
//   survives a restart; emptied with the stats and with 모두 잊기; HELD_RECORDS_MAX of them, the
//   oldest going first. Never the values.
// - The bytes and the values read from them: memory only, gone on restart. The bytes are bounded
//   in total, the oldest going first (a few PDFs can be tens of MB); the record stays without them.

import { createHmac, randomBytes } from 'node:crypto';
import type { CoveredFile, FileHit } from './mask.ts';
import { HELD_RECORDS_MAX, type HeldHitRecord, type HeldRecord } from './held-store.ts';
import { withSessionSource, withSource, type HitSource, type SessionSources } from './sources.ts';
import { sessionOf, withSession } from './stats.ts';
import { t } from '../hooks/i18n.mjs';

export const SENT_FILES_LIMIT = 100 * 1024 * 1024;

export interface SentFile {
  id: number;
  time: string;
  type: string; // one of the API's media types, or "other"
  bytes: number;
}

/**
 * What inspection made of a file it kept from going: left out for values its text showed (shown)
 * or for want of a reading (unread), or its request refused (blocked). hits: the values, in memory
 * only, shown on the dashboard with values shown. times: the requests it was kept from, last: the
 * latest of them. pending: left out for a failure read again next time, so not counted yet.
 * covered: not kept from going but sent with the boxes its values sit in covered ("redact"), boxes
 * of them; hits are the values covered. The latest outcome stands: a file left out once (its covered
 * picture not ready) and covered since is listed as covered, what it was counted as before kept in was.
 */
export type HeldOutcome = 'shown' | 'unread' | 'blocked' | 'covered';
export interface Held {
  outcome: HeldOutcome;
  found: Record<string, number>;
  failed?: string;
  hits: FileHit[];
  pending?: true;
  /** Covered only: how many boxes the covered picture covers. */
  boxes?: number;
  /** Covered only: the requests it went covered in since it was last listed otherwise (times counts those it was left out of too). */
  covers?: number;
  /**
   * What the stats counted it as before it went covered, the outcome with its reason when it was not
   * read (`unread:timeout`, `blocked:missing`), kept through what comes after: the dashboard finds that
   * count's record under 덮어 보낸 이미지 (a value shown, or a reason's row) and heldOnce does not count it again.
   */
  was?: string[];
  times: number;
  last: string;
  /** The Claude Code sessions whose requests it was kept from, the latest last (stats.ts withSession): the dashboard's session filter. */
  sessions?: string[];
  /** Where in the requests it was kept from (sources.ts), in the order first seen: a pasted image is the user's, a screenshot read is Read's. */
  sources?: HitSource[];
  /** Its sources by session, for the sessions above only (sources.ts SessionSources): a scoped page's source filter. */
  sessionSources?: SessionSources;
}
/**
 * live: held this run, so held.hits has the values; otherwise a record from before a restart, whose
 * values are only what rec keeps (held.hits empty). rec: the values as the record keeps them.
 */
/**
 * coverBytes: the covered picture's size while it is kept (outcome covered): the page checks what it
 * gets by it. coverRev: which picture that is, one up each time a new one replaces it (the page's cache key).
 */
export type HeldFile = SentFile & { held: Held; rec: HeldHitRecord[]; live: boolean; sent?: true; acked?: string[]; coverBytes?: number; coverRev?: number };

/** Where the records go (src/held-store.ts HeldStore), with the key their HMACs are made with. */
export interface HeldRecords {
  key: Buffer;
  load(): HeldRecord[];
  save(records: HeldRecord[]): void;
}

type Item = SentFile & { rkey: string; data?: Buffer; cover?: Buffer; coverKey?: string; coverRev?: number; held: Held; rec: HeldHitRecord[]; live: boolean; sent?: true; acked?: string[] };

export class SentFiles {
  readonly limit: number;
  /** Map order is age: holding or sending a file again moves it to the end, the first entries go first. */
  #items = new Map<number, Item>();
  #byKey = new Map<string, number>();
  #total = 0;
  #seq = 0;
  readonly #key: Buffer;
  readonly #store?: HeldRecords;
  readonly #labelOf: (value: string) => string | undefined;
  readonly #warn: (line: string) => void;
  /**
   * When each value id was first known to have gone in a file sent whole (exposedSince), in ms: the
   * hooks' "new since told" (proxy.ts exposedNotice). Memory only; the ids of files sent before a
   * restart start at their record's time, so a restart does not tell them anew.
   */
  #exposedAt = new Map<string, number>();
  /** The record file could not be read at startup: not written over this run (but by a reset). */
  #keepFile = false;
  #saving = false;

  /**
   * store: where the records are kept across restarts (none: memory only, with a key of this run).
   * labelOf: a value's label when it is remembered, written into its record. warn: a record file
   * that cannot be read or written (the proxy goes on).
   */
  constructor(limit = SENT_FILES_LIMIT, opts: { store?: HeldRecords; labelOf?: (value: string) => string | undefined; warn?: (line: string) => void } = {}) {
    this.limit = limit;
    this.#store = opts.store;
    this.#key = opts.store?.key ?? randomBytes(32);
    this.#labelOf = opts.labelOf ?? (() => undefined);
    this.#warn = opts.warn ?? ((l) => console.error(l));
    if (!this.#store) return;
    let records: HeldRecord[] = [];
    try {
      records = this.#store.load();
    } catch (err) {
      // Not read (EACCES, EMFILE...): the file may be fine, so this run does not write over it, until
      // a reset or 모두 잊기 empties it anyway. Read but not understood (bad JSON, another shape):
      // started anew, the next change writing over it.
      const code = (err as NodeJS.ErrnoException).code;
      if (code) this.#keepFile = true;
      this.#warn(`[warn] ${t('held.loadFailed', code, (err as Error).name)}`);
    }
    for (const r of records.slice(-HELD_RECORDS_MAX)) {
      const { key, hits, sent, acked, time, type, bytes, ...held } = r;
      const id = ++this.#seq;
      this.#items.set(id, { id, time, type, bytes, rkey: key, held: { ...held, hits: [] }, rec: hits, live: false, ...(sent && { sent }), ...(acked && { acked }) });
      this.#byKey.set(key, id);
      const at = Date.parse(time);
      // Not the cleared ones (ackSent): one going again in another file is new.
      if (sent && Number.isFinite(at)) for (const h of hits) if (!acked?.includes(h.id)) this.noteExposed(h.id, at);
    }
  }

  /** A value id known exposed since `at`, unless known earlier (the earliest stays). */
  noteExposed(id: string, at: number): void {
    if (!Number.isFinite(at)) return;
    const was = this.#exposedAt.get(id);
    if (was === undefined || at < was) this.#exposedAt.set(id, at);
  }

  /**
   * The newest time any of these value ids was first known to have gone in a file sent whole: an id
   * not seen before is new now. undefined for none.
   */
  exposedSince(ids: string[]): number | undefined {
    let latest: number | undefined;
    const now = Date.now();
    for (const id of ids) {
      let at = this.#exposedAt.get(id);
      if (at === undefined) this.#exposedAt.set(id, (at = now));
      if (latest === undefined || at > latest) latest = at;
    }
    return latest;
  }

  /** A value's id on the dashboard and in the records: an HMAC, the same for the same value in any file and run. */
  hitId(value: string): string {
    return createHmac('sha256', this.#key).update(`hit\u0000${value}`, 'utf8').digest('hex').slice(0, 16);
  }

  /**
   * Keeps one file, returning its id, or undefined when it is not kept (it went and was never
   * held). `key` (the ledger's hash of the base64) finds a file kept already, before a restart
   * too: a fresh ledger counts it again.
   * held: inspection kept it from going this time (each request that does adds one to its times).
   * Without: it went; a file held before keeps what was held, marked as sent since (a file held
   * only until it was read is dropped then: it is just a sent file). sentBefore: held now, but an
   * earlier request sent it. session: the Claude Code session of the request that held it
   * (stats.ts sessionOf), added to the held file's sessions. held.src: where in that request it was,
   * added to its sources. Its bytes are kept while they fit (one alone over the limit is not);
   * its record either way.
   */
  add(f: { type: string; data: string; key: string }, held?: Omit<Held, 'times' | 'last' | 'sessions' | 'sources' | 'sessionSources'> & { src?: HitSource }, sentBefore = false, session?: string): number | undefined {
    const rkey = this.#rkey(f.type, f.key);
    const now = new Date().toISOString();
    const sid = sessionOf(session);
    const known = this.#byKey.get(rkey);
    if (known !== undefined) {
      const item = this.#items.get(known)!;
      this.#items.delete(known);
      this.#items.set(known, item);
      if (held) {
        const { src, ...h } = held;
        const sessions = withSession(item.held.sessions, sid);
        const sources = withSource(item.held.sources, src);
        const sessionSources = withSessionSource(item.held.sessionSources, sessions, sid, src);
        const seen = { times: item.held.times + 1, last: now, ...(sessions && { sessions }), ...(sources && { sources }), ...(sessionSources && { sessionSources }) };
        // Read again only for a failure (pending, as right after a restart, the models loading): what
        // was made of it before stays, so its record is neither lost nor counted again once it is read.
        if (h.pending && !item.held.pending) {
          item.held = { ...item.held, ...seen };
        } else {
          // What the stats counted it as before it went covered stays through what comes after (Held.was).
          const was = [...new Set([...(item.held.was ?? []), ...(h.was ?? [])])];
          item.held = { ...h, ...seen, ...(was.length && { was }) };
          item.rec = this.#recOf(h.hits);
          item.live = true;
          // Left out or refused now: the covered picture of before is not what this record tells.
          if (h.outcome !== 'covered' && item.cover) (this.#total -= item.cover.length), (item.cover = undefined);
        }
        if (!item.data) this.#keep(item, f.data);
      }
      else if (item.held.pending) {
        this.#drop(known, item);
        this.#saveSoon();
        return undefined;
      }
      // Sent again with sent marked already (every turn while it stays in the conversation): nothing to write.
      else if (item.sent) return known;
      else item.sent = true;
      if (sentBefore) item.sent = true;
      this.#saveSoon();
      return known;
    }
    if (!held) return undefined;
    const id = ++this.#seq;
    const { src, ...h } = held;
    const item: Item = {
      id, time: now, type: f.type, bytes: Buffer.byteLength(f.data, 'base64'), rkey,
      held: { ...h, times: 1, last: now, ...(sid && { sessions: [sid] }), ...(src && { sources: [src] }), ...(sid && src && { sessionSources: { [sid]: [src] } }) },
      rec: this.#recOf(h.hits), live: true, ...(sentBefore && { sent: true as const }),
    };
    this.#items.set(id, item);
    this.#byKey.set(rkey, id);
    this.#keep(item, f.data);
    for (const [oldId, old] of this.#items) {
      if (this.#items.size <= HELD_RECORDS_MAX) break;
      this.#drop(oldId, old);
    }
    this.#saveSoon();
    return id;
  }

  /**
   * A file that went covered ("redact"), each request that covers it: kept as add keeps a held one
   * (outcome covered, one more time; a record held before, pending or not, becomes this), with the
   * covered picture that went beside its bytes (cover). Not marked as sent: its bytes did not go.
   */
  covered(f: CoveredFile, session?: string): number | undefined {
    const knownId = this.#byKey.get(this.#rkey(f.type, f.key));
    const before = knownId === undefined ? undefined : this.#items.get(knownId)?.held;
    const covers = (before?.outcome === 'covered' ? (before.covers ?? 0) : 0) + 1;
    const was = new Set(before?.was);
    // With its reason only when it was counted by it: not read (no value found), as the stats count reasons.
    const reason = before?.failed && !Object.keys(before.found).length ? `:${before.failed}` : '';
    if (before && !before.pending && before.outcome !== 'covered') was.add(`${before.outcome}${reason}`);
    const id = this.add(f, { outcome: 'covered', found: f.found, hits: f.hits, boxes: f.boxes, covers, ...(was.size && { was: [...was] }), ...(f.src && { src: f.src }) }, false, session);
    const item = id === undefined ? undefined : this.#items.get(id);
    if (item) this.#keepCover(item, f.cover, f.coverKey);
    return id;
  }

  /**
   * Whether this file has a record with this outcome already (before a restart too), so the stats
   * count it once (proxy.ts heldOnce). One held only until it is read again (pending) was not counted.
   */
  recorded(f: { type?: string; key: string }, outcome: string): boolean {
    const id = this.#byKey.get(this.#rkey(f.type ?? 'other', f.key));
    const item = id === undefined ? undefined : this.#items.get(id);
    return item !== undefined && !item.held.pending && (item.held.outcome === outcome || (item.held.was ?? []).some((w) => w === outcome || w.startsWith(`${outcome}:`)));
  }

  /** A file's bytes, while still kept; with cover, the covered picture that went in its place (a PNG). */
  get(id: number, cover = false): (SentFile & { data: Buffer }) | undefined {
    const f = this.#items.get(id);
    if (cover) return f?.cover ? { id: f.id, time: f.time, type: 'image/png', bytes: f.cover.length, data: f.cover } : undefined;
    return f?.data ? { id: f.id, time: f.time, type: f.type, bytes: f.bytes, data: f.data } : undefined;
  }

  /** The files inspection kept from going, latest first, their bytes kept or not. The bytes stay behind get(). */
  held(): HeldFile[] {
    return [...this.#items.values()]
      .sort((a, b) => b.held.last.localeCompare(a.held.last) || b.id - a.id)
      .map(({ id, time, type, bytes, held, rec, live, sent, acked, cover, coverRev }) => ({ id, time, type, bytes, held, rec, live, ...(sent && { sent }), ...(acked && { acked }), ...(cover && { coverBytes: cover.length, coverRev }) }));
  }

  /** Ids whose bytes are still kept, for the page to know which links still open. */
  ids(): number[] {
    return [...this.#items.values()].filter((f) => f.data).map((f) => f.id);
  }

  /** Ids whose covered picture is still kept (outcome covered). */
  coverIds(): number[] {
    return [...this.#items.values()].filter((f) => f.cover).map((f) => f.id);
  }

  get total(): number {
    return this.#total;
  }

  /**
   * The exposed secrets cleared (the user replaced the keys, dashboard.ts clear-exposed): of every file
   * sent so far, the values it showed (their ids) marked as seen, so they leave the overview's warning.
   * By value, not by file: one read in it later (a file still pending a reading, a value learned
   * since and held again) is warned of, as is a file sent after this. The records keep it across
   * restarts; a save that fails is tried again at the next change, as any.
   */
  ackSent(): void {
    let changed = false;
    for (const f of this.#items.values()) {
      if (!f.sent) continue;
      const ids = new Set(f.acked);
      for (const r of f.rec) if (!ids.has(r.id)) ids.add(r.id), (changed = true);
      if (ids.size) f.acked = [...ids];
      // Cleared: one going again later (another file showing it) is new for the hooks.
      for (const id of ids) this.#exposedAt.delete(id);
    }
    if (changed) this.#save();
  }

  /** Every record and the bytes (a reset, 모두 잊기). */
  clear(): void {
    this.#items.clear();
    this.#byKey.clear();
    this.#exposedAt.clear();
    this.#total = 0;
    this.#keepFile = false;
    this.#save();
  }

  /**
   * The bytes and the values read from them (images/PDFs turned off): the records stay, as the stats
   * do, shown as records from before a restart are.
   */
  dropData(): void {
    for (const f of this.#items.values()) {
      this.#unkeep(f);
      if (f.live) (f.held = { ...f.held, hits: [] }), (f.live = false);
    }
  }

  /**
   * Values forgotten (잊기, 마스킹하지 않기): their HMAC and label taken off the records, kind and length
   * staying, so a record no longer tells whether a guess was one of them (shown as a value from before
   * a restart, a row of its own). The values read this run stay in memory until a restart; a file
   * held again reads them anew. ack: the user said they are not secret (마스킹하지 않기): with no key
   * to replace, they leave the exposed warning as the text rows do (proxy.ts apply exposedToo),
   * marked as cleared under their new ids in every file (one held only goes whole once let go).
   */
  forget(values: string[], opts: { ack?: boolean } = {}): void {
    if (!values.length) return;
    // One new id per value (so it stays one row in several files), not derived from it.
    const ids = new Map(values.map((v) => [this.hitId(v), randomBytes(8).toString('hex')]));
    let changed = false;
    for (const f of this.#items.values()) {
      if (!f.rec.some((r) => ids.has(r.id))) continue;
      f.rec = f.rec.map((r) => (ids.has(r.id) ? { kind: r.kind, ...(r.also && { also: r.also }), id: ids.get(r.id)!, length: r.length } : r));
      // Seen as cleared under its old id: under its new one too, or a forgotten value would come back on the warning.
      if (f.acked) f.acked = f.acked.map((id) => ids.get(id) ?? id);
      // Held only too: let go, it goes whole next time (allow), and is sent then.
      if (opts.ack) f.acked = [...new Set([...(f.acked ?? []), ...f.rec.filter((r) => [...ids.values()].includes(r.id)).map((r) => r.id)])];
      changed = true;
    }
    // Its exposure is not new under its new id: the hooks do not tell it again. The old id keeps it
    // too (memory only, as the values read this run are): a file held again takes that id back.
    for (const [old, id] of ids) {
      const at = this.#exposedAt.get(old);
      if (at !== undefined) this.#exposedAt.set(id, at);
    }
    // Written now. A file this run cannot write (not read at start, so its records are not known here,
    // or the write fails) is removed rather than left holding what was forgotten.
    if (!this.#store || (!changed && !this.#keepFile)) return;
    if (!this.#keepFile && this.#save()) return;
    try {
      this.#store.save([]);
      this.#keepFile = false;
      this.#warn(`[warn] ${t('held.cleared')}`);
    } catch (err) {
      this.#warn(`[warn] ${t('held.hmacLeft', (err as NodeJS.ErrnoException).code ?? (err as Error).name)}`);
    }
  }

  /** A file's key in the records: an HMAC of its type and its ledger key (the same bytes under another type are shown as that type: another file). */
  #rkey(type: string, key: string): string {
    return createHmac('sha256', this.#key).update(`file\u0000${type}\u0000${key}`, 'utf8').digest('base64url');
  }

  /** The values as the record keeps them: by label when remembered, else by HMAC, kind and length. */
  #recOf(hits: FileHit[]): HeldHitRecord[] {
    return hits.map((h) => {
      const label = this.#labelOf(h.value);
      return { kind: h.kind, ...(h.also?.length && { also: h.also }), id: this.hitId(h.value), length: [...h.value].length, ...(label && { label }) };
    });
  }

  /** Its bytes in memory of their own, the oldest others' bytes going to make room; none when it alone is over the limit. */
  #keep(item: Item, base64: string): void {
    // Its own memory: a string sliced out of the request body could keep the whole body alive, and
    // a small Buffer.from() would pin a slab of Node's shared pool.
    const data = Buffer.allocUnsafeSlow(Buffer.byteLength(base64, 'base64'));
    const len = data.write(base64, 'base64');
    if (len > this.limit) return;
    for (const old of this.#items.values()) {
      if (this.#total + len <= this.limit) break;
      if (old !== item) this.#unkeep(old);
    }
    item.data = data.subarray(0, len);
    item.bytes = len;
    this.#total += len;
  }

  /**
   * The covered picture beside its file's bytes, within the same limit, replacing one kept before (new
   * boxes make a new picture, coverRev one up so the page fetches it again). Not without the file's
   * bytes: the two are looked at together. key (Ledger.key of the picture): the same picture again,
   * as every turn while it stays in the conversation, is not decoded again.
   */
  #keepCover(item: Item, base64: string, key: string): void {
    if (!item.data) return;
    if (item.cover && item.coverKey === key) return;
    item.coverKey = key;
    item.coverRev = (item.coverRev ?? 0) + 1;
    const data = Buffer.allocUnsafeSlow(Buffer.byteLength(base64, 'base64'));
    const len = data.write(base64, 'base64');
    if (item.cover) (this.#total -= item.cover.length), (item.cover = undefined);
    if (item.data.length + len > this.limit) return;
    for (const old of this.#items.values()) {
      if (this.#total + len <= this.limit) break;
      if (old !== item) this.#unkeep(old);
    }
    item.cover = data.subarray(0, len);
    this.#total += len;
  }

  /** Drops a file's bytes and its covered picture (its record and this run's values stay). */
  #unkeep(f: Item): void {
    if (f.cover) (this.#total -= f.cover.length), (f.cover = undefined);
    if (!f.data) return;
    this.#total -= f.data.length;
    f.data = undefined;
  }

  #drop(id: number, f: Item): void {
    this.#unkeep(f);
    this.#items.delete(id);
    this.#byKey.delete(f.rkey);
  }

  /** Saves once the code running now is done: the files of one request make one write. */
  #saveSoon(): void {
    if (!this.#store || this.#saving) return;
    this.#saving = true;
    queueMicrotask(() => {
      this.#saving = false;
      this.#save();
    });
  }

  /**
   * The records to the store, oldest first. Not those held only until they are read again (pending:
   * not counted yet, and dropped once they go). A failed save is tried again at the next change.
   * Whether it was written.
   */
  #save(): boolean {
    if (!this.#store || this.#keepFile) return false;
    const records: HeldRecord[] = [];
    for (const f of this.#items.values()) {
      if (f.held.pending) continue;
      const { hits: _, pending: _p, ...held } = f.held;
      records.push({ key: f.rkey, time: f.time, type: f.type, bytes: f.bytes, ...held, ...(f.sent && { sent: true as const }), ...(f.acked && { acked: f.acked }), hits: f.rec });
    }
    try {
      this.#store.save(records);
      return true;
    } catch (err) {
      this.#warn(`[warn] ${t('held.saveFailed', (err as NodeJS.ErrnoException).code ?? (err as Error).name)}`);
      return false;
    }
  }
}
