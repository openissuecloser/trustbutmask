// The judge server's files (docs/context-block.md "기록만 하는 단계 설계"): llama.cpp's build and a
// Gemma 4 GGUF model, fetched by `npm run judge-setup` from where their authors publish them, each
// checked against a pinned SHA-256 before it is kept. Nothing of them is in this repository, and
// nothing is published again: the user's computer fetches the authors' own files.
//
// They live in the state folder (judge/), which Claude Code may not edit (install.mjs guardRules);
// the hashes are checked at setup, as for shadow mode's models (src/shadow-models.ts).

import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { t } from '../hooks/i18n.mjs';
import { ModelFetchError } from './shadow-models.ts';

export interface PinnedFile {
  url: string;
  sha256: string;
  size: number;
}

/** llama.cpp's release the judge runs: the build measured (docs/context-block.md "측정 방법"). */
export const LLAMA_BUILD = 'b13410';
const release = (asset: string, sha256: string, size: number): PinnedFile => ({ url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_BUILD}/${asset}`, sha256, size });

/** The build for each system and processor this release has a CPU build for (MIT; its digests as GitHub lists them). */
export const LLAMA_BUILDS: Partial<Record<`${NodeJS.Platform}-${string}`, PinnedFile>> = {
  'darwin-arm64': release(`llama-${LLAMA_BUILD}-bin-macos-arm64.tar.gz`, '1a1572312d5a2adcda7b51eecc0c61724e9a73cf8d77f07f68a44685e5f9f210', 17717637),
  // Not measured on Linux (docs/context-block.md "구현할 때 정할 것").
  'linux-x64': release(`llama-${LLAMA_BUILD}-bin-ubuntu-x64.tar.gz`, '348834bf57fa157ce90e2e9954466222961b827b881071cec9117974dcdd55c4', 24616693),
  'linux-arm64': release(`llama-${LLAMA_BUILD}-bin-ubuntu-arm64.tar.gz`, '714b39a55a1d3af3ceaae361646d2626f4eea2a27c878f816c98223f92962d4a', 20016107),
};

export interface JudgeModel {
  file: PinnedFile;
  license: string;
}

const hub = (repo: string, revision: string, file: string, sha256: string, size: number): PinnedFile => ({ url: `https://huggingface.co/${repo}/resolve/${revision}/${file}`, sha256, size });

/**
 * The models measured (docs/context-block.md "처음 보는 회사"), at the revision of their
 * repository the measured file is in. 12B is the default, on 16GB computers too (2026-12-30);
 * 26B-A4B is for computers with 32GB or more, chosen at setup.
 */
export const JUDGE_MODELS: Record<string, JudgeModel> = {
  'gemma-4-12b': { file: hub('unsloth/gemma-4-12b-it-GGUF', 'fc034cfff751157913579611efad8462ac1be606', 'gemma-4-12b-it-Q4_K_M.gguf', '0a270ec9fe6b34f4a0d33992b6135117b484ebc4766ab76b51d4ae8c457e4c42', 7121861440), license: 'Apache-2.0' },
  'gemma-4-26b-a4b': { file: hub('unsloth/gemma-4-26B-A4B-it-GGUF', 'c099eb48e663fd284577b04978a94ffccb261841', 'gemma-4-26B-A4B-it-UD-Q4_K_M.gguf', 'f2c28b3dc4776931ac6f879e11f203dec637ea0f14267a86ec8f6165f63f293f', 16947541728), license: 'Apache-2.0' },
};
export const DEFAULT_JUDGE_MODEL = 'gemma-4-12b';

/** The judge's folder in the state folder, and what is in it. */
export const judgeDir = (home = homedir()): string => join(home, '.local', 'state', 'trustbutmask', 'judge');
export const judgeExe = (dir = judgeDir()): string => join(dir, `llama-${LLAMA_BUILD}`, 'llama-server');
export const judgeModelFile = (name: string, dir = judgeDir()): string => join(dir, 'models', `${name}.gguf`);
/** The socket's folder, the only one the server may write in. */
export const judgeRunDir = (dir = judgeDir()): string => join(dir, 'run');
const chosenFile = (dir: string) => join(dir, 'model');

/** The model set up last (judge-setup writes its name), or the default when none was. */
export function chosenJudgeModel(dir = judgeDir()): string {
  try {
    const name = readFileSync(chosenFile(dir), 'utf8').trim();
    return Object.hasOwn(JUDGE_MODELS, name) ? name : DEFAULT_JUDGE_MODEL;
  } catch {
    return DEFAULT_JUDGE_MODEL;
  }
}

export function chooseJudgeModel(name: string, dir = judgeDir()): void {
  const tmp = `${chosenFile(dir)}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  writeSync(fd, `${name}\n`);
  closeSync(fd);
  renameSync(tmp, chosenFile(dir));
}

/** Whether the file at path is the pinned one (its size, then its hash read as a stream: a model is gigabytes). */
export async function matchesPinned(path: string, f: PinnedFile): Promise<boolean> {
  try {
    if (statSync(path).size !== f.size) return false;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return hash.digest('hex') === f.sha256;
  } catch {
    return false;
  }
}

export interface FetchPinnedOptions {
  fetch?: typeof globalThis.fetch;
  /** Gives up when no byte has come for this long (default a minute): a model takes as long as the line needs. */
  stallMs?: number;
  /** Bytes so far, as they come. */
  progress?: (bytes: number) => void;
}

/**
 * The file at f.url into path, kept only when its size and SHA-256 are the pinned ones. Read as it
 * comes, stopped past the pinned size and hashed on the way; written to path.tmp (0600) and moved
 * into place at the end. Throws ModelFetchError.
 */
export async function fetchPinned(f: PinnedFile, path: string, opts: FetchPinnedOptions = {}): Promise<void> {
  const get = opts.fetch ?? globalThis.fetch;
  const stallMs = opts.stallMs ?? 60_000;
  const tmp = `${path}.tmp`;
  const name = f.url.slice(f.url.lastIndexOf('/') + 1);
  const fail = (why: string): never => {
    rmSync(tmp, { force: true });
    throw new ModelFetchError(`${name}: ${why}`);
  };
  const abort = new AbortController();
  let stall = setTimeout(() => abort.abort(), stallMs);
  const fed = () => {
    clearTimeout(stall);
    stall = setTimeout(() => abort.abort(), stallMs);
  };
  try {
    let res: Response;
    try {
      res = await get(f.url, { signal: abort.signal });
    } catch (err) {
      return fail(t('models.fetchFailed', (err as { cause?: { code?: string } }).cause?.code ?? (err as Error).name));
    }
    if (!res.ok || !res.body) return fail(t('models.fetchFailed', `HTTP ${res.status}`));
    const told = Number(res.headers.get('content-length'));
    if (told && told !== f.size) {
      await res.body.cancel().catch(() => {});
      return fail(t('models.size'));
    }
    rmSync(tmp, { force: true }); // made anew, 0600
    const fd = openSync(tmp, 'w', 0o600);
    const hash = createHash('sha256');
    let size = 0;
    // Why it stopped, said once the file is closed (in one place: closed twice, the second close
    // would throw EBADF in place of the reason).
    let why: string | undefined;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        fed();
        size += chunk.length;
        if (size > f.size) break;
        hash.update(chunk);
        try {
          // All of it: a write can take less than it was given (a disk filling up).
          for (let at = 0; at < chunk.length; ) at += writeSync(fd, chunk, at);
        } catch (err) {
          // A full disk (ENOSPC) is not a cut line: said as the writing that failed.
          why = t('models.write', (err as NodeJS.ErrnoException).code ?? (err as Error).name);
          break;
        }
        opts.progress?.(size);
      }
    } catch (err) {
      why = t('models.cut', (err as Error).name);
    }
    closeSync(fd);
    if (why) return fail(why);
    if (size !== f.size || hash.digest('hex') !== f.sha256) return fail(t('models.hash'));
    renameSync(tmp, path);
  } finally {
    clearTimeout(stall);
  }
}
