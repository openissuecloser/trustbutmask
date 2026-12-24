// Node http adapter + config. Binds 127.0.0.1 only.

import { existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { defaultConfigPath, defaultInspectorVenv, defaultVaultPath, pdfMode, readConfig, readTeamFiles, resolvePort } from './config.ts';
import { Inspector } from './inspect.ts';
import { redactImage, type RedactOptions } from './redact.ts';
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
import { chosenLanguage, languageNote, t } from '../hooks/i18n.mjs';

// The service runs this file directly (no npm pre-script): a Node whose regex engine drops
// modifiers would start and silently miss values. Runs after the static imports above, so it
// covers a Node that parses them (23+); Node 22 stops on a SyntaxError first, and install refuses it.
// A Node with the rest of the modifier bug starts, with a warning in the log (user regexes).
checkNode(undefined, { warnModifiers: true });
// Settings come from the config file and env vars only: an argument (`npm start -- --port 9000`)
// would be ignored while the user believes it applied.
if (process.argv.length > 2) {
  logLine(`[fatal] ${t('server.noArgs')}`);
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
      log(`[fatal] ${t('server.keyOpen', shown(sentence((err as Error).message)), shown(where))}${files}`);
      process.exit(1);
    }
    if (!(err instanceof KeyStoreUnavailable)) {
      // A store that is there but failed (locked, denied) is usually temporary. Exiting lets the
      // agent retry; running on would silently drop value memory for the whole run.
      log(`[fatal] ${t('server.keyRead', sentence((err as Error).message))}`);
      process.exit(1);
    }
    // No store on this machine and no vault yet: nothing to orphan, run without one.
    noKeyStore = noKeyStoreOf(err);
    log(`[warn] ${t('server.noKeyStore', err.message)}`);
    return undefined;
  }
  if (key.file) log(`[warn] ${t('server.keyInFile', shown(key.where))}`);
  const store = new VaultFile(path, key.key);
  try {
    store.load();
  } catch {
    log(`[fatal] ${t('server.vaultOpen', shown(path))}`);
    process.exit(1);
  }
  return store;
}

// The dashboard still serves its page without one; only its data needs the token.
function openDashboardToken(): string | undefined {
  try {
    return loadDashboardToken(dashboardTokenPath(vaultPath));
  } catch (err) {
    log(`[warn] ${t('server.dashboardToken', (err as Error).message)}`);
    return undefined;
  }
}

// Without one, a required token refuses every inspected request (the proxy says why); not required, nothing is checked.
function openRequestToken(): string | undefined {
  try {
    return loadRequestToken(requestTokenPath(vaultPath));
  } catch (err) {
    log(`[warn] ${t('server.requestToken', (err as Error).message, cfg.requireRequestToken !== false)}`);
    return undefined;
  }
}

