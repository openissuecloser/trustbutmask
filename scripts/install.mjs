#!/usr/bin/env node
// Sets up this machine to use the proxy, or undoes it.
//   node scripts/install.mjs            login agent (launchd / systemd --user) + Claude Code settings
//   node scripts/install.mjs uninstall  remove both
//   node scripts/install.mjs uninstall --purge  and delete what the proxy kept: the vault and its key,
//                                       stats, the dashboard token, the inspector, the config file
// Flags: --no-service (settings only; --no-launchd is the old name), --no-settings (agent only),
//        --harden (also turn off what Claude Code sends around the proxy; see HARDEN),
//        --unharden (take only those keys back out; nothing else is installed or touched),
//        --dev (for working on this repo with Claude Code: its folder is left out of the guard rules),
//        --yes (with --purge: no question first; needed where nobody can answer one).
// Without a service manager (Windows, WSL without systemd) the agent step is skipped with a note.
// Settings are merged into ~/.claude/settings.json ($CLAUDE_CONFIG_DIR/settings.json when that is set, as
// Claude Code reads it), never overwritten; a copy is kept as settings.json.bak.

import { copyFileSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkUser } from './check-user.mjs';
import { checkNode } from './check-node.mjs';
import { hookRun, nodePath, shellQuote } from './hook-command.mjs';
import { goneLines, hint, launcherDir, launcherPath, launcherState, onPath, removeLauncher, writeLauncher } from './launcher.mjs';
import { proxyBypass } from '../hooks/session-status.mjs';
import { keep, pad, report, shellArg, term, tilde as tildeOf } from './term.mjs';

// Before any .ts import: on an old Node they fail with errors that do not name the cause. The modifier
// warning (rerun the install on a fixed Node) only for an install: not for uninstall or --help.
checkNode(undefined, { warnModifiers: !process.argv.slice(2).some((a) => a === 'uninstall' || a === '--help' || a === '-h') });
// Before anything is written: under sudo it would land in root's home or as root-owned files in the user's.
checkUser();
const { defaultConfigPath, defaultVaultPath, readConfig, readTeamFiles, resolvePort, teamDetector } = await import('../src/config.ts');
const { checkVaultMode, deleteKey, dpapiFilePath, keyFilePath, keyToolGap } = await import('../src/keystore.ts');
const { purgeFiles, purgeTargets } = await import('../src/purge.ts');
const { dashboardTokenPath } = await import('../src/dashboard.ts');
const { REQUEST_TOKEN_HEADER, carriesToken, loadRequestToken, requestTokenPath, withTokenLine, withoutTokenLine } = await import('../src/request-token.ts');
const { service, ServiceUnavailable } = await import('../src/service.ts');
const { INSTALL_ENV_KEYS: ENV_KEYS, adoptOldRecords, guardTokenFile, makeStateDir, narrowStateDir, profileFor, recordDir, updatePendingPath, writeSettingsFile } = await import('../src/switch.ts');

/** An error message ending in exactly one period: some end in a tool's own stderr, some already end in one. */
const sentence = (m) => `${m.replace(/[.\s]+$/, '')}.`;

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = homedir();
const args = process.argv.slice(2);
const uninstall = args.includes('uninstall');
const svc = service();

