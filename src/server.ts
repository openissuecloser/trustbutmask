// Node http adapter + config. Binds 127.0.0.1 only.

import { existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { defaultConfigPath, defaultInspectorVenv, defaultVaultPath, readConfig, readTeamFiles, resolvePort } from './config.ts';
import { Inspector } from './inspect.ts';
import { inspectorLaunch } from './sandbox.ts';
import { ShadowModel } from './shadow.ts';
import { ShadowWatch } from './shadow-watch.ts';
import { HeldStore, heldPath } from './held-store.ts';
import { ShadowSlot } from './shadow-slot.ts';
import { rejectMac, ShadowFile, shadowPath } from './shadow-store.ts';
import { DEFAULT_SHADOW_MODEL, SECOND_SHADOW_MODEL, SHADOW_MODELS, shadowModelDir } from './shadow-models.ts';
import { contextLookaround } from './patterns.ts';
import { activityPath, dashboardTokenPath, loadDashboardToken } from './dashboard.ts';
import { loadRequestToken, REQUEST_TOKEN_HEADER, requestTokenPath } from './request-token.ts';
import { errorText } from './error-text.ts';
import { createProxy, logLine } from './proxy.ts';
import { configFile, DEFAULT_UPSTREAM } from './settings.ts';
import { HitStats } from './stats.ts';
import { checkVaultMode, dpapiFilePath, isWsl, KeyStoreUnavailable, keyLocation, noKeyStoreOf, openKey, type Key, type NoKeyStore } from './keystore.ts';
import { numberingOf, VaultFile } from './store.ts';
import { machineNames, windowsHomes } from './machine.ts';
import { codeVersion } from './code-version.ts';
import { sessionFinder } from './sessions.ts';
import { INSTALL_ENV_KEYS, installedProfiles, profileFor, rerunCommand, setSwitch, switchStatus } from './switch.ts';
import { uninstallCommands } from './purge.ts';
import { checkNode } from '../scripts/check-node.mjs';
import { shellArg } from '../scripts/term.mjs';
import { cliCommand, cliReady, useCliAs } from './cli-hint.ts';
import { launcherRuns } from '../scripts/launcher.mjs';

// The service runs this file directly (no npm pre-script): a Node whose regex engine drops
// modifiers would start and silently miss values. Runs after the static imports above, so it
// covers a Node that parses them (23+); Node 22 stops on a SyntaxError first, and install refuses it.
// A Node with the rest of the modifier bug starts, with a warning in the log (user regexes).
checkNode(undefined, { warnModifiers: true });
// Settings come from the config file and env vars only: an argument (`npm start -- --port 9000`)
// would be ignored while the user believes it applied.
if (process.argv.length > 2) {
  logLine('[fatal] npm start는 옵션을 받지 않습니다. 포트 등은 설정 파일이나 환경변수로 정하세요(docs/configuration.md).');
  process.exit(1);
}

const MAX_BODY = 64 * 1024 * 1024;

const vaultPath = process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath();

/**
 * A message ending in exactly one period. Module errors end either way (some end in a tool's own
 * stderr), so the line that prints or embeds one sets the ending.
 */
const sentence = (m: string) => `${m.replace(/[.\s]+$/, '')}.`;

/** This process's own log lines, timed like the proxy's (the macOS service log has no time of its own). */
const log = logLine;

const home = homedir();
// The commands its messages name: `trustbutmask …` while that command runs this repo (src/cli-hint.ts).
useCliAs(() => launcherRuns(fileURLToPath(new URL('..', import.meta.url)), home) && 'trustbutmask');
/** Paths in a line for the eye only (never opened from it): the home folder as ~, shorter and without the user name. */
const shown = (s: string) => (home && home !== sep ? s.split(home + sep).join(`~${sep}`) : s);

/** A startup step that can throw on a bad config: one [fatal] line, as for the other startup failures, not a stack trace. */
function orFatal<T>(step: () => T): T {
  try {
    return step();
  } catch (err) {
    log(`[fatal] ${sentence((err as Error).message)}`);
    process.exit(1);
  }
}

let vaultMode: 'memory' | 'file' | undefined;
try {
  vaultMode = checkVaultMode(process.env.TRUSTBUTMASK_VAULT);
} catch (err) {
  log(`[fatal] ${sentence((err as Error).message)}`);
  process.exit(1);
}

/** Set when the vault runs memory-only for want of a key store (not by TRUSTBUTMASK_VAULT=memory): the session line and the dashboard say so. */
let noKeyStore: NoKeyStore | undefined;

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
      const files = [path, ...(existsSync(dp) ? [dp] : [])].map((f) => `\n  ${shown(f)}`).join('');
      log(`[fatal] 값 기억 파일의 키를 열지 못했습니다: ${shown(sentence((err as Error).message))}\n키를 되살리세요: ${shown(where)}\n처음부터 다시 시작하려면 아래 파일을 지우세요(기억한 값은 잊힙니다).${files}`);
      process.exit(1);
    }
    if (!(err instanceof KeyStoreUnavailable)) {
      // A store that is there but failed (locked, denied) is usually temporary. Exiting lets the
      // agent retry; running on would silently drop value memory for the whole run.
      log(`[fatal] 키 저장소에서 키를 읽지 못했습니다: ${sentence((err as Error).message)}\n잠금을 풀고 다시 시작하세요.\n값을 기억하지 않고 돌리려면 설정하세요: TRUSTBUTMASK_VAULT=memory`);
      process.exit(1);
    }
    // No store on this machine and no vault yet: nothing to orphan, run without one.
    noKeyStore = noKeyStoreOf(err);
    log(`[warn] 키 저장소가 없습니다(${err.message}). 기억한 값은 다시 시작하면 사라집니다.\n키를 값 기억 파일 옆의 파일에 두려면(보호가 약함): TRUSTBUTMASK_VAULT=file\n이 경고를 끄려면: TRUSTBUTMASK_VAULT=memory`);
    return undefined;
  }
  if (key.file) log(`[warn] 값 기억 파일의 키가 파일에 있습니다. 그 폴더를 읽을 수 있는 사람은 누구나 값 기억 파일을 풀 수 있습니다.\n위치: ${shown(key.where)}`);
  const store = new VaultFile(path, key.key);
  try {
    store.load();
  } catch {
    log(`[fatal] 값 기억 파일을 풀지 못했습니다: ${shown(path)}\n처음부터 다시 시작하려면 이 파일을 지우세요(기억한 값은 잊힙니다).`);
    process.exit(1);
  }
  return store;
}

