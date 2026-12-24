import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PORT, sessionStatus, switchedOff } from '../hooks/session-status.mjs';
import { profileFor } from '../src/switch.ts';
import { writeLauncher } from '../scripts/launcher.mjs';
import { createProxy } from '../src/proxy.ts';
import { resolvePort } from '../src/config.ts';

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
  assert.equal(line, '🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 (127.0.0.1:8787)');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8787/_trustbutmask/health');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.ok(calls[0].init.signal, 'has a timeout');
  // localhost and a path on the base URL: only the origin is used
  const other = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://localhost:9000/x/' }, other.f), /^🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 \(localhost:9000\)$/);
  assert.equal(other.calls[0].url, 'http://localhost:9000/_trustbutmask/health');
});

test('session status: no answer, a timeout, or an unexpected status say what to check', async () => {
  const down = fakeFetch(() => Promise.reject(new TypeError('fetch failed')));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, down.f), /TrustButMask: 응답하지 않습니다 \(127\.0\.0\.1:8787\).*docs\/guide\.md/);
  // a fetch that never settles on its own: the hook's own timeout ends it
  const hang = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as typeof fetch;
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, hang, 20), /응답하지 않습니다/);
  const spa = fakeFetch(() => new Response('<html>', { status: 200 }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, spa.f), /^🔴 .*HTTP 200.*보호 없이/, 'another server answering 200 everywhere');
  const old = fakeFetch(() => new Response(null, { status: 404 }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, old.f), /^🔴 .*HTTP 404.*다시 시작/);
});

test('session status: down or not TrustButMask while the proxy answers on the default port says to rerun the install script', async () => {
  assert.equal(DEFAULT_PORT, resolvePort(undefined, {}), 'the hook\'s copy of the default port');
  const def = `http://127.0.0.1:${DEFAULT_PORT}/_trustbutmask/health`;
  const ok = () => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } });
  // `old` answers for the session's address; the default port answers as TrustButMask when `moved`.
  const refused = () => Promise.reject(new TypeError('fetch failed'));
  const routed = (old: () => Response | Promise<Response>, moved: boolean) =>
    (async (url: string) => (url === def ? (moved ? ok() : refused()) : old())) as typeof fetch;
  const hint = /\n⚠️ TrustButMask는 127\.0\.0\.1:\d+에서 응답합니다\..*옵션·환경변수 그대로.*operations\.md "업데이트"/;
  const down = await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, routed(refused, true));
  assert.match(down, /^🟡 /);
  assert.match(down, hint);
  // Another program on the old port (wrangler dev): red, with the same hint.
  const other = await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, routed(() => new Response('<html>', { status: 200 }), true));
  assert.match(other, /^🔴 /);
  assert.match(other, hint);
  // localhost or no port in the base URL: the proxy listens on 127.0.0.1 only, so that is asked.
  for (const base of ['http://localhost:8787', 'http://127.0.0.1']) assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: base }, routed(refused, true)), hint, base);
  // Nothing on the default port either, or the session already on it: no hint.
  assert.doesNotMatch(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, routed(refused, false)), /⚠️/);
  const asked: string[] = [];
  const same = (async (url: string) => (asked.push(url), Promise.reject(new TypeError('fetch failed')))) as typeof fetch;
  for (const host of ['127.0.0.1', 'localhost']) assert.doesNotMatch(await sessionStatus({ ANTHROPIC_BASE_URL: `http://${host}:${DEFAULT_PORT}` }, same), /⚠️/, host);
  assert.equal(asked.length, 2, 'the default port is not asked twice');
  // A healthy session never asks the default port.
  const green = fakeFetch(ok);
  await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, green.f);
  assert.equal(green.calls.length, 1);
});

