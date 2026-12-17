import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SHADOW_MODEL, fetchModel, ModelFetchError, SECOND_SHADOW_MODEL, SHADOW_MODELS, shadowModelDir, type ShadowModelSpec } from '../src/shadow-models.ts';
import { tempDir } from './tmp.ts';
import { t } from '../hooks/i18n.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('shadow models: each pins a revision and every file by size and SHA-256, with the three files shadow.py reads and the license', () => {
  assert.ok(SHADOW_MODELS[DEFAULT_SHADOW_MODEL]);
  for (const [key, m] of Object.entries(SHADOW_MODELS)) {
    assert.match(m.revision, /^[0-9a-f]{40}$/, key);
    assert.ok(!m.name.includes('/'), `${key}: the name alone, its owner found by search`);
    const to = m.files.map((f) => f.to);
    assert.equal(new Set(to).size, to.length, key);
    for (const need of ['model.onnx', 'tokenizer.json', 'config.json', 'LICENSE']) assert.ok(to.includes(need), `${key}: ${need}`);
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/, `${key}: ${f.from}`);
      assert.ok(Number.isInteger(f.size) && f.size > 0, `${key}: ${f.from}`);
      assert.ok(!f.to.includes('/') && !f.to.startsWith('.'), `${key}: ${f.to} stays in the model folder`);
    }
  }
  assert.ok(shadowModelDir('veil-small').endsWith(join('.local', 'state', 'trustbutmask', 'models', 'veil-small')));
  // The first model keeps names, addresses and organizations; the second secrets and internal numbers.
  assert.equal(SHADOW_MODELS[DEFAULT_SHADOW_MODEL]!.kinds, 'name,address,org');
  assert.equal(SHADOW_MODELS[SECOND_SHADOW_MODEL]!.kinds, 'secret,id');
});

test('shadow models: tokenizers is pinned with hashes on its own, installed with no dependencies', () => {
  const req = readFileSync(join(root, 'inspector', 'requirements-shadow.txt'), 'utf8');
  const pins = req.split('\n').filter((l) => /^[a-z]/i.test(l));
  assert.deepEqual(pins.map((l) => l.split(' ')[0]), ['tokenizers==0.23.3']);
  assert.ok((req.match(/--hash=sha256:[0-9a-f]{64}/g) ?? []).length > 3);
  // Both ways (uv and pip).
  assert.equal((readFileSync(join(root, 'scripts', 'shadow-setup.mjs'), 'utf8').match(/'--no-deps', '--require-hashes', '--only-binary', ':all:'/g) ?? []).length, 2);
});

