// The records of the images/PDFs inspection kept from going (src/sent-files.ts), on disk beside the
// vault as held-files.json, so the dashboard still lists them after a restart. Never the file or
// the values its text showed: a value goes by its label (when remembered) and by an HMAC under a
// key derived from the vault's (HKDF), with its kind and length. Plain JSON like stats.json, which
// holds labels and session ids as well; without the vault's key the HMACs say nothing of a value.
//
// - Observation only: a file that cannot be read is dropped with a warning, never a reason to stop
//   the proxy; a save that fails is retried at the next change (sent-files.ts).
// - A record or a field this version cannot read is left out alone, the rest kept (so a version
//   before covered images were kept drops their records and keeps the rest).

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LABEL_RE } from './detect.ts';
import type { HeldOutcome } from './sent-files.ts';
import { validSessionSources, validSourceList, type HitSource, type SessionSources } from './sources.ts';
import { validSessionList } from './stats.ts';

export const heldPath = (vaultPath: string): string => join(dirname(vaultPath), 'held-files.json');

/** Records kept, the latest held (or sent) last: past this the oldest go. */
export const HELD_RECORDS_MAX = 200;
/** Values kept per record, as many as inspection reports (mask.ts MAX_HITS). */
const HITS_MAX = 50;

/**
 * One value a held file showed. id: an HMAC of the value (SentFiles.hitId), the same for the same
 * value in any file and across restarts. label: its label when it was remembered as the record was
 * written; the dashboard uses it only while the vault still has that label for a value of this id
 * (a kind forgotten whole numbers its labels anew). kind, also: what inspection found it as.
 */
export interface HeldHitRecord {
  kind: string;
  also?: string[];
  id: string;
  length: number;
  label?: string;
}

/** One held file, as sent-files.ts keeps it, without its bytes or values. key: an HMAC of its type and bytes. */
export interface HeldRecord {
  key: string;
  time: string;
  type: string;
  bytes: number;
  outcome: HeldOutcome;
  found: Record<string, number>;
  failed?: string;
  times: number;
  last: string;
  sessions?: string[];
  sources?: HitSource[];
  sessionSources?: SessionSources;
  /** Covered only: how many boxes the covered picture covered (sent-files.ts Held.boxes). */
  boxes?: number;
  /** Covered only: the requests it went covered in (sent-files.ts Held.covers). */
  covers?: number;
  /** What the stats counted it as before it went covered, with its reason when not read (sent-files.ts Held.was). */
  was?: string[];
  sent?: true;
  /**
   * The ids of values no longer on the overview's warning: of a file sent, those it showed when the
   * user cleared the exposed secrets (SentFiles.ackSent; a value read in it later is not among them);
   * of any file, those the user let go as not secret (SentFiles.forget ack), so one held then and
   * sent once let go does not bring them back.
   */
  acked?: string[];
  hits: HeldHitRecord[];
}

const OUTCOMES: ReadonlySet<unknown> = new Set<HeldOutcome>(['shown', 'unread', 'blocked', 'covered']);
const KIND = /^[A-Z][A-Z_]{0,39}$/;
const LABEL = new RegExp(`^${LABEL_RE.source}$`);
const ID = /^[0-9a-f]{16}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
// Media types as the API names them (src/mask.ts), or "other"; a reason as inspect.ts words one.
const TYPE = /^(?:[a-z]+\/[a-z0-9.+-]{1,80}|other)$/;
const REASON = /^[a-z][a-z-]{0,39}$/;

const isTime = (x: unknown): x is string => typeof x === 'string' && x.length <= 40 && Number.isFinite(Date.parse(x));
const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) > 0;
/** A covered record's was: an outcome the stats count, with the reason it was not read when it was not. */
const WAS_MAX = 8;
const validWas = (w: unknown): w is string => {
  if (typeof w !== 'string') return false;
  const [outcome, reason, ...rest] = w.split(':');
  return !rest.length && ['shown', 'unread', 'blocked'].includes(outcome) && (reason === undefined || REASON.test(reason));
};