test('session status: an unset or non-local base URL is reported without sending anything', async () => {
  for (const base of [undefined, '', 'https://api.anthropic.com', 'http://example.com:8787', 'https://127.0.0.1:8787', 'http://127.0.0.1.example.com', 'not a url']) {
    const { f, calls } = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
    // Not switched off: the real HOME's records must not decide this (a machine switched off would see ⚪).
    const line = await sessionStatus(base === undefined ? {} : { ANTHROPIC_BASE_URL: base }, f, 1000, () => {}, { off: () => false });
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

test('session status: a proxy variable without NO_PROXY for the base host is red before any health check', async () => {
  const healthy = () => fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
  const ip = 'http://127.0.0.1:9608';
  const lh = 'http://localhost:9608';
  // true = the request goes to the other proxy. Measured with Claude Code 2.1.335 unless marked
  // "policy": a form not measured, judged toward the warning (a blank variable counts as unset, as an
  // empty one was measured to).
  const cases: [string, Record<string, string>, boolean][] = [
    [ip, {}, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128' }, true],
    [ip, { https_proxy: 'http://proxy.example.test:3128' }, true],
    [ip, { HTTP_PROXY: 'http://proxy.example.test:3128' }, true],
    [ip, { all_proxy: 'http://proxy.example.test:3128' }, true],
    [ip, { HTTPS_PROXY: '', HTTP_PROXY: 'http://proxy.example.test:3128' }, true],
    [ip, { HTTPS_PROXY: '  ' }, false], // policy
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '' }, true],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '127.0.0.1' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', no_proxy: '127.0.0.1' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'example.test', no_proxy: '127.0.0.1' }, false], // both set, either covering: measured
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '127.0.0.1', no_proxy: 'example.test' }, false], // both set, either covering: measured
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'localhost' }, true],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '*' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '127.0.0.0/8' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '10.0.0.0/8' }, true], // policy
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '127.0.0.1:9608' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '127.0.0.1:1234' }, true],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'example.test, 127.0.0.1' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'example.test 127.0.0.1' }, false],
    [ip, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '27.0.0.1,.0.0.1' }, true], // policy: a suffix entry for an IP address
    [lh, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'localhost' }, false],
    [lh, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'LOCALHOST' }, false],
    [lh, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '127.0.0.1' }, true],
    [lh, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '.localhost' }, false],
    [lh, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: '*.localhost' }, false],
    [lh, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'host.localhost' }, true], // policy
  ];
  for (const [base, env, viaProxy] of cases) {
    const { f, calls } = healthy();
    const line = await sessionStatus({ ANTHROPIC_BASE_URL: base, ...env }, f);
    const what = `${base} ${JSON.stringify(env)}`;
    if (viaProxy) {
      assert.match(line, /^🔴 TrustButMask: 환경변수 \w+ 때문에 Claude Code가 마스킹하기 전 요청과 로그인 정보를 그 프록시로 평문으로 보냅니다/, what);
      assert.ok(line.includes(`NO_PROXY에 ${new URL(base).hostname} 항목을 더하고(settings.json의 env에 NO_PROXY가 있으면 그 값에)`), what);
      assert.equal(calls.length, 0, what);
    } else {
      assert.match(line, /^🟢/, what);
    }
  }
  // The variable named is the first of Claude Code's documented order (network-config).
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: ip, https_proxy: 'http://a.example.test', HTTP_PROXY: 'http://b.example.test' }, healthy().f), /환경변수 https_proxy 때문에/);
});

