// The inspector's sandbox (inspector/inspector.py reads images and PDFs from the request with
// native parsers: PDFium, Pillow, OpenCV, ONNX Runtime). A file made to exploit one of them runs
// code as the user; the sandbox leaves that code nothing to take and nowhere to send it:
// - no network at all (the proxy's own port included),
// - no writes (only /dev/null),
// - no reads in the home folder (or other users' homes) except the venv, the Python it is built
//   on and the inspector/ folder; the repository around inspector/ is hidden too,
// - no programs started but that Python,
// - an environment of its own (the proxy's variables can hold keys).
// macOS: sandbox-exec with the profile below (deny by default; system.sb's lookups of system
// services, cfprefsd's writes among them, denied too). Linux: bubblewrap (bwrap) with new
// namespaces (its own network with nothing in it), only the system folders and the three
// folders above bound, all read-only.
// Required: with no sandbox the inspector does not start (files then fail as "unavailable", and
// npm run inspector-setup says what to install). inspector.py checks at start that the network,
// a write and a read in the home folder actually fail, and reads nothing when one does not.

import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** The command that starts the inspector inside the sandbox. */
export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** Why it cannot start: no Python at that path, no sandbox tool, or a system with no sandbox here. */
export type LaunchProblem = { missing: 'python' } | { missing: 'sandbox'; tool: string } | { missing: 'platform'; platform: string };

/** What it reads from the system: replaced in tests. */
export interface SandboxHost {
  platform: NodeJS.Platform;
  home: string;
  exists(path: string): boolean;
  realpath(path: string): string;
  /** The target of a symbolic link, or undefined for anything else (or nothing). */
  link(path: string): string | undefined;
  /** A file's text, or undefined when it cannot be read. */
  read(path: string): string | undefined;
}

export const realHost = (): SandboxHost => ({
  platform: process.platform,
  home: homedir(),
  exists: existsSync,
  realpath: (p) => realpathSync(p),
  link: (p) => {
    try {
      return lstatSync(p).isSymbolicLink() ? readlinkSync(p) : undefined;
    } catch {
      return undefined;
    }
  },
  read: (p) => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return undefined;
    }
  },
});

export interface LaunchOptions {
  python: string; // the venv's python (or TRUSTBUTMASK_INSPECTOR_PYTHON)
  repo: string; // the repository: inspector/ in it is readable, the rest hidden
  port: number; // the proxy's port: the inspector checks it cannot connect to it
  env?: NodeJS.ProcessEnv; // the proxy's: only the locale and the page limit are passed on
  host?: SandboxHost;
}

// Where bwrap is looked for: fixed folders, not PATH (the service's PATH is short, and a PATH
// entry the user can write to would choose the sandbox).
const BWRAP = ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap'];
const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
// System folders the Linux sandbox shows (read-only): libraries, the loader's cache, the locale.
const LINUX_SYSTEM = ['/usr', '/lib', '/lib64', '/lib32', '/bin', '/sbin', '/etc'];
// Reads: everything but the home folders, removable volumes and temporary folders, then the three
// folders it needs back. Writes: none. Last rule wins.
export const MAC_PROFILE = `(version 1)
(deny default)
(import "bsd.sb")
(allow process-exec (subpath (param "PYHOME")) (subpath (param "VENV")))
(allow process-fork)
(allow signal (target self))
(allow sysctl-read)
(allow file-read-metadata)
(allow file-read*)
(deny file-read* (subpath "/Users") (subpath (param "HOME")) (subpath (param "REPO")) (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read* (subpath (param "PYHOME")) (subpath (param "VENV")) (subpath (param "APP")))
(deny file-write*)
(allow file-write-data (literal "/dev/null"))
(deny network*)
(deny mach-lookup)
(deny mach-register)
(deny ipc-posix-shm*)
`;

/**
 * The command that runs inspector.py in the sandbox, worked out at each start (the venv can be set
 * up while the proxy runs), or why it cannot run.
 */