// The dashboard still serves its page without one; only its data needs the token.
function openDashboardToken(): string | undefined {
  try {
    return loadDashboardToken(dashboardTokenPath(vaultPath));
  } catch (err) {
    log(`[warn] 대시보드 토큰을 쓰지 못해 대시보드를 끕니다: ${(err as Error).message}`);
    return undefined;
  }
}

// Without one, a required token refuses every inspected request (the proxy says why); not required, nothing is checked.
function openRequestToken(): string | undefined {
  try {
    return loadRequestToken(requestTokenPath(vaultPath));
  } catch (err) {
    log(`[warn] 요청 토큰 파일을 쓰지 못했습니다: ${(err as Error).message}${cfg.requireRequestToken === false ? '' : '\n토큰을 요구하므로 Claude Code의 요청을 모두 차단합니다. 폴더 권한·디스크 공간을 확인하고 TrustButMask를 다시 시작하세요.'}`);
    return undefined;
  }
}

const configPath = process.env.TRUSTBUTMASK_CONFIG || defaultConfigPath();
const cfg = orFatal(() => readConfig(configPath));
if (cfg.ipRanges !== undefined) log('[warn] 설정의 ipRanges는 더 이상 쓰지 않습니다. 특정 기기를 가리키지 않는 주소(0.0.0.0, 루프백, 브로드캐스트 등)를 빼고 모든 IP를 마스킹합니다. 설정에서 빼세요.');
for (const e of cfg.allow ?? []) {
  if (typeof e === 'object' && e.regex === true && contextLookaround(e.pattern)) {
    log(`[warn] allow 정규식 ${JSON.stringify(e.pattern)}이(가) 값 바깥을 봅니다(맨 앞의 lookbehind나 맨 끝의 lookahead). 값 자체만 검사하므로 그 부분은 쓸모가 없습니다.`);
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
    log(`[warn] 번호 세대를 저장하지 못했습니다: ${(err as Error).message}`);
  }
  // The request records start over with the stats: deleting the vault is how the docs say to start clean.
  try {
    rmSync(activityPath(vaultPath), { force: true });
  } catch (err) {
    log(`[warn] 요청 기록을 지우지 못했습니다: ${(err as Error).message}`);
  }
}
// The text inside images/PDFs (config "inspectBinary", on by default): a Python process with the
// OCR models, started now when files may go out (allowBinary) so the models load before the first
// file; otherwise when the dashboard turns allowBinary on. Not usable (not set
// up) is not fatal: each file then counts as failed, and "inspectFail" decides.
const inspectBinary = cfg.inspectBinary ?? 'strip';
// Left out: files go out while inspected (proxy.ts binDefault, the same rule).
const allowBinary = cfg.allowBinary ?? inspectBinary !== 'off';
let inspector: Inspector | undefined;
if (inspectBinary !== 'off') {
  const python = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
  // In a sandbox with no network, no writes and no home folder (src/sandbox.ts), worked out at
  // each start: the venv can be set up while the proxy runs. -I: only the venv's packages. The
  // models come with inspector-setup, and a missing one fails here (the file counts as failed).
  const repo = fileURLToPath(new URL('..', import.meta.url));
  inspector = new Inspector({ command: python, args: [], launch: () => inspectorLaunch({ python, repo, port, env: process.env, protect: [dirname(vaultPath), dirname(configPath)] }), log });
  if (allowBinary) void inspector.start().then((r) => {
    log(
      r === true
        ? '[inspector] OCR 검사 준비됨'
        : r === 'models-missing'
          ? `[warn] OCR 모델이 없습니다.\n다시 실행하세요(TrustButMask는 다시 시작하지 않아도 됩니다): ${cliCommand('inspector-setup')}`
          : r === 'unavailable'
            ? `[warn] OCR 검사기가 설치되지 않아 이미지·PDF를 ${cfg.inspectFail === 'send' ? '검사 없이 보냅니다' : inspectBinary === 'strip' ? '빼고 보냅니다' : '담은 요청을 차단합니다'}.\n설치하려면(TrustButMask는 다시 시작하지 않아도 됩니다): ${cliCommand('inspector-setup')}\n검사 없이 보내려면 설정에 넣으세요: "inspectBinary": "off", "allowBinary": true`
            : `[warn] OCR 검사기가 준비되지 않았습니다(${r}).\n위의 [inspector] 줄을 확인하세요. 다음 파일이 오면 다시 시작합니다.`,
    );
  });
}