test('session status hook: prints only a systemMessage and exits 0, even when the proxy is down', () => {
  // Port 9 (discard) on loopback: nothing listens, the connection is refused at once.
  const r = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }),
    env: { PATH: process.env.PATH, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', TRUSTBUTMASK_TEST_LANGUAGE: 'ko' },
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

test('session status: an inspector that is not set up is said under the green line', async () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-hook-'));
  const line = (inspect: string | null) => {
    const headers: Record<string, string> = { 'x-trustbutmask': '1' };
    if (inspect !== null) headers['x-trustbutmask-inspect'] = inspect;
    return sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response(null, { status: 200, headers })).f, 1000, () => {}, { home });
  };
  try {
    assert.match(await line('unavailable strip'), /^🟢 .*\n⚠️ OCR 검사기가 설치되지 않아 이미지·PDF를 빼고 보냅니다\. TrustButMask 폴더에서 npm run inspector-setup을 실행하세요$/);
    assert.match(await line('unavailable block'), /이미지·PDF를 담은 요청을 차단합니다/);
    assert.match(await line('unavailable send'), /이미지·PDF를 검사 없이 보냅니다/);
    assert.match(await line('unavailable imageBlock'), /OCR 검사기가 설치되지 않아 이미지가 든 요청은 차단하고 PDF는 빼고 보냅니다\./);
    assert.match(await line('unavailable pdfBlock'), /OCR 검사기가 설치되지 않아 PDF가 든 요청은 차단하고 이미지는 빼고 보냅니다\./);
    assert.match(await line('models-missing strip'), /OCR 모델이 없어 이미지·PDF를 빼고 보냅니다\. TrustButMask 폴더에서 npm run inspector-setup을 다시 실행하세요$/);
    for (const odd of ['', 'unavailable', 'unavailable constructor', 'other strip', 'unavailable __proto__']) {
      assert.equal(await line(odd), '🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 (127.0.0.1:8787)', odd);
    }
    // With the trustbutmask command installed (scripts/launcher.mjs), that from any terminal.
    writeLauncher({ home, node: process.execPath, repo: '/opt/trustbutmask' });
    assert.match(await line('unavailable strip'), /\. 터미널에서 (trustbutmask|\S+\/\.local\/bin\/trustbutmask) inspector-setup을 실행하세요$/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('health path: says when files would be inspected but the inspector is not set up, and retries the start', async () => {
  let problem: 'unavailable' | 'models-missing' | undefined = 'unavailable';
  let starts = 0;
  const inspector = {
    inspect: async () => ({ error: 'unavailable' as const }),
    get setupProblem() {
      return problem;
    },
    start: async () => {
      starts++;
      return 'unavailable' as const;
    },
  };
  const make = (o: Partial<Parameters<typeof createProxy>[0]>) =>
    createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('')) as typeof fetch, log: () => {}, inspector, ...o });
  const header = async (p: ReturnType<typeof createProxy>) => (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-inspect');

  const once = make({ inspectBinary: 'strip' });
  assert.equal(await header(once), 'unavailable strip');
  assert.equal(starts, 1, 'started again in the background');
  assert.equal(await header(once), 'unavailable strip');
  assert.equal(starts, 1, 'not again within RETRY_NOTICE_MS (the dashboard refreshes every few seconds)');
  // The dashboard's alert reads the same notice.
  const token = 'x'.repeat(40);
  const snap = await (await make({ inspectBinary: 'strip', dashboardToken: token }).handle(
    new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }),
  )).json();
  assert.deepEqual(snap.inspector, { problem: 'unavailable', files: 'strip' });
  assert.equal(await header(make({ inspectBinary: 'block' })), 'unavailable block');
  // Images and PDFs by their own modes: said for each.
  assert.equal(await header(make({ inspectBinary: 'block', inspectPdf: 'strip' })), 'unavailable imageBlock');
  assert.equal(await header(make({ inspectBinary: 'redact', inspectPdf: 'block' })), 'unavailable pdfBlock');
  assert.equal(await header(make({ inspectBinary: 'strip', inspectFail: 'send' })), 'unavailable send');
  // Files refused anyway, or not inspected: nothing to say.
  assert.equal(await header(make({ inspectBinary: 'strip', allowBinary: false })), null);
  assert.equal(await header(make({ inspectBinary: 'off', allowBinary: true })), null);
  problem = 'models-missing';
  starts = 0;
  assert.equal(await header(make({ inspectBinary: 'strip' })), 'models-missing strip');
  assert.equal(starts, 1, 'looked for again too: the models may have been fetched since');
  problem = undefined;
  assert.equal(await header(make({ inspectBinary: 'strip' })), null);
});