export function inspectorLaunch(opts: LaunchOptions): Launch | LaunchProblem {
  const host = opts.host ?? realHost();
  if (!host.exists(opts.python)) return { missing: 'python' };
  const real = (p: string) => {
    try {
      return host.realpath(p);
    } catch {
      return p;
    }
  };
  const app = real(join(opts.repo, 'inspector'));
  const repo = real(opts.repo);
  // The interpreter's own folder (a venv's python links to it), and the venv around bin/python.
  const pyhome = dirname(dirname(real(opts.python)));
  const venv = real(dirname(dirname(opts.python)));
  const home = real(host.home);
  const script = join(app, 'inspector.py');
  const offline = 'http://127.0.0.1:9';
  const passed = Object.fromEntries(
    ['LANG', 'LC_ALL', 'LC_CTYPE', 'TRUSTBUTMASK_INSPECT_MAX_PAGES'].flatMap((k) => (opts.env?.[k] ? [[k, opts.env[k]!]] : [])),
  );
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    HOME: home,
    ...passed,
    // A second guard on the network, should a library try: every HTTP client to a closed port.
    HTTP_PROXY: offline,
    HTTPS_PROXY: offline,
    ALL_PROXY: offline,
    http_proxy: offline,
    https_proxy: offline,
    all_proxy: offline,
    // inspector.py's start-up check (sandbox_problem): what must fail inside.
    TRUSTBUTMASK_SANDBOX: '1',
    TRUSTBUTMASK_SANDBOX_PORT: String(opts.port),
    TRUSTBUTMASK_SANDBOX_PROBE: join(repo, 'package.json'),
  };
  const python = ['-I', script];
  if (host.platform === 'darwin') {
    if (!host.exists(SANDBOX_EXEC)) return { missing: 'sandbox', tool: 'sandbox-exec' };
    const params = { PYHOME: pyhome, VENV: venv, APP: app, HOME: home, REPO: repo };
    return {
      command: SANDBOX_EXEC,
      args: ['-p', MAC_PROFILE, ...Object.entries(params).flatMap(([k, v]) => ['-D', `${k}=${v}`]), opts.python, ...python],
      env,
    };
  }
  if (host.platform === 'linux') {
    const bwrap = BWRAP.find((p) => host.exists(p));
    if (!bwrap) return { missing: 'sandbox', tool: 'bwrap' };
    const system = LINUX_SYSTEM.flatMap((p) => {
      const to = host.link(p);
      // Merged /usr: /lib is a link to usr/lib, made again as a link inside.
      if (to !== undefined) return ['--symlink', to, p];
      return host.exists(p) ? ['--ro-bind', p, p] : [];
    });
    // Each folder at its real path, and at the path python was given (bin/python, pyvenv.cfg's home).
    const pyvenvHome = host.read(join(venv, 'pyvenv.cfg'))?.match(/^home\s*=\s*(.+)$/m)?.[1]?.trim();
    const folders = [pyhome, venv, app, dirname(dirname(opts.python)), ...(pyvenvHome ? [dirname(pyvenvHome), dirname(real(pyvenvHome))] : [])];
    const binds = [...new Set(folders)].filter((p) => !LINUX_SYSTEM.some((s) => p === s || p.startsWith(s + '/'))).flatMap((p) => ['--ro-bind', p, p]);
    return {
      command: bwrap,
      args: [
        '--unshare-all', // its own network (nothing in it), process list, IPC, host name
        '--die-with-parent',
        '--new-session', // no typing into the proxy's terminal (TIOCSTI)
        '--clearenv',
        ...Object.entries(env).flatMap(([k, v]) => ['--setenv', k, v]),
        ...system,
        '--proc', '/proc',
        '--dev', '/dev',
        ...binds,
        '--chdir', '/',
        opts.python,
        ...python,
      ],
      env,
    };
  }
  return { missing: 'platform', platform: host.platform };
}

/** What to tell the user when it cannot start (the proxy log, npm run inspector-setup). */
export function launchProblemText(p: LaunchProblem): string {
  if (p.missing === 'python') return '검사 프로그램이 설치되지 않았습니다';
  if (p.missing === 'platform') return `이 운영체제(${p.platform})에서는 검사 프로그램을 가둘 샌드박스가 없어 띄우지 않습니다`;
  return p.tool === 'bwrap'
    ? '검사 프로그램을 가둘 샌드박스(bubblewrap)가 없어 띄우지 않습니다. 배포판 패키지로 설치하세요(예: sudo apt install bubblewrap, sudo dnf install bubblewrap)'
    : `검사 프로그램을 가둘 샌드박스(${p.tool})가 없어 띄우지 않습니다`;
}
