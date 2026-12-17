// Keeps the proxy running per user: launchd on macOS, systemd --user on Linux. Used by install.mjs
// (write/remove the agent) and by `npm run dashboard` and `inspector-setup` (the agent's env,
// proxyEnv). status/stop/start are unused since stats:reset and forget moved into the dashboard;
// kept for a future maintenance script.
// Elsewhere (Windows, Linux without systemd such as default WSL) there is no agent: run npm start.
// Under WSL the systemd one also keeps the distro running for the Windows desktop app (keepAlive).

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { isWsl } from './keystore.ts';
import { cDrive, readMounts } from './machine.ts';

export type Exec = (cmd: string, args: string[]) => string;
const realExec: Exec = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
// A Windows program through WSL interop, which may hang: bounded, so install never waits forever.
const WIN_TIMEOUT = 15_000;
const realWinExec: Exec = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: WIN_TIMEOUT });
// For a program that leaves another running (cmd's start): with no pipe of ours to inherit, waiting
// on it never waits on what it started. Throws like execFileSync (code ENOENT/ETIMEDOUT, or status).
const realLaunch: Exec = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: WIN_TIMEOUT });
  if (r.error) throw r.error;
  if (r.status !== 0) throw Object.assign(new Error(`${cmd} failed`), { status: r.status });
  return '';
};

const LABEL = 'com.trustbutmask';
const UNIT = 'trustbutmask.service';
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const out = (err: unknown, k: 'stdout' | 'stderr') => String((err as Record<string, unknown>)[k] ?? '');

export interface ServiceSpec {
  node: string;
  script: string;
  cwd: string;
  env: Record<string, string>;
}

/** loaded: the manager holds it and will (re)start it. 'unknown': could not ask; treat as running. */
export type Status = { loaded: boolean; running: boolean } | 'unknown';

/** This machine has no service manager we can use. */
export class ServiceUnavailable extends Error {}

export interface Service {
  kind: 'launchd' | 'systemd' | 'none';
  /** The agent definition file (plist / unit), if this kind has one. */
  file?: string;
  /** The log file it writes, if this kind writes one (systemd keeps it in the journal). */
  log?: string;
  installed(): boolean;
  status(): Status;
  /** Resolves once it is no longer loaded; false if that could not be confirmed. */
  stop(): Promise<boolean>;
  start(): Promise<boolean>;
  /** An env var as the installed agent will see it (missing = unset). */
  env(name: string): string | undefined;
  /** Writes the definition and (re)starts it. Rejects with ServiceUnavailable when there is no manager. */
  install(spec: ServiceSpec): Promise<ServiceResult>;
  uninstall(): ServiceResult;
  hint: { stop: string; start: string; restart: string; logs: string };
}

/** What install/uninstall did, for install.mjs to show: one line and details under it. */
export interface ServiceResult {
  changed: boolean;
  text: string;
  details: string[];
  /** Done, but something the user must see is among the details (shown as a warning). */
  warn?: boolean;
}

export interface ServiceOptions {
  platform?: NodeJS.Platform;
  home?: string;
  uid?: number;
  exec?: Exec;
  xdgConfigHome?: string;
  sleep?: (ms: number) => Promise<void>; // tests: no real waiting
  /** Linux: the WSL distro this runs in, false when not WSL (default: this machine's, wslHost). */
  wsl?: WslHost | false;
  /** Runs a program that leaves another running, its output not waited on (tests). */
  launch?: Exec;
}

