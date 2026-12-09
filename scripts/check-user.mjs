// Stops a command that writes the user's TrustButMask state (install, update, connect/disconnect,
// inspector-setup, shadow-setup) when it runs as someone other than the user whose Claude Code it is
// for: a user who retries with sudo after a permission error gets an install that protects no one.
//   - Linux sudo sets HOME to /root: systemctl --user has no bus there, which install takes as "no
//     service manager", so it goes on and writes root's settings. The user's own Claude Code is left
//     as it was, without even the session hook that would show 🔴.
//   - macOS sudo (and anywhere `sudo -E`, `su -m`) keeps the user's HOME: root-owned files are left
//     there (the LaunchAgent plist) that the user's next run cannot overwrite, and launchctl is asked
//     for gui/0, which does not exist.
//   - Linux and macOS sudo alike: update leaves root-owned objects in the clone's .git.
// Root itself is not refused: in a container root is often the only user, with HOME=/root its own.
// What is refused is a changed user: root reached through sudo, doas or pkexec from someone else, or
// a HOME owned by another user. A sudo from root to root (SUDO_UID=0) changes nothing and passes.
// So does a root shell opened with `sudo -i`, `sudo -s` or `sudo su` whose HOME is root's own:
// whoever runs Claude Code in it runs it as root, and its install is root's (SUDO_COMMAND is then the
// bare shell or su; for `sudo node scripts/install.mjs`, `sudo trustbutmask update` or `sudo -i <cmd>`
// it is a command line). `sudo su -` clears SUDO_* anyway. doas leaves no such trace (no command
// variable), so a doas root shell is refused like one doas command; so is a `sudo claude` session.
// A root whose HOME belongs to another uid is refused even in a container (a mounted home, a CI
// container job's HOME): rare, and files of root's would be left in someone else's folder.
// Commands that create nothing (dashboard, help, version; status, which at most deletes a stale
// record) do not call this. Neither does the server: a wrong refusal there would stop the proxy and
// with it every Claude Code request.
// Called before anything is written. install, update and the setups call it before reading their
// arguments, so their --help stops under sudo too; switch.ts after reading the word (status and
// --help only print).
// Plain JS like check-node.mjs.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { report } from './term.mjs';

/**
 * Why this process is not the user it would install for, or undefined when it is (or cannot tell:
 * no uid on Windows; a HOME folder not made yet skips only the owner test).
 * @param {{ uid: number | undefined, env: NodeJS.ProcessEnv, homeOwner: number | undefined }} o
 * @returns {{ via: 'sudo' | 'doas' | 'pkexec', user: string | undefined } | { via: 'home', owner: number, uid: number } | undefined}
 */
export function otherUser({ uid, env, homeOwner }) {
  if (uid === undefined) return undefined;
  if (uid === 0) {
    if (env.SUDO_UID && env.SUDO_UID !== '0' && !(rootShell(env.SUDO_COMMAND) && homeOwner === 0)) return { via: 'sudo', user: env.SUDO_USER || undefined };
    if (env.DOAS_USER && env.DOAS_USER !== 'root') return { via: 'doas', user: env.DOAS_USER };
    if (env.PKEXEC_UID && env.PKEXEC_UID !== '0') return { via: 'pkexec', user: undefined };
  }
  if (homeOwner !== undefined && homeOwner !== uid) return { via: 'home', owner: homeOwner, uid };
  return undefined;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'mksh', 'tcsh', 'csh', 'su']);
/** True when sudo ran a shell (or su) and nothing else (`sudo -i`, `sudo -s`, `sudo su`): a root session, not one command. */
const rootShell = (command) => {
  const c = String(command || '').trim();
  return c !== '' && !/\s/.test(c) && SHELLS.has(c.slice(c.lastIndexOf('/') + 1).replace(/^-/, ''));
};

function ownerOf(path) {
  try {
    return statSync(path).uid;
  } catch {
    return undefined;
  }
}

export function checkUser({ uid = process.getuid?.(), env = process.env, home = homedir() } = {}) {
  const why = otherUser({ uid, env, homeOwner: ownerOf(home) });
  if (!why) return;
  const { fail } = report(process.stderr);
  if (why.via === 'home') {
    fail(
      `홈 폴더(${home})의 주인이 지금 사용자가 아니라서 멈췄습니다.`,
      '다른 사용자로 바꾸면서 홈 폴더는 그대로 둔 상태(sudo -E, su -m 등)에서 실행하면 그 홈에 지금 사용자 소유 파일이 남고, 그 홈 주인의 Claude Code는 보호되지 않습니다.',
      '홈 폴더 주인으로 로그인해 같은 명령을 다시 실행하세요.',
      '아무것도 바꾸지 않았습니다.',
    );
  }
  const who = why.user ? `사용자(${why.user})` : '사용자';
  fail(
    `${why.via}로 실행해서 멈췄습니다. TrustButMask는 Claude Code를 쓰는 ${who}로 실행해야 합니다.`,
    `root로 실행하면 root의 홈에 설치되거나 사용자 홈에 root 소유 파일이 남아, 정작 그 사용자의 Claude Code는 보호되지 않습니다.`,
    `${why.via} 없이 같은 명령을 다시 실행하세요.`,
    '아무것도 바꾸지 않았습니다.',
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) checkUser();
