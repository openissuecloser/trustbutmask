// The `trustbutmask` command: a small sh file in ~/.local/bin that install.mjs writes, so the
// dashboard, the connection switch and updates run from any folder (scripts/cli.mjs).
//
// The node and the repo are written into it as absolute paths, the same node the service runs
// (install.mjs nodePath): `#!/usr/bin/env node` would take whichever node PATH holds at the time,
// with nvm an older one that cannot run the .ts sources. A rerun of install rewrites it.
// ~/.local/bin: where the Claude Code installer puts `claude`, so usually on PATH already. Shell rc
// files are never edited; when it is not on PATH install says what to add.
// A file there that this module did not write (no MARK line) is left alone, a symlink included.
// Plain JS: the hooks (notice.mjs, label-guard) and the scripts read whether it is there for their hints
// (hint), the proxy whether it runs its repo (launcherRuns, src/cli-hint.ts).

import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { runRecords, shellArg, tilde } from './term.mjs';

export const NAME = 'trustbutmask';
/** The second line of every file this module writes: how ours is told from someone else's. */
export const MARK = '# trustbutmask launcher: written by TrustButMask install.mjs (run it again to update this file)';

export const launcherDir = (home = homedir()) => join(home, '.local', 'bin');
export const launcherPath = (home = homedir()) => join(launcherDir(home), NAME);

const sq = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

/**
 * What to say when the install folder or the node written into the launcher and the hooks is gone
 * (the folder moved or deleted, an nvm version removed), where node would say only "Cannot find
 * module". Certain: the hooks installed from them do not run, the placeholder check included. The
 * service only if it was installed from them too (not with --no-service, nor when another profile's
 * rerun moved it). A title and lines of detail; the launcher prefixes "✗ TrustButMask: ", the session
 * hook's guard "🔴 TrustButMask: " (scripts/install.mjs). `home` for the record folder: the options
 * to install again with. The session hook knows its profile: `env` (the install's env assignments,
 * CLAUDE_CONFIG_DIR among them) goes before each command, `flags` (its --no-service, --dev) after
 * the reinstall, and `noService` (installed without the service, maybe one other profiles share)
 * keeps its uninstall off the service. The launcher knows
 * no profile: the plain commands, with the records named.
 * A running service does not stop when its folder goes: it fails at its next start (a reboot, a
 * login, a restart), so that is said as either.
 * @param {string} node
 * @param {string} repo
 * @param {string} [home]
 * @param {{ env?: string, noService?: boolean, flags?: string[] }} [opts]
 */
export function goneLines(node, repo, home = homedir(), { env = '', noService = false, flags = [] } = {}) {
  const install = (sub = '') => [env, `node scripts/install.mjs${sub}`].filter(Boolean).join(' ');
  const effect = (what) => `${what}를 쓰는 훅(자리표시자 잔존 검사 포함)이 돌지 않고, 상시 실행도 ${what}를 썼다면 TrustButMask가 꺼졌거나 다음에 시작할 때 시작하지 못해 요청이 실패합니다.`;
  const again = `설치할 때 붙인 옵션·환경변수는 ${runRecords(home)}에 있습니다.`;
  return {
    repo: [
      `설치한 폴더(${tilde(repo, home)})가 없습니다. ${effect('그 폴더')}`,
      `폴더를 옮겼다면 새 폴더에서 설치 스크립트를 다시 실행하세요(${install(flags.map((f) => ` ${f}`).join(''))}). ${again}`,
      `지웠다면 다시 클론해 클론한 폴더에서 설치 스크립트를 다시 실행하거나, 더 쓰지 않으려면 그 폴더에서 제거하세요(${install(` uninstall${noService ? ' --no-service' : ''}`)}).`,
    ],
    node: [
      `설치할 때 정한 Node(${tilde(node, home)})가 없습니다. ${effect('그 Node')}`,
      `Node를 설치한 뒤 설치 스크립트를 다시 실행하세요(cd ${shellArg(repo)} && ${install(flags.map((f) => ` ${f}`).join(''))}). ${again}`,
    ],
  };
}

