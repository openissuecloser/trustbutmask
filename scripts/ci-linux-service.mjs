#!/usr/bin/env node
// CI only (the linux-service job in .github/workflows/test.yml): the real Linux path that unit tests
// replace with a fake exec. install.mjs registers the systemd --user service, the service keeps its
// vault key in a real Secret Service (gnome-keyring), a request goes through it to a local fake
// upstream masked, the label survives a restart, the status hook says 🟢, and uninstall takes it all
// back out. It installs into this user's real home, so it refuses to run outside CI on Linux.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux' || process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  console.error('GitHub 호스팅 러너의 Linux에서만 실행합니다(실제 홈에 서비스를 설치합니다).');
  process.exit(2);
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = homedir();
const PORT = 18787;
const base = `http://127.0.0.1:${PORT}`;
const unit = join(home, '.config', 'systemd', 'user', 'trustbutmask.service');
const vault = join(home, '.local', 'state', 'trustbutmask', 'vault.bin');
const settings = join(home, '.claude', 'settings.json');
const OPEN = String.fromCodePoint(0x27e6);

const step = (s) => console.log(`\n== ${s}`);
function check(ok, what) {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`ok  ${what}`);
}
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 60_000, ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A fake Anthropic API on loopback: records each request body, answers with a fixed message.
const bodies = [];
const upstream = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    bodies.push(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_ci', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
  });
});
await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
// The loopback address itself, not localhost: no name resolution in the way.
const upstreamUrl = `http://${upstream.address().address}:${upstream.address().port}`;

async function health() {
  try {
    const r = await fetch(`${base}/_trustbutmask/health`, { signal: AbortSignal.timeout(2_000) });
    return r.status === 200 && r.headers.get('x-trustbutmask') === '1';
  } catch {
    return false;
  }
}
async function waitHealth(want, what) {
  for (let i = 0; i < 60; i++) {
    if ((await health()) === want) return check(true, what);
    await sleep(500);
  }
  check(false, what);
}

// Fake phone numbers, assembled so this file holds none whole.
const phoneA = ['010', '4821', '7395'].join('-');
const phoneB = ['010', '5937', '2846'].join('-');
// The header lines install put in settings.json (ANTHROPIC_CUSTOM_HEADERS), sent as Claude Code sends them:
// the request token among them, without which the proxy refuses (src/request-token.ts).
let custom = {};
function customHeaders(value) {
  const out = {};
  for (const line of String(value ?? '').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}
async function send(phone) {
  const before = bodies.length;
  const r = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ci-fake', ...custom },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ model: 'm', max_tokens: 16, messages: [{ role: 'user', content: `연락처 ${phone} 로 전화 주세요` }] }),
  });
  await r.text();
  check(r.status === 200, `요청이 200으로 돌아옴 (HTTP ${r.status})`);
  check(bodies.length === before + 1, '업스트림이 요청을 한 번 받음');
  const sent = bodies.at(-1);
  check(!sent.includes(phone), '업스트림에 간 본문에 전화번호가 없음');
  const label = sent.match(new RegExp(`${OPEN}PHONE_\\d+.`))?.[0];
  check(Boolean(label), '전화번호 자리에 PHONE 자리표시자가 있음');
  return label;
}

// The user journal may be empty (volatile or not split per user); root can read it by unit and uid.
function journal() {
  for (const [cmd, args] of [
    ['journalctl', ['--user', '-u', 'trustbutmask', '--no-pager', '-n', '80']],
    ['sudo', ['-n', 'journalctl', '_SYSTEMD_USER_UNIT=trustbutmask.service', `_UID=${process.getuid()}`, '--no-pager', '-n', '80']],
  ]) {
    try {
      const o = run(cmd, args);
      if (o.trim() && !/No journal files|-- No entries --/.test(o)) return o;
    } catch {
      /* next */
    }
  }
  return '(저널을 읽지 못함)';
}