// ---- output: a title, status lines, then what to do next. Warnings go to stderr after the status. ----
const tout = term(process.stdout);
const terr = term(process.stderr);
const NOTHING = '아무것도 바꾸지 않았습니다.';
/** Home as ~ in what is only read. Commands keep full paths: a quoted ~ would not expand. */
const tilde = (s) => tildeOf(s, home);
// Commands shown to copy act like this run: the TRUSTBUTMASK_* and CLAUDE_CONFIG_DIR it was given
// (a rerun without them would point the service at the default vault, settings at the default
// profile), and this repo even when run from another folder.
const inRepo = resolve(process.cwd()) === repo;
const INSTALL = inRepo ? 'node scripts/install.mjs' : `node ${shellArg(join(repo, 'scripts', 'install.mjs'))}`;
const npmRun = (args) => (inRepo ? `npm ${args}` : `npm --prefix ${shellArg(repo)} ${args}`);
/** `trustbutmask <sub>` once the command is installed (scripts/launcher.mjs), else the npm form. */
const cli = (sub, npmArgs) => hint(sub, npmRun(npmArgs), home);
// Another profile's uninstall: said only while that profile is left, so the command stays (lastGone).
// What this run's own uninstall leaves to do keeps the node form: it may have taken the command out.
const OTHER_UNINSTALL = hint('uninstall --no-service', `${INSTALL} uninstall --no-service`, home);
/** `cmd` with the env this run was given, `over` replacing some of it (another profile's folder). */
function withEnv(cmd, over = {}) {
  const env = { ...Object.fromEntries(ENV_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...over };
  return [...Object.entries(env).map(([k, v]) => `${k}=${shellArg(v)}`), cmd].join(' ');
}
const LABEL_W = 12;
/** A status line under the title: mark, label, text, and detail lines under the text. */
function status(mark, label, text, ...details) {
  const sign = { ok: tout.green('✓'), skip: tout.dim('·'), warn: tout.yellow('!') }[mark];
  const indent = ' '.repeat(4 + LABEL_W);
  const [first, ...rest] = tout.wrap(text, indent.length);
  console.log(`  ${sign} ${pad(label, LABEL_W)}${first}`);
  for (const l of rest) console.log(indent + l);
  for (const d of details) for (const l of tout.wrap(d, indent.length)) console.log(indent + tout.dim(l));
}
/** Text cut to the terminal width under `indent` spaces. */
function para(t, text, indent) {
  for (const l of t.wrap(text, indent)) console.log(' '.repeat(indent) + l);
}
/** Warnings collected while working: { text, cmd? }, shown together once the status is out. */
const notes = [];
/**
 * Warns when a proxy variable would send Claude Code's requests to `url` to that proxy instead
 * (hooks/session-status.mjs proxyBypass). The shell this runs in stands for the one Claude Code starts
 * from; settings `env` replaces a key of it (measured), so a NO_PROXY there is the one to edit.
 */
function proxyNote(env, url, off) {
  const strings = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string'));
  const via = proxyBypass({ ...process.env, ...strings }, new URL(url));
  if (!via) return;
  const inSettings = ['NO_PROXY', 'no_proxy'].find((k) => strings[k] !== undefined);
  // Switched off, requests go straight to Anthropic over HTTPS meanwhile: the leak comes on connecting.
  const when = off ? '다시 연결하면' : '이대로면';
  notes.push({
    text: `환경변수 ${via}가 설정되어 있고 NO_PROXY가 127.0.0.1을 빼 주지 않습니다. ${when} Claude Code가 마스킹하기 전 요청과 로그인 정보를 TrustButMask가 아닌 그 프록시로 평문으로 보냅니다. ${inSettings ? `${tilde(settingsPath)}의 env.${inSettings}` : 'Claude Code를 띄우는 셸 설정의 NO_PROXY'}에 127.0.0.1을 더하고 Claude Code를 다시 시작하세요(${tilde(join(repo, 'docs', 'operations.md'))} "세션 시작 상태 훅").`,
    cmd: inSettings ? undefined : 'export NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1"',
  });
}
/** Stops with an error. `more`: lines under it, or [label, command] pairs. */
const { fail } = report(process.stderr);

// --help prints HELP (the header above in Korean); anything else unknown stops before a thing is
// touched: a typo (--harde, unistall) would otherwise install without the option, or install
// instead of removing.
const KNOWN = ['uninstall', '--purge', '--yes', '--no-service', '--no-launchd', '--no-settings', '--harden', '--unharden', '--dev'];
const HELP = tout.layout([
  { indent: 0, gap: 1, rows: [['사용법:', `${keep(hint('install', INSTALL, home))} [옵션]`], ['', `${keep(hint('uninstall', `${INSTALL} uninstall`, home))} [--no-service | --no-settings | --purge [--yes]]`]] },
  `이 컴퓨터가 TrustButMask를 쓰도록 설정합니다. 로그인할 때 TrustButMask를 띄우는 상시 실행(${keep('launchd / systemd --user')})을 등록하고, Claude Code 설정에 프록시 주소·훅·파일 보호 규칙을 더하고, trustbutmask 명령을 만듭니다. uninstall은 이것을 되돌립니다.`,
  {
    title: '옵션',
    rows: [
      ['--no-service', '상시 실행은 등록하거나 제거하지 않습니다'],
      ['--no-settings', 'Claude Code 설정은 고치지 않습니다'],
      ['--harden', `Claude Code가 프록시를 거치지 않고 보내는 통신과 자동 업데이트를 끄는 설정도 더합니다(자동 업데이트가 꺼지면 ${keep('claude update')}로 직접 업데이트합니다)`],
      ['--unharden', '--harden으로 더한 설정만 뺍니다(다른 것은 그대로 둡니다)'],
      ['--dev', '이 저장소를 Claude Code로 고칠 때 씁니다(파일 보호 규칙에서 저장소 폴더를 뺍니다)'],
      ['--purge', 'uninstall과 함께: TrustButMask가 남긴 것도 지웁니다(값 기억 파일, 키 저장소의 키, 통계·대시보드 토큰·OCR 검사기·AI 관찰 모드 모델이 든 상태 폴더, TrustButMask 설정 파일, 로그)'],
      ['--yes', '--purge와 함께: 묻지 않고 지웁니다(물어도 답할 사람이 없는 곳에서)'],
    ],
  },
  '--harden과 --unharden은 서로, 그리고 --no-settings와 함께 쓸 수 없습니다.\n상시 실행을 등록할 곳이 없으면(Windows, systemd가 없는 WSL) 그 단계는 건너뜁니다.\n설정은 ~/.claude/settings.json(CLAUDE_CONFIG_DIR가 있으면 그 폴더의 settings.json)에 합치고 덮어쓰지 않습니다. 처음 설치하기 전 파일은 settings.json.bak으로 남깁니다.',
  `설명서: ${keep(tilde(join(repo, 'docs', 'guide.md')))}`,
]);
const { printUsage } = await import('./help.ts');
if (printUsage(args, HELP)) process.exit(0);
const unknown = args.find((a) => !KNOWN.includes(a));
if (unknown !== undefined) fail(`모르는 ${unknown.startsWith('-') ? '옵션' : '인자'}입니다: ${unknown}`, `쓸 수 있는 것은 ${[...KNOWN.filter((k) => k !== '--no-launchd'), '--help'].join(', ')}뿐입니다.`, NOTHING);
// Where Claude Code reads it: with CLAUDE_CONFIG_DIR set, ~/.claude/settings.json is never read, so
// writing there would leave every request going out unmasked. Empty counts as unset. A relative path
// (or a quoted ~) is refused: Claude Code resolves it from wherever it is started, this script from here.
const configDir = process.env.CLAUDE_CONFIG_DIR;
if (configDir && !isAbsolute(configDir)) {
  fail(`CLAUDE_CONFIG_DIR가 절대 경로가 아닙니다(${configDir}). Claude Code는 시작한 폴더마다 다르게 풀기 때문에 어느 settings.json을 고칠지 정할 수 없습니다. 절대 경로로 바꾼 뒤 다시 실행하세요.`, NOTHING);
}
const defaultDir = join(home, '.claude');
// The install records belong to one settings folder (src/switch.ts profileFor). With several
// CLAUDE_CONFIG_DIR profiles each gets its own, so installing or uninstalling one never claims or
// drops the keys written to another.
const records = profileFor(configDir, home);
const settingsPath = records.settings;
const stateDir = recordDir(home);
// The URL this script last wrote, so a port change can update it and uninstall removes only ours.
const markerPath = records.marker;
// Which settings file a profile's records belong to, so uninstalling the service can name the
// profiles whose settings still point Claude Code at it.
const profilePath = records.profile;
// Present while the connection to the proxy is cut (npm run disconnect, the dashboard): a rerun keeps it cut.
const offPath = records.off;
// Opt-in: what Claude Code sends to Anthropic or claude.ai without going through ANTHROPIC_BASE_URL
// (docs/security-review.md). Off by default: each one takes a feature away from the user.
const harden = args.includes('--harden');
const unharden = args.includes('--unharden');
// The repo's own folder is guarded too (the service runs its code); --dev leaves it out for those who
// work on it with Claude Code. A rerun without the flag guards it again.
const dev = args.includes('--dev');
const HARDEN = {
  env: {
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_FEEDBACK_COMMAND: '1',
    CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1',
    // claude.ai connectors run through mcp-proxy.anthropic.com, not ANTHROPIC_BASE_URL: their results
    // reach Anthropic unmasked before the proxy sees them in the next request.
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  },
  // The settings key for the same switch: true in any settings file wins, so a project's committed
  // env cannot turn the connectors back on as it can override the env value above. Not added when
  // settings env keeps the connectors on (merge below): that value is the user's choice.
  settings: { disableRemoteControl: true, enableArtifact: false, disableClaudeAiConnectors: true },
  deny: ['RemoteTrigger'],
};
// How Claude Code reads a switch turned off (its isEnvDefinedFalsy).
const falsy = (v) => v === false || (typeof v === 'string' && ['0', 'false', 'no', 'off'].includes(v.trim().toLowerCase()));
// Set by setupSettings: claude.ai connectors left on in the merged settings ('set': by a value there).
let connectorsOn = /** @type {false | 'set' | 'unset'} */ (false);
// Which of HARDEN this script wrote (not the user's own same values), so uninstall removes only those.
const hardenPath = records.harden;
// Which guard rules this script wrote (below), so a rerun can replace them and uninstall removes only those.
const guardPath = records.guard;
if (harden && (uninstall || unharden)) {
  fail('--harden은 uninstall·--unharden과 함께 쓸 수 없습니다.', NOTHING);
}
// uninstall takes the --harden keys out too; with --unharden it would also drop the guard rules and
// leave the profile on the proxy without them.
if (uninstall && unharden) fail('--unharden은 uninstall과 함께 쓸 수 없습니다. uninstall이 --harden 키도 함께 뺍니다.', NOTHING);
const editSettings = !args.includes('--no-settings');
// --purge deletes the vault and its key: only with the service gone (a running proxy writes its vault
// back from memory) and Claude Code no longer pointed at it (every request would fail).
const purge = args.includes('--purge');
if (purge && !uninstall) fail('--purge는 uninstall과 함께만 씁니다.', `지우려면: ${hint('uninstall --purge', `${INSTALL} uninstall --purge`, home)}`, NOTHING);
if (purge && (args.includes('--no-service') || args.includes('--no-launchd') || !editSettings || unharden || dev)) {
  fail('--purge는 상시 실행과 settings를 모두 빼야 지울 수 있어 다른 옵션과 함께 쓸 수 없습니다.', NOTHING);
}
if (args.includes('--yes') && !purge) fail('--yes는 --purge와 함께만 씁니다.', NOTHING);
// Every path deleted is under home: an empty or relative one would point them at this folder instead.
if (purge && !isAbsolute(home)) fail(`홈 폴더를 알 수 없어(HOME=${JSON.stringify(home)}) 지우지 않았습니다.`, NOTHING);
// Both live only in settings.json: with --no-settings they would be dropped without a word.
if ((harden || unharden) && !editSettings) {
  fail(`${harden ? '--harden' : '--unharden'}은 settings.json만 고치므로 --no-settings와 함께 쓸 수 없습니다.`, NOTHING);
}
// Records an older install left under another name for this folder (src/switch.ts adoptOldRecords):
// renamed before anything reads them, once the options are known to be valid.
try {
  adoptOldRecords(configDir, home);
} catch (e) {
  fail(`설치 기록(${tilde(stateDir)})을 정리하지 못했습니다(${e?.code ?? e?.name ?? e}). 폴더 권한을 확인한 뒤 다시 실행하세요.`);
}
// The state folder is made 0700 from now on (src/switch.ts makeStateDir); one an older version made
// with the umask's mode is narrowed here, the records in it being readable by any local account.
if (!uninstall && !narrowStateDir(stateDir)) {
  notes.push({ text: `${tilde(stateDir)} 폴더를 다른 계정이 볼 수 있는데 권한을 좁히지 못했습니다. 폴더 주인을 확인하고 권한을 사용자만 읽고 쓰게(700) 바꾸세요.`, cmd: `chmod 700 ${shellArg(stateDir)}` });
}
// Files beside settings.json (the markers) and the lines saying what was done: run only once the
// settings file is in place. A marker written before a failed write would claim keys that never got
// there; one removed before it would leave our keys in the file with nothing to take them out later.
const afterWrite = [];

// Same resolution and checks as src/server.ts (src/config.ts). The env vars are passed on to the
// agent. An invalid config stops the install before anything is written: the
// agent would fail to start while settings point Claude Code at its port. Uninstall goes on
// regardless and removes only the URL it wrote before (marker).
// CLAUDE_CONFIG_DIR too: "learnProjects" finds the projects in that folder's .claude.json.
// ENV_KEYS (src/switch.ts INSTALL_ENV_KEYS) is imported at the top.
// Paths absolute: the service runs in the repo, the hook in each project, so a relative path
// would point at different files (the hook would miss the dashboard token next to the vault).
for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_VAULT_FILE']) if (process.env[k]) process.env[k] = resolve(process.env[k]);
let PORT;
// The proxy refuses requests without the request token unless the config says false (src/request-token.ts).
let tokenRequired = true;
try {
  const config = readConfig(process.env.TRUSTBUTMASK_CONFIG || undefined);
  PORT = resolvePort(process.env.TRUSTBUTMASK_PORT, config);
  tokenRequired = config.requireRequestToken !== false;
  teamDetector(config, readTeamFiles(config.include)); // missing shared files, invalid or too large regexes and domains: the server would stop here
  checkVaultMode(process.env.TRUSTBUTMASK_VAULT);
} catch (err) {
  if (!uninstall && !unharden) {
    fail(sentence(err.message), `설정을 고친 뒤 다시 실행하세요. ${NOTHING}`);
  }
}

const hookCommand = hookRun('label-guard.mjs');
// SessionStart: one line telling the user whether the proxy answers (hooks/session-status.mjs).
// It and the prompt hook keep what each session was told next to the vault (hooks/notice.mjs).
// The flags a rerun shown to copy repeats to stay this kind of install: without --no-service it adds
// the service, without --dev it guards this repo folder again.
const noServiceArg = args.includes('--no-service') || args.includes('--no-launchd');
const sameFlags = [...(noServiceArg ? ['--no-service'] : []), ...(dev ? ['--dev'] : [])];
const sameArgs = sameFlags.map((f) => ` ${f}`).join('');
// Guarded in sh: with this folder moved or deleted, or the node gone (an nvm version removed), no
// hook of ours runs (the placeholder check included) and a service run from them is down or fails
// at its next start, while node's "Cannot find module" would be all the session got. The line says why instead
// (scripts/launcher.mjs goneLines). The other hooks are left as they are: label-guard is the
// guard itself, and one line at session start is enough.
const statusCommand = (() => {
  const node = nodePath();
  const file = join(repo, 'hooks', 'session-status.mjs');
  const gone = goneLines(node, repo, home, { env: withEnv('').trim(), noService: noServiceArg, flags: sameFlags });
  const say = (lines) => `printf '%s\\n' ${shellQuote(JSON.stringify({ systemMessage: `🔴 TrustButMask: ${lines.join(' ')}` }))}`;
  return `if [ ! -f ${shellQuote(file)} ]; then ${say(gone.repo)}; elif [ ! -x ${shellQuote(node)} ]; then ${say(gone.node)}; else ${hookRun('session-status.mjs', 'exec')}; fi`;
})();
// UserPromptSubmit: a line when a secret that already went out is found mid-session (hooks/prompt-notice.mjs).
const promptCommand = hookRun('prompt-notice.mjs');
// Every hook file this script adds: "ours" in any entry, whatever the command around it.
const OUR_HOOKS = ['label-guard.mjs', 'session-status.mjs', 'prompt-notice.mjs'];

/**
 * A path as Claude Code's sandbox sees it: symlinks resolved (macOS /tmp is /private/tmp, and Seatbelt
 * matches the real path), through the deepest part that exists already: a fresh install has no state
 * folder yet.
 */
function realish(p) {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    const up = dirname(abs);
    return up === abs ? abs : join(realish(up), basename(abs));
  }
}

