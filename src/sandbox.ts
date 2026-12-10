// The inspector's sandbox (inspector/inspector.py reads images and PDFs from the request with
// native parsers: PDFium, Pillow, OpenCV, ONNX Runtime). A file made to exploit one of them runs
// code as the user; the sandbox leaves that code little to take and nowhere to send it:
// - no network at all (the proxy's own port included),
// - no writes to disk (macOS: only /dev/null; Linux: the private /dev tmpfs bwrap makes, gone
//   with the process),
// - reads: system folders (a list on macOS, not the Homebrew etc/var folders), the venv, the
//   Python it is built on and the inspector/ folder; nothing else of the home folders (other
//   users' included), the repository around inspector/ hidden too, no terminals,
// - no programs started but that Python,
// - an environment of its own (the proxy's variables can hold keys).
// macOS: sandbox-exec with the profile below (deny by default; system.sb's lookups of system
// services, cfprefsd's writes among them, denied too). Linux: bubblewrap (bwrap) with new
// namespaces (its own network with nothing in it), only the system folders and the three
// folders above bound, all read-only.
// Required: with no sandbox the inspector does not start (files then fail as "unavailable", and
// npm run inspector-setup says what to install). Nor when the Python's folders would take in the
// home folder or a folder holding secrets (a Python built with --prefix=~/.local): reading them
// back would undo the rest. inspector.py checks at start that the network, writes, and reads of
// the repository and of the folders with secrets actually fail, and reads nothing when one does not.
// The detection model for shadow mode (inspector/shadow.py, src/shadow.ts) runs in the same sandbox
// with its model folder readable as well (LaunchOptions.reads).
// Left: code that takes the process over can answer "no text" for every later file it is given
// (docs/security-review.md); the sandbox keeps it from taking or sending anything, not from lying.

import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { cliCommand } from './cli-hint.ts';

/** The command that starts the inspector inside the sandbox. */
export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * Why it cannot start: no Python at that path, no sandbox tool, a system with no sandbox here, or
 * a Python whose folder would take in the home folder or a folder with secrets.
 */
export type LaunchProblem =
  | { why: 'python' }
  | { why: 'sandbox'; tool: string }
  | { why: 'platform'; platform: string }
  | { why: 'wide'; folder: string };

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
  // Folders with secrets beyond the usual ones (the vault's and the config's when moved).
  protect?: string[];
  host?: SandboxHost;
  // The script in inspector/ to run (default inspector.py; shadow.py for the detection model, src/shadow.ts).
  script?: string;
  // Folders it may read besides the three (the detection model's files), read-only like them, and
  // refused like a Python's folder when one would take in the home folder or a folder with secrets.
  reads?: string[];
  // Variables of its own for the script (the model folder): TRUSTBUTMASK_SHADOW_* only, and never
  // one of the sandbox's (the start-up check, PATH, the proxies) even so.
  vars?: Record<string, string>;
}

// Where bwrap is looked for: fixed folders, not PATH (the service's PATH is short, and a PATH
// entry the user can write to would choose the sandbox).
const BWRAP = ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap'];
const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
// System folders the Linux sandbox shows (read-only): libraries, the loader's cache, the locale.
const LINUX_SYSTEM = ['/usr', '/lib', '/lib64', '/lib32', '/bin', '/sbin', '/etc'];
// Reads: a list of system folders (Homebrew's packages, not its etc/var with services' settings
// and data), then the three folders it needs; the home folders, the repository and temporary
// folders never, the list notwithstanding. Metadata (a file's size and dates) anywhere outside
// those: Python looks up every folder on its paths. Writes: none. Last rule wins.
export const MAC_PROFILE = `(version 1)
(deny default)
(import "bsd.sb")
(allow process-exec (subpath (param "PYHOME")) (subpath (param "VENV")))
(allow process-fork)
(allow signal (target self))
(allow sysctl-read)
(allow file-read-metadata)
(deny file-read* (subpath "/Users") (subpath (param "HOME")) (subpath (param "REPO")) (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read* (literal "/") (subpath "/System") (subpath "/usr") (subpath "/Library/Frameworks") (subpath "/Library/Apple") (subpath "/private/etc") (subpath "/private/var/db/timezone") (subpath "/private/var/db/dyld") (subpath "/opt/homebrew/Cellar") (subpath "/opt/homebrew/opt") (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom"))
(deny file-read* (subpath "/usr/local/etc") (subpath "/usr/local/var"))
(allow file-read* (subpath (param "PYHOME")) (subpath (param "VENV")) (subpath (param "APP")))
(deny file-write*)
(allow file-write-data (literal "/dev/null"))
(deny network*)
(deny mach-lookup)
(deny mach-register)
(deny ipc-posix-shm*)
`;

/** MAC_PROFILE with READ0, READ1… readable too (LaunchOptions.reads): after the denies, as APP is. */
export const macProfile = (reads: number) => MAC_PROFILE + Array.from({ length: reads }, (_, i) => `(allow file-read* (subpath (param "READ${i}")))\n`).join('');

const within = (p: string, folder: string) => p === folder || p.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/**
 * The command that runs inspector.py in the sandbox, worked out at each start (the venv can be set
 * up while the proxy runs), or why it cannot run.
 */