export function service(o: ServiceOptions = {}): Service {
  const platform = o.platform ?? process.platform;
  const home = o.home ?? homedir();
  const exec = o.exec ?? realExec;
  if (platform === 'darwin') return launchd(home, o.uid ?? process.getuid!(), exec, o.sleep ?? realSleep);
  if (platform === 'linux') {
    const wsl = o.wsl ?? wslHost(home);
    return systemd(join(o.xdgConfigHome || process.env.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user', UNIT), exec, wsl ? keepAlive(wsl, o.exec ?? realWinExec, o.launch ?? realLaunch) : undefined);
  }
  return none(platform);
}

/**
 * The proxy's env as a script run from a shell must read it: an installed service runs with exactly
 * its own env (missing key = default), so the shell's counts only without one (src/server.ts reads
 * its own process.env). Used by `npm run dashboard` and `npm run inspector-setup`.
 */
export function proxyEnv(o: ServiceOptions = {}, shell: NodeJS.ProcessEnv = process.env): { svc: Service | undefined; installed: boolean; env(name: string): string | undefined } {
  let svc: Service | undefined;
  let installed = false;
  try {
    svc = service(o);
    installed = svc.installed();
  } catch {
    // no service manager here (npm start only)
  }
  return { svc, installed, env: (name) => (installed ? svc!.env(name) : shell[name]) || undefined };
}

// ---- launchd ---------------------------------------------------------------------------------

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&amp;/g, '&');

function launchd(home: string, uid: number, exec: Exec, sleep: (ms: number) => Promise<void>): Service {
  const domain = `gui/${uid}`;
  const target = `${domain}/${LABEL}`;
  const file = join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
  const log = join(home, 'Library', 'Logs', 'trustbutmask.log');
  const status = (): Status => {
    try {
      const text = exec('launchctl', ['print', target]);
      return { loaded: true, running: !/^\s*state = (?:not running|exited)/m.test(text) };
    } catch (err) {
      return /Could not find service/i.test(out(err, 'stderr')) ? { loaded: false, running: false } : 'unknown';
    }
  };
  const bootout = () => {
    try {
      exec('launchctl', ['bootout', target]);
    } catch {
      /* not loaded, or already tearing down */
    }
  };
  // bootout returns before the service is fully gone (bootstrap fails with EIO until it is).
  const waitUnloaded = async () => {
    for (let i = 0; i < 250; i++) {
      const s = status();
      if (s !== 'unknown' && !s.loaded) return true;
      await sleep(100);
    }
    return false;
  };
  // Retries while a slow teardown finishes (launchd may take up to 20 s). launchctl reports most
  // failures as error 5, like the transient one, so a lasting failure is also retried to the end.
  const bootstrap = async () => {
    let last: unknown;
    for (let i = 0; i < 120; i++) {
      try {
        exec('launchctl', ['bootstrap', domain, file]);
        return;
      } catch (err) {
        last = err;
        await sleep(250);
      }
    }
    const why = out(last, 'stderr').trim() || (last as Error).message;
    throw new Error(`launchctl bootstrap이 30초 동안 계속 실패했습니다: ${why}`);
  };
  const plist = (s: ServiceSpec) => {
    const env = Object.entries(s.env);
    const envXml = env.length
      ? `  <key>EnvironmentVariables</key>\n  <dict>\n${env.map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>\n`).join('')}  </dict>\n`
      : '';
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(s.node)}</string>
    <string>${xml(s.script)}</string>
  </array>
${envXml}  <key>WorkingDirectory</key><string>${xml(s.cwd)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
  };
  return {
    kind: 'launchd',
    file,
    log,
    installed: () => existsSync(file),
    status,
    async stop() {
      bootout();
      return waitUnloaded();
    },
    async start() {
      try {
        await bootstrap();
        return true;
      } catch {
        // If bootstrap keeps failing but the agent is up, someone else started it: fine.
        const s = status();
        return s !== 'unknown' && s.loaded;
      }
    },
    env(name) {
      if (!existsSync(file)) return undefined;
      try {
        return exec('plutil', ['-extract', `EnvironmentVariables.${name}`, 'raw', file]).trim();
      } catch {
        // plutil missing: read what this module wrote.
        const m = readFileSync(file, 'utf8').match(new RegExp(`<key>${name}</key><string>([^<]*)</string>`));
        return m ? unxml(m[1]) : undefined;
      }
    },
    async install(spec) {
      // A reinstall while running: bootstrapping right after bootout fails with EIO and would leave
      // the proxy stopped. Wait for the old agent to go, then retry like start(). Unlike start(), a
      // bootstrap that never takes is an error: the old definition may still be the one loaded.
      bootout();
      // Not unloaded (or launchctl print cannot tell): stop before writing the plist, so whatever is
      // loaded keeps the definition it was started with.
      if (!(await waitUnloaded())) {
        throw new Error(`등록된 서비스(launchd 에이전트)가 25초 안에 멈추지 않았습니다. launchctl print ${target}로 확인하고 launchctl bootout ${target}로 멈춘 뒤 다시 실행하세요`);
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, plist(spec));
      await bootstrap();
      return { changed: true, text: `${LABEL} 시작함`, details: [`로그 ${log}`] };
    },
    uninstall() {
      // A loaded agent whose plist is already gone is still one this stops.
      const s = status();
      const had = existsSync(file) || (s !== 'unknown' && s.loaded);
      // Not when launchd says it has none: the label is per user, not per home (a test's throwaway HOME).
      if (had || s === 'unknown') bootout();
      rmSync(file, { force: true });
      return had ? { changed: true, text: `${LABEL} 멈추고 제거함`, details: [file] } : { changed: false, text: '등록된 것 없음', details: [file] };
    },
    hint: {
      stop: `launchctl bootout gui/$(id -u)/${LABEL}`,
      start: `launchctl bootstrap gui/$(id -u) ${file}`,
      restart: `launchctl kickstart -k gui/$(id -u)/${LABEL}`,
      logs: `tail -f ${log}`,
    },
  };
}

// ---- systemd --user --------------------------------------------------------------------------

// Unit file quoting: inside "..." backslash and quote are escaped; % starts a specifier, and in
// ExecStart $ starts a variable. Line breaks cannot be expressed.
function quote(s: string, exec = false): string {
  if (/[\n\r]/.test(s)) throw new Error(`systemd 유닛에는 줄바꿈을 넣을 수 없습니다: ${JSON.stringify(s)}`);
  let q = s.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%');
  if (exec) q = q.replace(/\$/g, '$$$$');
  return `"${q}"`;
}
// WorkingDirectory= takes the value as is (no quote removal; a leading " makes it non-absolute),
// so only specifiers are escaped.
function bare(s: string): string {
  if (/[\n\r]/.test(s)) throw new Error(`systemd 유닛에는 줄바꿈을 넣을 수 없습니다: ${JSON.stringify(s)}`);
  return s.replace(/%/g, '%%');
}
const unquote = (s: string) => s.replace(/\\([\\"])|%%/g, (m, c) => c ?? '%');

const ACTIVE = new Set(['active', 'activating', 'reloading', 'deactivating', 'refreshing']);

function systemd(file: string, exec: Exec, keep?: KeepAlive): Service {
  const ctl = (...a: string[]) => exec('systemctl', ['--user', ...a]);
  const status = (): Status => {
    // Never installed by us: nothing of ours can be running under systemd.
    if (!existsSync(file)) return { loaded: false, running: false };
    let state: string;
    try {
      state = ctl('is-active', UNIT);
    } catch (err) {
      state = out(err, 'stdout'); // is-active exits non-zero for inactive/failed, still printing it
    }
    state = state.trim();
    if (ACTIVE.has(state)) return { loaded: true, running: true };
    if (state === 'inactive' || state === 'failed') return { loaded: false, running: false };
    return 'unknown';
  };
  const unit = (s: ServiceSpec) => `[Unit]
Description=TrustButMask proxy (masks secrets in Claude Code API traffic)
# Never give up restarting (default: 5 starts in 10 s), like launchd KeepAlive. A start at boot
# under linger fails until the keyring is unlocked and must keep retrying.
StartLimitIntervalSec=0

[Service]
ExecStart=${quote(s.node, true)} ${quote(s.script, true)}
WorkingDirectory=${bare(s.cwd)}
${Object.entries(s.env)
  .map(([k, v]) => `Environment=${quote(`${k}=${v}`)}\n`)
  .join('')}Restart=always
RestartSec=2

[Install]
WantedBy=default.target
`;
  return {
    kind: 'systemd',
    file,
    installed: () => existsSync(file),
    status,
    async stop() {
      try {
        ctl('stop', UNIT); // waits until stopped
      } catch {
        /* decided below */
      }
      const s = status();
      return s !== 'unknown' && !s.loaded;
    },
    async start() {
      try {
        ctl('start', UNIT);
        return true;
      } catch {
        return false;
      }
    },
    env(name) {
      if (!existsSync(file)) return undefined;
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        const m = line.match(/^Environment="(.*)"$/);
        if (!m) continue;
        const kv = unquote(m[1]);
        if (kv.startsWith(`${name}=`)) return kv.slice(name.length + 1);
      }
      return undefined;
    },
    async install(spec) {
      try {
        ctl('show-environment');
      } catch (err) {
        const why = (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'systemctl 명령이 없음' : out(err, 'stderr').trim() || (err as Error).message;
        throw new ServiceUnavailable(`systemd --user를 쓸 수 없습니다(${why}). WSL이면 /etc/wsl.conf의 [boot]에 systemd=true를 넣고 WSL을 다시 시작하세요`);
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, unit(spec));
      ctl('daemon-reload');
      ctl('enable', UNIT);
      ctl('restart', UNIT); // picks up a changed unit when already running
      const kept = keep?.add();
      return {
        changed: true,
        text: `${UNIT} 시작함`,
        details: [
          '로그 journalctl --user -u trustbutmask -f',
          // WSL: whether a session wsl.exe opens starts the user's systemd is not confirmed (docs/windows.md);
          // with linger it starts when the distro does.
          keep ? 'WSL이 켜질 때 TrustButMask도 늘 뜨게 하려면 loginctl enable-linger(권장)' : '로그아웃 뒤에도 돌리려면 loginctl enable-linger',
          ...(kept?.lines ?? []),
        ],
        warn: kept?.warn,
      };
    },
    uninstall() {
      // Taken out even without the unit: an install whose unit was removed by hand left it behind. Not
      // "changed" then: install.mjs reads that as the proxy having been stopped.
      const kept = keep?.remove() ?? { lines: [], removed: false, warn: false };
      if (!existsSync(file)) {
        // The warning first: a Run value may be left even when the script or the process was taken out.
        const text = kept.warn
          ? kept.removed
            ? 'WSL 깨워 두기를 일부만 제거함'
            : 'WSL 깨워 두기를 빼지 못했거나 확인하지 못함'
          : kept.removed
            ? 'WSL 깨워 두기만 남아 있어 제거함'
            : '등록된 것 없음';
        return { changed: false, text, details: kept.lines.length ? kept.lines : [file], warn: kept.warn };
      }
      try {
        ctl('disable', '--now', UNIT);
      } catch {
        /* not loaded */
      }
      rmSync(file, { force: true });
      try {
        ctl('daemon-reload');
      } catch {
        /* no user manager: nothing to reload */
      }
      return { changed: true, text: `${UNIT} 멈추고 제거함`, details: [file, ...kept.lines], warn: kept.warn };
    },
    hint: {
      stop: 'systemctl --user stop trustbutmask',
      start: 'systemctl --user start trustbutmask',
      restart: 'systemctl --user restart trustbutmask',
      logs: 'journalctl --user -u trustbutmask -f',
    },
  };
}

// ---- WSL: keep the distro running ------------------------------------------------------------

/**
 * The WSL distro this runs in, for keepAlive. pids/kill: tests (default: this machine's processes).
 */
export interface WslHost {
  distro: string;
  user: string;
  /** HOME, where the script is written. */
  home: string;
  /** The account's home (passwd), where `wsl.exe --cd ~` goes. */
  loginHome: string;
  /** Where the C drive is mounted (machine.ts cDrive), for Windows programs not on PATH. */
  drive: string;
  pids?: () => number[];
  kill?: (pid: number) => void;
}

/** This machine's distro, false when not WSL. An empty distro (WSL_DISTRO_NAME unset) is reported by keepAlive. */
export function wslHost(home = homedir()): WslHost | false {
  if (!isWsl()) return false;
  let me;
  try {
    me = userInfo();
  } catch {
    // No passwd entry for this uid (a container on Docker Desktop's WSL kernel): no account to wake up.
    return false;
  }
  return { distro: process.env.WSL_DISTRO_NAME ?? '', user: me.username, home, loginHome: me.homedir, drive: cDrive(readMounts()) };
}

interface KeepAlive {
  /** Puts it in and starts it when not running; the lines to show, warn when one says it could not. */
  add(): { lines: string[]; warn: boolean };
  /**
   * Takes it out and stops it; the lines to show (none when there was nothing), removed when anything
   * was, warn when a Run value may be left (it could not be looked for, or not deleted).
   */
  remove(): { lines: string[]; removed: boolean; warn: boolean };
}

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
// One per distro: installed in two, each keeps its own, and uninstalling one leaves the other's.
const runValue = (distro: string) => `TrustButMask (${distro})`;
// Under the home folder (the state folder), relative so that no argument is a Linux path: the same
// line the Cowork hook uses (scripts/cowork-files.mjs pluginHooks).
const KEEP_SCRIPT = '.local/state/trustbutmask/keep-awake.sh';
// In the environment of the sleep it runs: how a later install tells one is running and uninstall
// finds it, among this user's processes.
const KEEP_MARK = 'TRUSTBUTMASK_KEEPALIVE=1';
const SAFE_ARG = /^[\w.][\w.-]*$/;
const KEEP_OPEN = '데스크톱 앱만 켜 두면 WSL이 꺼질 수 있으니 WSL 터미널을 하나 열어 두세요';

/**
 * WSL shuts a distro down about 15 s after the last wsl.exe ends, systemd services or not; the
 * Claude desktop app on Windows reaches the proxy through localhost and starts no wsl.exe, so with no
 * WSL terminal open the proxy is gone (its requests fail, nothing leaks). A wsl.exe that never ends
 * keeps it up: put in the user's Run key (no administrator rights; Task Scheduler's logon trigger
 * needs them) so Windows starts it at each sign-in, through conhost --headless for no window, and
 * started now through cmd's start, which leaves it running when this terminal closes. Every argument
 * is plain (SAFE_ARG; the Run value is split on spaces, cmd's line too). See docs/windows.md.
 *
 * Nothing is put in or taken out when HOME is not the account's home: wsl.exe would look for the
 * script in the other one, and tests run install with a throwaway HOME, which must never reach this
 * machine's registry or processes.
 */
function keepAlive(w: WslHost, exec: Exec, launch: Exec): KeepAlive {
  // A Windows program by name (interop puts Windows' PATH on ours), else where Windows keeps it.
  const win = (name: string, args: string[], run = exec) => {
    try {
      return run(name, args);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return run(join(w.drive, 'Windows', 'System32', name), args);
    }
  };
  // Never the program's output: a Korean Windows writes it in CP949 (garbled read as UTF-8), and a
  // failed run's message holds the whole line.
  const ran = (err: unknown) => typeof (err as { status?: unknown }).status === 'number';
  const why = (err: unknown) => {
    if (ran(err)) return `종료 코드 ${(err as { status: number }).status}`;
    return (err as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? '응답 없음' : 'Windows 프로그램을 실행할 수 없음';
  };
  const value = runValue(w.distro);
  const line = ['conhost.exe', '--headless', 'wsl.exe', '-d', w.distro, '-u', w.user, '--cd', '~', '-e', 'sh', KEEP_SCRIPT];
  const ours = w.home === w.loginHome;
  const pids = w.pids ?? (() => markedPids());
  const kill =
    w.kill ??
    ((pid: number) => {
      try {
        process.kill(pid);
      } catch {
        /* gone meanwhile */
      }
    });
  const script = join(w.home, KEEP_SCRIPT);
  return {
    add() {
      const no = (line: string) => ({ lines: [line], warn: true });
      if (!ours) return no(`WSL 깨워 두기를 넣지 않음: HOME(${w.home})이 계정의 홈 폴더가 아님. ${KEEP_OPEN}`);
      if (!SAFE_ARG.test(w.distro) || !SAFE_ARG.test(w.user)) {
        return no(`WSL 깨워 두기를 넣지 않음: 배포판 이름(WSL_DISTRO_NAME)이나 사용자 이름이 비었거나 명령에 넣을 수 없는 글자가 있음. ${KEEP_OPEN}`);
      }
      try {
        mkdirSync(dirname(script), { recursive: true, mode: 0o700 });
        writeFileSync(script, `# TrustButMask: keeps this WSL distro running for the Claude desktop app on Windows (src/service.ts keepAlive).\nexec env ${KEEP_MARK} sleep infinity\n`);
        win('reg.exe', ['add', RUN_KEY, '/v', value, '/t', 'REG_SZ', '/d', line.join(' '), '/f']);
      } catch (err) {
        return no(`WSL 깨워 두기를 넣지 못함(${why(err)}). ${KEEP_OPEN}`);
      }
      const lines = [`Windows에 로그인하면 WSL을 깨워 둠(시작 앱의 ${value})`];
      if (pids().length) return { lines, warn: false };
      try {
        win('cmd.exe', ['/d', '/c', 'start', ...line], launch);
      } catch (err) {
        // Timed out after starting it, say: then it runs.
        if (!pids().length) {
          lines.push(`지금은 띄우지 못함(${why(err)}). 다음에 Windows에 로그인할 때까지 WSL 터미널을 하나 열어 두세요`);
          return { lines, warn: true };
        }
      }
      return { lines, warn: false };
    },
    remove() {
      // Neither looked for nor stopped (see above), but said: an install from the account's own
      // terminal may have put one in, and it would start a failing wsl.exe at every sign-in.
      const unsure = (why: string, retry = '') => `WSL 깨워 두기가 남았는지 확인하지 못함(${why}). ${retry}Windows 설정의 시작 앱에 ${SAFE_ARG.test(w.distro) ? value : 'TrustButMask (…)'}가 있으면 끄세요`;
      if (!ours) return { lines: [unsure(`HOME ${w.home}이 계정의 홈 폴더가 아님`)], removed: false, warn: true };
      const lines: string[] = [];
      let removed = false;
      let warn = false;
      if (!SAFE_ARG.test(w.distro)) {
        lines.push(unsure('배포판 이름 WSL_DISTRO_NAME을 모름', 'WSL 터미널에서 다시 제거하거나, '));
        warn = true;
      } else {
        let listed = false;
        try {
          win('reg.exe', ['query', RUN_KEY, '/v', value]);
          listed = true;
        } catch (err) {
          // reg ran and found none: nothing of ours. It could not run: cannot tell, so say so.
          if (!ran(err)) {
            lines.push(unsure(why(err)));
            warn = true;
          }
        }
        if (listed) {
          try {
            win('reg.exe', ['delete', RUN_KEY, '/v', value, '/f']);
            lines.push(`WSL 깨워 두기 제거함(시작 앱의 ${value})`);
            removed = true;
          } catch (err) {
            lines.push(`WSL 깨워 두기를 빼지 못함(${why(err)}). Windows 설정의 시작 앱에서 ${value}를 끄세요`);
            warn = true;
          }
        }
      }
      const running = pids();
      for (const pid of running) kill(pid);
      if (running.length) {
        lines.push('WSL을 깨워 두던 프로세스 멈춤');
        removed = true;
      }
      if (existsSync(script)) {
        rmSync(script, { force: true });
        removed = true;
        if (!lines.length) lines.push(script);
      }
      return { lines, removed, warn };
    },
  };
}