test('session status: no key store is said under the green line, with what to do', async () => {
  const line = (keystore: string | null) => {
    const headers: Record<string, string> = { 'x-trustbutmask': '1' };
    if (keystore !== null) headers['x-trustbutmask-keystore'] = keystore;
    return sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response(null, { status: 200, headers })).f);
  };
  assert.match(await line('secret-tool'), /^🟢 .*\n⚠️ 키 저장소 명령\(secret-tool\)이 없어 기억한 값을 메모리에만 둡니다\..*데스크톱에 로그인해 쓰면 libsecret-tools 패키지와 키링\(GNOME Keyring·KWallet\)을 갖춘 뒤 TrustButMask를 다시 시작하세요\. 서버·SSH면 키를 파일에 두세요: .*operations\.md "키 보관 위치"$/);
  assert.match(await line('none'), /^🟢 .*\n⚠️ 키 저장소가 없어 기억한 값을 메모리에만 둡니다\..*operations\.md "키 보관 위치"$/);
  for (const odd of ['', 'other', '__proto__']) {
    assert.equal(await line(odd), '🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 (127.0.0.1:8787)', odd);
  }
});

test('health path and dashboard: say when the vault is memory-only for want of a key store', async () => {
  const token = 'x'.repeat(40);
  const make = (noKeyStore?: 'secret-tool' | 'none') =>
    createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('')) as typeof fetch, log: () => {}, dashboardToken: token, noKeyStore });
  const header = async (p: ReturnType<typeof createProxy>) => (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-keystore');
  const snap = async (p: ReturnType<typeof createProxy>) => (await (await p.handle(
    new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }),
  )).json()).keyStore;
  assert.equal(await header(make('secret-tool')), 'secret-tool');
  assert.equal(await header(make('none')), 'none');
  // Memory-only by choice (TRUSTBUTMASK_VAULT=memory) or a store that is there: nothing to say.
  assert.equal(await header(make()), null);
  assert.equal(await snap(make('secret-tool')), 'secret-tool');
  assert.equal(await snap(make()), null);
});

test('dashboard: turning allowBinary on starts the inspector, so a missing setup shows before a file', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { configFile } = await import('../src/settings.ts');
  const path = join(mkdtempSync(join(tmpdir(), 'tbm-notice-')), 'config.json');
  writeFileSync(path, JSON.stringify({ allowBinary: false }));
  let starts = 0;
  const inspector = { inspect: async () => ({ error: 'unavailable' as const }), setupProblem: undefined, ready: true, start: async () => (starts++, true as const) };
  const token = 'd'.repeat(64);
  const headers = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token, 'content-type': 'application/json' };
  const p = createProxy({ upstream: 'https://api.example.test', allowBinary: false, inspectBinary: 'strip', inspector, configFile: configFile(path), dashboardToken: token, log: () => {} });
  const save = async (allowBinary: boolean) => {
    const view = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers }))).json();
    const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers, body: JSON.stringify({ version: view.version, settings: { ...view.settings, allowBinary } }) }));
    assert.equal(res.status, 200);
  };
  await save(true);
  assert.equal(starts, 1);
  await save(true);
  assert.equal(starts, 1, 'only when it turns on');
  await save(false);
  assert.equal(starts, 1);
});

