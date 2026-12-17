// The request token (src/request-token.ts): the settings line install writes, counted by the proxy,
// never sent on, and taken out wherever the proxy's address is.
import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxy } from '../src/proxy.ts';
import { diagnosticsText } from '../src/diagnostics.ts';
import { REQUEST_TOKEN_HEADER, loadRequestToken, readRequestToken, requestTokenPath, withoutTokenLine, withTokenLine } from '../src/request-token.ts';
import { setSwitch } from '../src/switch.ts';

const TOKEN = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const ours = (t = TOKEN) => `${REQUEST_TOKEN_HEADER}: ${t}`;

test('request token: our line added after the user\'s own, replaced not doubled, taken out alone', () => {
  assert.equal(withTokenLine(undefined, TOKEN), ours());
  assert.equal(withTokenLine(null, TOKEN), ours(), 'null counts as none, as install reads settings');
  assert.equal(withTokenLine('', TOKEN), ours());
  assert.equal(withTokenLine('X-Team: blue', TOKEN), `X-Team: blue\n${ours()}`);
  // A rerun with a new token (the file was deleted): one line, the new one. Names are case-insensitive.
  assert.equal(withTokenLine(`X-Team: blue\nX-TrustButMask-Auth: ${OTHER}\n`, TOKEN), `X-Team: blue\n${ours()}`);
  assert.equal(withTokenLine(42, TOKEN), undefined);
  assert.equal(withoutTokenLine(`X-Team: blue\n${ours()}`), 'X-Team: blue');
  assert.equal(withoutTokenLine(ours()), undefined);
  // Not ours: left exactly as it was, the same name inside a value included.
  assert.equal(withoutTokenLine('X-Team: x-trustbutmask-auth: 1'), 'X-Team: x-trustbutmask-auth: 1');
  assert.equal(withoutTokenLine(undefined), undefined);
  assert.equal(withoutTokenLine(7), 7);
});

test('request token: made once next to the vault, 0600, read back unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-reqtoken-'));
  try {
    const path = requestTokenPath(join(dir, 'vault.bin'));
    assert.equal(readRequestToken(path), undefined, 'reading does not make it');
    assert.ok(!existsSync(path));
    const t = loadRequestToken(path);
    assert.match(t, /^[0-9a-f]{64}$/);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(loadRequestToken(path), t);
    assert.equal(readRequestToken(path), t);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const COWORK_SYSTEM = [{ type: 'text', text: 'x-anthropic-billing-header: cc_version=2.1; cc_entrypoint=local-agent;' }];

test('proxy, not required: requests counted by token state and client, still answered, the token never sent on', async () => {
  const sent: Headers[] = [];
  const lines: string[] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    requestToken: TOKEN,
    requireRequestToken: false,
    dashboardToken: 'd'.repeat(64),
    fetch: (async (_u: string, init: RequestInit) => {
      sent.push(new Headers(init.headers));
      return Response.json({ content: [{ type: 'text', text: 'ok' }] });
    }) as typeof fetch,
    log: (l) => lines.push(l),
  });
  const send = (token: string | undefined, body: Record<string, unknown> = {}, path = '/v1/messages') =>
    p.handle(new Request(`http://127.0.0.1:8787${path}`, { method: 'POST', headers: token === undefined ? {} : { [REQUEST_TOKEN_HEADER]: token }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }], ...body }) }));
  for (const r of [await send(TOKEN), await send(TOKEN, {}, '/v1/messages/count_tokens'), await send(undefined), await send(undefined), await send(OTHER), await send(undefined, { system: COWORK_SYSTEM })]) assert.equal(r.status, 200);
  // GET is forwarded too: the token must not ride along there either.
  await p.handle(new Request('http://127.0.0.1:8787/v1/models', { headers: { [REQUEST_TOKEN_HEADER]: TOKEN } }));
  assert.equal(sent.length, 7);
  for (const h of sent) assert.equal(h.get(REQUEST_TOKEN_HEADER), null);
  // One line per state and client, with neither token in it.
  const warns = lines.filter((l) => l.includes('요청 토큰'));
  assert.equal(warns.length, 3, warns.join('\n'));
  assert.ok(!lines.some((l) => l.includes(TOKEN) || l.includes(OTHER)));
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/diagnostics', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': 'd'.repeat(64) } }));
  assert.match(await res.text(), /요청 토큰\(이번 실행, 확인 꺼짐\): 맞음 2 · 없음 3\(Cowork 1\) · 틀림 1/);
});