// Shadow mode (docs/model-shadow.md, off by default): the detection model reads what went
// out and the dashboard shows the names, addresses and organizations it finds; a second model, when
// set up, the secrets and internal numbers. Each runs in the inspector's sandbox and venv, in a
// process of its own, with its model folder readable. Turned on and off from the dashboard's 설정
// tab while running (src/shadow-slot.ts): each time on, the models are looked for again.
// A new vault (vault.bin gone: the user deleted it to start over) takes the candidates file with it,
// shadow mode on or not: it holds values that went out, and was written under the old key.
const shadowFile = store ? new ShadowFile(shadowPath(vaultPath), store.deriveKey('shadow-file')) : undefined;
if (shadowFile && freshVault) {
  try {
    shadowFile.remove();
  } catch (err) {
    log(`[warn] AI 관찰 모드 후보 파일을 지우지 못했습니다: ${(err as NodeJS.ErrnoException).code ?? (err as Error).name}`);
  }
}
// On by "shadowMode": true with the default model as npm run shadow-setup keeps it; a developer's
// TRUSTBUTMASK_SHADOW_MODEL names another model folder (and turns it on by itself, for good).
const shadowPinned = process.env.TRUSTBUTMASK_SHADOW_MODEL
  ? resolve(process.env.TRUSTBUTMASK_SHADOW_MODEL) // absolute: sandbox-exec takes no relative subpath
  : undefined;
const shadowModel = shadowPinned ?? shadowModelDir(DEFAULT_SHADOW_MODEL);
const shadowPython = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
const shadowLaunch = (folder: string, kinds: string) =>
  inspectorLaunch({ python: shadowPython, repo: fileURLToPath(new URL('..', import.meta.url)), port, env: process.env, protect: [dirname(vaultPath), dirname(configPath)], script: 'shadow.py', reads: [folder], vars: { TRUSTBUTMASK_SHADOW_MODEL: folder, TRUSTBUTMASK_SHADOW_KINDS: kinds } });
