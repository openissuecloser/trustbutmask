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
import { t } from './i18n.mjs';
import { exposedAtStart, markTold, noticeDir, parseExposed, readInput, runOf } from './notice.mjs';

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
// <files>: what happens to them meanwhile (config "inspectFail"); imageBlock, pdfBlock: images and
// PDFs go by different modes (inspectBinary, inspectPdf), one refused and the other left out.
const FILES = new Set(['strip', 'block', 'send', 'imageBlock', 'pdfBlock']);
function inspectorNote(header, home) {
  const [problem, files] = (header ?? '').split(' ');
  if (!FILES.has(files ?? '')) return '';
  if (problem === 'unavailable') return t('status.inspector.unavailable', files, runOf('inspector-setup', home));
  if (problem === 'models-missing') return t('status.inspector.modelsMissing', files, runOf('inspector-setup', home));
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
      return t('status.moved', DEFAULT_PORT, OPERATIONS_DOC);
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
  return t('status.restart', OPERATIONS_DOC);
}

// The proxy's "x-trustbutmask-skip: SECRET,EMAIL": kinds the user left unprotected (config
// "skipKinds", src/protect.ts SKIPPABLE), by the names of the dashboard's switches (the table's
// `kind.skipName`; a kind not known there shows as sent). Without it the line above would say every
// value is masked.
export function skipNote(header) {
  const kinds = (header ?? '').split(',').filter((k) => /^[A-Z_]{1,32}$/.test(k));
  if (!kinds.length) return '';
  return t('status.skip', kinds.map((k) => t('kind.skipName', k)));
}

// The proxy's "x-trustbutmask-keystore: <missing>" (src/keystore.ts NoKeyStore): no key store, so the
// vault is memory-only though nobody chose that. 'secret-tool': Linux without libsecret-tools.
// An unknown value says nothing.
function keyStoreNote(header) {
  if (header === 'secret-tool') return t('status.keystore.secretTool', OPERATIONS_DOC);
  if (header === 'none') return t('status.keystore.none', OPERATIONS_DOC);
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
  return t('status.off', runOf('connect', home)) + (source === 'resume' ? t('status.offResumed') : '');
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
  if (provider) return t('status.provider', provider[1], provider[0], OPERATIONS_DOC);
  const base = env.ANTHROPIC_BASE_URL;
  if (!base) return off() ? offLine(source, home) : t('status.noBaseUrl');
  let url;
  try {
    url = new URL(base);
  } catch {
    url = undefined;
  }
  if (!url || url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname)) {
    return t('status.notLocal');
  }
  // Before the health check: this hook's own fetch ignores these variables (unless NODE_USE_ENV_PROXY
  // is on), so it would answer green while Claude Code's requests go to the other proxy. env holds
  // settings.json env too: Claude Code passes it to the hook as it applies it to its own requests (a
  // settings NO_PROXY replacing the shell's; measured with 2.1.335).
  const via = proxyBypass(env, url);
  if (via) return t('status.proxyVar', via, url.hostname, OPERATIONS_DOC);
  let res;
  try {
    // redirect: manual, so an answer on this port can never send the check elsewhere.
    res = await fetchImpl(`${url.origin}${HEALTH_PATH}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return t('status.down', url.host) + (await movedNote(url, fetchImpl, timeoutMs));
  }
  if (res.status === 200 && res.headers.get('x-trustbutmask') === '1') {
    const exposed = parseExposed(res.headers.get('x-trustbutmask-exposed'));
    // Marked even with none listed (latest 0): a session that started clean is told of the first one
    // as found just now, not as a list it never heard of.
    onExposed(exposed ?? { count: 0, latest: 0 });
    return `${t('status.protected', url.host)}${restartNote(res.headers.get('x-trustbutmask-restart'))}${inspectorNote(res.headers.get('x-trustbutmask-inspect'), home)}${keyStoreNote(res.headers.get('x-trustbutmask-keystore'))}${skipNote(res.headers.get('x-trustbutmask-skip'))}${exposed ? exposedAtStart(exposed, home) : ''}`;
  }
  // An older proxy without the health path (updated but not restarted), or another program on the port
  // (even one that answers 200 everywhere: no x-trustbutmask header).
  return t('status.unexpected', url.host, res.status) + (await movedNote(url, fetchImpl, timeoutMs));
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