const configPath = process.env.TRUSTBUTMASK_CONFIG || defaultConfigPath();
const cfg = orFatal(() => readConfig(configPath));
if (cfg.ipRanges !== undefined) log(`[warn] ${t('server.ipRanges')}`);
for (const e of cfg.allow ?? []) {
  if (typeof e === 'object' && e.regex === true && contextLookaround(e.pattern)) {
    log(`[warn] ${t('server.allowLookaround', JSON.stringify(e.pattern))}`);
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
    log(`[warn] ${t('server.renumber', (err as Error).message)}`);
  }
  // The request records start over with the stats: deleting the vault is how the docs say to start clean.
  try {
    rmSync(activityPath(vaultPath), { force: true });
  } catch (err) {
    log(`[warn] ${t('server.activityRemove', (err as Error).message)}`);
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
/** What happens to files the inspector cannot read, as the config has it at startup (proxy.ts inspectorNotice, the same rule). */
const unreadFiles = (): 'send' | 'strip' | 'block' | 'imageBlock' | 'pdfBlock' => {
  if (cfg.inspectFail === 'send') return 'send';
  const image = inspectBinary === 'block' ? 'block' : 'strip';
  const pdf = pdfMode(cfg);
  return image === pdf ? image : image === 'block' ? 'imageBlock' : 'pdfBlock';
};
// "redact": the process that paints boxes black (inspector/redact.py), in the inspector's sandbox
// and venv but without its models, a new one for each image (src/redact.ts redactImage). Given under
// "strip" and "block" too: the dashboard switches between the three while running (proxy.ts modeOf).
let redact: RedactOptions | undefined;
if (inspectBinary !== 'off') {
  const python = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
  // In a sandbox with no network, no writes and no home folder (src/sandbox.ts), worked out at
  // each start: the venv can be set up while the proxy runs. -I: only the venv's packages. The
  // models come with inspector-setup, and a missing one fails here (the file counts as failed).
  const repo = fileURLToPath(new URL('..', import.meta.url));
  inspector = new Inspector({ command: python, args: [], launch: () => inspectorLaunch({ python, repo, port, env: process.env, protect: [dirname(vaultPath), dirname(configPath)] }), log });
  redact = { launch: () => inspectorLaunch({ python, repo, port, env: process.env, protect: [dirname(vaultPath), dirname(configPath)], script: 'redact.py' }), log };
  if (allowBinary) void inspector.start().then((r) => {
    log(
      r === true
        ? `[inspector] ${t('server.inspector.ready')}`
        : r === 'models-missing'
          ? `[warn] ${t('server.inspector.modelsMissing', cliCommand('inspector-setup'))}`
          : r === 'unavailable'
            // What happens to the files meanwhile, as the session-status hook says it (text-ko.mjs FILES).
            ? `[warn] ${t('server.inspector.unavailable', unreadFiles(), cliCommand('inspector-setup'))}`
            : `[warn] ${t('server.inspector.notReady', r)}`,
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
    log(`[warn] ${t('server.shadow.fileRemove', (err as NodeJS.ErrnoException).code ?? (err as Error).name)}`);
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
    log(`[warn] ${t('server.shadow.noModel', cliCommand('shadow-setup'))}`);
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
  log(`[shadow] ${t('server.shadow.on', second !== undefined, shadowFile !== undefined)}`);
  if (!second) log(`[shadow] ${t('server.shadow.noSecond', cliCommand('shadow-setup'))}`);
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
    log(`[warn] ${t('server.heldRemove', (err as NodeJS.ErrnoException).code ?? (err as Error).name)}`);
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
  inspectPdf: cfg.inspectPdf,
  inspectFail: cfg.inspectFail,
  inspector,
  ...(redact && { redact: (type: string, data: string, rects: Parameters<typeof redactImage>[3]) => redactImage(redact, type, data, rects) }),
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
        if (!hangUp.signal.aborted) log(`[warn] ${what}: ${t('server.streamEnded', err.code ?? err.name)}`);
        res.destroy();
      });
    } else {
      res.end();
    }
  } catch (err) {
    log(`[error] ${what}: ${errorText(err)}`);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `[TrustButMask] ${t('server.internalError')}` } }));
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
    // fromEnv: the port came from TRUSTBUTMASK_PORT. recorded: the command carries the install's options.
    log(`[fatal] ${t('server.portBusy', port, !!process.env.TRUSTBUTMASK_PORT, again.recorded)}\n${again.cmd}`);
  } else {
    log(`[fatal] ${t('server.listenFailed', port, err.message)}`);
  }
  process.exit(1);
};
server.once('error', onListenError);

server.listen(port, '127.0.0.1', () => {
  server.off('error', onListenError);
  // As before this handler existed, the process exits (the service manager restarts it); the log says why.
  server.on('error', (err) => {
    log(`[fatal] ${t('server.error', err.message)}`);
    process.exit(1);
  });
  // The dashboard as a command, not its address: this log is a file other tools (and Claude) read,
  // and the address holds the token. The base URL line only for a start without install (install
  // put it in settings.json): not a step every start asks for. The request token as the file to read,
  // never its value, for the same reason.
  const tokenFile = shown(requestTokenPath(vaultPath));
  const tokenArg = tokenFile.startsWith(`~${sep}`) ? `~${sep}${shellArg(tokenFile.slice(2))}` : shellArg(tokenFile);
  const headers = cfg.requireRequestToken === false ? '' : `ANTHROPIC_CUSTOM_HEADERS="${REQUEST_TOKEN_HEADER}: $(cat ${tokenArg})" `;
  // remembered: the vault's count, undefined when memory-only.
  log(t('server.started', port, store ? proxy.vault.size : undefined, cliCommand('dashboard'), `${headers}ANTHROPIC_BASE_URL=http://127.0.0.1:${port} claude`));
  // A language from the OS (no language file: a start without install): how to change it, in both languages.
  const lang = chosenLanguage();
  if (lang.why === 'os') log(t('server.language', languageNote(lang.language, cliCommand('language'))));
});
