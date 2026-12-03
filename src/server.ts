// Node http adapter + config. Binds 127.0.0.1 only.

import { existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { defaultConfigPath, defaultInspectorVenv, defaultVaultPath, readConfig, readTeamFiles, resolvePort } from './config.ts';
import { Inspector } from './inspect.ts';
import { contextLookaround } from './patterns.ts';
import { activityPath, dashboardTokenPath, loadDashboardToken } from './dashboard.ts';
import { errorText } from './error-text.ts';
import { createProxy } from './proxy.ts';
import { configFile, DEFAULT_UPSTREAM } from './settings.ts';
import { HitStats } from './stats.ts';
import { checkVaultMode, dpapiFilePath, KeyStoreUnavailable, keyLocation, openKey, type Key } from './keystore.ts';
import { numberingOf, VaultFile } from './store.ts';
import { machineNames } from './machine.ts';
import { codeVersion } from './code-version.ts';
import { checkNode } from '../scripts/check-node.mjs';

// The service runs this file directly (no npm pre-script): a Node whose regex engine drops
// modifiers would start and silently miss values. Runs after the static imports above, so it
// covers a Node that parses them (23+); Node 22 stops on a SyntaxError first, and install refuses it.
checkNode();

const MAX_BODY = 64 * 1024 * 1024;

const vaultPath = process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath();

/**
 * A message ending in exactly one period. Module errors end either way (some end in a tool's own
 * stderr), so the line that prints or embeds one sets the ending.
 */
const sentence = (m: string) => `${m.replace(/[.\s]+$/, '')}.`;

/** A startup step that can throw on a bad config: one [fatal] line, as for the other startup failures, not a stack trace. */
function orFatal<T>(step: () => T): T {
  try {
    return step();
  } catch (err) {
    console.error(`[fatal] ${sentence((err as Error).message)}`);
    process.exit(1);
  }
}

let vaultMode: 'memory' | 'file' | undefined;
try {
  vaultMode = checkVaultMode(process.env.TRUSTBUTMASK_VAULT);
} catch (err) {
  console.error(`[fatal] ${sentence((err as Error).message)}`);
  process.exit(1);
}

function openStore(): VaultFile | undefined {
  if (vaultMode === 'memory') return undefined;
  const path = vaultPath;
  let key: Key;
  const exists = existsSync(path);
  try {
    // An existing vault needs its own key; a new one would only fail to decrypt it.
    key = openKey({ vaultPath: path, create: !exists, mode: vaultMode });
  } catch (err) {
    if (exists) {
      // Running memory-only would restart labels at 1 under old stats.
      const where = keyLocation({ vaultPath: path, mode: vaultMode });
      // A DPAPI key left behind would be tried (and fail) again on the fresh start.
      const dp = dpapiFilePath(path);
      const also = existsSync(dp) ? `, ${dp}` : '';
      console.error(`[fatal] 값 기억 파일의 키를 열지 못했습니다: ${sentence((err as Error).message)} ${where}을(를) 되살리거나, 처음부터 다시 시작하려면 ${path}${also}을(를) 지우세요(기억한 값은 잊힙니다).`);
      process.exit(1);
    }
    if (!(err instanceof KeyStoreUnavailable)) {
      // A store that is there but failed (locked, denied) is usually temporary. Exiting lets the
      // agent retry; running on would silently drop value memory for the whole run.
      console.error(`[fatal] 키 저장소에서 키를 읽지 못했습니다: ${sentence((err as Error).message)} 잠금을 풀고 다시 시작하거나, 값을 기억하지 않고 돌리려면 TRUSTBUTMASK_VAULT=memory를 설정하세요.`);
      process.exit(1);
    }
    // No store on this machine and no vault yet: nothing to orphan, run without one.
    console.error(`[warn] 키 저장소가 없습니다(${err.message}). 기억한 값은 다시 시작하면 사라집니다. TRUSTBUTMASK_VAULT=file이면 키를 값 기억 파일 옆의 파일에 둡니다(보호가 약함). TRUSTBUTMASK_VAULT=memory면 이 경고가 나오지 않습니다.`);
    return undefined;
  }
  if (key.file) console.error(`[warn] 값 기억 파일의 키가 파일에 있습니다(${key.where}). 그 폴더를 읽을 수 있는 사람은 누구나 값 기억 파일을 풀 수 있습니다.`);
  const store = new VaultFile(path, key.key);
  try {
    store.load();
  } catch {
    console.error(`[fatal] ${path}을(를) 풀지 못했습니다. 처음부터 다시 시작하려면 이 파일을 지우세요(기억한 값은 잊힙니다).`);
    process.exit(1);
  }
  return store;
}

// The dashboard still serves its page without one; only its data needs the token.
function openDashboardToken(): string | undefined {
  try {
    return loadDashboardToken(dashboardTokenPath(vaultPath));
  } catch (err) {
    console.error(`[warn] 대시보드 토큰을 쓰지 못해 대시보드를 끕니다: ${(err as Error).message}`);
    return undefined;
  }
}

const configPath = process.env.TRUSTBUTMASK_CONFIG || defaultConfigPath();
const cfg = orFatal(() => readConfig(configPath));
if (cfg.ipRanges !== undefined) console.warn('[warn] 설정의 ipRanges는 더 이상 쓰지 않습니다. 특정 기기를 가리키지 않는 주소(0.0.0.0, 루프백, 브로드캐스트 등)를 빼고 모든 IP를 가립니다. 설정에서 빼세요.');
for (const e of cfg.allow ?? []) {
  if (typeof e === 'object' && e.regex === true && contextLookaround(e.pattern)) {
    console.warn(`[warn] allow 정규식 ${JSON.stringify(e.pattern)}이(가) 값 바깥을 봅니다(맨 앞의 lookbehind나 맨 끝의 lookahead). 값 자체만 검사하므로 그 부분은 쓸모가 없습니다.`);
  }
}
// Missing or invalid shared files stop the start: running without a team's terms would send them.
const team = orFatal(() => readTeamFiles(cfg.include));
const port = orFatal(() => resolvePort(process.env.TRUSTBUTMASK_PORT, cfg));
const store = openStore();
// A new vault numbers every label from 1: a new numbering, so stats left from an older vault (a
// fresh start whose stats save failed) cannot list or hide the new values' labels.
const freshVault = !existsSync(vaultPath);
if (store && freshVault) {
  try {
    store.renumber();
  } catch (err) {
    console.error(`[warn] 번호 세대를 저장하지 못했습니다: ${(err as Error).message}`);
  }
  // The recent requests start over with the stats: deleting the vault is how the docs say to start clean.
  try {
    rmSync(activityPath(vaultPath), { force: true });
  } catch (err) {
    console.error(`[warn] 최근 요청 기록을 지우지 못했습니다: ${(err as Error).message}`);
  }
}
// The text inside images/PDFs (config "inspectBinary", on by default): a Python process with the
// OCR models, started now when files may go out (allowBinary) so the models load before the first
// file; otherwise on the first file, should the dashboard turn allowBinary on. Not usable (not set
// up) is not fatal: each file then counts as failed, and "inspectFail" decides.
const inspectBinary = cfg.inspectBinary ?? 'strip';
// Left out: files go out while inspected (proxy.ts binDefault, the same rule).
const allowBinary = cfg.allowBinary ?? inspectBinary !== 'off';
let inspector: Inspector | undefined;
if (inspectBinary !== 'off') {
  const python = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
  // -I: only the venv's packages, nothing from the working folder or PYTHON* variables.
  // No network while running: the models come with inspector-setup, and a missing one must fail
  // here (the file counts as failed), not be fetched from inside the proxy. The proxy variables
  // point every HTTP client in it (RapidOCR's downloads) at a closed local port.
  const offline = 'http://127.0.0.1:9';
  const env = { ...process.env, HTTP_PROXY: offline, HTTPS_PROXY: offline, ALL_PROXY: offline, http_proxy: offline, https_proxy: offline, all_proxy: offline, NO_PROXY: '', no_proxy: '' };
  inspector = new Inspector({ command: python, args: ['-I', fileURLToPath(new URL('../inspector/inspector.py', import.meta.url))], env, log: (l) => console.error(l) });
  if (allowBinary) void inspector.start().then((r) => {
    console.error(
      r === true
        ? '[inspector] 이미지·PDF 글자 검사 준비됨'
        : r === 'models-missing'
          ? '[warn] 이미지·PDF 글자 검사에 쓸 OCR 모델이 없습니다. npm run inspector-setup을 다시 실행하세요(프록시는 다시 시작하지 않아도 됩니다).'
          : r === 'unavailable'
            ? `[warn] 이미지·PDF 글자 검사 프로그램이 설치되지 않아 이미지·PDF를 ${cfg.inspectFail === 'send' ? '검사 없이 보냅니다' : inspectBinary === 'strip' ? '빼고 보냅니다' : '막습니다'}. npm run inspector-setup으로 설치하거나, 검사 없이 보내려면 설정에 "inspectBinary": "off"와 "allowBinary": true를 넣으세요.`
            : `[warn] 이미지·PDF 글자 검사 프로그램이 준비되지 않았습니다(${r}). 위의 [inspector] 줄을 확인하세요. 다음 파일이 오면 다시 시작합니다.`,
    );
  });
}

// An invalid regex or domain throws in the Detector here.
const proxy = orFatal(() => createProxy({
  upstream: cfg.upstream ?? DEFAULT_UPSTREAM,
  dictionary: cfg.dictionary,
  allow: cfg.allow,
  domains: cfg.domains,
  allowBinary,
  binaryCleanFail: cfg.binaryCleanFail,
  inspectBinary,
  inspectFail: cfg.inspectFail,
  inspector,
  learnCredentials: cfg.learnCredentials,
  learnProjects: cfg.learnProjects,
  learn: cfg.learn,
  dumpDir: process.env.TRUSTBUTMASK_DUMP_DIR,
  store,
  // Labels are only stable with a persistent vault; a new vault starts the counts over.
  stats: store ? new HitStats(join(dirname(vaultPath), 'stats.json'), freshVault, numberingOf(store.numbering(), 'SECRET')) : undefined,
  // Kept like the stats (started over with a new vault above), and memory-only like them when the vault is.
  activityFile: store ? activityPath(vaultPath) : undefined,
  dashboardToken: openDashboardToken(),
  configFile: configFile(configPath),
  team,
  port,
  machine: machineNames(),
  codeVersion: () => codeVersion(),
}));
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

const server = createServer(async (req, res) => {
  try {
    // DNS-rebinding guard: browsers send the attacker's hostname here.
    if (!allowedHosts.has(req.headers.host ?? '')) {
      res.writeHead(403).end();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(c);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    // Claude Code hanging up (Esc) before the reply is done aborts the upstream fetch too: without
    // this only a streaming reply already under way noticed (through pipeline below), and a
    // non-streaming one ran, and was billed, to the end.
    const hangUp = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) hangUp.abort();
    });
    const response = await proxy.handle(
      new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
        signal: hangUp.signal,
      }),
    );
    const out: Record<string, string> = {};
    response.headers.forEach((v, k) => (out[k] = v));
    res.writeHead(response.status, out);
    if (response.body && req.method !== 'HEAD') {
      // pipeline: if Claude Code disconnects (Esc), cancel the upstream stream too,
      // instead of letting generation run on.
      await pipeline(Readable.fromWeb(response.body as any), res).catch((err: NodeJS.ErrnoException) => {
        // Claude Code hanging up is routine; anything else (the upstream reset mid-stream) gets a
        // line saying so, with no content: the error message could quote the stream.
        if (!hangUp.signal.aborted) console.error(`[warn] ${req.url}: 응답 스트림이 중간에 끝났습니다(${err.code ?? err.name}).`);
        res.destroy();
      });
    } else {
      res.end();
    }
  } catch (err) {
    console.error(`[error] ${errorText(err)}`);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: '[TrustButMask] 내부 오류가 났습니다. 프록시 로그의 [error] 줄을 확인하세요.' } }));
  }
});

