// The detection models shadow mode can use (docs/model-shadow.md "모델 고르기와 라이선스"), fetched by
// `npm run shadow-setup` from Hugging Face at a pinned revision, each file checked against its
// SHA-256 before it is kept. Nothing of a model is in this repository, and nothing is published
// again: the user's computer fetches the author's own files.
//
// The repository is found by its exact name through the Hub's search (its owner is not written
// here) and the revision and hashes pin what is kept, so another repository by that name cannot
// serve files that pass (fetchModel). The hashes are checked at setup; afterwards the files rely
// on the folder's protection (install.mjs guardRules: the state folder is not editable by Claude Code).

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface ShadowModelFile {
  from: string; // the file's name in the model repository
  to: string; // the name shadow.py reads (model.onnx, tokenizer.json, config.json) or kept beside it
  sha256: string;
  size: number;
}

export interface ShadowModelSpec {
  name: string; // the repository's name without its owner, searched exactly
  revision: string; // a commit of that repository
  license: string;
  files: ShadowModelFile[];
}

export const SHADOW_MODELS: Record<string, ShadowModelSpec> = {
  // veil-pii-ko-small-3: 7.75M, distilled from veil-pii-ko-lite on KoELECTRA-small-v3. Apache-2.0;
  // KoELECTRA-v3's pretraining corpus (모두의 말뭉치) asks for approval before results are made
  // public, which has not been confirmed (docs/pii-models.md "말뭉치 라이선스"). Measured:
  // names 0.84 / 0.89 (3+ syllables), data and document files 51%, 14 ms per 1,000 chars.
  'veil-small': {
    name: 'veil-pii-ko-small-3',
    revision: '262f0b3bdc1d5d2fed0e171ec26a6e985a034870',
    license: 'Apache-2.0',
    files: [
      { from: 'model.fp32.onnx', to: 'model.onnx', sha256: 'ae2b9ecd35189ad3881dd2bd24a33f993361f3121a4cba9f2cebdb73b47544a0', size: 31147754 },
      { from: 'tokenizer.json', to: 'tokenizer.json', sha256: 'd5c7a9a8996aca4fee55a3664381b012bd7dbb3e190061b2591c02502b7171b6', size: 814850 },
      { from: 'config.json', to: 'config.json', sha256: '3f57c6b11a51d5946cd4f5f5e3dde73c2689bd87afafab5f534dae70e95fd29c', size: 1504 },
      { from: 'LICENSE', to: 'LICENSE', sha256: '3ddf9be5c28fe27dad143a5dc76eea25222ad1dd68934a047064e56ed2fa40c5', size: 11560 },
      { from: 'NOTICE', to: 'NOTICE', sha256: 'b4088740fa83b2ba714b16becf728535b3bf04caaa188fc935a8b14f2de7b1d4', size: 1319 },
    ],
  },
};

export const DEFAULT_SHADOW_MODEL = 'veil-small';

/** Where a model is kept: beside the inspector's venv, in the state folder the sandbox hides, given back read-only (sandbox.ts reads). */
export const shadowModelDir = (name: string): string => join(homedir(), '.local', 'state', 'trustbutmask', 'models', name);

/** Why fetching a model stopped: in words for the setup's message (no value of anything in them). */
export class ModelFetchError extends Error {}

export interface FetchModelOptions {
  fetch?: typeof globalThis.fetch;
  /** Each file kept, for the setup's progress lines. */
  kept?: (file: ShadowModelFile) => void;
  /** Per file, from the request to its last byte (default 10 minutes). */
  timeoutMs?: number;
}

const HUB = 'https://huggingface.co';
const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

/**
 * The model's files into dir, each kept only when its size and SHA-256 are the pinned ones. A file
 * already there and matching stays; one that does not is fetched again. Returns how many were
 * fetched (0: all were there). Throws ModelFetchError.
 *
 * The repository is every one named exactly spec.name in the Hub's search (owner/name, nothing
 * deeper) that has the pinned revision; each in turn until one serves files that match, so a
 * repository of the same name listed first only costs a try. A body is read as it comes, stopped
 * past the pinned size, and hashed on the way: nothing larger than the file is held.
 */