let installed = false;
try {
  step('설정과 설치');
  mkdirSync(join(home, '.config', 'trustbutmask'), { recursive: true });
  writeFileSync(join(home, '.config', 'trustbutmask', 'config.json'), JSON.stringify({ port: PORT, upstream: upstreamUrl }));
  installed = true; // a partly done install is taken back out in finally too
  run(process.execPath, [join(repo, 'scripts', 'install.mjs')], { stdio: ['ignore', 'inherit', 'inherit'] });
  check(existsSync(unit), 'systemd 유닛 파일이 생김');
  check(run('systemctl', ['--user', 'is-enabled', 'trustbutmask']).trim() === 'enabled', '서비스가 enabled');
  await waitHealth(true, '서비스가 떠서 health에 답함');
  check(run('systemctl', ['--user', 'is-active', 'trustbutmask']).trim() === 'active', '서비스가 active');
  const s = JSON.parse(readFileSync(settings, 'utf8'));
  check(s.env?.ANTHROPIC_BASE_URL === base, 'settings.json의 ANTHROPIC_BASE_URL이 이 프록시');
  check(JSON.stringify(s.hooks ?? {}).includes('label-guard.mjs'), 'settings.json에 자리표시자 잔존 검사 훅');
  custom = customHeaders(s.env?.ANTHROPIC_CUSTOM_HEADERS);
  check(/^[0-9a-f]{64}$/.test(custom['x-trustbutmask-auth'] ?? ''), 'settings.json에 요청 토큰 줄(값은 출력하지 않음)');
  const unauthed = await fetch(`${base}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'ci-fake' }, signal: AbortSignal.timeout(15_000), body: JSON.stringify({ model: 'm', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }) });
  await unauthed.text();
  check(unauthed.status === 400 && bodies.length === 0, `요청 토큰 없는 요청은 거절하고 업스트림에 보내지 않음 (HTTP ${unauthed.status})`);

  step('마스킹해서 보내기와 키 저장소');
  await send(phoneA);
  const second = await send(phoneB);
  check(existsSync(vault), '값 기억 파일이 생김(메모리 전용이 아님)');
  // The same attributes as src/keystore.ts secretAttrs; the output (the key) is thrown away.
  const key = spawnSync('secret-tool', ['lookup', 'service', 'trustbutmask', 'account', 'vault-key', 'vault', vault], { stdio: 'ignore', timeout: 10_000 });
  check(key.status === 0, 'Secret Service에 이 값 기억 파일의 키 항목이 있음(값은 출력하지 않음)');
  check(!existsSync(join(dirname(vault), 'vault.key')), '키를 파일(vault.key)에 두지 않음');

  step('다시 시작한 뒤에도 같은 자리표시자');
  const invocation = () => run('systemctl', ['--user', 'show', '-p', 'InvocationID', '--value', 'trustbutmask']).trim();
  const before = invocation();
  run('systemctl', ['--user', 'restart', 'trustbutmask']);
  await waitHealth(true, '다시 시작한 서비스가 health에 답함');
  check(invocation() !== before, '서비스 프로세스가 새로 시작됨');
  // A new, empty vault would give this value number 1: the same label means the numbering came back
  // from the file, opened with the key from the Secret Service.
  check((await send(phoneB)) === second, '다시 시작한 뒤 두 번째 값이 여전히 두 번째 자리표시자(키 저장소에서 키를 열어 값 기억 파일을 읽음)');

  step('세션 시작 상태 훅');
  const line = run(process.execPath, [join(repo, 'hooks', 'session-status.mjs')], { env: { PATH: process.env.PATH, ANTHROPIC_BASE_URL: base } });
  check(JSON.parse(line).systemMessage.startsWith('🟢'), '상태 훅이 🟢');

  // The reverse: without its key the service must not start (never falling back to memory only
  // with a vault file present). The key is not used after this.
  step('키 항목이 없으면 시작하지 않음');
  spawnSync('secret-tool', ['clear', 'service', 'trustbutmask', 'account', 'vault-key', 'vault', vault], { stdio: 'ignore', timeout: 10_000 });
  run('systemctl', ['--user', 'restart', 'trustbutmask']);
  let up = false;
  for (let i = 0; i < 8 && !up; i++) {
    await sleep(500);
    up = await health();
  }
  check(!up, '키 항목이 없으면 프록시가 뜨지 않음(값 기억 파일이 있는데 메모리 전용으로 넘어가지 않음)');

  step('제거');
  run(process.execPath, [join(repo, 'scripts', 'install.mjs'), 'uninstall'], { stdio: ['ignore', 'inherit', 'inherit'] });
  installed = false;
  check(!existsSync(unit), '유닛 파일이 없어짐');
  await waitHealth(false, '프록시가 더는 답하지 않음');
  const after = JSON.parse(readFileSync(settings, 'utf8'));
  check(after.env?.ANTHROPIC_BASE_URL === undefined, 'settings.json에서 ANTHROPIC_BASE_URL이 빠짐');
  check(after.env?.ANTHROPIC_CUSTOM_HEADERS === undefined, 'settings.json에서 요청 토큰 줄이 빠짐');
  check(!JSON.stringify(after).includes('label-guard.mjs'), 'settings.json에서 훅이 빠짐');
  console.log('\n모두 통과');
} catch (err) {
  console.error(`\n${err.message}`);
  console.error('--- journalctl --user -u trustbutmask ---');
  console.error(journal());
  process.exitCode = 1;
} finally {
  if (installed) spawnSync(process.execPath, [join(repo, 'scripts', 'install.mjs'), 'uninstall'], { stdio: 'inherit', timeout: 60_000 });
  upstream.closeAllConnections();
  upstream.close();
}