function validHit(h: unknown): HeldHitRecord | undefined {
  const x = h as Record<string, unknown> | null;
  if (typeof x !== 'object' || x === null) return undefined;
  if (typeof x.kind !== 'string' || !KIND.test(x.kind) || typeof x.id !== 'string' || !ID.test(x.id)) return undefined;
  if (!Number.isSafeInteger(x.length) || (x.length as number) < 1 || (x.length as number) > 100_000) return undefined;
  const also = Array.isArray(x.also) ? x.also.filter((k): k is string => typeof k === 'string' && KIND.test(k)).slice(0, 8) : [];
  const label = typeof x.label === 'string' && LABEL.test(x.label) ? x.label : undefined;
  return { kind: x.kind, ...(also.length && { also }), id: x.id, length: x.length as number, ...(label && { label }) };
}

function validFound(x: unknown): Record<string, number> | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const out: Record<string, number> = Object.create(null);
  for (const [k, v] of Object.entries(x)) if (KIND.test(k) && count(v)) out[k] = v;
  return out;
}

/** A record as this version reads it, or undefined when a field it needs is missing or malformed. */
export function validRecord(r: unknown): HeldRecord | undefined {
  const x = r as Record<string, unknown> | null;
  if (typeof x !== 'object' || x === null) return undefined;
  const found = validFound(x.found);
  if (
    typeof x.key !== 'string' || !KEY.test(x.key) ||
    !isTime(x.time) || !isTime(x.last) ||
    typeof x.type !== 'string' || !TYPE.test(x.type) ||
    !Number.isSafeInteger(x.bytes) || (x.bytes as number) < 0 ||
    !OUTCOMES.has(x.outcome) || !found || !count(x.times) || !Array.isArray(x.hits)
  ) return undefined;
  const sessions = validSessionList(x.sessions);
  const sources = validSourceList(x.sources);
  const sessionSources = validSessionSources(x.sessionSources, sessions);
  const failed = typeof x.failed === 'string' && REASON.test(x.failed) ? x.failed : undefined;
  const hits = x.hits.slice(0, HITS_MAX).map(validHit).filter((h): h is HeldHitRecord => h !== undefined);
  const covered = x.outcome === 'covered';
  const was = Array.isArray(x.was) ? [...new Set(x.was.filter(validWas))].slice(0, WAS_MAX) : [];
  const acked = Array.isArray(x.acked) ? [...new Set(x.acked.filter((id): id is string => typeof id === 'string' && ID.test(id)))].slice(0, HITS_MAX) : [];
  return {
    key: x.key, time: x.time, type: x.type, bytes: x.bytes as number, outcome: x.outcome as HeldOutcome, found,
    ...(failed && { failed }), ...(covered && count(x.boxes) && { boxes: x.boxes }), ...(covered && count(x.covers) && { covers: x.covers }), ...(was.length && { was }), times: x.times, last: x.last,
    ...(sessions && { sessions }), ...(sources && { sources }), ...(sessionSources && { sessionSources }),
    ...(x.sent === true && { sent: true as const }), ...(acked.length && { acked }), hits,
  };
}

export class HeldStore {
  readonly #path: string;
  /** The key the records' HMACs are made with (store.ts deriveKey 'held-files'). */
  readonly key: Buffer;

  constructor(path: string, key: Buffer) {
    this.#path = path;
    this.key = key;
  }

  get path(): string {
    return this.#path;
  }

  /** The records, oldest first; none when there is no file. Throws when the file cannot be read or parsed. */
  load(): HeldRecord[] {
    if (!existsSync(this.#path)) return [];
    const d = JSON.parse(readFileSync(this.#path, 'utf8'));
    if (d?.v !== 1 || !Array.isArray(d.files)) throw new Error('held files: unknown shape');
    const seen = new Set<string>();
    const out: HeldRecord[] = [];
    for (const r of d.files.slice(-HELD_RECORDS_MAX)) {
      const rec = validRecord(r);
      if (!rec || seen.has(rec.key)) continue;
      seen.add(rec.key);
      out.push(rec);
    }
    return out;
  }

  /** Writes the records (none: the file goes). Throws when it cannot. */
  save(records: HeldRecord[]): void {
    if (!records.length) return this.remove();
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.tmp`;
    // A temp file left behind would keep its own mode: made anew, 0600.
    rmSync(tmp, { force: true });
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ v: 1, files: records }));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.#path);
  }

  /** Deletes the file (a new vault, a reset, 모두 잊기). */
  remove(): void {
    rmSync(this.#path, { force: true });
    rmSync(`${this.#path}.tmp`, { force: true });
  }
}