const secondSetUp = () => existsSync(join(shadowModelDir(SECOND_SHADOW_MODEL), 'model.onnx'));
// A ShadowWatch with its models, each time shadow mode is turned on (at the start too).
function makeShadow(): ShadowWatch {
  if (!existsSync(join(shadowModel, 'model.onnx'))) {
    log(`[warn] AI 관찰 모드를 켰지만 탐지 모델이 설치되지 않았습니다. 설치하세요(그다음 TrustButMask를 다시 시작하지 않아도 됩니다): ${cliCommand('shadow-setup')}`);
  }
  // The second model runs when its folder was set up by the time shadow mode is turned on (npm run
  // shadow-setup puts both): unlike the first it is not looked for again until then. The 설정 tab
  // says how to get it (ShadowSwitchState.second), not as a problem: the first model reads without it.
  const secondModel = secondSetUp() ? shadowModelDir(SECOND_SHADOW_MODEL) : undefined;
  const reader = (folder: string, kinds: string) => new ShadowModel({ launch: () => shadowLaunch(folder, kinds), log });
  const model = reader(shadowModel, SHADOW_MODELS[DEFAULT_SHADOW_MODEL]!.kinds);
  const second = secondModel ? reader(secondModel, SHADOW_MODELS[SECOND_SHADOW_MODEL]!.kinds) : undefined;
  // Loaded now, not at the first text: a setup problem shows on the dashboard right after turning it on.
  void model.start();
  // Kept beside the vault under keys derived from its key; memory-only when the vault is.
  const rejectKey = store?.deriveKey('shadow-reject');
  // A candidate's session onto the stats' session list (declared below; called only once requests come).
  const watch = new ShadowWatch({ model, ...(second && { second }), log, onSession: (s) => stats?.touch(s), ...(shadowFile && rejectKey && { persist: shadowFile, rejectMac: (v: string) => rejectMac(rejectKey, v) }) });
  log(`[shadow] AI 관찰 모드를 켭니다. 보낸 글에서 ${second ? '사람 이름·주소·조직 이름과 비밀번호·키·내부 번호로' : '사람 이름·주소·조직 이름으로'} 보이는 값을 찾아 대시보드 통계 탭에 보입니다. 후보는 ${shadowFile ? '암호화해 값 기억 파일 옆에 둡니다' : '메모리에만 있습니다'}.`);
  if (!second) log(`[shadow] 비밀번호·키·내부 번호를 찾는 두 번째 탐지 모델은 설치되지 않아 쓰지 않습니다. 쓰려면 설치한 뒤 대시보드에서 AI 관찰 모드를 껐다 켜거나 TrustButMask를 다시 시작하세요: ${cliCommand('shadow-setup')}`);
  return watch;
}
const shadow = new ShadowSlot({
  make: makeShadow,
  // The first model's files and what starts it (the venv's python, the sandbox): a setup that left
  // out the tokenizers package shows only once it runs (ShadowWatch.problem, said on the tab).
  installed: () => existsSync(join(shadowModel, 'model.onnx')) && !('why' in shadowLaunch(shadowModel, SHADOW_MODELS[DEFAULT_SHADOW_MODEL]!.kinds)),
  second: secondSetUp,
  // Off: a candidates file left from when it was on still goes with 모두 잊기.
  forgetFile: shadowFile && (() => {
    try {
      shadowFile.remove();
    } catch {
      shadowFile.save({ candidates: [], rejected: [], tally: {}, addressTally: {}, orgTally: {}, secretTally: {}, idTally: {} }); // as ShadowWatch.forgetAll
    }
  }),
  keeps: shadowFile !== undefined,
  on: cfg.shadowMode === true,
  pinned: shadowPinned !== undefined,
  log,
});

// Reading the switch drops an off record left next to settings that are on (src/switch.ts summary):
// at each start too, not only while the dashboard is open, since the session-status hook reads them.
try {
  switchStatus(homedir());
} catch {
  /* a record that cannot be removed: the dashboard says off, which errs the safe way */
}

