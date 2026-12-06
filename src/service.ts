// Keeps the proxy running per user: launchd on macOS, systemd --user on Linux. Used by install.mjs
// (write/remove the agent) and by `npm run dashboard` and `inspector-setup` (the agent's env,
// proxyEnv). status/stop/start are unused since stats:reset and forget moved into the dashboard;
// kept for a future maintenance script.
// Elsewhere (Windows, Linux without systemd such as default WSL) there is no agent: run npm start.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type Exec = (cmd: string, args: string[]) => string;
const realExec: Exec = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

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
}

export interface ServiceOptions {
  platform?: NodeJS.Platform;
  home?: string;
  uid?: number;
  exec?: Exec;
  xdgConfigHome?: string;
  sleep?: (ms: number) => Promise<void>; // tests: no real waiting
}

export function service(o: ServiceOptions = {}): Service {
  const platform = o.platform ?? process.platform;
  const home = o.home ?? homedir();
  const exec = o.exec ?? realExec;
  if (platform === 'darwin') return launchd(home, o.uid ?? process.getuid!(), exec, o.sleep ?? realSleep);
  if (platform === 'linux') return systemd(join(o.xdgConfigHome || process.env.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user', UNIT), exec);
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

function systemd(file: string, exec: Exec): Service {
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
      return { changed: true, text: `${UNIT} 시작함`, details: ['로그 journalctl --user -u trustbutmask -f', '로그아웃 뒤에도 돌리려면 loginctl enable-linger'] };
    },
    uninstall() {
      if (!existsSync(file)) return { changed: false, text: '등록된 것 없음', details: [file] };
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
      return { changed: true, text: `${UNIT} 멈추고 제거함`, details: [file] };
    },
    hint: {
      stop: 'systemctl --user stop trustbutmask',
      start: 'systemctl --user start trustbutmask',
      restart: 'systemctl --user restart trustbutmask',
      logs: 'journalctl --user -u trustbutmask -f',
    },
  };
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