export function inspectorLaunch(opts: LaunchOptions): Launch | LaunchProblem {
  const host = opts.host ?? realHost();
  if (!host.exists(opts.python)) return { why: 'python' };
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
  // A python straight in /bin (no /usr merge): its folder, not the whole disk.
  const pyhome = dirname(dirname(real(opts.python))) === '/' ? dirname(real(opts.python)) : dirname(dirname(real(opts.python)));
  const venv = real(dirname(dirname(opts.python)));
  const home = real(host.home);
  // Each folder at its real path, and on Linux at the path python was given (bin/python, pyvenv.cfg's home).
  const pyvenvHome = host.read(join(venv, 'pyvenv.cfg'))?.match(/^home\s*=\s*(.+)$/m)?.[1]?.trim();
  // At the path given and its real path, as for the Python's folders: the script is told the path
  // given (a home folder reached through a link, /home -> /var/home, is bound both ways on Linux).
  const reads = [...new Set((opts.reads ?? []).flatMap((p) => [p, real(p)]))];
  const vars = Object.entries(opts.vars ?? {});
  const badVar = vars.find(([k]) => !/^TRUSTBUTMASK_SHADOW_[A-Z0-9_]+$/.test(k));
  if (badVar) throw new Error(`sandbox: a variable the script may not be given: ${badVar[0]}`);
  const folders = [...new Set([pyhome, venv, app, dirname(dirname(opts.python)), ...(pyvenvHome ? [dirname(pyvenvHome), dirname(real(pyvenvHome))] : []), ...reads])];
  // What must stay out of reach: the home folder itself, and the folders with secrets in it.
  const secrets = [
    ...['.ssh', '.local/state/trustbutmask', '.config/trustbutmask', '.aws', '.gnupg'].map((p) => join(home, p)),
    ...(opts.protect ?? []).map(real),
    repo,
  ];
  const wide = folders.find((f) => within(home, f) || secrets.some((s) => within(s, f)));
  if (wide) return { why: 'wide', folder: wide };
  const script = join(app, opts.script ?? 'inspector.py');
  const offline = 'http://127.0.0.1:9';
  const passed = Object.fromEntries(
    ['LANG', 'LC_ALL', 'LC_CTYPE', 'TRUSTBUTMASK_INSPECT_MAX_PAGES'].flatMap((k) => (opts.env?.[k] ? [[k, opts.env[k]!]] : [])),
  );
  const sandboxEnv: Record<string, string> = {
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
    // inspector.py's start-up check (sandbox_problem): what must fail inside. The probes are what
    // exists of the repository's package.json and the folders with secrets.
    TRUSTBUTMASK_SANDBOX: '1',
    TRUSTBUTMASK_SANDBOX_PORT: String(opts.port),
    TRUSTBUTMASK_SANDBOX_PROBE: JSON.stringify([join(repo, 'package.json'), ...secrets.filter((s) => s !== repo)].filter((p) => host.exists(p))),
  };
  const env: Record<string, string> = { ...Object.fromEntries(vars), ...sandboxEnv };
  const python = ['-I', script];
  if (host.platform === 'darwin') {
    if (!host.exists(SANDBOX_EXEC)) return { why: 'sandbox', tool: 'sandbox-exec' };
    const params = { PYHOME: pyhome, VENV: venv, APP: app, HOME: home, REPO: repo, ...Object.fromEntries(reads.map((f, i) => [`READ${i}`, f])) };
    return {
      command: SANDBOX_EXEC,
      args: ['-p', macProfile(reads.length), ...Object.entries(params).flatMap(([k, v]) => ['-D', `${k}=${v}`]), opts.python, ...python],
      env,
    };
  }
  if (host.platform === 'linux') {
    const bwrap = BWRAP.find((p) => host.exists(p));
    if (!bwrap) return { why: 'sandbox', tool: 'bwrap' };
    const system = LINUX_SYSTEM.flatMap((p) => {
      const to = host.link(p);
      // Merged /usr: /lib is a link to usr/lib, made again as a link inside.
      if (to !== undefined) return ['--symlink', to, p];
      return host.exists(p) ? ['--ro-bind', p, p] : [];
    });
    // A read folder not there yet (a model not set up): --ro-bind-try, so the script starts and says so.
    const binds = folders.filter((p) => !LINUX_SYSTEM.some((s) => within(p, s))).flatMap((p) => [reads.includes(p) ? '--ro-bind-try' : '--ro-bind', p, p]);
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
        // The root bwrap builds is a tmpfs, writable, with the folders made for the binds above
        // (/home/<user> for inspector/ in the home folder): read-only once they are made.
        '--remount-ro', '/',
        '--chdir', '/',
        opts.python,
        ...python,
      ],
      env,
    };
  }
  return { why: 'platform', platform: host.platform };
}

/** What to tell the user when it cannot start (the proxy log, npm run inspector-setup). */
export function launchProblemText(p: LaunchProblem): string {
  if (p.why === 'python') return 'OCR 검사기가 설치되지 않았습니다';
  if (p.why === 'platform') return `이 운영체제(${p.platform})에서는 OCR 검사기를 가둘 샌드박스가 없어 띄우지 않습니다`;
  if (p.why === 'wide') return `OCR 검사기의 Python이 있는 폴더(${p.folder})가 홈 폴더나 값 기억 파일·설정·키가 있는 폴더를 감싸, 샌드박스로 막을 수 없어 띄우지 않습니다. 다른 곳에 설치된 Python으로 다시 설치하세요(예: ${cliCommand('inspector-setup', '--python 3.12')}, uv가 있으면 uv가 받아 옵니다)`;
  return p.tool === 'bwrap'
    ? 'OCR 검사기를 가둘 샌드박스(bubblewrap)가 없어 띄우지 않습니다. 배포판 패키지로 설치하세요(예: sudo apt install bubblewrap, sudo dnf install bubblewrap)'
    : `OCR 검사기를 가둘 샌드박스(${p.tool})가 없어 띄우지 않습니다`;
}