/**
 * The file's text: runs scripts/cli.mjs of `repo` with `node`, arguments passed on as they are. When
 * either is gone it says so (goneLines) instead of node's own error, or sh's "not found".
 */
export function launcherScript(node, repo, home = homedir()) {
  const cli = join(repo, 'scripts', 'cli.mjs');
  const gone = goneLines(node, repo, home);
  const say = ([title, ...rest]) => `printf '%s\\n' ${[`✗ TrustButMask: ${title}`, ...rest.map((l) => `  ${l}`)].map(sq).join(' ')} >&2; exit 1`;
  return [
    '#!/bin/sh',
    MARK,
    `[ -f ${sq(cli)} ] || { ${say(gone.repo)}; }`,
    `[ -x ${sq(node)} ] || { ${say(gone.node)}; }`,
    `exec ${sq(node)} ${sq(cli)} "$@"`,
    '',
  ].join('\n');
}

/** 'ours' | 'foreign' (a file or link someone else put there) | 'none'. */
export function launcherState(home = homedir()) {
  const p = launcherPath(home);
  try {
    if (!lstatSync(p).isFile()) return 'foreign';
  } catch {
    return 'none';
  }
  try {
    return readFileSync(p, 'utf8').split('\n')[1] === MARK ? 'ours' : 'foreign';
  } catch {
    return 'foreign';
  }
}

/**
 * Whether the launcher is ours and runs `repo`'s cli.mjs: the proxy's own messages name
 * `trustbutmask …` only then (src/cli-hint.ts). The command runs the repo last installed, which with
 * two clones may be another one than the running proxy's. Any failure reading it is false.
 * @param {string} repo
 * @param {string} [home]
 */
export function launcherRuns(repo, home = homedir()) {
  try {
    if (launcherState(home) !== 'ours') return false;
    const cli = ` ${sq(join(repo, 'scripts', 'cli.mjs'))} `; // as launcherScript writes it
    return readFileSync(launcherPath(home), 'utf8').split('\n').some((l) => l.startsWith('exec ') && l.includes(cli));
  } catch {
    return false;
  }
}

/**
 * Writes the launcher (a temporary file renamed over it, 0755). Returns 'written', 'same' (already
 * this text), or 'foreign' (someone else's file there: untouched).
 */
export function writeLauncher({ home = homedir(), node, repo }) {
  const p = launcherPath(home);
  const state = launcherState(home);
  if (state === 'foreign') return 'foreign';
  const text = launcherScript(node, repo, home);
  if (state === 'ours' && readFileSync(p, 'utf8') === text) return 'same';
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, { mode: 0o755 });
    chmodSync(tmp, 0o755); // the umask may have taken bits off
    renameSync(tmp, p);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  return 'written';
}

/** Removes the launcher when it is ours. True when one was removed. */
export function removeLauncher(home = homedir()) {
  if (launcherState(home) !== 'ours') return false;
  rmSync(launcherPath(home));
  return true;
}

/** Whether `dir` is on this PATH (as given or resolved). */
export function onPath(dir, path = process.env.PATH ?? '') {
  const want = resolve(dir);
  return path.split(delimiter).some((d) => d && resolve(d) === want);
}

/**
 * A command to show the user: `trustbutmask <sub>` once the launcher is installed (its full path
 * when its folder is not on this PATH), `fallback` (the npm form, run in the repo folder) before.
 * Any failure reading it gives the fallback.
 */
export function hint(sub, fallback, home = homedir(), path = process.env.PATH) {
  try {
    if (launcherState(home) !== 'ours') return fallback;
    const p = launcherPath(home);
    const cmd = onPath(launcherDir(home), path) ? NAME : /^[\w@%+=:,./-]+$/.test(p) ? p : sq(p);
    return `${cmd} ${sub}`;
  } catch {
    return fallback;
  }
}