// Without this a busy port is an uncaught 'error' event: a stack trace with no hint, then the
// service manager restarts it into the same failure. Only for listening: later server errors
// (EMFILE on accept, say) get their own wording below.
const onListenError = (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[fatal] 127.0.0.1의 ${port} 포트를 이미 쓰고 있습니다. 다른 TrustButMask(또는 다른 프로그램)가 돌고 있습니다. 그것을 멈추거나 설정의 "port"를 다른 값으로 바꾸세요(바꾼 뒤에는 Claude Code가 새 포트를 쓰도록 node scripts/install.mjs를 다시 실행하세요).`);
  } else {
    console.error(`[fatal] 127.0.0.1:${port}에서 연결을 받지 못했습니다: ${err.message}`);
  }
  process.exit(1);
};
server.once('error', onListenError);

server.listen(port, '127.0.0.1', () => {
  server.off('error', onListenError);
  // As before this handler existed, the process exits (the service manager restarts it); the log says why.
  server.on('error', (err) => {
    console.error(`[fatal] 서버 오류: ${err.message}`);
    process.exit(1);
  });
  console.error(`TrustButMask 시작함: http://127.0.0.1:${port} (기억한 값: ${store ? `${proxy.vault.size}개` : '메모리에만 기억'})`);
  console.error(`  export ANTHROPIC_BASE_URL=http://127.0.0.1:${port}`);
  // Not the address itself: this log is a file other tools (and Claude) read.
  console.error('  대시보드: npm run dashboard');
});
