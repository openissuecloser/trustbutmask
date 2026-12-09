// Encrypted vault file (AES-256-GCM). The key is kept elsewhere (src/keystore.ts), so the
// file alone reveals nothing. Reset: delete the file (and the key).

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Slot } from './vault.ts';

/**
 * Which numbering the labels are in, kept across restarts: epoch changes when every value is
 * forgotten or the vault is new, kinds[K] when kind K is forgotten whole (its labels count from 1
 * again). Random ids, nothing about the values. The stats file records the one its exposed secrets
 * were listed under, and drops them when the two differ (a renumbering whose stats save failed).
 */
export interface Numbering {
  epoch?: string;
  kinds?: Record<string, string>;
  /** The file is there but could not be read: the numbering is unknown, not "none". */
  unreadable?: true;
}

/** One kind's numbering as a string; empty before any was kept (older installs keep their lists). */
export function numberingOf(n: Numbering | undefined, kind: string): string | null {
  if (n?.unreadable) return null;
  const e = n?.epoch ?? '';
  const k = n?.kinds?.[kind] ?? '';
  return e || k ? `${e}/${k}` : '';
}

/** A key for one use beside the vault (src/shadow-store.ts, src/held-store.ts), derived from the vault's (HKDF; the input is a uniform 32-byte key, so no salt). */
export function deriveKey(vaultKey: Buffer, use: 'shadow-file' | 'shadow-reject' | 'held-files'): Buffer {
  return Buffer.from(hkdfSync('sha256', vaultKey, Buffer.alloc(0), `trustbutmask ${use}`, 32));
}

/** Plain JSON beside the vault, not inside it: the vault file's format stays as older versions read it. */
export const numberingPath = (vaultPath: string): string => join(dirname(vaultPath), 'numbering.json');

export class VaultFile {
  #path: string;
  #key: Buffer;

  constructor(path: string, key: Buffer) {
    this.#path = path;
    this.#key = key;
  }

  /** A key of its own for a file kept beside the vault (src/shadow-store.ts): derived, never the vault's key itself. */
  deriveKey(use: 'shadow-file' | 'shadow-reject' | 'held-files'): Buffer {
    return deriveKey(this.#key, use);
  }

  /** The numbering in effect: {} when there is no file, { unreadable } when it cannot be read. */
  numbering(): Numbering {
    const path = numberingPath(this.#path);
    if (!existsSync(path)) return {};
    try {
      const d = JSON.parse(readFileSync(path, 'utf8'));
      const epoch = typeof d?.epoch === 'string' ? d.epoch : undefined;
      const kinds = d?.kinds && typeof d.kinds === 'object' && !Array.isArray(d.kinds)
        ? Object.fromEntries(Object.entries(d.kinds).filter((e): e is [string, string] => typeof e[1] === 'string'))
        : undefined;
      return { ...(epoch ? { epoch } : {}), ...(kinds ? { kinds } : {}) };
    } catch {
      return { unreadable: true };
    }
  }

  /** A new numbering for one kind, or for all (no kind). Returns it; throws if it cannot be written. */
  renumber(kind?: string): Numbering {
    // An unreadable file starts over from none: kept, its mark would make the new numbering unknown too.
    const read = this.numbering();
    const now: Numbering = read.unreadable ? {} : read;
    const n: Numbering = kind ? { ...now, kinds: { ...now.kinds, [kind]: randomUUID() } } : { epoch: randomUUID() };
    const path = numberingPath(this.#path);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(n), { mode: 0o600 });
    renameSync(tmp, path);
    return n;
  }

  load(): Slot[] {
    if (!existsSync(this.#path)) return [];
    const buf = readFileSync(this.#path);
    // A file cut short would otherwise pass a shorter tag: 16 bytes or nothing.
    if (buf.length < 28) throw new Error('vault file: too short');
    const decipher = createDecipheriv('aes-256-gcm', this.#key, buf.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(buf.subarray(12, 28));
    const json = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
    return JSON.parse(json) as Slot[];
  }

  save(slots: Slot[]): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(slots), 'utf8'), cipher.final()]);
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.tmp`;
    // Flushed to disk before the rename, and the rename itself after: a power loss right after a
    // save must leave the old file or the new one, never an empty vault.bin the server refuses.
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeFileSync(fd, Buffer.concat([iv, cipher.getAuthTag(), data])); // loops until all is written (writeSync may stop short on a full disk)
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.#path);
    // Past the rename the save has happened: nothing below may throw, or the caller would think the
    // file unchanged and keep memory as it was. Some systems cannot open or sync a directory.
    try {
      const dir = openSync(dirname(this.#path), 'r');
      try {
        fsyncSync(dir);
      } finally {
        closeSync(dir);
      }
    } catch {
      // the file itself is on disk
    }
  }
}
