#!/usr/bin/env node
// Claude Code SessionStart hook: one line for the user saying whether this session goes through the
// proxy and whether it answers. With the proxy down every request fails with a bare connection
// error; this names the cause up front.
//
// Green: protected. Yellow: the proxy is down, so requests fail and nothing goes out.
// White: the connection to the proxy cut on purpose (npm run disconnect, the dashboard: src/switch.ts).
// Red: protection cannot be confirmed, so requests may go out unmasked (no proxy in the base URL,
// something on the port that does not answer as TrustButMask, e.g. another local proxy, or a proxy
// variable without NO_PROXY for the proxy's host, which sends requests to that proxy instead).
//
// Output is {"systemMessage": ...} on stdout: shown to the user, not added to Claude's context
// (plain stdout of a SessionStart hook would be). Informational only: always exit 0, and nothing
// is sent anywhere but a local proxy address (127.0.0.1 or localhost from ANTHROPIC_BASE_URL, and
// 127.0.0.1 on the default port when that address is down or not TrustButMask).

import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exposedAtStart, markTold, noticeDir, parseExposed, readInput, where } from './notice.mjs';

// Same path as HEALTH_PATH in src/proxy.ts (a hook cannot import .ts).
const HEALTH_PATH = '/_trustbutmask/health';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);
// Claude Code's switches to a cloud provider. With one on, requests go to that provider's endpoint and
// ANTHROPIC_BASE_URL is not used, so a healthy proxy says nothing about this session.
const PROVIDERS = [
  ['CLAUDE_CODE_USE_BEDROCK', 'Amazon Bedrock'],
  ['CLAUDE_CODE_USE_VERTEX', 'Google Vertex AI'],
  ['CLAUDE_CODE_USE_FOUNDRY', 'Microsoft Foundry'],
  ['CLAUDE_CODE_USE_MANTLE', 'Amazon Bedrock(Mantle)'],
  ['CLAUDE_CODE_USE_ANTHROPIC_AWS', 'Claude Platform on AWS'],
  ['CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'Claude on Google Cloud'],
];
// The proxy variables Claude Code honours, an empty one unset. With one set it sends even a request
// to http://127.0.0.1 or http://localhost through that proxy, in plain HTTP with the login header,
// unless NO_PROXY covers the host: the unmasked request goes to the proxy, never reaching ours.
// Measured with Claude Code 2.1.335 (a fake proxy, a fake API, a fake key).
const PROXY_VARS = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY'];
const ipv4 = (s) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts.reduce((a, n) => a * 256 + n, 0) : undefined;
};
/**
 * Whether one NO_PROXY list keeps `url` off the proxy, as Claude Code 2.1.335 was measured to match:
 * entries split by commas or spaces, case-insensitive; `*`; the exact host (127.0.0.1 and localhost
 * do not stand for each other); `.host` or `*.host` for the host and below (not for an IP address:
 * unmeasured); an IPv4 CIDR; `host:port` only on that port. Anything else counts as not covering,
 * so an unknown form errs toward the warning.
 */
function noProxyCovers(list, url) {
  const host = url.hostname.toLowerCase();
  const port = url.port || '80';
  for (const raw of list.split(/[\s,]+/)) {
    const entry = raw.toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const cidr = /^([\d.]+)\/(\d{1,2})$/.exec(entry);
    if (cidr) {
      const net = ipv4(cidr[1]);
      const ip = ipv4(host);
      const bits = Number(cidr[2]);
      if (net !== undefined && ip !== undefined && bits <= 32 && Math.floor(net / 2 ** (32 - bits)) === Math.floor(ip / 2 ** (32 - bits))) return true;
      continue;
    }
    const m = /^([^:]+)(?::(\d+))?$/.exec(entry);
    if (!m || (m[2] !== undefined && m[2] !== port)) continue;
    const name = m[1].startsWith('*.') ? m[1].slice(1) : m[1];
    if (host === name || (name.startsWith('.') && ipv4(host) === undefined && (host === name.slice(1) || host.endsWith(name)))) return true;
  }
  return false;
}
/** The proxy variable that sends this session's requests to `url` through another proxy, if any. */
export function proxyBypass(env, url) {
  const name = PROXY_VARS.find((k) => typeof env[k] === 'string' && env[k].trim() !== '');
  if (!name) return undefined;
  // NO_PROXY and no_proxy both count: each alone, and either of the two when both are set with
  // different values, was measured to keep the request off the proxy.
  return [env.NO_PROXY, env.no_proxy].some((v) => typeof v === 'string' && noProxyCovers(v, url)) ? undefined : name;
}