// Labels are only stable with a persistent vault; a new vault starts the counts over.
const stats = store ? new HitStats(join(dirname(vaultPath), 'stats.json'), freshVault, numberingOf(store.numbering(), 'SECRET'), log) : undefined;
// The records of the images/PDFs kept from going (src/held-store.ts), under a key derived from the
// vault's: a new vault takes them with it, their labels and HMACs being the old vault's.
const heldStore = store ? new HeldStore(heldPath(vaultPath), store.deriveKey('held-files')) : undefined;
if (heldStore && freshVault) {
  try {
    heldStore.remove();
  } catch (err) {
    log(`[warn] 제외한 파일 목록의 기록 파일을 지우지 못했습니다: ${(err as NodeJS.ErrnoException).code ?? (err as Error).name}`);
  }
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
  shadow,
  shadowMode: cfg.shadowMode,
  skipKinds: cfg.skipKinds,
  learnCredentials: cfg.learnCredentials,
  learnProjects: cfg.learnProjects,
  learn: cfg.learn,
  dumpDir: process.env.TRUSTBUTMASK_DUMP_DIR,
  store,
  stats,
  ...(heldStore && { heldStore }),
  // Kept like the stats (started over with a new vault above), and memory-only like them when the vault is.
  activityFile: store ? activityPath(vaultPath) : undefined,
  dashboardToken: openDashboardToken(),
  requestToken: openRequestToken(),
  // On unless the config turns it off: refusing is what keeps another OS user's requests out (src/request-token.ts).
  requireRequestToken: cfg.requireRequestToken !== false,
  configFile: configFile(configPath),
  team,
  port,
  portFromEnv: Boolean(process.env.TRUSTBUTMASK_PORT),
  uninstallCommands: () => uninstallCommands({ repo: fileURLToPath(new URL('..', import.meta.url)), env: process.env, home: homedir(), cli: cliReady() }),
  machine: machineNames(),
  codeVersion: () => codeVersion(),
  noKeyStore,
  // The install records under this home (src/switch.ts): the service runs as the user who installed it.
  onOff: { status: () => switchStatus(homedir()), set: (on) => setSwitch(homedir(), on) },
  // Transcripts of the default profile, this process's, and every profile install set up; and the
  // Claude desktop app's Cowork sessions while it sends through here (third-party inference: Claude-3p;
  // under WSL the Windows app's, coworkRoots).
  sessionInfo: sessionFinder(
    () => [
      join(homedir(), '.claude'),
      ...(process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR] : []),
      ...installedProfiles(homedir()).map((p) => dirname(p.settings)),
    ],
    Date.now,
    coworkRoots,
  ),
}));

/**
 * Where the Claude desktop app keeps its Cowork sessions. Under WSL the app runs on Windows and sends
 * here through localhost: its folder in every Windows user's AppData, both Roaming (where an Electron
 * app keeps its data) and Local (where its third-party settings are), as which one holds the sessions
 * is not confirmed on a Windows machine yet (docs/windows.md). Listed again on each reindex
 * (sessions.ts LIST_MS), so a user added later is seen; a folder that is not there lists nothing.
 */
function coworkRoots(): string[] {
  const sessions = ['Claude-3p', 'local-agent-mode-sessions'];
  if (process.platform === 'darwin') return [join(homedir(), 'Library', 'Application Support', ...sessions)];
  if (process.platform !== 'linux' || !isWsl()) return [];
  return windowsHomes().flatMap((h) => [join(h, 'AppData', 'Roaming', ...sessions), join(h, 'AppData', 'Local', ...sessions)]);
}

const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

const server = createServer(async (req, res) => {
  // What a line about this request can name: the method, the path without its query, and the proxy's
  // request number once there is a response ([n], as on its request line). Never the body.
  let what = `${req.method} ${(req.url ?? '').split('?')[0]}`;
  try {
    // DNS-rebinding guard: browsers send the attacker's hostname here.
    if (!allowedHosts.has(req.headers.host ?? '')) {
      res.writeHead(403).end();
      return;
    }
    if (Number(req.headers['content-length']) > MAX_BODY) {
      res.writeHead(413).end();
      return;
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
    const request = (body?: Buffer) => new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body, signal: hangUp.signal });
    // Refused before the body is read (a web page's request, a path not served): a page posting
    // 64MB bodies in parallel had them all held in memory just to be told 403. Node discards the
    // unread rest as it arrives (no 64MB cutoff then: a sender that never stops is held until the
    // server's request timeout, costing loopback bandwidth, not memory).
    let response = await proxy.answerUnread(request());
    if (!response) {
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
      response = await proxy.handle(request(hasBody ? Buffer.concat(chunks) : undefined));
    }
    const n = proxy.requestId(response);
    if (n !== undefined) what = `[${n}] ${what}`;
    const out: Record<string, string> = {};
    response.headers.forEach((v, k) => (out[k] = v));
    res.writeHead(response.status, out);
    if (response.body && req.method !== 'HEAD') {
      // pipeline: if Claude Code disconnects (Esc), cancel the upstream stream too,
      // instead of letting generation run on.
      await pipeline(Readable.fromWeb(response.body as any), res).catch((err: NodeJS.ErrnoException) => {
        // Claude Code hanging up is routine; anything else (the upstream reset mid-stream) gets a
        // line saying so, with no content: the error message could quote the stream.
        if (!hangUp.signal.aborted) log(`[warn] ${what}: 응답 스트림이 중간에 끝났습니다(${err.code ?? err.name}).`);
        res.destroy();
      });
    } else {
      res.end();
    }
  } catch (err) {
    log(`[error] ${what}: ${errorText(err)}`);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: '[TrustButMask] 내부 오류가 났습니다. TrustButMask 로그의 [error] 줄을 확인하세요.' } }));
  }
});

