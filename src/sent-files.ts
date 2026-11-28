// Images and PDFs sent uninspected (allowBinary), kept in memory so the dashboard can show them.
// Never written to disk, gone on restart, emptied with the recent requests. Only files a recent
// request still links to are kept, and the total size is bounded: a few PDFs can be tens of MB.

export const SENT_FILES_LIMIT = 100 * 1024 * 1024;

export interface SentFile {
  id: number;
  time: string;
  type: string; // one of the API's media types, or "other"
  bytes: number;
}

export class SentFiles {
  readonly limit: number;
  /** Map order is age: re-sending a file moves it to the end, the first entries go first. */
  #items = new Map<number, SentFile & { data: Buffer; key: string }>();
  #byKey = new Map<string, number>();
  #total = 0;
  #seq = 0;

  constructor(limit = SENT_FILES_LIMIT) {
    this.limit = limit;
  }

  /**
   * Keeps one file, returning its id, or undefined when it alone is over the limit. `key` (the
   * ledger's hash of the base64) finds a file kept already: a fresh ledger counts it again.
   */
  add(f: { type: string; data: string; key: string }): number | undefined {
    const key = `${f.type}\u0000${f.key}`; // the same bytes under another type are shown as that type
    const known = this.#byKey.get(key);
    if (known !== undefined) {
      const item = this.#items.get(known)!;
      this.#items.delete(known);
      this.#items.set(known, item);
      return known;
    }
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
    this.#items.set(id, { id, time: new Date().toISOString(), type: f.type, bytes: len, data: data.subarray(0, len), key });
    this.#byKey.set(key, id);
    this.#total += len;
    return id;
  }

  get(id: number): (SentFile & { data: Buffer }) | undefined {
    return this.#items.get(id);
  }

  /** Ids still kept, for the page to know which links still open. */
  ids(): number[] {
    return [...this.#items.keys()];
  }

  get total(): number {
    return this.#total;
  }

  /** Drops every file not in `ids`: no recent request links to it any more. */
  retain(ids: Set<number>): void {
    for (const [id, f] of this.#items) if (!ids.has(id)) this.#drop(id, f);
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
