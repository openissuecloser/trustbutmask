#!/usr/bin/env node
// Sets up this machine to use the proxy, or undoes it.
//   node scripts/install.mjs            login agent (launchd / systemd --user) + Claude Code settings
//   node scripts/install.mjs uninstall  remove both
// Flags: --no-service (settings only; --no-launchd is the old name), --no-settings (agent only),
//        --harden (also turn off what Claude Code sends around the proxy; see HARDEN),
//        --unharden (take only those keys back out; nothing else is installed or touched).
// Without a service manager (Windows, WSL without systemd) the agent step is skipped with a note.
// Settings are merged into ~/.claude/settings.json ($CLAUDE_CONFIG_DIR/settings.json when that is set, as
// Claude Code reads it), never overwritten; a copy is kept as settings.json.bak.

import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNode, tooOld } from './check-node.mjs';

// Before any .ts import: on an old Node they fail with errors that do not name the cause.
checkNode();
const { readConfig, readTeamFiles, resolvePort, teamDetector } = await import('../src/config.ts');
const { checkVaultMode } = await import('../src/keystore.ts');
const { service, ServiceUnavailable } = await import('../src/service.ts');
const { linkTarget } = await import('../src/settings.ts');

/** An error message ending in exactly one period: some end in a tool's own stderr, some already end in one. */
const sentence = (m) => `${m.replace(/[.\s]+$/, '')}.`;

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = homedir();
const args = process.argv.slice(2);
const uninstall = args.includes('uninstall');
const svc = service();
// Where Claude Code reads it: with CLAUDE_CONFIG_DIR set, ~/.claude/settings.json is never read, so
// writing there would leave every request going out unmasked. Empty counts as unset. A relative path
// (or a quoted ~) is refused: Claude Code resolves it from wherever it is started, this script from here.
const configDir = process.env.CLAUDE_CONFIG_DIR;
if (configDir && !isAbsolute(configDir)) {
  console.error(`[error] CLAUDE_CONFIG_DIR가 절대 경로가 아닙니다(${configDir}). Claude Code는 시작한 폴더마다 다르게 풀기 때문에 어느 settings.json을 고칠지 정할 수 없습니다. 절대 경로로 바꾼 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다.`);
  process.exit(1);
}
const defaultDir = join(home, '.claude');
const settingsPath = join(configDir || defaultDir, 'settings.json');
// The install records below belong to one settings folder. With several CLAUDE_CONFIG_DIR profiles each
// gets its own, so installing or uninstalling one never claims or drops the keys written to another.
// The default folder keeps the plain names, also when CLAUDE_CONFIG_DIR names it (with a trailing
// slash, through a symlink): otherwise the records an earlier install left would not be found.
// The folder's real path, not settings.json's: that file may be a dotfiles symlink.
const realDir = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const recordTag = !configDir || realDir(configDir) === realDir(defaultDir) ? '' : `-${createHash('sha256').update(realDir(configDir)).digest('hex').slice(0, 12)}`;
const stateDir = join(home, '.local', 'state', 'trustbutmask');
// The URL this script last wrote, so a port change can update it and uninstall removes only ours.
const markerPath = join(stateDir, `installed-base-url${recordTag}`);
// Which settings file a profile's records belong to, so uninstalling the service can name the
// profiles whose settings still point Claude Code at it.
const profilePath = recordTag ? join(stateDir, `installed-settings${recordTag}`) : undefined;
// Opt-in: what Claude Code sends to Anthropic or claude.ai without going through ANTHROPIC_BASE_URL
// (docs/security-review.md). Off by default: each one takes a feature away from the user.
const harden = args.includes('--harden');
const unharden = args.includes('--unharden');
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
  settings: { disableRemoteControl: true, enableArtifact: false },
  deny: ['RemoteTrigger'],
};
// How Claude Code reads a switch turned off (its isEnvDefinedFalsy).
const falsy = (v) => v === false || (typeof v === 'string' && ['0', 'false', 'no', 'off'].includes(v.trim().toLowerCase()));
// Set by setupSettings: claude.ai connectors left on in the merged settings ('set': by a value there).
let connectorsOn = /** @type {false | 'set' | 'unset'} */ (false);
// Which of HARDEN this script wrote (not the user's own same values), so uninstall removes only those.
const hardenPath = join(stateDir, `installed-harden${recordTag}.json`);
if (harden && (uninstall || unharden)) {
  console.error('[error] --harden은 uninstall·--unharden과 함께 쓸 수 없습니다. 아무것도 바꾸지 않았습니다.');
  process.exit(1);
}
const editSettings = !args.includes('--no-settings');
// Both live only in settings.json: with --no-settings they would be dropped without a word.
if ((harden || unharden) && !editSettings) {
  console.error(`[error] ${harden ? '--harden' : '--unharden'}은 settings.json만 고치므로 --no-settings와 함께 쓸 수 없습니다. 아무것도 바꾸지 않았습니다.`);
  process.exit(1);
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
const ENV_KEYS = ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT_FILE', 'TRUSTBUTMASK_VAULT', 'CLAUDE_CONFIG_DIR'];
// Paths absolute: the service runs in the repo, the hook in each project, so a relative path
// would point at different files (the hook would miss the dashboard token next to the vault).
for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_VAULT_FILE']) if (process.env[k]) process.env[k] = resolve(process.env[k]);
let PORT;
try {
  const config = readConfig(process.env.TRUSTBUTMASK_CONFIG || undefined);
  PORT = resolvePort(process.env.TRUSTBUTMASK_PORT, config);
  teamDetector(config, readTeamFiles(config.include)); // missing shared files, invalid or too large regexes and domains: the server would stop here
  checkVaultMode(process.env.TRUSTBUTMASK_VAULT);
} catch (err) {
  if (!uninstall && !unharden) {
    console.error(`[error] ${sentence(err.message)}\n설정을 고친 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다.`);
    process.exit(1);
  }
}

// The PATH symlink (e.g. /opt/homebrew/bin/node) survives upgrades; execPath points into a versioned
// dir. Use the symlink only if it is a node new enough to run .ts and not a per-shell path (fnm).
function nodePath() {
  try {
    const p = execSync('command -v node', { encoding: 'utf8' }).trim();
    if (!p.includes('multishells') && !tooOld(execFileSync(p, ['-v'], { encoding: 'utf8' }).trim())) return p;
  } catch {
    /* fall through */
  }
  return process.execPath;
}

// Claude Code runs hooks through a shell with its own PATH, which may hold no node (an IDE or GUI
// launch, nvm): the hook would exit 127 and Claude Code would run the tool unguarded. So the hook
// gets the same absolute node as the service, and the vault path the service was given (the hook
// finds the dashboard token next to it).
const shellQuote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
const hookCommand = [
  process.env.TRUSTBUTMASK_VAULT_FILE ? `TRUSTBUTMASK_VAULT_FILE=${shellQuote(process.env.TRUSTBUTMASK_VAULT_FILE)}` : '',
  shellQuote(nodePath()),
  shellQuote(join(repo, 'hooks', 'label-guard.mjs')),
].filter(Boolean).join(' ');
// SessionStart: one line telling the user whether the proxy answers (hooks/session-status.mjs).
const statusCommand = `${shellQuote(nodePath())} ${shellQuote(join(repo, 'hooks', 'session-status.mjs'))}`;

async function setupService() {
  if (uninstall) {
    console.log(svc.uninstall());
    return;
  }
  const env = Object.fromEntries(ENV_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  try {
    console.log(await svc.install({ node: nodePath(), script: join(repo, 'src', 'server.ts'), cwd: repo, env }));
  } catch (err) {
    if (!(err instanceof ServiceUnavailable)) {
      // The old agent may already be stopped while settings.json still points Claude Code at it.
      console.error(`[error] 자동 실행을 등록하지 못했습니다: ${sentence(err.message)}\n        settings는 고치지 않았습니다. 프록시가 꺼져 있으면 Claude Code 요청이 모두 실패합니다.\n        다시 켜기: ${svc.hint.start}\n        로그: ${svc.hint.logs}`);
      process.exit(1);
    }
    // Settings are still written: they would point Claude Code at a proxy nobody started.
    console.warn(`[warn] 로그인 시 자동 실행을 등록하지 못했습니다: ${sentence(err.message)}\n       Claude Code를 쓰기 전에 프록시를 띄우세요(npm start). 안 그러면 요청이 모두 실패합니다.`);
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
        s.env != null && !isObject(s.env) && 'env는 객체여야 합니다',
        isObject(s.env) && s.env.ANTHROPIC_BASE_URL != null && typeof s.env.ANTHROPIC_BASE_URL !== 'string' && 'env.ANTHROPIC_BASE_URL은 문자열이어야 합니다',
        touchesHarden() && s.permissions != null && !isObject(s.permissions) && 'permissions는 객체여야 합니다',
        touchesHarden() && isObject(s.permissions) && s.permissions.deny != null && !Array.isArray(s.permissions.deny) && 'permissions.deny는 배열이어야 합니다',
      ].find(Boolean);
      if (!bad) return s;
      // uninstall: our hook cannot be in a file of this shape, so the agent can still go without it.
      const more = uninstall ? ' 자동 실행만 지우려면 --no-settings를 붙여 다시 실행하세요.' : '';
      console.error(`[error] ${settingsPath}: ${bad}. 고친 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다.${more}`);
      process.exit(1);
    }
  } catch {
    /* below */
  }
  console.error(`[error] ${settingsPath}가 올바른 JSON 객체가 아닙니다. 고친 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다.`);
  process.exit(1);
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function touchesHarden() {
  return harden || unharden || (uninstall && existsSync(hardenPath));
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
  if (isObject(s.permissions) && Array.isArray(s.permissions.deny)) {
    // One occurrence per rule written (the last: it was pushed at the end), so the same rule the user
    // added on their own stays.
    for (const r of m.deny) {
      const i = s.permissions.deny.lastIndexOf(r);
      if (i >= 0) s.permissions.deny.splice(i, 1);
    }
    if (!s.permissions.deny.length && m.createdDeny) delete s.permissions.deny;
    if (!Object.keys(s.permissions).length && m.createdPermissions) delete s.permissions;
  }
  afterWrite.push(() => rmSync(hardenPath, { force: true }));
}

// A key the user already set otherwise is left as it is, with a warning (as for ANTHROPIC_BASE_URL).
function addHarden(s) {
  const m = readHardenMarker();
  const wrote = { env: {}, settings: {}, deny: [] };
  const on = [];
  const merge = (obj, section, prefix) => {
    for (const [k, v] of Object.entries(HARDEN[section])) {
      if (obj[k] === undefined) {
        obj[k] = v;
        wrote[section][k] = v;
      } else if (obj[k] !== v) {
        console.warn(`[warn] ${prefix}${k}가 이미 ${JSON.stringify(obj[k])}로 되어 있어 그대로 두었습니다.`);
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
      mkdirSync(dirname(hardenPath), { recursive: true });
      writeFileSync(hardenPath, `${JSON.stringify(record)}\n`);
    } else rmSync(hardenPath, { force: true });
    console.log(`켬       ${on.join(', ')}`);
  });
}

function setupSettings(s) {
  const before = JSON.stringify(s);
  const url = PORT === undefined ? undefined : `http://127.0.0.1:${PORT}`;
  // Ours = what this script adds. Other hooks, even in the same entry, are left alone.
  const isOurs = (h) => typeof h?.command === 'string' && (h.command.includes('label-guard.mjs') || h.command.includes('session-status.mjs'));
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
    console.warn(`[warn] ${settingsPath}의 env에 CLAUDE_CONFIG_DIR(${s.env.CLAUDE_CONFIG_DIR})가 있습니다. Claude Code가 그 폴더의 settings.json을 읽는다면 CLAUDE_CONFIG_DIR=${s.env.CLAUDE_CONFIG_DIR} node scripts/install.mjs로도 실행하세요.`);
  }
  // --unharden: only the --harden keys (removeHarden below); the hooks and the base URL stay as they are.
  if (!unharden) {
    s.hooks ??= {};
    s.hooks.PreToolUse = withoutOurs(s.hooks.PreToolUse);
    s.hooks.SessionStart = withoutOurs(s.hooks.SessionStart);
  }
  if (unharden) {
    // nothing here
  } else if (uninstall) {
    if (mine(s.env.ANTHROPIC_BASE_URL)) delete s.env.ANTHROPIC_BASE_URL;
    afterWrite.push(() => {
      rmSync(markerPath, { force: true });
      if (profilePath) rmSync(profilePath, { force: true });
    });
  } else {
    s.hooks.PreToolUse.push({ matcher: '*', hooks: [{ type: 'command', command: hookCommand }] });
    // Not on compact: the proxy answered the request that compacted. The hook gives up after 1 s itself.
    s.hooks.SessionStart.push({ matcher: 'startup|resume|clear', hooks: [{ type: 'command', command: statusCommand, timeout: 5 }] });
    if (s.env.ANTHROPIC_BASE_URL && !mine(s.env.ANTHROPIC_BASE_URL)) {
      console.warn(`[warn] env.ANTHROPIC_BASE_URL이 이미 ${s.env.ANTHROPIC_BASE_URL}로 되어 있어 그대로 두었습니다. 이대로는 프록시를 거치지 않습니다.\n       그 주소로 계속 보내려면 TrustButMask 설정의 upstream에 옮겨 적고, ${settingsPath}에서 이 값을 뺀 뒤 다시 실행하세요(docs/configuration.md).`);
    } else {
      s.env.ANTHROPIC_BASE_URL = url;
      afterWrite.push(() => {
        mkdirSync(dirname(markerPath), { recursive: true });
        writeFileSync(markerPath, url);
        if (profilePath) writeFileSync(profilePath, settingsPath);
      });
    }
  }
  // Without a flag a rerun leaves earlier --harden keys alone: only uninstall or --unharden takes them out.
  if (uninstall || unharden) removeHarden(s);
  else if (harden) addHarden(s);
  // Of what --harden turns off, connectors are the one that sends without the user doing anything
  // (/feedback and Remote Control are run on purpose). Named once at the end of an install where they
  // stay on; turning them off is still the user's choice.
  // settings.json env is applied over the shell's, so the shell value counts only when settings has none.
  const connectors = s.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? process.env.ENABLE_CLAUDEAI_MCP_SERVERS;
  // 'set': settings.json holds another value, which --harden keeps (addHarden), so only changing it helps.
  connectorsOn = uninstall || unharden || falsy(connectors) ? false : s.env.ENABLE_CLAUDEAI_MCP_SERVERS !== undefined ? 'set' : 'unset';
  if (!unharden) {
    if (!s.hooks.PreToolUse.length) delete s.hooks.PreToolUse;
    if (!s.hooks.SessionStart.length) delete s.hooks.SessionStart;
    if (!Object.keys(s.hooks).length) delete s.hooks;
  }
  if (!Object.keys(s.env).length) delete s.env;

  if (JSON.stringify(s) === before) {
    for (const f of afterWrite) f();
    console.log(`그대로   ${settingsPath}`);
    return;
  }
  mkdirSync(dirname(settingsPath), { recursive: true });
  // Keep the first backup: the file as it was before this script ever touched it. A file that already
  // holds our hook is one this script wrote (there was none to back up at the first install).
  if (existsSync(settingsPath) && !existsSync(`${settingsPath}.bak`) && !before.includes('label-guard.mjs') && !before.includes('session-status.mjs')) copyFileSync(settingsPath, `${settingsPath}.bak`);
  // A temporary file renamed over it: Claude Code reads this file at any time, and a write cut
  // short would leave it broken. Into a symlink's target (dotfiles), with the file's own mode.
  const target = linkTarget(settingsPath);
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
  if (existsSync(target)) chmodSync(tmp, statSync(target).mode & 0o777); // the umask would cut a mode given at creation
  else chmodSync(tmp, 0o644);
  try {
    renameSync(tmp, target);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  for (const f of afterWrite) f();
  console.log(`고침     ${settingsPath}`);
}

// Settings are parsed and their shape checked first, so a malformed file does not leave a half-done
// install. A write that fails later (permissions, a full disk) can still stop after the agent step.
// Read again just before the merge: the service step can wait close to a minute, and what a
// running Claude Code saved meanwhile (a permission it was given) must not be lost.
// --unharden touches the --harden keys only, so it leaves the service alone.
if (editSettings) readSettings();
if (!unharden && !args.includes('--no-service') && !args.includes('--no-launchd')) await setupService();
if (editSettings) {
  try {
    setupSettings(readSettings());
  } catch (err) {
    console.error(`[error] ${settingsPath}를 쓰지 못했습니다: ${sentence(err.message)}\n        settings와 설치 기록은 그대로입니다. 고친 뒤 다시 실행하세요.`);
    process.exit(1);
  }
}
if (!uninstall) console.log('열려 있는 Claude Code 세션을 다시 시작해야 설정이 적용됩니다.');
// An open session keeps the base URL it started with and would now send to a proxy that is gone.
else if (editSettings && !args.includes('--no-service') && !args.includes('--no-launchd')) console.log('열려 있는 Claude Code 세션을 다시 시작하세요. 그대로 두면 멈춘 프록시로 요청해 모두 실패합니다.');
// The service is one; settings are per profile. Other profiles still pointing at it now fail.
if (uninstall && !args.includes('--no-service') && !args.includes('--no-launchd')) {
  const left = [];
  let names = [];
  try {
    names = readdirSync(stateDir);
  } catch {
    /* no records */
  }
  for (const n of names) {
    if (n === 'installed-base-url' && markerPath !== join(stateDir, n)) left.push(join(defaultDir, 'settings.json'));
    else if (n.startsWith('installed-settings-') && join(stateDir, n) !== profilePath) {
      try {
        left.push(readFileSync(join(stateDir, n), 'utf8').trim());
      } catch {
        /* unreadable: skip */
      }
    }
  }
  for (const f of left) console.warn(`[warn] ${f}는 아직 이 프록시를 가리킵니다. 그 프로필도 빼려면 CLAUDE_CONFIG_DIR=${dirname(f)} node scripts/install.mjs uninstall --no-service로 실행하세요.`);
}
if (connectorsOn) {
  const why = 'claude.ai 커넥터(Google Drive 등)가 켜져 있으면 그 결과는 프록시보다 먼저 원문으로 Anthropic의 중계를 지납니다.';
  const doc = join(repo, 'docs', 'security-review.md');
  if (connectorsOn === 'set') console.log(`[권장] ${why} 커넥터를 쓰지 않는다면 ${settingsPath}의 env.ENABLE_CLAUDEAI_MCP_SERVERS를 "false"로 바꾸세요(${doc}).`);
  else console.log(`[권장] ${why} 커넥터를 쓰지 않는다면 node scripts/install.mjs --harden으로 다시 실행해 끄세요. 프록시를 거치지 않는 다른 통신과 자동 업데이트도 함께 꺼집니다(${doc}).`);
}
if (!uninstall && !unharden) {
  console.log('확인: npm run dashboard -- --open 으로 대시보드를 열고 미리 가려 보기에 010-1234-5678을 넣어 자리표시자로 바뀌는지 봅니다.');
  console.log(`제거: ${configDir ? `CLAUDE_CONFIG_DIR=${shellQuote(configDir)} ` : ''}node scripts/install.mjs uninstall`);
}
