// Temporary folders for tests, removed when the test file's process exits (node --test runs each
// file in its own process). Folders a test made read-only are made writable again first.
import { chmodSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made: string[] = [];

export function tempDir(prefix = 'trustbutmask-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

function writable(dir: string): void {
  try {
    chmodSync(dir, 0o700);
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) writable(join(dir, e.name));
  } catch {
    // gone already, or not ours to change
  }
}

process.on('exit', () => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      writable(dir);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // leave it; the OS empties the temp folder eventually
      }
    }
  }
});
