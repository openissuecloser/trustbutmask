// Images and PDFs inspection kept from going (left out, or their request refused), kept in memory so
// the dashboard can show them. Files that went are not kept (one held before is only marked as sent
// since). Never written to disk, gone on restart, emptied with the stats. The total size is bounded,
// the oldest going first: a few PDFs can be tens of MB.

import type { FileHit } from './mask.ts';
import { withSessionSource, withSource, type HitSource, type SessionSources } from './sources.ts';
import { sessionOf, withSession } from './stats.ts';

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
 */
export type HeldOutcome = 'shown' | 'unread' | 'blocked';
export interface Held {
  outcome: HeldOutcome;
  found: Record<string, number>;
  failed?: string;
  hits: FileHit[];
  pending?: true;
  times: number;
  last: string;
  /** The Claude Code sessions whose requests it was kept from, the latest last (stats.ts withSession): the dashboard's session filter. */
  sessions?: string[];
  /** Where in the requests it was kept from (sources.ts), in the order first seen: a pasted image is the user's, a screenshot read is Read's. */
  sources?: HitSource[];
  /** Its sources by session, for the sessions above only (sources.ts SessionSources): a scoped page's source filter. */
  sessionSources?: SessionSources;
}
export type HeldFile = SentFile & { held: Held; sent?: true };

export class SentFiles {
  readonly limit: number;
  /** Map order is age: re-sending a file moves it to the end, the first entries go first. */
  #items = new Map<number, SentFile & { data: Buffer; key: string; held: Held; sent?: true }>();
  #byKey = new Map<string, number>();
  #total = 0;
  #seq = 0;

  constructor(limit = SENT_FILES_LIMIT) {
    this.limit = limit;
  }

  /**
   * Keeps one file, returning its id, or undefined when it is not kept (it went and was never
   * held, or it alone is over the limit). `key` (the ledger's hash of the base64) finds a file kept
   * already: a fresh ledger counts it again.
   * held: inspection kept it from going this time (each request that does adds one to its times).
   * Without: it went; a file held before keeps what was held, marked as sent since (a file held
   * only until it was read is dropped then: it is just a sent file). sentBefore: held now, but an
   * earlier request sent it. session: the Claude Code session of the request that held it
   * (stats.ts sessionOf), added to the held file's sessions. held.src: where in that request it was,
   * added to its sources.
   */
  add(f: { type: string; data: string; key: string }, held?: Omit<Held, 'times' | 'last' | 'sessions' | 'sources' | 'sessionSources'> & { src?: HitSource }, sentBefore = false, session?: string): number | undefined {
    const key = `${f.type}\u0000${f.key}`; // the same bytes under another type are shown as that type
    const now = new Date().toISOString();
    const sid = sessionOf(session);
    const known = this.#byKey.get(key);
    if (known !== undefined) {
      const item = this.#items.get(known)!;
      this.#items.delete(known);
      this.#items.set(known, item);
      if (held) {
        const { src, ...h } = held;
        const sessions = withSession(item.held.sessions, sid);
        const sources = withSource(item.held.sources, src);
        const sessionSources = withSessionSource(item.held.sessionSources, sessions, sid, src);
        item.held = { ...h, times: item.held.times + 1, last: now, ...(sessions && { sessions }), ...(sources && { sources }), ...(sessionSources && { sessionSources }) };
      }
      else if (item.held.pending) {
        this.#drop(known, item);
        return undefined;
      }
      else item.sent = true;
      if (sentBefore) item.sent = true;
      return known;
    }
    if (!held) return undefined;
    // Its own memory: a string sliced out of the request body could keep the whole body alive, and
    // a small Buffer.from() would pin a slab of Node's shared pool.
    const data = Buffer.allocUnsafeSlow(Buffer.byteLength(f.data, 'base64'));
    const len = data.write(f.data, 'base64');
    if (len > this.limit) return undefined;
    for (const [id, old] of this.#items) {
      if (this.#total + len <= this.limit) break;
      this.#drop(id, old);
    }
    const id = ++this.#seq;
    const { src, ...h } = held;
    this.#items.set(id, { id, time: now, type: f.type, bytes: len, data: data.subarray(0, len), key, held: { ...h, times: 1, last: now, ...(sid && { sessions: [sid] }), ...(src && { sources: [src] }), ...(sid && src && { sessionSources: { [sid]: [src] } }) }, ...(sentBefore && { sent: true as const }) });
    this.#byKey.set(key, id);
    this.#total += len;
    return id;
  }

  get(id: number): (SentFile & { data: Buffer }) | undefined {
    return this.#items.get(id);
  }

  /** The files inspection kept from going, latest first. Their bytes stay behind get(). */
  held(): HeldFile[] {
    return [...this.#items.values()]
      .sort((a, b) => b.held.last.localeCompare(a.held.last) || b.id - a.id)
      .map(({ id, time, type, bytes, held, sent }) => ({ id, time, type, bytes, held, ...(sent && { sent }) }));
  }

  /** Ids still kept, for the page to know which links still open. */
  ids(): number[] {
    return [...this.#items.keys()];
  }

  get total(): number {
    return this.#total;
  }

  clear(): void {
    this.#items.clear();
    this.#byKey.clear();
    this.#total = 0;
  }

  #drop(id: number, f: { data: Buffer; key: string }): void {
    this.#items.delete(id);
    this.#byKey.delete(f.key);
    this.#total -= f.data.length;
  }
}
