// Shadow mode's candidates on disk (docs/model-shadow.md "저장"): shadow.bin beside the vault,
// AES-256-GCM like it (src/store.ts) under a key of its own derived from the vault's (HKDF, so the
// two files never share one key). A candidate is a value that went out unmasked plus the sent text
// around it, which may hold other values the rules missed: the file is as sensitive as the vault.
//
// - Rejected values ("이름 아님", "주소 아님", "조직 아님", "비밀값 아님", "내부 번호 아님") are kept as an HMAC under another derived key, never as values:
//   enough to keep one from coming back as a candidate. Korean names are few, so the HMAC protects
//   them only while the key stays secret.
// - Observation only: a file that cannot be read is dropped with a warning, never a reason to stop
//   the proxy; a save that fails is retried at the next change.
// - Address, organization, secret and internal number candidates are kept in arrays of their own
//   (addressCandidates, orgCandidates, secretCandidates, idCandidates), with no kind on them: a
//   version from before them keeps what it can read and ignores the rest, where it would have read
//   one in candidates as a name (and masked it as one).

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { validSessionSources, validSourceList } from './sources.ts';
import { TALLY_KEYS, type ShadowCandidate, type ShadowContext, type ShadowTally } from './shadow-watch.ts';
import type { SpanKind } from './shadow.ts';
import { validSessionList } from './stats.ts';
import { deriveKey } from './store.ts';

export { deriveKey };

export const shadowPath = (vaultPath: string): string => join(dirname(vaultPath), 'shadow.bin');

/**
 * What is kept: the candidates (oldest first), the HMACs of values judged wrong, and counts of the
 * judgments: of names under tally (its name from before addresses), of the other kinds under
 * <kind>Tally.
 */
export interface ShadowState {
  candidates: ShadowCandidate[];
  rejected: string[];
  tally?: ShadowTally;
  addressTally?: ShadowTally;
  orgTally?: ShadowTally;
  secretTally?: ShadowTally;
  idTally?: ShadowTally;
}

/** The kinds kept apart from the names, each in <kind>Candidates with its judgments in <kind>Tally. */
const APART: readonly Exclude<SpanKind, 'name'>[] = ['address', 'org', 'secret', 'id'];

const CONTEXTS: ReadonlySet<string> = new Set<ShadowContext>(['prose', 'code', 'data', 'doc', 'command', 'other']);

export const rejectMac = (key: Buffer, value: string): string => createHmac('sha256', key).update(value, 'utf8').digest('base64');

function validCandidate(c: unknown): c is ShadowCandidate {
  const x = c as Record<string, unknown> | null;
  return (
    typeof x === 'object' && x !== null &&
    typeof x.value === 'string' && x.value.length > 0 && x.value.length <= 64 &&
    (x.kind === undefined || (APART as readonly unknown[]).includes(x.kind)) &&
    typeof x.context === 'string' && CONTEXTS.has(x.context) &&
    typeof x.score === 'number' && Number.isFinite(x.score) &&
    typeof x.before === 'string' && x.before.length <= 200 &&
    typeof x.after === 'string' && x.after.length <= 200 &&
    typeof x.at === 'number' && Number.isFinite(x.at) &&
    typeof x.last === 'number' && Number.isFinite(x.last) &&
    Number.isInteger(x.seen) && (x.seen as number) > 0 &&
    (x.verdict === undefined || x.verdict === 'name' || x.verdict === 'unsure')
  );
}

/** Counts by context and judgment: what is known of them, as non-negative integers. */
function validTally(t: unknown): ShadowTally {
  const out: ShadowTally = {};
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return out;
  for (const [ctx, counts] of Object.entries(t)) {
    if (!CONTEXTS.has(ctx) || typeof counts !== 'object' || counts === null) continue;
    const row: Record<string, number> = {};
    for (const k of TALLY_KEYS) {
      const v = (counts as Record<string, unknown>)[k];
      if (Number.isInteger(v) && (v as number) > 0) row[k] = v as number;
    }
    if (Object.keys(row).length) out[ctx as ShadowContext] = row;
  }
  return out;
}