/**
 * permissions.deny rules every install adds (not --harden: they take no feature away). Claude has no
 * reason to read the dashboard token or a vault key, nor to write what the proxy trusts: its state
 * folder (vault, token, install records, the inspector venv), its config (upstream, allow), the
 * service definition (its env names the config), the trustbutmask command and this repo (the service runs its code: an edited
 * DEFAULT_UPSTREAM would apply at the restart the dashboard then asks for; left out with --dev). A prompt-injected Claude could otherwise take the
 * token and point the upstream elsewhere, or edit the config for the next start. Claude Code applies
 * these to its own tools and, sandboxed, to every Bash command at the OS level; hooks are not held to
 * them. "//" starts an absolute path ("/" alone is relative to the settings file).
 */
function guardRules() {
  const vault = process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath();
  // The path as given too when a symlink makes it another: a rule on the target alone leaves the link,
  // in a folder nothing guards, free to be replaced by a file of Claude's (a config kept in dotfiles).
  // The link's own path: its folders resolved, its last name kept (what removing or replacing it touches).
  const both = (p) => [...new Set([join(realish(dirname(resolve(p))), basename(p)), realish(p)])];
  const rules = (tool, paths, tail = '') => paths.flatMap(both).map((p) => `${tool}(/${p}${tail})`);
  return [...new Set([
    ...rules('Read', [dashboardTokenPath(vault), keyFilePath(vault), dpapiFilePath(vault)]),
    ...rules('Edit', [dirname(vault), stateDir, ...(dev ? [] : [repo])], '/**'),
    // The trustbutmask command too: the user runs it later, as the service runs its definition.
    ...rules('Edit', [process.env.TRUSTBUTMASK_CONFIG || defaultConfigPath(), ...(svc.file ? [svc.file] : []), launcherPath(home)]),
  ])];
}

/**
 * The other profiles' settings files that an install wrote to (installed-base-url for the default
 * folder, installed-settings-<hash> for the rest), with whether each is switched off. The service is
 * one and settings are per profile: these still point Claude Code at it, or would once switched on.
 */
function otherProfiles() {
  const left = [];
  let names = [];
  try {
    names = readdirSync(stateDir);
  } catch {
    /* no records */
  }
  // A profile switched off (src/switch.ts) does not point at it now, but keeps the hooks and the
  // records: switched on later it would send to a proxy that is gone. Named too, in other words.
  const isOff = (tag) => names.includes(`installed-off${tag}`);
  for (const n of names) {
    if (n === 'installed-base-url' && markerPath !== join(stateDir, n)) left.push([join(defaultDir, 'settings.json'), isOff('')]);
    else if (n.startsWith('installed-settings-') && join(stateDir, n) !== profilePath) {
      try {
        left.push([readFileSync(join(stateDir, n), 'utf8').trim(), isOff(n.slice('installed-settings'.length))]);
      } catch {
        /* unreadable: skip */
      }
    }
  }
  return left;
}

/**
 * Record files of other profiles that otherProfiles() cannot name (no URL or settings record: their
 * ANTHROPIC_BASE_URL was another address), of the given kinds (installed-<kind><tag>).
 */
const UNNAMED_KINDS = ['harden', 'guard'];
function unnamedProfiles(kinds) {
  const tagOf = (n) => n.replace(/^installed-(?:base-url|off|settings|harden|guard|run)/, '').replace(/\.json$/, '');
  const mine = tagOf(basename(markerPath));
  // Named by otherProfiles() when its URL record (default folder) or settings record (the rest) is there.
  const named = (tag) => existsSync(join(stateDir, tag ? `installed-settings${tag}` : 'installed-base-url'));
  const kind = new RegExp(`^installed-(?:${kinds.join('|')})`);
  try {
    return readdirSync(stateDir).filter((n) => kind.test(n) && tagOf(n) !== mine && !named(tagOf(n)));
  } catch {
    return [];
  }
}

// Set when there is no service manager: the user starts the proxy by hand (a step at the end).
let manualStart = false;
// Set when the service was taken away: open sessions now send to a proxy that is gone.
let serviceRemoved = false;