const DASH = 'd'.repeat(64);
function requiring(requestToken: string | undefined) {
  const sent: Headers[] = [];
  const lines: string[] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    requestToken,
    requireRequestToken: true,
    dashboardToken: DASH,
    fetch: (async (_u: string, init: RequestInit) => {
      sent.push(new Headers(init.headers));
      return Response.json({ content: [{ type: 'text', text: 'ok' }] });
    }) as typeof fetch,
    log: (l) => lines.push(l),
  });
  const request = (token: string | undefined, path = '/v1/messages', method = 'POST') =>
    new Request(`http://127.0.0.1:8787${path}`, {
      method,
      headers: token === undefined ? {} : { [REQUEST_TOKEN_HEADER]: token },
      ...(method === 'POST' && { body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }) }),
    });
  const diagnostics = async () => (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/diagnostics', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': DASH } }))).text();
  return { p, sent, lines, request, diagnostics };
}

test('proxy, required: without the token or with a wrong one refused before the body is read, nothing sent on', async () => {
  const { p, sent, lines, request, diagnostics } = requiring(TOKEN);
  for (const [token, path] of [[undefined, '/v1/messages'], [undefined, '/v1/messages/count_tokens'], [OTHER, '/v1/messages'], ['', '/v1/messages']] as const) {
    const req = request(token, path);
    // server.ts asks answerUnread before reading the body: the refusal must come from there.
    const early = await p.answerUnread(req);
    assert.ok(early, `${token} ${path}`);
    assert.equal(early.status, 400);
    const msg = (await early.json()).error.message;
    assert.match(msg, token === undefined ? /요청 토큰\(x-trustbutmask-auth 헤더\)이 없어/ : /맞지 않아/);
    assert.equal(req.bodyUsed, false);
    assert.equal((await p.handle(request(token, path))).status, 400, 'handle refuses the same');
  }
  assert.equal(sent.length, 0);
  // The right token (spaces around it, as a header line may carry) goes through; GET and HEAD need none.
  assert.equal((await p.handle(request(` ${TOKEN} `))).status, 200);
  assert.equal(await p.answerUnread(request(undefined, '/v1/models', 'GET')), undefined);
  assert.equal((await p.handle(request(undefined, '/v1/models', 'GET'))).status, 200);
  assert.equal(sent.length, 2);
  for (const h of sent) assert.equal(h.get(REQUEST_TOKEN_HEADER), null);
  // The health check (the session-status hook sends no custom headers) still answers.
  assert.equal((await p.handle(request(undefined, '/_trustbutmask/health', 'GET'))).status, 200);
  // One log line per state, never a token.
  assert.equal(lines.filter((l) => l.includes('요청 토큰')).length, 2, lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes(TOKEN) || l.includes(OTHER)));
  assert.match(await diagnostics(), /요청 토큰\(이번 실행, 없으면 차단\): 맞음 1 · 차단 없음 4 · 차단 틀림 4$/);
  // Listed on the dashboard with a fixed reason.
  const activity = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': DASH } }))).text();
  assert.match(activity, /request token missing/);
  assert.match(activity, /request token wrong/);
  assert.ok(!activity.includes(TOKEN) && !activity.includes(OTHER));
});

test('proxy, required with no token file: every inspected request refused, and said why', async () => {
  const { p, sent, request, diagnostics } = requiring(undefined);
  for (const token of [undefined, TOKEN]) {
    const res = await p.handle(request(token));
    assert.equal(res.status, 400);
    assert.match((await res.json()).error.message, /요청 토큰 파일을 만들지 못해/);
  }
  assert.equal(sent.length, 0);
  assert.match(await diagnostics(), /차단 없음 0 · 차단 틀림 0 · 토큰 파일이 없어 차단 2/);
});

test('proxy: without a request token nothing is checked or listed', async () => {
  const lines: string[] = [];
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => Response.json({ content: [] })) as typeof fetch, log: (l) => lines.push(l) });
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'm', messages: [] }) }));
  assert.ok(!lines.some((l) => l.includes('요청 토큰')));
  const base = { persistent: true, started: 't', activitySince: 't', requests: 0, blocked: 0, upstreamErrors: 0, restoreErrors: 0, failures: [], totals: { late: 0, unresolved: {}, cleanup: { removed: [], unclean: {} } }, kinds: [], learned: null };
  assert.ok(!diagnosticsText(base).includes('요청 토큰'));
});

// --- install and the switch, on a throwaway HOME ---

const script = join(import.meta.dirname, '..', 'scripts', 'install.mjs');
const PROXY_ENV = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY', 'NO_PROXY', 'no_proxy'];