test('shadow-setup: stops before installing anything when the inspector is not set up, and refuses unknown options', () => {
  const home = tempDir();
  const run = (args: string[]) => spawnSync(process.execPath, [join(root, 'scripts', 'shadow-setup.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, TRUSTBUTMASK_TEST_LANGUAGE: 'ko' } });
  const r = run([]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /npm run inspector-setup/);
  assert.equal(run(['--fast']).status, 1);
  assert.match(run(['--model', 'nope']).stderr, /veil-small/);
  // The last line names the config key, not the developer's variable (not passed to a service).
  const src = readFileSync(join(root, 'scripts', 'shadow-setup.mjs'), 'utf8');
  assert.match(src, /t\('modelSetup\.turnOn', second\)/);
  for (const second of [false, true]) {
    assert.match(t('modelSetup.turnOn', second), /"shadowMode": true를 넣고/);
    assert.doesNotMatch(t('modelSetup.turnOn', second), /TRUSTBUTMASK_SHADOW_MODEL/);
  }
  assert.ok(!/TRUSTBUTMASK_SHADOW_MODEL=\$\{dir\}/.test(src));
  // Not an own model name: a property of every object.
  assert.match(run(['--model', 'constructor']).stderr, /veil-small/);
});

// fetchModel against a fake Hub: what is kept, and only that.
const body = (s: string) => Buffer.from(s);
const hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const A = body('model bytes');
const B = body('tokenizer bytes');
const spec: ShadowModelSpec = {
  name: 'tiny-model',
  revision: 'a'.repeat(40),
  license: 'Apache-2.0',
  kinds: 'name,address,org',
  files: [
    { from: 'model.fp32.onnx', to: 'model.onnx', sha256: hex(A), size: A.length },
    { from: 'tokenizer.json', to: 'tokenizer.json', sha256: hex(B), size: B.length },
  ],
};

/** repos: id → files it serves (name → bytes), whether it has the pinned revision, the length it tells. */
function fakeHub(repos: Record<string, { files: Record<string, Buffer>; revision?: boolean; length?: number }>) {
  const calls: string[] = [];
  const fetch = (async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname === '/api/models') return new Response(JSON.stringify([...Object.keys(repos).map((id) => ({ id })), { id: 'x/tiny-model/deeper' }, { id: 'y/tiny-model-2' }]));
    const rev = u.pathname.match(/^\/api\/models\/(.+)\/revision\/(.+)$/);
    if (rev) return new Response('{}', { status: repos[rev[1]]?.revision === false ? 404 : 200 });
    const m = u.pathname.match(/^\/([^/]+\/[^/]+)\/resolve\/[0-9a-f]+\/(.+)$/);
    const f = m ? repos[m[1]]?.files[m[2]] : undefined;
    if (!m || !f) return new Response('nope', { status: 404 });
    const length = repos[m[1]].length;
    return new Response(new Uint8Array(f), length === 0 ? {} : { headers: { 'content-length': String(length ?? f.length) } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

test('fetchModel: keeps files whose size and hash match; skips those already there; a repository of the same name with other bytes only costs a try', async () => {
  const dir = tempDir();
  const hub = fakeHub({
    'squatter/tiny-model': { files: { 'model.fp32.onnx': body('evil bytes!'), 'tokenizer.json': B } },
    'owner/tiny-model': { files: { 'model.fp32.onnx': A, 'tokenizer.json': B } },
    'gone/tiny-model': { files: {}, revision: false },
  });
  assert.equal(await fetchModel(spec, dir, { fetch: hub.fetch }), 2);
  assert.deepEqual(readFileSync(join(dir, 'model.onnx')), A);
  assert.deepEqual(readFileSync(join(dir, 'tokenizer.json')), B);
  assert.ok(!existsSync(join(dir, 'model.onnx.tmp')));
  // Deeper paths and other names never asked for; the repository without the revision never fetched from.
  assert.ok(hub.calls.every((u) => !u.includes('deeper') && !u.includes('tiny-model-2') && !u.includes('gone/tiny-model/resolve')));
  const again = fakeHub({});
  assert.equal(await fetchModel(spec, dir, { fetch: again.fetch }), 0);
  assert.deepEqual(again.calls, []);
  // A file changed on disk is fetched again.
  writeFileSync(join(dir, 'model.onnx'), 'changed');
  assert.equal(await fetchModel(spec, dir, { fetch: fakeHub({ 'owner/tiny-model': { files: { 'model.fp32.onnx': A } } }).fetch }), 1);
  assert.deepEqual(readFileSync(join(dir, 'model.onnx')), A);
});

test('fetchModel: nothing is kept when every repository serves other bytes, a wrong size, or none; the reasons carry no file content', async () => {
  const dir = tempDir();
  await assert.rejects(
    fetchModel(spec, dir, { fetch: fakeHub({ 'o/tiny-model': { files: { 'model.fp32.onnx': body('other bytes'), 'tokenizer.json': B } } }).fetch }),
    (e: Error) => e instanceof ModelFetchError && /해시/.test(e.message) && !e.message.includes('other bytes'),
  );
  assert.ok(!existsSync(join(dir, 'model.onnx')) && !existsSync(join(dir, 'model.onnx.tmp')));
  await assert.rejects(fetchModel(spec, dir, { fetch: fakeHub({ 'o/tiny-model': { files: { 'model.fp32.onnx': A }, length: 999_999 } }).fetch }), /크기/);
  // A body longer than the pinned size, no length told: read up to it, then refused.
  await assert.rejects(fetchModel(spec, dir, { fetch: fakeHub({ 'o/tiny-model': { files: { 'model.fp32.onnx': Buffer.concat([A, body('x'.repeat(1000))]) }, length: 0 } }).fetch }), /해시/);
  await assert.rejects(fetchModel(spec, dir, { fetch: fakeHub({}).fetch }), /고정해 둔/);
  const offline = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof globalThis.fetch;
  await assert.rejects(fetchModel(spec, dir, { fetch: offline }), /인터넷 연결/);
});