async function setupService() {
  if (uninstall) {
    const r = svc.uninstall();
    serviceRemoved = r.changed;
    status(r.warn ? 'warn' : r.changed ? 'ok' : 'skip', '상시 실행', r.text, ...r.details.map(tilde));
    return;
  }
  const env = Object.fromEntries(ENV_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  try {
    const r = await svc.install({ node: nodePath(), script: join(repo, 'src', 'server.ts'), cwd: repo, env });
    // warn: started, but something under it needs the user (WSL: the distro is not kept running).
    status(r.warn ? 'warn' : 'ok', '상시 실행', r.text, ...r.details.map(tilde));
  } catch (err) {
    if (!(err instanceof ServiceUnavailable)) {
      // The old agent may already be stopped while settings.json still points Claude Code at it.
      fail(`상시 실행을 등록하지 못했습니다: ${sentence(err.message)}`, 'settings는 고치지 않았습니다. TrustButMask가 꺼져 있으면 Claude Code 요청이 모두 실패합니다.', ['다시 켜기', svc.hint.start], ['로그', svc.hint.logs]);
    }
    // Settings are still written: they would point Claude Code at a proxy nobody started.
    status('warn', '상시 실행', '로그인할 때 시작하도록 등록하지 못했습니다.', sentence(err.message));
    manualStart = true;
  }
}

function readSettings() {
  if (!existsSync(settingsPath)) return {};
  try {
    const s = JSON.parse(readFileSync(settingsPath, 'utf8'));
    if (isObject(s)) {
      // The parts setupSettings edits, checked before the agent is installed: a wrong shape failed
      // after it, and a "hooks" array was worse: the hook property was dropped by JSON.stringify,
      // so the base URL was set with no label-guard hook and no error.
      const bad = [
        s.hooks != null && !isObject(s.hooks) && 'hooks는 객체여야 합니다',
        isObject(s.hooks) && s.hooks.PreToolUse != null && !Array.isArray(s.hooks.PreToolUse) && 'hooks.PreToolUse는 배열이어야 합니다',
        isObject(s.hooks) && s.hooks.SessionStart != null && !Array.isArray(s.hooks.SessionStart) && 'hooks.SessionStart는 배열이어야 합니다',
        isObject(s.hooks) && s.hooks.UserPromptSubmit != null && !Array.isArray(s.hooks.UserPromptSubmit) && 'hooks.UserPromptSubmit는 배열이어야 합니다',
        s.env != null && !isObject(s.env) && 'env는 객체여야 합니다',
        isObject(s.env) && s.env.ANTHROPIC_BASE_URL != null && typeof s.env.ANTHROPIC_BASE_URL !== 'string' && 'env.ANTHROPIC_BASE_URL은 문자열이어야 합니다',
        isObject(s.env) && s.env.ANTHROPIC_CUSTOM_HEADERS != null && typeof s.env.ANTHROPIC_CUSTOM_HEADERS !== 'string' && 'env.ANTHROPIC_CUSTOM_HEADERS는 문자열(한 줄에 헤더 하나)이어야 합니다',
        touchesPermissions() && s.permissions != null && !isObject(s.permissions) && 'permissions는 객체여야 합니다',
        touchesPermissions() && isObject(s.permissions) && s.permissions.deny != null && !Array.isArray(s.permissions.deny) && 'permissions.deny는 배열이어야 합니다',
      ].find(Boolean);
      if (!bad) return s;
      // uninstall: our hook cannot be in a file of this shape, so the agent can still go without it.
      const more = uninstall ? ' 상시 실행만 제거하려면 --no-settings를 붙여 다시 실행하세요.' : '';
      fail(`${settingsPath}: ${bad}. 고친 뒤 다시 실행하세요.`, `${NOTHING}${more}`);
    }
  } catch {
    /* below */
  }
  fail(`${settingsPath}가 올바른 JSON 객체가 아닙니다. 고친 뒤 다시 실행하세요.`, NOTHING);
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Whether this run edits permissions.deny: the guard rules on every install, --harden's, or taking out either. */
function touchesPermissions() {
  return harden || unharden || !uninstall || existsSync(hardenPath) || existsSync(guardPath);
}

function readHardenMarker() {
  try {
    const m = JSON.parse(readFileSync(hardenPath, 'utf8'));
    return {
      env: isObject(m.env) ? m.env : {},
      settings: isObject(m.settings) ? m.settings : {},
      deny: Array.isArray(m.deny) ? m.deny : [],
      // Whether this script created "permissions" / "permissions.deny": only then is an emptied one removed.
      createdPermissions: m.createdPermissions === true,
      createdDeny: m.createdDeny === true,
    };
  } catch {
    return { env: {}, settings: {}, deny: [], createdPermissions: false, createdDeny: false };
  }
}

// Takes out only what the marker says this script wrote, and only while it still has that value.
function removeHarden(s) {
  const m = readHardenMarker();
  for (const [k, v] of Object.entries(m.env)) if (s.env[k] === v) delete s.env[k];
  for (const [k, v] of Object.entries(m.settings)) if (s[k] === v) delete s[k];
  takeOut(s, m.deny);
  afterWrite.push(() => rmSync(hardenPath, { force: true }));
  // --unharden with the guard rules staying: lists --harden created now hold those, so the guard
  // takes over having created them (or uninstall would leave them behind emptied, its owner gone).
  if (unharden && (m.createdPermissions || m.createdDeny)) {
    afterWrite.push(() => {
      if (!existsSync(guardPath)) return;
      const g = readGuardMarker();
      const record = {
        ...g,
        createdPermissions: g.createdPermissions || (m.createdPermissions && isObject(s.permissions)),
        createdDeny: g.createdDeny || (m.createdDeny && Array.isArray(s.permissions?.deny)),
      };
      writeFileSync(guardPath, `${JSON.stringify(record)}\n`);
    });
  }
}

/** Takes these rules out of permissions.deny, one occurrence each: the last, as they were pushed at the end, so the same rule the user added on their own stays. */
function takeOut(s, rules) {
  if (!isObject(s.permissions) || !Array.isArray(s.permissions.deny)) return;
  for (const r of rules) {
    const i = s.permissions.deny.lastIndexOf(r);
    if (i >= 0) s.permissions.deny.splice(i, 1);
  }
}

/** After taking rules out: an emptied deny list or permissions goes only if --harden or the guard created it. */
function dropEmptyPermissions(s) {
  if (!isObject(s.permissions)) return;
  const [h, g] = [readHardenMarker(), readGuardMarker()];
  if (Array.isArray(s.permissions.deny) && !s.permissions.deny.length && (h.createdDeny || g.createdDeny)) delete s.permissions.deny;
  if (!Object.keys(s.permissions).length && (h.createdPermissions || g.createdPermissions)) delete s.permissions;
}

function readGuardMarker() {
  try {
    const m = JSON.parse(readFileSync(guardPath, 'utf8'));
    return { deny: Array.isArray(m.deny) ? m.deny.filter((r) => typeof r === 'string') : [], createdPermissions: m.createdPermissions === true, createdDeny: m.createdDeny === true };
  } catch {
    return { deny: [], createdPermissions: false, createdDeny: false };
  }
}

// How many guard rules are in place, shown under the settings line once the file is written.
let guardOn;
/** The guard rules (guardRules): added on every install, the ones an earlier install wrote for paths no longer used taken out. */
function addGuard(s) {
  const m = readGuardMarker();
  const rules = guardRules();
  takeOut(s, m.deny.filter((r) => !rules.includes(r)));
  const createdPermissions = s.permissions == null || (m.createdPermissions && isObject(s.permissions));
  s.permissions ??= {};
  const createdDeny = s.permissions.deny == null || (m.createdDeny && Array.isArray(s.permissions.deny));
  s.permissions.deny ??= [];
  const wrote = [];
  for (const r of rules) {
    if (!s.permissions.deny.includes(r)) {
      s.permissions.deny.push(r);
      wrote.push(r);
    } else if (m.deny.includes(r)) wrote.push(r); // ours from before; the same rule the user wrote stays theirs
  }
  afterWrite.push(() => {
    if (wrote.length || createdPermissions || createdDeny) {
      makeStateDir(dirname(guardPath));
      writeFileSync(guardPath, `${JSON.stringify({ deny: wrote, createdPermissions, createdDeny })}\n`);
    } else rmSync(guardPath, { force: true });
    guardOn = rules.length;
  });
}

function removeGuard(s) {
  takeOut(s, readGuardMarker().deny);
  afterWrite.push(() => rmSync(guardPath, { force: true }));
}

// What --harden turned on, shown under the settings line once the file is written.
let hardenOn;
// A key the user already set otherwise is left as it is, with a warning (as for ANTHROPIC_BASE_URL).
function addHarden(s) {
  const m = readHardenMarker();
  const wrote = { env: {}, settings: {}, deny: [] };
  const on = [];
  const merge = (obj, section, prefix) => {
    for (const [k, v] of Object.entries(HARDEN[section])) {
      // Connectors kept on by settings env (warned of just above, as env merges first). A key an
      // earlier --harden put in goes, so the file ends as a first --harden would leave it.
      if (k === 'disableClaudeAiConnectors' && s.env.ENABLE_CLAUDEAI_MCP_SERVERS !== undefined && !falsy(s.env.ENABLE_CLAUDEAI_MCP_SERVERS)) {
        if (obj[k] === v && m[section][k] === v) delete obj[k];
        continue;
      }
      if (obj[k] === undefined) {
        obj[k] = v;
        wrote[section][k] = v;
      } else if (obj[k] !== v) {
        notes.push({ text: `${prefix}${k}가 이미 ${JSON.stringify(obj[k])}로 되어 있어 그대로 두었습니다.` });
        continue;
      } else if (m[section][k] === v) wrote[section][k] = v; // ours from before; a same value the user set stays theirs
      on.push(`${prefix}${k}`);
    }
  };
  merge(s.env, 'env', 'env.');
  merge(s, 'settings', '');
  // Created now, or by an earlier --harden and still here.
  const createdPermissions = s.permissions == null || (m.createdPermissions && isObject(s.permissions));
  s.permissions ??= {};
  const createdDeny = s.permissions.deny == null || (m.createdDeny && Array.isArray(s.permissions.deny));
  s.permissions.deny ??= [];
  for (const r of HARDEN.deny) {
    if (!s.permissions.deny.includes(r)) {
      s.permissions.deny.push(r);
      wrote.deny.push(r);
    } else if (m.deny.includes(r)) wrote.deny.push(r);
    on.push(`permissions.deny ${r}`);
  }
  const record = { ...wrote, createdPermissions, createdDeny };
  const any = Object.keys(wrote.env).length || Object.keys(wrote.settings).length || wrote.deny.length || createdPermissions || createdDeny;
  afterWrite.push(() => {
    if (any) {
      makeStateDir(dirname(hardenPath));
      writeFileSync(hardenPath, `${JSON.stringify(record)}\n`);
    } else rmSync(hardenPath, { force: true });
    hardenOn = on;
  });
}

// Set when another ANTHROPIC_BASE_URL was left in place: requests do not go through the proxy.
let baseKept = false;
// Set when masking was switched off and stays off.
let switchedOff = false;
// Set once settings.json was written: open sessions keep what they started with.
let settingsChanged = false;

/** The settings line, then what --harden turned on. */
function settingsStatus(changed) {
  settingsChanged = changed;
  status(baseKept || switchedOff ? 'warn' : 'ok', '설정', `${tilde(settingsPath)} ${changed ? '고침' : '바꿀 것 없음'}`);
  if (switchedOff) status('warn', '프록시 연결', '끊어 둔 상태라 그대로 두었습니다. 새로 여는 세션은 프록시를 거치지 않고 보호 없이 보냅니다.', `다시 연결하려면 대시보드의 관리 탭이나 ${cli('connect', 'run connect')}`);
  if (guardOn) status('ok', '파일 보호', `Claude가 대시보드 토큰·키를 읽거나 TrustButMask 설정·기록·코드를 고치지 못하게 함(permissions.deny ${guardOn}개)`, ...(dev ? [`--dev: 이 저장소 폴더는 빼 둠(${tilde(repo)})`] : []));
  if (hardenOn) status('ok', '--harden', `${hardenOn.length}개 켬`, hardenOn.join(', '));
}

function setupSettings(s) {
  const before = JSON.stringify(s);
  const url = PORT === undefined ? undefined : `http://127.0.0.1:${PORT}`;
  // Ours = what this script adds. Other hooks, even in the same entry, are left alone.
  const isOurs = (h) => typeof h?.command === 'string' && OUR_HOOKS.some((f) => h.command.includes(f));
  const withoutOurs = (entries) =>
    (entries ?? [])
      .map((e) => (Array.isArray(e?.hooks) ? { ...e, hooks: e.hooks.filter((h) => !isOurs(h)) } : e))
      .filter((e) => !Array.isArray(e?.hooks) || e.hooks.length);
  const written = existsSync(markerPath) ? readFileSync(markerPath, 'utf8').trim() : undefined;
  const mine = (v) => (url !== undefined && v === url) || (written !== undefined && v === written);

  s.env ??= {};
  // CLAUDE_CONFIG_DIR given in this file's env (a supported way) is not in this shell: Claude Code may
  // read another folder's settings than the one written here.
  if (!configDir && typeof s.env.CLAUDE_CONFIG_DIR === 'string' && s.env.CLAUDE_CONFIG_DIR) {
    // The same step there: an install with this one's flags (sameFlags; that profile may be the one
    // Claude Code reads), an uninstall leaving the service (this run takes care of it), or --unharden.
    // The node form, not hint(): this runs before setupLauncher, and an uninstall removes the command.
    const [what, sub] = uninstall ? ['에서도 제거하세요', ' uninstall --no-service'] : unharden ? ['에서도 --harden 설정을 빼세요', ' --unharden'] : ['로도 설치하세요', `${sameArgs}${harden ? ' --harden' : ''}`];
    notes.push({
      text: `${tilde(settingsPath)}의 env에 CLAUDE_CONFIG_DIR(${s.env.CLAUDE_CONFIG_DIR})가 있습니다. Claude Code가 그 폴더의 settings.json을 읽는다면 그 폴더${what}.`,
      cmd: withEnv(`${INSTALL}${sub}`, { CLAUDE_CONFIG_DIR: s.env.CLAUDE_CONFIG_DIR }),
    });
  }
  // --unharden: only the --harden keys (removeHarden below); the hooks and the base URL stay as they are.
  if (!unharden) {
    s.hooks ??= {};
    s.hooks.PreToolUse = withoutOurs(s.hooks.PreToolUse);
    s.hooks.SessionStart = withoutOurs(s.hooks.SessionStart);
    s.hooks.UserPromptSubmit = withoutOurs(s.hooks.UserPromptSubmit);
  }
  // The request token line (src/request-token.ts) goes only with the proxy's own address: where the
  // address is another or none, Claude Code would send the token there.
  const dropToken = () => {
    const v = withoutTokenLine(s.env.ANTHROPIC_CUSTOM_HEADERS);
    if (v === undefined) delete s.env.ANTHROPIC_CUSTOM_HEADERS;
    else s.env.ANTHROPIC_CUSTOM_HEADERS = v;
  };
  if (unharden) {
    // nothing here
  } else if (uninstall) {
    if (mine(s.env.ANTHROPIC_BASE_URL)) delete s.env.ANTHROPIC_BASE_URL;
    dropToken();
    afterWrite.push(() => {
      rmSync(markerPath, { force: true });
      if (profilePath) rmSync(profilePath, { force: true });
      rmSync(offPath, { force: true });
    });
  } else {
    s.hooks.PreToolUse.push({ matcher: '*', hooks: [{ type: 'command', command: hookCommand }] });
    // Not on compact: the proxy answered the request that compacted. The hook gives up after 1 s itself.
    s.hooks.SessionStart.push({ matcher: 'startup|resume|clear', hooks: [{ type: 'command', command: statusCommand, timeout: 5 }] });
    // Gives up after 0.5 s itself; any failure lets the prompt go on (Claude Code's default).
    s.hooks.UserPromptSubmit.push({ hooks: [{ type: 'command', command: promptCommand, timeout: 5 }] });
    // Switched off (src/switch.ts): a rerun (an update, a port change) keeps it off and records the
    // URL to put back. Set by hand meanwhile: on again, so the record goes.
    const off = existsSync(offPath) && s.env.ANTHROPIC_BASE_URL === undefined;
    // Also when switched off: connecting puts this address back (npm run connect, the dashboard), and in
    // the VS Code extension, which shows no session status line, this is the only warning.
    if (!s.env.ANTHROPIC_BASE_URL || mine(s.env.ANTHROPIC_BASE_URL)) proxyNote(s.env, url, off);
    if (off) {
      switchedOff = true;
      dropToken();
      afterWrite.push(() => {
        makeStateDir(dirname(markerPath));
        writeFileSync(markerPath, url);
        if (profilePath) writeFileSync(profilePath, settingsPath);
      });
    } else if (s.env.ANTHROPIC_BASE_URL && !mine(s.env.ANTHROPIC_BASE_URL)) {
      baseKept = true;
      dropToken();
      notes.push({ text: `env.ANTHROPIC_BASE_URL이 이미 ${s.env.ANTHROPIC_BASE_URL}로 되어 있어 그대로 두었습니다. 이대로는 프록시를 거치지 않습니다. 그 주소로 계속 보내려면 TrustButMask 설정의 upstream에 옮겨 적고, ${tilde(settingsPath)}에서 이 값을 뺀 뒤 다시 실행하세요${noServiceArg || manualStart ? '. 이 설치는 실행 중인 TrustButMask를 다시 시작하지 않으므로 직접 다시 시작해야 upstream이 적용됩니다' : ''}(docs/configuration.md).` });
    } else {
      s.env.ANTHROPIC_BASE_URL = url;
      // A folder it cannot be made in (TRUSTBUTMASK_VAULT_FILE elsewhere) leaves the line out, said at
      // the end, not the install: the proxy cannot make it either and says so to each request.
      let token;
      const refused = tokenRequired ? ' 이대로는 TrustButMask가 Claude Code의 요청을 차단합니다.' : '';
      // Set in the shell only: settings.json env wins over the shell's, so a value holding just our
      // line would silently drop the user's headers (a gateway key the upstream needs). Copying them
      // in would put that key in the file: left out, said.
      // Only our line there (run inside a Claude Code session, which hands its settings' env to Bash): none.
      // A session's Bash gets the project and managed settings' env too: said as "outside this file".
      const tokenFile = requestTokenPath(process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath());
      let made;
      try {
        made = loadRequestToken(tokenFile);
      } catch (err) {
        notes.push({ text: `요청 토큰 파일을 쓰지 못해 settings.json에 요청 토큰을 넣지 않았습니다(${err.code ?? err.name}).${refused} 값 기억 파일 폴더에 쓸 수 있게 한 뒤 다시 실행하세요.` });
      }
      const shellOnly = s.env.ANTHROPIC_CUSTOM_HEADERS == null && !!withoutTokenLine(process.env.ANTHROPIC_CUSTOM_HEADERS)?.trim();
      if (!shellOnly) token = made;
      // Said until the shell value carries the current token (the user's own line, added as told).
      else if (made && !carriesToken(process.env.ANTHROPIC_CUSTOM_HEADERS, made)) {
        notes.push({ text: `ANTHROPIC_CUSTOM_HEADERS가 ${tilde(settingsPath)} 밖(셸 등)에 있어 settings.json에 요청 토큰을 넣지 않았습니다(넣으면 settings.json의 값이 셸의 값을 대신해 셸에 둔 헤더가 빠집니다).${refused ? `${refused} 그 값에 ${REQUEST_TOKEN_HEADER}: <${tilde(tokenFile)}의 내용> 줄을 더하거나 설정 파일에 "requireRequestToken": false를 넣으세요.` : ' 설정의 "requireRequestToken"이 false라 토큰 없는 요청도 받습니다.'}` });
      }
      // A string or none (readSettings), so always a value.
      if (token) s.env.ANTHROPIC_CUSTOM_HEADERS = withTokenLine(s.env.ANTHROPIC_CUSTOM_HEADERS, token);
      else dropToken();
      afterWrite.push(() => {
        makeStateDir(dirname(markerPath));
        writeFileSync(markerPath, url);
        if (profilePath) writeFileSync(profilePath, settingsPath);
        rmSync(offPath, { force: true });
      });
    }
  }
  // Without a flag a rerun leaves earlier --harden keys alone: only uninstall or --unharden takes them out.
  if (uninstall || unharden) removeHarden(s);
  else if (harden) addHarden(s);
  // After --harden, which records whether it created the lists by finding none.
  if (uninstall) removeGuard(s);
  else if (!unharden) addGuard(s);
  if (uninstall || unharden) dropEmptyPermissions(s);
  // Of what --harden turns off, connectors are the one that sends without the user doing anything
  // (/feedback and Remote Control are run on purpose). Named once at the end of an install where they
  // stay on; turning them off is still the user's choice.
  // settings.json env is applied over the shell's, so the shell value counts only when settings has none.
  const connectors = s.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? process.env.ENABLE_CLAUDEAI_MCP_SERVERS;
  // 'set': settings.json holds another value, which --harden keeps (addHarden), so only changing it helps.
  // The settings key turns them off whatever env says (true in any settings file wins).
  connectorsOn = uninstall || unharden || falsy(connectors) || s.disableClaudeAiConnectors === true ? false : s.env.ENABLE_CLAUDEAI_MCP_SERVERS !== undefined ? 'set' : 'unset';
  if (!unharden) {
    if (!s.hooks.PreToolUse.length) delete s.hooks.PreToolUse;
    if (!s.hooks.SessionStart.length) delete s.hooks.SessionStart;
    if (!s.hooks.UserPromptSubmit.length) delete s.hooks.UserPromptSubmit;
    if (!Object.keys(s.hooks).length) delete s.hooks;
  }
  if (!Object.keys(s.env).length) delete s.env;

  if (JSON.stringify(s) === before) {
    try {
      guardTokenFile(settingsPath, s);
    } catch (err) {
      // Not fatal: nothing else was to change (a target owned by another user, a read-only dotfiles store).
      notes.push({ text: `요청 토큰이 든 ${tilde(settingsPath)}을(를) 본인만 읽게 바꾸지 못했습니다(${err.code ?? err.name}). 이 컴퓨터의 다른 OS 사용자가 그 파일을 읽을 수 있으면 직접 권한을 좁히세요(chmod 600).` });
    }
    for (const f of afterWrite) f();
    settingsStatus(false);
    return;
  }
  // Keep the first backup: the file as it was before this script ever touched it. A file that already
  // holds our hook is one this script wrote (there was none to back up at the first install).
  if (existsSync(settingsPath) && !existsSync(`${settingsPath}.bak`) && !OUR_HOOKS.some((f) => before.includes(f))) copyFileSync(settingsPath, `${settingsPath}.bak`);
  // A temporary file renamed over it (Claude Code reads this file at any time).
  writeSettingsFile(settingsPath, s);
  for (const f of afterWrite) f();
  settingsStatus(true);
}

/**
 * The trustbutmask command (scripts/launcher.mjs). Written on every install with the node the service
 * gets; one for the machine, so removed only when nothing is left to use it on: the last profile's
 * settings taken out, and the service gone (removed now, or not there). Removing only the service
 * leaves the profile installed; removing only the settings leaves the service running.
 */
function setupLauncher() {
  const where = tilde(launcherPath(home));
  if (uninstall) {
    if (!lastGone()) {
      // Kept with no other profile named: say what still holds it.
      if (!otherProfiles().length) {
        const serviceLeft = !withService && svc.installed();
        // Named only when they alone kept it: this profile's settings out and no service left.
        const unnamed = unnamedProfiles(UNNAMED_KINDS);
        if (unnamed.length && (editSettings || !settingsInstalled(runArgs())) && !serviceLeft) {
          notes.push({ text: `어느 프로필인지 알 수 없는 설치 기록이 남아 있어 ${where}를 남겼습니다: ${unnamed.join(', ')}(${tilde(stateDir)}). 그 프로필의 CLAUDE_CONFIG_DIR로 제거하세요.` });
        }
        // The last profile's settings out with the service left (--no-service): say it still runs.
        if (editSettings && serviceLeft) {
          notes.push({ text: '상시 실행은 남아 있어 TrustButMask가 계속 돕니다. 쓰지 않으면 상시 실행도 빼세요.', cmd: `${withEnv(hint('uninstall', `${INSTALL} uninstall`, home))} --no-settings` });
        }
      }
      return;
    }
    try {
      if (removeLauncher(home)) status('ok', '명령', `${where} 지움`);
    } catch (err) {
      status('warn', '명령', `${where}를 지우지 못했습니다: ${sentence(err.message)}`);
    }
    return;
  }
  let r;
  try {
    r = writeLauncher({ home, node: nodePath(), repo });
  } catch (err) {
    status('warn', '명령', `${where}를 쓰지 못했습니다: ${sentence(err.message)}`, `대신 이 폴더에서 npm run으로 실행하세요(${tilde(repo)}).`);
    return;
  }
  if (r === 'foreign') {
    status('warn', '명령', `${where}에 TrustButMask가 만들지 않은 파일이 있어 그대로 두었습니다.`, `대신 이 폴더에서 npm run으로 실행하세요(${tilde(repo)}).`);
    return;
  }
  status('ok', '명령', `trustbutmask ${r === 'same' ? '바꿀 것 없음' : '만듦'}`, where);
  // Shell rc files are the user's: say what to add rather than editing them.
  if (!onPath(launcherDir(home))) {
    notes.push({ text: `${tilde(launcherDir(home))}가 PATH에 없어 trustbutmask를 이름만으로 실행할 수 없습니다. 셸 설정(~/.zshrc 등)에 이 줄을 더하고 새 터미널을 여세요. 그 전에는 전체 경로(${where})로 실행합니다.`, cmd: 'export PATH="$HOME/.local/bin:$PATH"' });
  }
}

/**
 * How this profile was installed, for `trustbutmask update` to run install again the same way
 * (src/update.ts): the env vars passed on to the service and hooks, and the flags that change what
 * is installed. --harden is recorded by its keys being in place (the harden record), so a rerun
 * without the flag, which keeps them, still counts as one. Written once the steps went through;
 * an uninstall that edits settings takes it out (the profile is gone), --unharden rewrites it.
 */
function recordRun() {
  const runPath = records.run;
  if (uninstall) {
    if (editSettings || lastGone()) rmSync(runPath, { force: true });
    // Left behind, a stale mark would have a later update rerun installs nobody asked for.
    if (lastGone()) rmSync(updatePendingPath(home), { force: true });
    return;
  }
  let flags;
  if (unharden) {
    // Only an existing record is updated: --unharden installs nothing.
    let old;
    try {
      old = JSON.parse(readFileSync(runPath, 'utf8'));
    } catch {
      return;
    }
    flags = (Array.isArray(old?.args) ? old.args : []).filter((a) => a !== '--harden');
    writeFileSync(runPath, `${JSON.stringify({ env: isObject(old?.env) ? old.env : {}, args: flags })}\n`);
    return;
  }
  // A service-only run on a profile whose settings are installed is not how the profile is
  // installed: recorded as --no-settings, every update would skip its settings (new hooks, the URL's
  // port, the node in the hook commands). Its settings flags stay as they were.
  const oldArgs = runArgs();
  const settingsIn = editSettings || settingsInstalled(oldArgs);
  let wasDev = dev;
  if (!editSettings && settingsIn) {
    // Installed by a version before this record: how is not known. Left without one, update says so
    // (src/update.ts legacy) rather than run it with flags guessed here.
    if (!oldArgs) return;
    wasDev = oldArgs.includes('--dev');
  }
  // --harden only with settings: install refuses it with --no-settings, so the rerun would fail.
  flags = [...(withService ? [] : ['--no-service']), ...(settingsIn ? [] : ['--no-settings']), ...(wasDev ? ['--dev'] : []), ...(settingsIn && existsSync(hardenPath) ? ['--harden'] : [])];
  const env = Object.fromEntries(ENV_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  makeStateDir(dirname(runPath));
  writeFileSync(runPath, `${JSON.stringify({ env, args: flags })}\n`);
}

/**
 * This profile's settings point here: one of the records install writes with them is there (the URL
 * record outlives a disconnect; the guard record is not written when every rule was already the
 * user's), or its last run record was one with settings. Its settings file must still be there.
 */
function settingsInstalled(oldArgs) {
  if (!existsSync(settingsPath)) return false;
  return existsSync(markerPath) || existsSync(guardPath) || (oldArgs !== undefined && !oldArgs.includes('--no-settings'));
}

/**
 * This uninstall leaves nothing installed: no other profile, this one's settings out (now, or by an
 * earlier uninstall --no-service), and no service left running.
 */
function lastGone() {
  // Another profile, named or known only by its guard or --harden record (as --purge counts them; a
  // run record alone may be a service-only install, nothing of which is left once the service goes).
  if (!uninstall || otherProfiles().length || unnamedProfiles(UNNAMED_KINDS).length) return false;
  if (!editSettings && settingsInstalled(runArgs())) return false;
  return withService || !svc.installed();
}

/** The args of this profile's run record, if there is one. */
function runArgs() {
  try {
    const old = JSON.parse(readFileSync(records.run, 'utf8'));
    return Array.isArray(old?.args) ? old.args : undefined;
  } catch {
    return undefined;
  }
}

// Settings are parsed and their shape checked first, so a malformed file does not leave a half-done
// install. A write that fails later (permissions, a full disk) can still stop after the agent step.
// Read again just before the merge: the service step can wait close to a minute, and what a
// running Claude Code saved meanwhile (a permission it was given) must not be lost.
// --unharden touches the --harden keys only, so it leaves the service alone.
const withService = !unharden && !noServiceArg;
if (editSettings) readSettings();
// --no-settings: the address went in by hand, so the token line has to go there too.
else if (!uninstall && tokenRequired) {
  const tokenFile = requestTokenPath(process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath());
  let where = `<${tilde(tokenFile)}의 내용>`;
  let token;
  try {
    token = loadRequestToken(tokenFile); // made now, so the file named is there to copy from
  } catch (err) {
    where += `(그 파일을 쓰지 못했습니다: ${err.code ?? err.name}. 값 기억 파일 폴더에 쓸 수 있게 한 뒤 다시 실행하세요)`;
  }
  let inSettings;
  try {
    inSettings = JSON.parse(readFileSync(settingsPath, 'utf8'))?.env?.ANTHROPIC_CUSTOM_HEADERS;
  } catch {
    /* no file or not JSON: the line is not there */
  }
  // Not when it is already sent: settings.json from an earlier install without --no-settings, or the
  // user's own line in the shell. The shell's only when settings.json has none: that one wins.
  const effective = inSettings != null ? inSettings : process.env.ANTHROPIC_CUSTOM_HEADERS;
  const into = inSettings != null ? `${tilde(settingsPath)}의 ANTHROPIC_CUSTOM_HEADERS(셸의 값보다 우선합니다)에` : 'ANTHROPIC_BASE_URL을 넣은 곳의 ANTHROPIC_CUSTOM_HEADERS에';
  if (!token || !carriesToken(effective, token)) notes.push({ text: `--no-settings라 Claude Code 설정에 요청 토큰을 넣지 않았습니다. ${into} ${REQUEST_TOKEN_HEADER}: ${where} 줄을 더하세요. 없으면 TrustButMask가 요청을 차단합니다. 확인하지 않으려면 설정 파일에 "requireRequestToken": false를 넣으세요.` });
}
// --purge: the vault is one for every profile. With another still pointing at the proxy (or able to,
// switched off), its requests would fail and its next install would start from an empty vault.
const purgePaths = {
  stateDir,
  vaultPath: process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath(),
  configPath: process.env.TRUSTBUTMASK_CONFIG || defaultConfigPath(),
  defaultConfigPath: defaultConfigPath(),
  log: svc.log,
};
if (purge) {
  const left = otherProfiles();
  // A profile with only guard or --harden records (its ANTHROPIC_BASE_URL was another address, so no
  // URL record): deleting those records would leave its deny rules and keys with nothing to take them out.
  const unnamed = unnamedProfiles(UNNAMED_KINDS);
  if (left.length || unnamed.length) {
    fail(
      '다른 Claude Code 프로필에도 설치되어 있어 지우지 않았습니다. 값 기억 파일은 모든 프로필이 함께 쓰고, 그 프로필의 설치 기록도 이 폴더에 있습니다. 그 프로필을 먼저 빼고 다시 실행하세요.',
      ...left.map(([f]) => [tilde(f), withEnv(OTHER_UNINSTALL, { CLAUDE_CONFIG_DIR: dirname(f) })]),
      ...(unnamed.length ? [`어느 프로필인지 알 수 없는 설치 기록: ${unnamed.join(', ')}(${tilde(stateDir)}). 그 프로필의 CLAUDE_CONFIG_DIR로 ${OTHER_UNINSTALL}를 실행하세요.`] : []),
      NOTHING,
    );
  }
}
console.log(`${tout.bold(purge ? 'TrustButMask 제거 (--purge)' : uninstall ? 'TrustButMask 제거' : unharden ? 'TrustButMask --harden 설정 빼기' : harden ? 'TrustButMask 설치 (--harden)' : 'TrustButMask 설치')}\n`);
if (purge) {
  const { targets, left } = purgeTargets(purgePaths);
  console.log('상시 실행과 settings에서 뺀 뒤 아래를 지웁니다. 되돌릴 수 없습니다.');
  for (const t of targets) console.log(`  ${tout.dim('-')} ${tilde(t.path)}${t.dir ? '/' : t.ifEmpty ? '/ (비었을 때만)' : ''}`);
  if (process.platform === 'darwin' || process.platform === 'linux') {
    console.log(`  ${tout.dim('-')} ${process.platform === 'darwin' ? '키체인' : 'Secret Service'}의 TrustButMask 키(있으면). 다른 경로의 값 기억 파일이 있다면 그것도 열 수 없게 됩니다.`);
  }
  if (left.length) console.log(`\n이름이 흔해 사용자 파일일 수 있어 남깁니다(값은 들어 있지 않음): ${left.map(tilde).join(', ')}`);
  if (!args.includes('--yes')) {
    if (!process.stdin.isTTY) fail('지울지 물어볼 수 없습니다. 확인 없이 지우려면 --yes를 붙이세요.', NOTHING);
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('\n모두 지울까요? [y/N] ');
    rl.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log(NOTHING);
      process.exit(0);
    }
  }
  console.log();
}
if (withService) await setupService();
if (editSettings) {
  try {
    setupSettings(readSettings());
  } catch (err) {
    fail(`${settingsPath}를 쓰지 못했습니다: ${sentence(err.message)}`, 'settings와 설치 기록은 그대로입니다. 고친 뒤 다시 실행하세요.');
  }
}
// --unharden touches the --harden keys only.
if (!unharden) setupLauncher();
try {
  recordRun();
} catch (err) {
  // Only `trustbutmask update` reads it, and it falls back to the service's env.
  status('warn', '설치 기록', `${tilde(records.run)}를 쓰지 못했습니다: ${sentence(err.message)}`);
}
// After the service and settings: a proxy still running (started by hand) holds the vault in memory
// and writes it back, so nothing is deleted while one answers.
let purged = false;
if (purge) {
  // An invalid config left PORT unset (uninstall goes on regardless): TRUSTBUTMASK_PORT, else the default.
  let port = PORT;
  if (port === undefined) {
    try {
      port = resolvePort(process.env.TRUSTBUTMASK_PORT, {});
    } catch {
      port = resolvePort(undefined, {});
    }
  }
  // Only a refused connection is "stopped": a proxy that is alive but busy (a learn scan) may not
  // answer in time, and would write the vault back after the key is gone.
  let up = false;
  for (let i = 0; i < 5; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/_trustbutmask/health`, { signal: AbortSignal.timeout(2000) });
      up = true;
    } catch (err) {
      up = err?.cause?.code !== 'ECONNREFUSED';
      if (!up) break;
    }
    await new Promise((r) => setTimeout(r, 1000)); // launchd/systemd may take a moment to stop it
  }
  if (up) fail(`TrustButMask가 아직 ${port}번 포트에서 응답해 지우지 않았습니다(npm start로 띄운 것 등). 상시 실행과 settings는 이미 뺐습니다. TrustButMask를 멈춘 뒤 다시 실행하세요.`, ['다시 실행', withEnv(`${INSTALL} uninstall --purge`)]);
  // Read again: the service step may have taken a while, and a log or folder may be new since.
  const { targets } = purgeTargets(purgePaths);
  const failed = purgeFiles(targets, purgePaths);
  const exists = (p) => {
    try {
      lstatSync(p);
      return true;
    } catch {
      return false;
    }
  };
  const gone = targets.filter((t) => !exists(t.path));
  if (gone.length) status('ok', '지움', `${gone.length}곳`, ...gone.map((t) => tilde(t.path)));
  for (const f of failed) status('warn', '지움', `${tilde(f.path)}를 지우지 못했습니다(${f.why}).`);
  // The vault still there: its key stays too, or what is left could never be opened (nor deleted on purpose).
  if (exists(purgePaths.vaultPath)) {
    status('warn', '키', '값 기억 파일을 지우지 못해 키 저장소의 키는 남겨 두었습니다.');
  } else {
    try {
      const where = deleteKey({});
      status(where ? 'ok' : 'skip', '키', where ? `${where} 지움` : '키 저장소에 남은 키 없음');
    } catch (err) {
      status('warn', '키', `키 저장소의 키를 지우지 못했습니다: ${sentence(err.message)}`);
      notes.push({ text: `키 저장소의 TrustButMask 키가 남아 있습니다. 직접 지우려면 ${tilde(join(repo, 'docs', 'operations.md'))} "값 기억 파일과 키 지우기"를 보세요.` });
    }
  }
  if (failed.length) notes.push({ text: '지우지 못한 파일이 있습니다. 권한을 확인한 뒤 직접 지우거나 다시 실행하세요.', cmd: withEnv(`${INSTALL} uninstall --purge`) });
  purged = true;
}

// The service is one; settings are per profile. Other profiles still pointing at it now fail.
if (uninstall && withService) {
  const left = otherProfiles();
  for (const [f, off] of left) {
    notes.push({
      text: off ? `${f}는 프록시 연결을 끊어 둔 프로필이라 지금은 프록시를 거치지 않지만 훅과 설치 기록이 남아 있습니다. 그 프로필도 빼려면 이렇게 실행하세요.` : `${f}는 아직 이 프록시를 가리킵니다. 그 프로필도 빼려면 이렇게 실행하세요.`,
      cmd: withEnv(OTHER_UNINSTALL, { CLAUDE_CONFIG_DIR: dirname(f) }),
    });
  }
}

// Linux without libsecret-tools: the proxy starts without a key store and keeps values in memory
// only, or does not start at all with a vault already there. Memory-only runs (the server only
// warns, in a service log nobody reads), so say it here as well as on the session line. Looked for
// where the proxy will look: a service gets the user manager's PATH, not this shell's; started by
// hand (no service manager, --no-service) it is this shell's. The tool alone is no keyring, and on a
// server or over SSH a keyring cannot be unlocked: those get the key file instead.
const viaService = withService && !manualStart;
const keyGap = !uninstall && !unharden && keyToolGap({ vaultPath: process.env.TRUSTBUTMASK_VAULT_FILE || defaultVaultPath(), mode: process.env.TRUSTBUTMASK_VAULT, service: viaService });
let keyStep;
if (keyGap) {
  const where = keyGap.shellOnly ? 'secret-tool이 이 셸에는 있지만 서비스가 찾는 곳(/usr/bin 등)에는 없어' : 'secret-tool 명령이 없어';
  const fix = `데스크톱에 로그인해 쓰는 컴퓨터면 libsecret-tools 패키지(Debian·Ubuntu는 sudo apt install libsecret-tools)와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 TrustButMask를 다시 시작하세요. 서버나 SSH로만 쓰는 컴퓨터면 키링을 쓸 수 없으니 ${tilde(join(repo, 'docs', 'operations.md'))} "키 보관 위치"대로 키를 파일에 두세요.`;
  const cmd = viaService ? svc.hint.restart : undefined;
  if (keyGap.vaultExists) keyStep = [`${where} 값 기억 파일의 키를 열지 못해 TrustButMask가 시작하지 않습니다. 그동안 Claude Code 요청은 모두 실패합니다. ${fix}`, cmd];
  else notes.push({ text: `${where} 값 기억 파일의 키를 둘 곳이 없습니다. 이대로는 기억한 값을 메모리에만 둡니다. TrustButMask를 다시 시작할 때마다 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다. ${fix}`, cmd });
}

if (notes.length) {
  console.error(`\n${terr.bold('주의')}`);
  for (const n of notes) {
    const [first, ...rest] = terr.wrap(n.text, 4);
    console.error(`  ${terr.yellow('!')} ${first}`);
    for (const l of rest) console.error(`    ${l}`);
    if (n.cmd) console.error(`      ${terr.cyan(n.cmd)}`);
  }
}

const steps = [];
// The proxy will not start: before anything else, as every request fails until then.
if (keyStep) steps.push(keyStep);
if (manualStart) steps.push(['TrustButMask를 띄우세요. 띄우기 전에는 Claude Code 요청이 모두 실패합니다.', withEnv(npmRun('start'))]);
// Switched off: a restarted session would go unmasked, so turning on comes first.
if (switchedOff) steps.push(['프록시에 다시 연결하세요. 끊어 둔 동안 새로 여는 세션은 프록시를 거치지 않고 보호 없이 보냅니다.', withEnv(cli('connect', 'run connect'))]);
// Only when settings.json changed: open sessions keep working with the restarted service. Its own
// branch, so an install that changed nothing never falls into the uninstall cases below.
else if (!uninstall) {
  if (settingsChanged) steps.push(['열려 있는 Claude Code 세션을 다시 시작하세요. 그래야 설정이 적용됩니다.']);
}
// An open session keeps the base URL it started with and would now send to a proxy that is gone.
else if (editSettings && (settingsChanged || serviceRemoved)) steps.push([`열려 있는 Claude Code 세션을 다시 시작하세요.${withService ? ' 그대로 두면 멈춘 TrustButMask로 요청해 모두 실패합니다.' : ''}`]);
// --no-settings: settings.json is left as it is. Read only (a broken file is not an error here):
// if it still holds the base URL we set, Claude Code keeps sending to a proxy that is now gone (or,
// with no service here, one nobody starts); switched off, it does not now but would when switched on.
else if (!editSettings && withService) {
  let base;
  let read = false;
  try {
    base = JSON.parse(readFileSync(settingsPath, 'utf8'))?.env?.ANTHROPIC_BASE_URL;
    read = true;
  } catch {
    /* no file or not JSON: nothing to say */
  }
  let ours;
  try {
    ours = readFileSync(markerPath, 'utf8').trim();
  } catch {
    /* not ours */
  }
  const fails = serviceRemoved ? '열려 있는 세션과 새로 여는 세션 모두 요청이 실패하니' : 'TrustButMask가 꺼져 있으면 열려 있는 세션과 새로 여는 세션 모두 요청이 실패하니';
  if (read && ours && base === ours)
    steps.push([`settings.json을 고치지 않았으므로 Claude Code는 여전히 ${serviceRemoved ? '멈춘 TrustButMask로' : 'TrustButMask로'} 요청을 보냅니다. ${fails}, settings에서도 빼고 세션을 다시 시작하세요(${tilde(settingsPath)}).`, withEnv(`${INSTALL} uninstall`)]);
  else if (read && ours && base === undefined && existsSync(offPath))
    steps.push([`프록시 연결을 끊어 둔 상태라 지금은 프록시를 거치지 않지만, 다시 연결하면 ${serviceRemoved ? '멈춘 TrustButMask로 보내 요청이 실패합니다' : 'TrustButMask로 보내므로 꺼져 있으면 요청이 실패합니다'}. 남은 훅과 설치 기록도 빼려면 이렇게 실행하세요(settings: ${tilde(settingsPath)}).`, withEnv(`${INSTALL} uninstall`)]);
}
// No example number here: a screenshot of this output would itself be left out for holding one.
if (!uninstall && !unharden) steps.push(['작동을 확인하세요. 대시보드의 마스킹 미리보기에 아무 전화번호나 넣으면 자리표시자로 바뀌어야 합니다.', withEnv(cli('dashboard --open', 'run dashboard -- --open'))]);
if (steps.length) {
  console.log(`\n${tout.bold('다음 할 일')}`);
  steps.forEach(([text, cmd], i) => {
    const [first, ...rest] = tout.wrap(text, 5);
    console.log(`  ${i + 1}. ${first}`);
    for (const l of rest) console.log(`     ${l}`);
    if (cmd) console.log(`     ${tout.cyan(cmd)}`);
  });
}

if (connectorsOn) {
  console.log(`\n${tout.bold('권장')}`);
  const why = 'claude.ai 커넥터(Google Drive 등)가 켜져 있습니다. 커넥터 결과는 TrustButMask가 마스킹하기 전에 원문 그대로 Anthropic의 중계를 지납니다.';
  if (connectorsOn === 'set') para(tout, `${why} 커넥터를 쓰지 않는다면 ${tilde(settingsPath)}의 env.ENABLE_CLAUDEAI_MCP_SERVERS를 "false"로 바꾸세요.`, 2);
  else {
    para(tout, `${why} 커넥터를 쓰지 않는다면 --harden으로 다시 실행해 끄세요. 프록시를 거치지 않는 다른 통신과 자동 업데이트도 함께 꺼집니다.`, 2);
    console.log(`    ${tout.cyan(withEnv(hint(`install${sameArgs} --harden`, `${INSTALL}${sameArgs} --harden`, home)))}`);
  }
  console.log(`  ${pad('자세히', 8)}${tilde(join(repo, 'docs', 'security-review.md'))}`);
}

if (purged) {
  console.log(`\n${tout.bold('남은 것')}`);
  para(tout, 'TrustButMask가 지우지 않는 것입니다.', 2);
  const items = [
    ['Claude Code 대화 기록', '마스킹하기 전의 원문이 평문으로 남아 있습니다. claude purge로 지웁니다.'],
    ...(svc.kind === 'systemd' ? [['로그', 'journalctl의 trustbutmask 기록(값은 없음)은 저널 보관 기간이 지나면 지워집니다.']] : []),
    ['settings.json.bak', `설치 전 settings 사본입니다(${tilde(`${settingsPath}.bak`)}).`],
    ['이 폴더', `${tilde(repo)}. 이제 지워도 됩니다. 디버그용 TRUSTBUTMASK_DUMP_DIR을 썼다면 그 폴더도 지웁니다.`],
  ];
  const W = 24;
  for (const [k, v] of items) {
    const [first, ...rest] = tout.wrap(v, 2 + W);
    console.log(`  ${pad(k, W)}${first}`);
    for (const l of rest) console.log(`${' '.repeat(2 + W)}${l}`);
  }
  console.log(`  ${pad('자세히', W)}${tilde(join(repo, 'docs', 'operations.md'))} "로컬 대화 기록 정리"`);
} else if (uninstall && serviceRemoved) {
  console.log(`\n${tout.bold('남은 것')}`);
  para(tout, '값 기억 파일·키·대시보드 토큰·설정 파일은 남겨 두었습니다. 다시 설치하면 그대로 이어서 씁니다.', 2);
  console.log(`  ${pad('모두 지우려면', 14)}${tout.cyan(withEnv(`${INSTALL} uninstall --purge`))}`);
}
if (!uninstall && !unharden) {
  console.log();
  if (launcherState(home) === 'ours') console.log(`${pad('업데이트할 때', 14)}${tout.cyan(hint('update', '', home))}`);
  // A --no-service install may share a service another profile installed: its uninstall leaves it.
  const off = noServiceArg ? ' --no-service' : '';
  console.log(`${pad('제거할 때', 14)}${tout.cyan(withEnv(hint(`uninstall${off}`, `${INSTALL} uninstall${off}`, home)))}`);
}