// A session may start in any project: name this repository's document by its full path.
const OPERATIONS_DOC = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'operations.md');
// How Claude Code reads such a switch (its isEnvTruthy).
const truthy = (v) => typeof v === 'string' && ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());

// The proxy's "x-trustbutmask-inspect: <problem> <files>" (src/proxy.ts inspectorNotice): images and
// PDFs would be inspected, but the inspector is not set up. Otherwise nothing is said of them until
// one is attached. An unknown value says nothing.
const FILES = { strip: '빼고 보냅니다', block: '담은 요청을 차단합니다', send: '검사 없이 보냅니다' };
function inspectorNote(header, home) {
  const [problem, files] = (header ?? '').split(' ');
  const what = Object.hasOwn(FILES, files ?? '') ? FILES[files] : undefined;
  if (!what) return '';
  if (problem === 'unavailable') return `\n⚠️ OCR 검사기가 설치되지 않아 이미지·PDF를 ${what}. ${where('inspector-setup', home)}을 실행하세요`;
  if (problem === 'models-missing') return `\n⚠️ OCR 모델이 없어 이미지·PDF를 ${what}. ${where('inspector-setup', home)}을 다시 실행하세요`;
  return '';
}

// The default port of src/config.ts resolvePort (a hook cannot import .ts; test/session-status.test.ts
// checks they match).
export const DEFAULT_PORT = 9608;

/**
 * The proxy answering on the default port while this session sends elsewhere: settings left on an
 * older default (an update that changed it, without rerunning the install script). Asked only when the
 * session's address is down or not TrustButMask, and only of this computer.
 */