/** The fields of a candidate this version knows, and its kind (absent: a name). */
const candidate = (c: ShadowCandidate, kind: ShadowCandidate['kind']): ShadowCandidate => {
  const sessions = validSessionList(c.sessions); // shadow-watch.ts ShadowCandidate.sessions
  const sources = validSourceList(c.sources); // a source this version does not know goes alone
  const sessionSources = validSessionSources(c.sessionSources, sessions); // for the sessions kept only
  return { value: c.value, ...(kind && { kind }), context: c.context, ...(sources && { sources }), score: c.score, before: c.before, after: c.after, at: c.at, last: c.last, seen: c.seen, ...(c.verdict && { verdict: c.verdict }), ...(sessions && { sessions }), ...(sessionSources && { sessionSources }) };
};

export class ShadowFile {
  readonly #path: string;
  readonly #key: Buffer;

  constructor(path: string, fileKey: Buffer) {
    this.#path = path;
    this.#key = fileKey;
  }

  get path(): string {
    return this.#path;
  }

  /** The kept state, empty when there is no file. Throws when the file cannot be decrypted or read. */
  load(): ShadowState {
    if (!existsSync(this.#path)) return { candidates: [], rejected: [], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} };
    const buf = readFileSync(this.#path);
    if (buf.length < 28) throw new Error('shadow file: too short');
    const decipher = createDecipheriv('aes-256-gcm', this.#key, buf.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(buf.subarray(12, 28));
    const d = JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8'));
    if (d?.v !== 1 || !Array.isArray(d.candidates) || !Array.isArray(d.rejected)) throw new Error('shadow file: unknown shape');
    return {
      // Kept by shape: a file from a later version keeps what this one can read. Every kind
      // together again, by when last seen (the order they were kept in, near enough).
      candidates: [
        ...d.candidates.filter(validCandidate).map((c: ShadowCandidate) => candidate(c, c.kind)),
        ...APART.flatMap((kind) => (Array.isArray(d[`${kind}Candidates`]) ? d[`${kind}Candidates`] : []).filter(validCandidate).map((c: ShadowCandidate) => candidate(c, kind))),
      ].sort((a, b) => a.last - b.last),
      rejected: d.rejected.filter((r: unknown): r is string => typeof r === 'string' && r.length === 44),
      tally: validTally(d.tally),
      addressTally: validTally(d.addressTally),
      orgTally: validTally(d.orgTally),
      secretTally: validTally(d.secretTally),
      idTally: validTally(d.idTally),
    };
  }

  save(state: ShadowState): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    const { candidates, ...rest } = state;
    const names = candidates.filter((c) => !(APART as readonly unknown[]).includes(c?.kind)); // anything else as it is: load leaves out what it cannot read
    const apart = Object.fromEntries(APART.map((kind) => [`${kind}Candidates`, candidates.filter((c) => c?.kind === kind).map(({ kind: _, ...c }) => c)]));
    const data = Buffer.concat([cipher.update(JSON.stringify({ v: 1, ...rest, candidates: names, ...apart }), 'utf8'), cipher.final()]);
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.tmp`;
    // A temp file left behind would keep its own mode: made anew, 0600.
    rmSync(tmp, { force: true });
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeFileSync(fd, Buffer.concat([iv, cipher.getAuthTag(), data]));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.#path);
    syncDir(dirname(this.#path));
  }

  /**
   * Deletes the file (a new vault, 모두 잊기, an empty state): nothing kept is no file at all, and
   * the folder is synced so a power cut right after does not bring the old file back.
   */
  remove(): void {
    rmSync(this.#path, { force: true });
    rmSync(`${this.#path}.tmp`, { force: true });
    syncDir(dirname(this.#path));
  }
}

function syncDir(dir: string): void {
  try {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // some systems cannot open or sync a directory; the file itself is on disk
  }
}