function home(settings: unknown) {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-reqtoken-'));
  mkdirSync(join(h, '.claude'));
  writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify(settings));
  return h;
}
function install(h: string, args: string[] = [], extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: h };
  for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_CUSTOM_HEADERS', ...PROXY_ENV]) delete env[k];
  Object.assign(env, extra);
  const r = spawnSync(process.execPath, [script, ...args, '--no-service'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout + r.stderr;
}
const settingsOf = (h: string) => JSON.parse(readFileSync(join(h, '.claude', 'settings.json'), 'utf8'));
const tokenOf = (h: string) => readFileSync(join(h, '.local', 'state', 'trustbutmask', 'request.token'), 'utf8').trim();

test('settings holding the token are made the user\'s alone, others keep their mode', () => {
  const h = home({ env: {} });
  const path = join(h, '.claude', 'settings.json');
  try {
    chmodSync(path, 0o644);
    install(h);
    assert.equal(statSync(path).mode & 0o777, 0o600, 'group and others lose read with the token in');
    // A rerun that changes nothing narrows it too (a file widened by hand, or kept from before).
    chmodSync(path, 0o644);
    install(h);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    setSwitch(h, false);
    chmodSync(path, 0o644);
    setSwitch(h, true);
    assert.equal(statSync(path).mode & 0o777, 0o600, 'connecting again puts it in again');
    // No token (no file): the file's mode is left as it was.
    rmSync(join(h, '.local', 'state', 'trustbutmask', 'request.token'));
    setSwitch(h, false);
    chmodSync(path, 0o644);
    setSwitch(h, true);
    assert.equal(statSync(path).mode & 0o777, 0o644);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: the token line goes in with the address, the user\'s header kept; a rerun keeps one; uninstall takes ours out', () => {
  const h = home({ env: { ANTHROPIC_CUSTOM_HEADERS: 'X-Team: blue' } });
  try {
    install(h);
    const t = tokenOf(h);
    assert.match(t, /^[0-9a-f]{64}$/);
    assert.equal(settingsOf(h).env.ANTHROPIC_CUSTOM_HEADERS, `X-Team: blue\n${ours(t)}`);
    install(h);
    assert.equal(settingsOf(h).env.ANTHROPIC_CUSTOM_HEADERS, `X-Team: blue\n${ours(t)}`);
    install(h, ['uninstall']);
    const s = settingsOf(h);
    assert.equal(s.env.ANTHROPIC_CUSTOM_HEADERS, 'X-Team: blue');
    assert.equal(s.env.ANTHROPIC_BASE_URL, undefined);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: another address left in place gets no token, and one written before goes', () => {
  const h = home({ env: { ANTHROPIC_BASE_URL: 'https://gateway.example.test', ANTHROPIC_CUSTOM_HEADERS: ours(OTHER) } });
  try {
    install(h);
    const s = settingsOf(h);
    assert.equal(s.env.ANTHROPIC_BASE_URL, 'https://gateway.example.test');
    assert.equal(s.env.ANTHROPIC_CUSTOM_HEADERS, undefined);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: custom headers that are not a string are refused before anything is written', () => {
  const h = home({ env: { ANTHROPIC_CUSTOM_HEADERS: ['X-Team: blue'] } });
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: h };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_CUSTOM_HEADERS']) delete env[k];
    const r = spawnSync(process.execPath, [script, '--no-service'], { env, encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /ANTHROPIC_CUSTOM_HEADERS는 문자열/);
    assert.deepEqual(settingsOf(h), { env: { ANTHROPIC_CUSTOM_HEADERS: ['X-Team: blue'] } });
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: off takes the token line out with the address, on puts both back; a rerun while off adds none', () => {
  const h = home({ env: { ANTHROPIC_CUSTOM_HEADERS: 'X-Team: blue' } });
  try {
    install(h);
    const t = tokenOf(h);
    const on = settingsOf(h).env;
    setSwitch(h, false);
    assert.deepEqual(settingsOf(h).env, { ANTHROPIC_CUSTOM_HEADERS: 'X-Team: blue' });
    install(h);
    assert.deepEqual(settingsOf(h).env, { ANTHROPIC_CUSTOM_HEADERS: 'X-Team: blue' }, 'still off, no token');
    setSwitch(h, true);
    assert.deepEqual(settingsOf(h).env, on);
    assert.equal(settingsOf(h).env.ANTHROPIC_CUSTOM_HEADERS, `X-Team: blue\n${ours(t)}`);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: a profile installed before the token (no file) is connected with its address alone', () => {
  const h = home({ env: {} });
  try {
    install(h);
    rmSync(join(h, '.local', 'state', 'trustbutmask', 'request.token'));
    setSwitch(h, false);
    assert.equal(settingsOf(h).env, undefined);
    setSwitch(h, true);
    assert.deepEqual(Object.keys(settingsOf(h).env), ['ANTHROPIC_BASE_URL']);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install --no-settings: says where the token line has to go, settings untouched', () => {
  const h = home({ env: { FOO: '1' } });
  try {
    const out = install(h, ['--no-settings']);
    assert.match(out, /--no-settings라 Claude Code 설정에 요청 토큰을 넣지 않았습니다/);
    assert.deepEqual(settingsOf(h).env, { FOO: '1' });
    // The line in the shell, or settings.json from an install with settings: said no more.
    assert.doesNotMatch(install(h, ['--no-settings'], { ANTHROPIC_CUSTOM_HEADERS: ours(tokenOf(h)) }), /--no-settings라/);
    install(h);
    assert.doesNotMatch(install(h, ['--no-settings']), /--no-settings라/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
  // settings.json's own value wins over the shell's: a token only in the shell is not sent.
  const g = home({ env: { ANTHROPIC_CUSTOM_HEADERS: 'X-Gateway-Key: k' } });
  try {
    install(g, ['--no-settings']);
    const out = install(g, ['--no-settings'], { ANTHROPIC_CUSTOM_HEADERS: ours(tokenOf(g)) });
    assert.match(out, /셸의 값보다 우선합니다/);
  } finally {
    rmSync(g, { recursive: true, force: true });
  }
});

test('install: a token file it cannot write leaves the line out and says so; the install goes on', { skip: process.getuid?.() === 0 }, () => {
  const h = home({ env: { ANTHROPIC_CUSTOM_HEADERS: `X-Team: blue\n${ours(OTHER)}` } });
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: h, TRUSTBUTMASK_VAULT_FILE: '/nonexistent-trustbutmask/vault.bin' };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_CUSTOM_HEADERS', ...PROXY_ENV]) delete env[k];
    const r = spawnSync(process.execPath, [script, '--no-service'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /요청 토큰 파일을 쓰지 못해/);
    const s = settingsOf(h);
    assert.match(s.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(s.env.ANTHROPIC_CUSTOM_HEADERS, 'X-Team: blue', 'an old token line goes too');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install and switch: headers set in the shell only get no token line, now or on connecting', () => {
  const h = home({ env: { FOO: '1' } });
  try {
    const out = install(h, [], { ANTHROPIC_CUSTOM_HEADERS: 'X-Gateway-Key: k' });
    assert.match(out, /ANTHROPIC_CUSTOM_HEADERS가 .+ 밖\(셸 등\)에 있어/);
    const on = settingsOf(h).env;
    assert.equal(on.ANTHROPIC_CUSTOM_HEADERS, undefined, 'a settings value would replace the shell one');
    setSwitch(h, false);
    setSwitch(h, true);
    assert.deepEqual(settingsOf(h).env, on, 'connecting adds none either (the dashboard does not see the shell)');
    // Added to the shell value as told: said no more. An older token there: said again.
    const added = install(h, [], { ANTHROPIC_CUSTOM_HEADERS: `X-Gateway-Key: k\n${ours(tokenOf(h))}` });
    assert.doesNotMatch(added, /밖\(셸 등\)에 있어/);
    assert.match(install(h, [], { ANTHROPIC_CUSTOM_HEADERS: `X-Gateway-Key: k\n${ours(OTHER)}` }), /밖\(셸 등\)에 있어/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: a shell value holding only our line (run inside a Claude Code session) counts as none', () => {
  const h = home({ env: {} });
  try {
    const out = install(h, [], { ANTHROPIC_CUSTOM_HEADERS: ours(OTHER) });
    assert.doesNotMatch(out, /밖\(셸 등\)에 있어/);
    assert.equal(settingsOf(h).env.ANTHROPIC_CUSTOM_HEADERS, ours(tokenOf(h)));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: the token only header goes with the key, other env kept; on reads the token next to the vault the run record names', () => {
  const h = home({ env: { FOO: '1' } });
  try {
    const vault = join(h, 'moved', 'vault.bin');
    install(h, [], { TRUSTBUTMASK_VAULT_FILE: vault });
    const t = readFileSync(join(h, 'moved', 'request.token'), 'utf8').trim();
    assert.ok(!existsSync(join(h, '.local', 'state', 'trustbutmask', 'request.token')), 'not at the default place');
    assert.equal(settingsOf(h).env.ANTHROPIC_CUSTOM_HEADERS, ours(t));
    setSwitch(h, false);
    assert.deepEqual(settingsOf(h).env, { FOO: '1' });
    setSwitch(h, true);
    assert.equal(settingsOf(h).env.ANTHROPIC_CUSTOM_HEADERS, ours(t));
    assert.equal(settingsOf(h).env.FOO, '1');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('token file: a malformed one is replaced, a good one kept, no temp file left', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-reqtoken-'));
  try {
    const path = requestTokenPath(join(dir, 'vault.bin'));
    writeFileSync(path, 'not a token\n', { mode: 0o644 });
    const t = loadRequestToken(path);
    assert.match(t, /^[0-9a-f]{64}$/);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(loadRequestToken(path), t);
    assert.deepEqual(readdirSync(dir), ['request.token']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