async function movedNote(url, fetchImpl, timeoutMs) {
  if (url.port === String(DEFAULT_PORT)) return '';
  try {
    const res = await fetchImpl(`http://127.0.0.1:${DEFAULT_PORT}${HEALTH_PATH}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 200 && res.headers.get('x-trustbutmask') === '1') {
      return `\n⚠️ TrustButMask는 127.0.0.1:${DEFAULT_PORT}에서 응답합니다. 기본 포트가 바뀐 업데이트 뒤라면 TrustButMask 폴더에서 설치 스크립트를 설치할 때 붙인 옵션·환경변수 그대로 다시 실행하세요(${OPERATIONS_DOC} "업데이트")`;
    }
  } catch {
    // nothing there either
  }
  return '';
}

// The proxy's "x-trustbutmask-restart: <running> <disk>" (src/proxy.ts restartNeeded): the code was
// updated or edited, but the running proxy is the old one.
function restartNote(header) {
  if (!header) return '';
  return `\n⚠️ 업데이트한 코드가 아직 적용되지 않았습니다. TrustButMask를 다시 시작하세요(${OPERATIONS_DOC} "TrustButMask 다시 시작·멈추기")`;
}

// The proxy's "x-trustbutmask-skip: SECRET,EMAIL": kinds the user left unprotected (config
// "skipKinds", src/protect.ts SKIPPABLE), by the names the dashboard shows (a hook cannot import
// the page's list; a kind not known here shows as sent). Without it the line above would say every
// value is masked.
const SKIP_NAMES = {
  SECRET: '비밀번호·키', RRN: '주민번호', DRIVER_LICENSE: '운전면허번호', PASSPORT: '여권번호', HEALTH_INS: '건강보험증번호', BANK_ACCOUNT: '계좌번호', CARD: '카드번호', BRN: '사업자번호', ECOM_REG: '통신판매업 신고번호',
  PHONE: '전화번호', EMAIL: '이메일', ADDRESS: '주소', PLATE: '차량 번호', IP: 'IP 주소', MAC: 'MAC 주소', AWS_ACCOUNT: 'AWS 계정', WALLET: '지갑 주소', HANDLE: '메신저·SNS 계정', LINK_ID: '링크 ID',
};
export function skipNote(header) {
  const kinds = (header ?? '').split(',').filter((k) => /^[A-Z_]{1,32}$/.test(k));
  if (!kinds.length) return '';
  const names = kinds.map((k) => (Object.hasOwn(SKIP_NAMES, k) ? SKIP_NAMES[k] : k)).join(', ');
  return `\n⚠️ 보호하지 않는 유형: ${names}. 이 유형의 값은 마스킹하지 않고 실제 값으로 보냅니다. 다시 보호하려면 대시보드 설정 탭의 보호할 유형에서 켜세요`;
}

// The proxy's "x-trustbutmask-keystore: <missing>" (src/keystore.ts NoKeyStore): no key store, so the
// vault is memory-only though nobody chose that. 'secret-tool': Linux without libsecret-tools.
// An unknown value says nothing.
function keyStoreNote(header) {
  const lost = '기억한 값을 메모리에만 둡니다. TrustButMask를 다시 시작하면 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다';
  const doc = `${OPERATIONS_DOC} "키 보관 위치"`;
  if (header === 'secret-tool') return `\n⚠️ 키 저장소 명령(secret-tool)이 없어 ${lost}. 데스크톱에 로그인해 쓰면 libsecret-tools 패키지와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 TrustButMask를 다시 시작하세요. 서버·SSH면 키를 파일에 두세요: ${doc}`;
  if (header === 'none') return `\n⚠️ 키 저장소가 없어 ${lost}. 키를 파일에 두거나 이 알림을 끄는 법: ${doc}`;
  return '';
}

// A folder's real path, symlinks resolved through the deepest part that exists: install may name a
// CLAUDE_CONFIG_DIR it creates only later (under macOS /tmp, a symlink), and the tag must not change
// once it exists.
const realDir = (p) => {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    const up = dirname(abs);
    return up === abs ? abs : join(realDir(up), basename(abs));
  }
};

/**
 * The install record tag of a CLAUDE_CONFIG_DIR (src/switch.ts profileFor; here because a hook cannot
 * import .ts). The default folder keeps the plain record names, also when CLAUDE_CONFIG_DIR names it
 * (a trailing slash, a symlink): otherwise the records an earlier install left would not be found.
 * Others get a hash of the folder's real path (not settings.json's: that file may be a dotfiles symlink).
 */
export function recordTag(configDir, home) {
  return !configDir || realDir(configDir) === realDir(join(home, '.claude')) ? '' : `-${createHash('sha256').update(realDir(configDir)).digest('hex').slice(0, 12)}`;
}

/**
 * Whether masking was switched off for this session's profile (CLAUDE_CONFIG_DIR): its installed-off
 * record. Only this profile's: a
 * profile never installed, or one the switch left alone, has no proxy the user chose to give up.
 */
export function switchedOff(configDir, home = homedir()) {
  return existsSync(join(home, '.local', 'state', 'trustbutmask', `installed-off${recordTag(configDir, home)}`));
}

/** Off and no proxy in this session. A resumed conversation sends its earlier turns too: said before the first prompt, while turning on still covers this session (Claude Code applies an added env key at once). */
function offLine(source, home) {
  const resumed = source === 'resume' ? '\n⚠️ 이어 연 대화라 지난 내용도 보호 없이 나갑니다. TrustButMask를 거쳐 이어 가려면 메시지를 보내기 전에 다시 연결하세요. 연결하면 이 세션에도 바로 적용됩니다' : '';
  return `⚪ TrustButMask 연결 끊김: 이 세션은 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다. 다시 연결하려면 대시보드의 관리 탭이나 ${where('connect', home)}${resumed}`;
}

/**
 * The line to show for this environment. `fetchImpl` is replaced in tests. onExposed: called when the
 * proxy answers with its exposed secrets (hooks/notice.mjs; count 0 when none), so the session is told once.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [timeoutMs]
 * @param {(exposed: { count: number, latest: number }) => void} [onExposed]
 * @param {{ home?: string, off?: () => boolean, source?: string }} [options]
 */
export async function sessionStatus(env = process.env, fetchImpl = fetch, timeoutMs = 1000, onExposed = () => {}, { home = homedir(), off = () => switchedOff(env.CLAUDE_CONFIG_DIR || undefined, home), source } = {}) {
  const provider = PROVIDERS.find(([k]) => truthy(env[k]));
  if (provider) return `🔴 TrustButMask: 이 세션은 프록시를 거치지 않고 ${provider[1]}에 바로 보냅니다(${provider[0]} 켜짐). TrustButMask는 Anthropic API로 직접 보내는 설정만 지원합니다(${OPERATIONS_DOC})`;
  const base = env.ANTHROPIC_BASE_URL;
  if (!base) return off() ? offLine(source, home) : '🔴 TrustButMask: ANTHROPIC_BASE_URL이 없어 이 세션은 프록시를 거치지 않습니다';
  let url;
  try {
    url = new URL(base);
  } catch {
    url = undefined;
  }
  if (!url || url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname)) {
    return '🔴 TrustButMask: ANTHROPIC_BASE_URL이 이 컴퓨터의 프록시가 아니어서 이 세션은 프록시를 거치지 않습니다';
  }
  // Before the health check: this hook's own fetch ignores these variables (unless NODE_USE_ENV_PROXY
  // is on), so it would answer green while Claude Code's requests go to the other proxy. env holds
  // settings.json env too: Claude Code passes it to the hook as it applies it to its own requests (a
  // settings NO_PROXY replacing the shell's; measured with 2.1.335).
  const via = proxyBypass(env, url);
  if (via) return `🔴 TrustButMask: 환경변수 ${via} 때문에 Claude Code가 마스킹하기 전 요청과 로그인 정보를 그 프록시로 평문으로 보냅니다. NO_PROXY에 ${url.hostname} 항목을 더하고(settings.json의 env에 NO_PROXY가 있으면 그 값에) Claude Code를 다시 시작하세요(${OPERATIONS_DOC} "세션 시작 상태 훅")`;
  let res;
  try {
    // redirect: manual, so an answer on this port can never send the check elsewhere.
    res = await fetchImpl(`${url.origin}${HEALTH_PATH}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return `🟡 TrustButMask: 응답하지 않습니다 (${url.host}). 이대로는 요청이 모두 실패합니다. 서비스 상태를 확인하세요(docs/guide.md "막혔을 때")${await movedNote(url, fetchImpl, timeoutMs)}`;
  }
  if (res.status === 200 && res.headers.get('x-trustbutmask') === '1') {
    const exposed = parseExposed(res.headers.get('x-trustbutmask-exposed'));
    // Marked even with none listed (latest 0): a session that started clean is told of the first one
    // as found just now, not as a list it never heard of.
    onExposed(exposed ?? { count: 0, latest: 0 });
    return `🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 (${url.host})${restartNote(res.headers.get('x-trustbutmask-restart'))}${inspectorNote(res.headers.get('x-trustbutmask-inspect'), home)}${keyStoreNote(res.headers.get('x-trustbutmask-keystore'))}${skipNote(res.headers.get('x-trustbutmask-skip'))}${exposed ? exposedAtStart(exposed, home) : ''}`;
  }
  // An older proxy without the health path (updated but not restarted), or another program on the port
  // (even one that answers 200 everywhere: no x-trustbutmask header).
  return `🔴 TrustButMask: ${url.host}의 응답이 예상과 다릅니다(HTTP ${res.status}). TrustButMask가 아닌 프로그램이면 요청이 보호 없이 나갈 수 있습니다. TrustButMask를 업데이트했다면 다시 시작하세요(docs/operations.md)${await movedNote(url, fetchImpl, timeoutMs)}`;
}

const isMain = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

/** What the hook prints for this input: the line, with the exposed secrets it names marked told for the session. */
export async function hookOutput(input, env = process.env, fetchImpl = fetch, home = homedir()) {
  const told = (e) => markTold(noticeDir(env), input?.session_id, e.latest);
  return JSON.stringify({ systemMessage: await sessionStatus(env, fetchImpl, 1000, told, { source: input?.source, home }) });
}

if (isMain) {
  try {
    process.stdout.write(`${await hookOutput(await readInput())}\n`);
  } catch {
    // never stand in the way of a session
  }
  process.exit(0);
}