test('code updated without a restart: the health path, the dashboard and the status line ask for a restart', async () => {
  let disk = '0.3.0+aaaaaaa';
  const token = 'x'.repeat(40);
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('')) as typeof fetch, log: () => {}, dashboardToken: token, codeVersion: () => disk });
  const health = async () => (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-restart');
  const api = new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } });
  const snap = async () => (await (await p.handle(api.clone())).json()).restart;
  assert.equal(await health(), null, 'same code as at start');
  assert.equal(await snap(), null);
  disk = '0.3.0+bbbbbbb';
  assert.equal(await health(), '0.3.0+aaaaaaa 0.3.0+bbbbbbb');
  assert.deepEqual(await snap(), { running: '0.3.0+aaaaaaa', disk: '0.3.0+bbbbbbb' });
  disk = '0.3.0';
  assert.equal(await health(), null, 'a commit that could not be read for a moment is not compared');
  disk = '0.4.0';
  assert.equal(await health(), '0.3.0+aaaaaaa 0.4.0', 'the version still is');
  disk = '?';
  assert.equal(await health(), null, 'an unreadable version says nothing');
  // Without the option (tests, an older server.ts) nothing is said either.
  const bare = createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('')) as typeof fetch, log: () => {} });
  assert.equal((await bare.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-restart'), null);
  // The 관리 tab shows the code running: the one read at start, whatever the disk says now.
  assert.equal((await (await p.handle(api.clone())).json()).version, '0.3.0+aaaaaaa');
  const unknown = createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('')) as typeof fetch, log: () => {}, dashboardToken: token, codeVersion: () => '?' });
  assert.equal((await (await unknown.handle(api.clone())).json()).version, null, 'an unreadable version is not shown');

  const line = (restart?: string, inspect?: string) => {
    const headers: Record<string, string> = { 'x-trustbutmask': '1' };
    if (restart) headers['x-trustbutmask-restart'] = restart;
    if (inspect) headers['x-trustbutmask-inspect'] = inspect;
    // A home with no trustbutmask command: the inspector line does not read this machine's.
    return sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response(null, { status: 200, headers })).f, 1000, () => {}, { home: join(tmpdir(), 'tbm-no-such-home') });
  };
  assert.match(await line('0.3.0+aaaaaaa 0.3.0+bbbbbbb'), /^🟢 .*\n⚠️ 업데이트한 코드가 아직 적용되지 않았습니다\. TrustButMask를 다시 시작하세요\(.*operations\.md "TrustButMask 다시 시작·멈추기"\)$/);
  assert.match(await line('a b', 'unavailable strip'), /\n⚠️ 업데이트한 .*\n⚠️ OCR 검사기/);
});

test('exposed secrets: the health path gives their number and newest time, the status line names them and the session is marked told', async () => {
  const stats = { add() {}, data: { since: '', hits: {}, exposed: {} as Record<string, string> } };
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('')) as typeof fetch, log: () => {}, stats });
  const health = async () => (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'))).headers.get('x-trustbutmask-exposed');
  assert.equal(await health(), null, 'none listed');
  stats.data.exposed = { a: '2026-12-01T00:00:00.000Z', b: '2026-12-02T00:00:00.000Z' };
  assert.equal(await health(), `2 ${Date.parse('2026-12-02T00:00:00.000Z')}`, 'count and newest, no labels');

  const told: { count: number; latest: number }[] = [];
  const headers = { 'x-trustbutmask': '1', 'x-trustbutmask-exposed': '2 1764633600000' };
  const home = mkdtempSync(join(tmpdir(), 'tbm-exposed-')); // no trustbutmask command in it yet
  try {
    const line = await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response(null, { status: 200, headers })).f, 1000, (e) => told.push(e), { home });
    assert.match(line, /^🟢 .*\n⚠️ Anthropic에 노출된 비밀이 2개 있습니다\. 키를 교체하세요\. TrustButMask 폴더에서 npm run dashboard -- --open을 실행하면 목록이 보입니다$/);
    // With the command installed, that from any terminal (its full path when not on PATH).
    writeLauncher({ home, node: process.execPath, repo: '/opt/trustbutmask' });
    const later = await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response(null, { status: 200, headers })).f, 1000, () => {}, { home });
    assert.match(later, /키를 교체하세요\. 터미널에서 (trustbutmask|\S+\/\.local\/bin\/trustbutmask) dashboard --open을 실행하면 목록이 보입니다$/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  assert.deepEqual(told, [{ count: 2, latest: 1764633600000 }]);
  // A malformed or zero header names nothing; the session is still marked, as told of none (latest 0).
  for (const bad of ['0 5', 'x 5', '2', '2 5 6', '-1 5']) {
    const h = { 'x-trustbutmask': '1', 'x-trustbutmask-exposed': bad };
    const quiet = await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response(null, { status: 200, headers: h })).f, 1000, (e) => told.push(e));
    assert.doesNotMatch(quiet, /노출된 비밀/, bad);
  }
  assert.equal(told.length, 6);
  assert.deepEqual(told.slice(1), Array(5).fill({ count: 0, latest: 0 }));
  // Only an answer from this proxy marks anything.
  const before = told.length;
  await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => new Response('<html>', { status: 200 })).f, 1000, (e) => told.push(e));
  await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, fakeFetch(() => Promise.reject(new TypeError('down'))).f, 1000, (e) => told.push(e));
  assert.equal(told.length, before);
});