export async function fetchModel(spec: ShadowModelSpec, dir: string, opts: FetchModelOptions = {}): Promise<number> {
  const get = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 600_000;
  const matches = (f: ShadowModelFile) => {
    try {
      const buf = readFileSync(join(dir, f.to));
      return buf.length === f.size && sha256(buf) === f.sha256;
    } catch {
      return false;
    }
  };
  const missing = spec.files.filter((f) => !matches(f));
  if (!missing.length) return 0;
  const repos = await candidates(spec, get);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let last: ModelFetchError | undefined;
  for (const repo of repos) {
    try {
      for (const f of missing) {
        if (matches(f)) continue; // from the repository tried before
        await fetchFile(get, `${HUB}/${repo}/resolve/${spec.revision}/${f.from}`, f, join(dir, f.to), timeoutMs);
        opts.kept?.(f);
      }
      return missing.length;
    } catch (err) {
      if (!(err instanceof ModelFetchError)) throw err;
      last = err;
    }
  }
  throw last ?? new ModelFetchError('받을 수 있는 저장소가 없습니다');
}

async function candidates(spec: ShadowModelSpec, get: typeof globalThis.fetch): Promise<string[]> {
  let list: unknown;
  try {
    const res = await get(`${HUB}/api/models?search=${encodeURIComponent(spec.name)}&limit=100`, { signal: AbortSignal.timeout(30_000) });
    list = res.ok ? await res.json() : undefined;
  } catch {
    list = undefined;
  }
  if (!Array.isArray(list)) throw new ModelFetchError('Hugging Face에서 모델을 찾지 못했습니다. 인터넷 연결을 확인하세요(프록시를 거친다면 HTTPS_PROXY와 NODE_USE_ENV_PROXY=1을 함께 설정하세요. Node는 NODE_USE_ENV_PROXY 없이는 HTTPS_PROXY를 쓰지 않습니다)');
  const exact = list
    .map((m) => (m as { id?: unknown } | null)?.id)
    .filter((id): id is string => typeof id === 'string' && id.split('/').length === 2 && id.split('/')[1] === spec.name);
  // Only those with the pinned revision: a repository of the same name without it cannot serve the files.
  const withRevision: string[] = [];
  for (const id of exact) {
    try {
      const res = await get(`${HUB}/api/models/${id}/revision/${spec.revision}`, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) withRevision.push(id);
    } catch {
      // tried as not having it
    }
  }
  if (!withRevision.length) throw new ModelFetchError(`Hugging Face에 고정해 둔 ${spec.name} 모델이 없습니다. 내려갔거나 옮겨졌을 수 있습니다`);
  return withRevision;
}

async function fetchFile(get: typeof globalThis.fetch, url: string, f: ShadowModelFile, path: string, timeoutMs: number): Promise<void> {
  const tmp = `${path}.tmp`;
  const fail = (why: string): never => {
    rmSync(tmp, { force: true });
    throw new ModelFetchError(`${f.from}: ${why}`);
  };
  let res: Response;
  try {
    res = await get(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    return fail(`받지 못했습니다(${(err as { cause?: { code?: string } }).cause?.code ?? (err as Error).name})`);
  }
  if (!res.ok || !res.body) return fail(`받지 못했습니다(HTTP ${res.status})`);
  const told = Number(res.headers.get('content-length'));
  if (told && told !== f.size) {
    await res.body.cancel().catch(() => {});
    return fail('크기가 고정해 둔 것과 달라 받지 않았습니다');
  }
  rmSync(tmp, { force: true }); // made anew, 0600
  const fd = openSync(tmp, 'w', 0o600);
  const hash = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > f.size) break;
      hash.update(chunk);
      writeSync(fd, chunk);
    }
  } catch (err) {
    closeSync(fd);
    return fail(`받다가 끊겼습니다(${(err as Error).name})`);
  }
  closeSync(fd);
  if (size !== f.size || hash.digest('hex') !== f.sha256) return fail('해시가 고정해 둔 것과 달라 버렸습니다');
  renameSync(tmp, path);
}