// Without this a busy port is an uncaught 'error' event: a stack trace with no hint, then the
// service manager restarts it into the same failure. Only for listening: later server errors
// (EMFILE on accept, say) get their own wording below.
const onListenError = (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    // This proxy's profile, rerun as it was installed (src/switch.ts rerunCommand): a bare rerun would
    // add a service to a --no-service install, guard the repo folder again after --dev, or move the
    // service to the default vault. Without a record, this process's env (the service's, as installed).
    // The port is left out: it is what has to change. Given in TRUSTBUTMASK_PORT it wins over the
    // config's "port" (config.ts resolvePort), so then that is the one to change.
    const env = Object.fromEntries(INSTALL_ENV_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]!]));
    const again = rerunCommand(profileFor(process.env.CLAUDE_CONFIG_DIR || undefined, home), cliReady() ? 'trustbutmask install' : `node ${shellArg(join(fileURLToPath(new URL('..', import.meta.url)), 'scripts', 'install.mjs'))}`, home, { fallback: env, omit: ['TRUSTBUTMASK_PORT'] });
    const flags = again.recorded ? '' : ' 설치할 때 붙인 옵션이 있으면 그대로 붙이세요.';
    const change = process.env.TRUSTBUTMASK_PORT
      ? `그것을 멈추세요. 다른 포트를 쓰려면 아래 명령 앞에 TRUSTBUTMASK_PORT=<다른 포트>를 붙여 설치 스크립트를 다시 실행하세요.${flags}`
      : `그것을 멈추거나 설정의 "port"를 다른 값으로 바꾸세요.\n포트를 바꿨다면 Claude Code가 새 포트를 쓰도록 아래 명령으로 설치 스크립트를 다시 실행하세요.${flags}`;
    log(`[fatal] 127.0.0.1의 ${port} 포트를 이미 쓰고 있습니다. 다른 TrustButMask(또는 다른 프로그램)가 돌고 있습니다.\n${change}\n${again.cmd}`);
  } else {
    log(`[fatal] 127.0.0.1:${port}에서 연결을 받지 못했습니다: ${err.message}`);
  }
  process.exit(1);
};
server.once('error', onListenError);

server.listen(port, '127.0.0.1', () => {
  server.off('error', onListenError);
  // As before this handler existed, the process exits (the service manager restarts it); the log says why.
  server.on('error', (err) => {
    log(`[fatal] 서버 오류: ${err.message}`);
    process.exit(1);
  });
  // The dashboard as a command, not its address: this log is a file other tools (and Claude) read,
  // and the address holds the token. The base URL line only for a start without install (install
  // put it in settings.json): not a step every start asks for. The request token as the file to read,
  // never its value, for the same reason.
  const tokenFile = shown(requestTokenPath(vaultPath));
  const tokenArg = tokenFile.startsWith(`~${sep}`) ? `~${sep}${shellArg(tokenFile.slice(2))}` : shellArg(tokenFile);
  const headers = cfg.requireRequestToken === false ? '' : `ANTHROPIC_CUSTOM_HEADERS="${REQUEST_TOKEN_HEADER}: $(cat ${tokenArg})" `;
  log(
    `TrustButMask 시작함: http://127.0.0.1:${port} (기억한 값: ${store ? `${proxy.vault.size}개` : '메모리에만 기억'})\n` +
      `대시보드: ${cliCommand('dashboard')}\n` +
      `설치하지 않고 연결할 때만: ${headers}ANTHROPIC_BASE_URL=http://127.0.0.1:${port} claude`,
  );
});
