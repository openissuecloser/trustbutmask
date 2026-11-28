import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error a plain .mjs hook, no types
import { sessionStatus } from '../hooks/session-status.mjs';
import { createProxy } from '../src/proxy.ts';

const hook = fileURLToPath(new URL('../hooks/session-status.mjs', import.meta.url));

/** A fake fetch that records what it was asked and answers with `reply`. */
function fakeFetch(reply: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply();
  }) as typeof fetch;
  return { f, calls };
}

test('session status: a proxy that answers the health path is reported as protecting', async () => {
  const { f, calls } = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
  const line = await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, f);
  assert.equal(line, '🟢 TrustButMask 보호 중: 개인정보·비밀을 가려서 보냅니다 (127.0.0.1:8787)');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8787/_trustbutmask/health');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.ok(calls[0].init.signal, 'has a timeout');
  // localhost and a path on the base URL: only the origin is used
  const other = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://localhost:9000/x/' }, other.f), /^🟢 TrustButMask 보호 중: 개인정보·비밀을 가려서 보냅니다 \(localhost:9000\)$/);
  assert.equal(other.calls[0].url, 'http://localhost:9000/_trustbutmask/health');
});

test('session status: no answer, a timeout, or an unexpected status say what to check', async () => {
  const down = fakeFetch(() => Promise.reject(new TypeError('fetch failed')));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, down.f), /프록시가 응답하지 않습니다 \(127\.0\.0\.1:8787\).*docs\/guide\.md/);
  // a fetch that never settles on its own: the hook's own timeout ends it
  const hang = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as typeof fetch;
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, hang, 20), /응답하지 않습니다/);
  const spa = fakeFetch(() => new Response('<html>', { status: 200 }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, spa.f), /^🔴 .*HTTP 200.*가려지지 않고/, 'another server answering 200 everywhere');
  const old = fakeFetch(() => new Response(null, { status: 404 }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, old.f), /^🔴 .*HTTP 404.*다시 시작/);
});

test('session status: an unset or non-local base URL is reported without sending anything', async () => {
  for (const base of [undefined, '', 'https://api.anthropic.com', 'http://example.com:8787', 'https://127.0.0.1:8787', 'http://127.0.0.1.example.com', 'not a url']) {
    const { f, calls } = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
    const line = await sessionStatus(base === undefined ? {} : { ANTHROPIC_BASE_URL: base }, f);
    assert.match(line, /거치지 않습니다/, String(base));
    assert.equal(calls.length, 0, `${base}: nothing sent`);
  }
});

test('session status: a cloud provider switch (Bedrock, Vertex, Foundry, …) turned on is red even with a healthy proxy in the base URL', async () => {
  const base = 'http://localhost:8787';
  for (const [k, name] of [['CLAUDE_CODE_USE_BEDROCK', 'Bedrock'], ['CLAUDE_CODE_USE_VERTEX', 'Vertex'], ['CLAUDE_CODE_USE_FOUNDRY', 'Foundry'], ['CLAUDE_CODE_USE_MANTLE', 'Mantle'], ['CLAUDE_CODE_USE_ANTHROPIC_AWS', 'AWS'], ['CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'Google Cloud']]) {
    for (const v of ['1', 'true', ' YES ', 'on']) {
      const { f, calls } = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
      const line = await sessionStatus({ ANTHROPIC_BASE_URL: base, [k]: v }, f);
      assert.match(line, new RegExp(`^🔴 TrustButMask: 이 세션은 프록시를 거치지 않고 .*${name}.*\\(${k} 켜짐\\)`), `${k}=${v}`);
      assert.equal(calls.length, 0);
    }
  }
  // Off the way Claude Code reads it: the proxy is checked as usual.
  for (const v of ['', '0', 'false', 'no']) {
    const { f } = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
    assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: base, CLAUDE_CODE_USE_BEDROCK: v }, f), /^🟢/, JSON.stringify(v));
  }
});

test('session status hook: prints only a systemMessage and exits 0, even when the proxy is down', () => {
  // Port 9 (discard) on loopback: nothing listens, the connection is refused at once.
  const r = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }),
    env: { PATH: process.env.PATH, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ['systemMessage']);
  assert.match(out.systemMessage, /^🟡 TrustButMask: /);
});

test('health path: 200 with nothing in it, never forwarded, still refused to browsers', async () => {
  const sent: string[] = [];
  const f = (async (url: string) => {
    sent.push(url);
    return new Response('upstream');
  }) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: f, log: () => {}, dashboardToken: 'x'.repeat(40) });
  const at = (init: RequestInit = {}) => p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health', init));

  for (const method of ['GET', 'HEAD']) {
    const res = await at({ method });
    assert.equal(res.status, 200, method);
    assert.equal(await res.text(), '');
    assert.deepEqual([...res.headers.keys()].sort(), ['cache-control', 'x-trustbutmask']);
  }
  assert.equal((await at({ method: 'POST', body: '{}' })).status, 405);
  assert.equal((await at({ headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await at({ headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.deepEqual(sent, [], 'nothing reached the upstream');
  // the dashboard's own paths still need the token
  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin' } }))).status, 403);
});