/** This user's processes whose environment carries KEEP_MARK (others' cannot be read). */
function markedPids(): number[] {
  const found: number[] = [];
  let names: string[];
  try {
    names = readdirSync('/proc');
  } catch {
    return found;
  }
  for (const n of names) {
    if (!/^\d+$/.test(n) || Number(n) === process.pid) continue;
    try {
      if (readFileSync(`/proc/${n}/environ`, 'latin1').split('\0').includes(KEEP_MARK)) found.push(Number(n));
    } catch {
      // another user's, or ended meanwhile
    }
  }
  return found;
}

// ---- none ------------------------------------------------------------------------------------

function none(platform: string): Service {
  const manual = '(npm start로 직접 띄운 경우: 그 터미널에서 Ctrl-C로 멈춤)';
  return {
    kind: 'none',
    installed: () => false,
    status: () => ({ loaded: false, running: false }),
    stop: async () => true,
    start: async () => false,
    env: () => undefined,
    async install() {
      throw new ServiceUnavailable(`${platform}에서 지원하는 서비스 관리자가 없습니다`);
    },
    uninstall: () => ({ changed: false, text: '이 플랫폼에는 등록한 것 없음', details: [] }),
    hint: { stop: manual, start: 'npm start', restart: manual, logs: '(npm start를 실행한 터미널)' },
  };
}
