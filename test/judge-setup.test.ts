import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chooseJudgeModel, chosenJudgeModel, DEFAULT_JUDGE_MODEL, fetchPinned, JUDGE_MODELS, judgeDir, judgeExe, judgeModelFile, judgeRunDir, LLAMA_BUILD, LLAMA_BUILDS, matchesPinned, type PinnedFile } from '../src/judge-files.ts';
import { ModelFetchError } from '../src/shadow-models.ts';
import { tempDir } from './tmp.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

test('judge files: the build and each model pinned by URL, size and SHA-256; the model folders in the state folder', () => {
  const files = [...Object.values(LLAMA_BUILDS), ...Object.values(JUDGE_MODELS).map((m) => m.file)];
  for (const f of files) {
    assert.match(f!.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(f!.size) && f!.size > 0);
  }
  for (const f of Object.values(LLAMA_BUILDS)) assert.ok(f!.url.startsWith(`https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_BUILD}/`), f!.url);
  // At a revision (a commit), not a branch that can move.
  for (const m of Object.values(JUDGE_MODELS)) assert.match(m.file.url, /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/[^/]+\.gguf$/);
  assert.deepEqual(Object.keys(LLAMA_BUILDS).sort(), ['darwin-arm64', 'linux-arm64', 'linux-x64']);
  assert.equal(DEFAULT_JUDGE_MODEL, 'gemma-4-12b');
  assert.equal(judgeDir('/home/u'), '/home/u/.local/state/trustbutmask/judge');
  assert.equal(judgeExe('/j'), `/j/llama-${LLAMA_BUILD}/llama-server`);
  assert.equal(judgeModelFile('gemma-4-12b', '/j'), '/j/models/gemma-4-12b.gguf');
  assert.equal(judgeRunDir('/j'), '/j/run');
});

test('judge files: the model set up last is the one used; none, or a name not known, is the default', () => {
  const dir = tempDir();
  assert.equal(chosenJudgeModel(dir), DEFAULT_JUDGE_MODEL);
  chooseJudgeModel('gemma-4-26b-a4b', dir);
  assert.equal(chosenJudgeModel(dir), 'gemma-4-26b-a4b');
  assert.equal(statSync(join(dir, 'model')).mode & 0o777, 0o600);
  writeFileSync(join(dir, 'model'), 'constructor\n');
  assert.equal(chosenJudgeModel(dir), DEFAULT_JUDGE_MODEL);
});

const body = Buffer.from('a model, as far as this test goes');
const pinned: PinnedFile = { url: 'https://example.test/files/model.gguf', sha256: sha(body), size: body.length };
const serve = (data: Buffer | string, headers: Record<string, string> = {}) => (async () => new Response(typeof data === 'string' ? data : new Uint8Array(data), { headers })) as typeof fetch;

test('judge files: a file is kept only when its size and hash are the pinned ones, written 0600 through a temporary name', async () => {
  const dir = tempDir();
  const path = join(dir, 'model.gguf');
  const seen: number[] = [];
  await fetchPinned(pinned, path, { fetch: serve(body), progress: (n) => seen.push(n) });
  assert.deepEqual(readFileSync(path), body);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(seen.at(-1), body.length);
  assert.equal(await matchesPinned(path, pinned), true);
  assert.equal(await matchesPinned(path, { ...pinned, sha256: sha('other') }), false);
  assert.equal(await matchesPinned(join(dir, 'none'), pinned), false);

  for (const [what, get, why] of [
    ['another file of the same size', serve(Buffer.alloc(body.length, 'x')), '해시가 고정해 둔 것과 달라 버렸습니다'],
    ['a longer one', serve(Buffer.concat([body, body])), '해시가 고정해 둔 것과 달라 버렸습니다'],
    ['a size told that is not the pinned one', serve(body, { 'content-length': '3' }), '크기가 고정해 둔 것과 달라 받지 않았습니다'],
    ['an HTTP error', (async () => new Response('no', { status: 404 })) as typeof fetch, '받지 못했습니다(HTTP 404)'],
  ] as const) {
    const to = join(dir, 'bad.gguf');
    await assert.rejects(fetchPinned(pinned, to, { fetch: get }), (err: Error) => err instanceof ModelFetchError && err.message === `model.gguf: ${why}`, what);
    assert.equal(existsSync(to) || existsSync(`${to}.tmp`), false, what);
  }
});

test('judge files: a download that stops sending is given up after the stall time', async () => {
  const dir = tempDir();
  const stalled = (async (_url: string, init?: RequestInit) =>
    new Response(new ReadableStream({
      start(c) {
        c.enqueue(body.subarray(0, 4));
        init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
      },
    }))) as typeof fetch;
  await assert.rejects(fetchPinned(pinned, join(dir, 'm.gguf'), { fetch: stalled, stallMs: 100 }), (err: Error) => err instanceof ModelFetchError && /끊겼습니다/.test(err.message));
  assert.equal(existsSync(join(dir, 'm.gguf.tmp')), false);
});

test('judge-setup: refuses unknown options and models before fetching anything', () => {
  const home = tempDir();
  const run = (args: string[]) => spawnSync(process.execPath, [join(root, 'scripts', 'judge-setup.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, TRUSTBUTMASK_TEST_LANGUAGE: 'ko' } });
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /npm run judge-setup/);
  assert.match(help.stdout, /gemma-4-12b, gemma-4-26b-a4b/);
  assert.equal(run(['--fast']).status, 1);
  const bad = run(['--model', 'constructor']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /gemma-4-12b, gemma-4-26b-a4b/);
  assert.equal(existsSync(join(home, '.local')), false, 'nothing written');
});

test('judge files: a write that fails (a full disk) is said as such, the file closed once and nothing left', async () => {
  const dir = tempDir();
  const write = fs.writeSync;
  fs.writeSync = (() => {
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  }) as typeof fs.writeSync;
  syncBuiltinESMExports();
  try {
    await assert.rejects(fetchPinned(pinned, join(dir, 'm.gguf'), { fetch: serve(body) }), (err: Error) => err instanceof ModelFetchError && err.message === 'model.gguf: 받은 것을 파일에 쓰지 못했습니다(ENOSPC). 디스크 공간을 확인하세요');
  } finally {
    fs.writeSync = write;
    syncBuiltinESMExports();
  }
  assert.equal(existsSync(join(dir, 'm.gguf')) || existsSync(join(dir, 'm.gguf.tmp')), false);
});