test('session status: no base URL is red, unless masking was switched off on purpose; resumed says the old turns go too', async () => {
  const never = (() => assert.fail('nothing to ask without a base URL')) as unknown as typeof fetch;
  const home = mkdtempSync(join(tmpdir(), 'tbm-status-')); // no trustbutmask command in it: npm run is named
  assert.match(await sessionStatus({}, never, 1000, () => {}, { off: () => false }), /^🔴 TrustButMask: ANTHROPIC_BASE_URL이 없어/);
  const off = await sessionStatus({}, never, 1000, () => {}, { home, off: () => true, source: 'startup' });
  assert.match(off, /^⚪ TrustButMask 연결 끊김: 이 세션은 프록시를 거치지 않고 보호 없이/);
  assert.match(off, /npm run connect/);
  assert.doesNotMatch(off, /이어 연 대화/);
  assert.match(await sessionStatus({}, never, 1000, () => {}, { home, off: () => true, source: 'resume' }), /\n⚠️ 이어 연 대화라 지난 내용도 보호 없이 나갑니다.*연결하면 이 세션에도 바로 적용됩니다/);
  // A session started before the switch keeps the proxy (Claude Code keeps a removed env key): checked as usual.
  const { f } = fakeFetch(() => new Response(null, { status: 200, headers: { 'x-trustbutmask': '1' } }));
  assert.match(await sessionStatus({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' }, f, 1000, () => {}, { off: () => true, source: 'clear' }), /^🟢/);
});

test('session status hook: reads this profile\'s switched-off record under HOME and the resume source from its input', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-hook-'));
  const state = join(home, '.local', 'state', 'trustbutmask');
  try {
    mkdirSync(state, { recursive: true });
    const at = (source: string, configDir?: string) => JSON.parse(spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ hook_event_name: 'SessionStart', source }),
      env: { PATH: process.env.PATH, HOME: home, TRUSTBUTMASK_TEST_LANGUAGE: 'ko', ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}) },
      encoding: 'utf8',
    }).stdout).systemMessage;
    assert.match(at('startup'), /^🔴/);
    // Another profile switched off: this one was never protected by a choice to give it up.
    writeFileSync(join(state, 'installed-off-0123456789ab'), '2026-01-01T00:00:00.000Z\n');
    assert.match(at('startup'), /^🔴/);
    writeFileSync(join(state, 'installed-off'), '2026-01-01T00:00:00.000Z\n');
    assert.match(at('startup'), /^⚪/);
    assert.match(at('resume'), /이어 연 대화/);
    // A CLAUDE_CONFIG_DIR profile: the same record name as src/switch.ts gives it.
    const dir = join(home, 'profile-b');
    mkdirSync(dir);
    assert.match(at('startup', dir), /^🔴/);
    writeFileSync(profileFor(dir, home).off, '2026-01-01T00:00:00.000Z\n');
    assert.match(at('startup', dir), /^⚪/);
    assert.equal(switchedOff(`${join(home, '.claude')}/`, home), true, 'the default folder named by CLAUDE_CONFIG_DIR keeps the plain name');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
