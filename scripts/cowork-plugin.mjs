// `trustbutmask cowork-plugin [--out <file>]`: writes the plugin zip that guards Claude desktop's
// Cowork agent. That agent runs Claude Code with its own settings folder, so the label-guard hook
// install.mjs puts in ~/.claude/settings.json never loads there; a plugin the user uploads in the
// app does run its hooks on this machine (seen 2026-12-07). The plugin holds hooks/hooks.json
// with the same command install.mjs writes (hook-command.mjs: this node, this repo's
// hooks/label-guard.mjs), so `trustbutmask update` changes the hook without a new upload; moving
// the repo folder or removing that node needs the zip again.
// macOS, and WSL for the app on Windows (docs/windows.md): there the hook runs wsl.exe, the guard
// script is in this distribution's state folder, and the zip goes to the Windows Downloads folder.
// Exit 0 when the zip is written, 1 otherwise.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNode } from './check-node.mjs';
import { checkUser } from './check-user.mjs';
import { guardScript, pluginHooks, profileFromCmd } from './cowork-files.mjs';
import { nodePath } from './hook-command.mjs';
import { hint } from './launcher.mjs';
import { keep, report, term, tilde } from './term.mjs';
import { storedZip } from './zip.mjs';

checkNode();
// Under sudo the hook would name root's node and the zip would land as a root-owned file.
checkUser();
const { printUsage } = await import('./help.ts');
const { isWsl } = await import('../src/keystore.ts');
const { cDrive, readMounts, windowsUsers } = await import('../src/machine.ts');

const argv = process.argv.slice(2);
const home = homedir();
const wsl = process.platform === 'linux' && isWsl();
const NAME = 'trustbutmask-cowork.zip';
const USAGE_CMD = hint('cowork-plugin', 'node scripts/cowork-plugin.mjs');
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [['사용법:', `${keep(USAGE_CMD)} [--out <파일>]`]] },
  `Claude 데스크톱 앱의 Cowork에 올릴 플러그인 파일(zip)을 만듭니다. 이 플러그인은 Claude Code에 설치한 것과 같은 훅으로, 복원하지 않은 자리표시자가 든 도구 실행을 막습니다. 저장소 폴더를 옮기거나 Node를 바꾸면 다시 만들어 올려야 합니다. WSL에서 실행하면 Windows의 앱에 올릴 파일을 만듭니다.`,
  { title: '옵션', rows: [['--out <파일>', `만들 파일 경로(기본 ${wsl ? `Windows 다운로드 폴더의 ${NAME}` : keep(tilde(join(home, 'Downloads', NAME)))})`]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail } = report(process.stderr);
let out;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--out') fail(`모르는 ${argv[i].startsWith('-') ? '옵션' : '인자'}입니다: ${argv[i]}`, '쓸 수 있는 옵션은 --out(만들 파일 경로)뿐입니다.');
  const v = argv[++i];
  if (!v || v.startsWith('-')) fail('--out 다음에 만들 파일 경로를 적으세요.');
  // A Windows path (C:\…) would be one odd file name in the current folder.
  if (/^[A-Za-z]:[\\/]/.test(v)) fail('--out에는 WSL 경로를 적으세요.', `예: C:\\Users\\<사용자>\\Downloads는 /mnt/c/Users/<사용자>/Downloads입니다.`);
  out = resolve(v);
}
if (process.platform !== 'darwin' && !wsl) fail('Cowork 플러그인은 macOS나 WSL에서만 만들 수 있습니다.', 'Windows의 Claude 데스크톱 앱은 WSL에 설치한 TrustButMask에 붙입니다. 순서는 설명서의 Cowork 절에 있습니다.');
const distro = process.env.WSL_DISTRO_NAME;
if (wsl && !distro) fail('WSL 배포판 이름(WSL_DISTRO_NAME)을 알 수 없습니다.', 'WSL 터미널에서 직접 실행하세요.');
const drive = wsl ? cDrive(readMounts()) : '';
if (!out) {
  const base = wsl ? windowsHome() : home;
  if (!base) fail('Windows 사용자 폴더를 찾지 못했습니다.', `--out으로 만들 파일 경로를 정하세요(예: --out ${join(drive, 'Users', '<사용자>', 'Downloads', NAME)}).`);
  out = join(base, 'Downloads', NAME);
}
if (!out.endsWith('.zip')) fail('--out 파일 이름은 .zip으로 끝나야 합니다.');
if (!existsSync(dirname(out))) fail(`폴더가 없습니다: ${tilde(dirname(out))}`, '--out으로 있는 폴더 안의 경로를 정하세요.');

/**
 * This Windows user's folder as seen from WSL: %USERPROFILE% from cmd.exe (interop, there when the
 * user runs this from a WSL terminal), else the only user folder there is. Only one on the C drive.
 */
function windowsHome() {
  for (const cmd of ['cmd.exe', join(drive, 'Windows', 'System32', 'cmd.exe')]) {
    try {
      // cwd on the Windows drive: cmd.exe warns and falls back when started in a WSL folder.
      const p = profileFromCmd(execFileSync(cmd, ['/d', '/u', '/c', 'echo %USERPROFILE%'], { cwd: drive, timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] }), drive);
      if (p && existsSync(p)) return p;
    } catch {
      // the next way
    }
  }
  const users = windowsUsers();
  return users.length === 1 ? join(drive, 'Users', users[0]) : undefined;
}

/** A path on the C drive as Windows writes it, for the message (C:\Users\…); others as they are. */
const windowsPath = (p) => (wsl && p.startsWith(drive + sep) ? `C:\\${p.slice(drive.length + 1).split(sep).join('\\')}` : tilde(p));

const repo = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const plugin = {
  name: 'trustbutmask',
  version,
  description: 'TrustButMask: blocks a tool whose input still holds a masked placeholder (the same hook as in Claude Code).',
};
// With the repo folder moved or the node gone, node would exit 1 and the agent would run the tool
// unguarded, with nothing said: the guard blocks (exit 2) and says why instead. Each tool then
// stops until the zip is made again, the safe side for the only guard Cowork has.
const script = guardScript(join(repo, 'hooks', 'label-guard.mjs'), nodePath());
// WSL: in the state folder, which install's guard rules keep Claude from editing.
// The hook names it relative to the home folder (cowork-files.mjs pluginHooks: no argument starting with /).
const GUARD_IN_HOME = '.local/state/trustbutmask/cowork-guard.sh';
// wsl.exe --cd ~ goes to the -u user's home from passwd. Install's guard rules protect the state
// folder under $HOME: with the two apart, the guard would be in a folder Claude may edit.
if (wsl && userInfo().homedir !== home) fail(`HOME(${home})이 이 사용자의 홈 폴더(${userInfo().homedir})와 다릅니다.`, 'HOME을 바꾸지 않은 WSL 터미널에서 실행하세요.');
const wslGuard = join(home, GUARD_IN_HOME);
let hooks;
try {
  hooks = pluginHooks(wsl ? { distro, user: userInfo().username, guard: GUARD_IN_HOME } : undefined);
} catch (err) {
  fail(err.message, 'WSL 배포판 이름과 사용자 이름에 영문자·숫자·. _ - 밖의 글자가 있으면 훅 명령에 넣을 수 없습니다.');
}
const files = [
  { name: '.claude-plugin/', data: '' },
  { name: '.claude-plugin/plugin.json', data: JSON.stringify(plugin, null, 2) + '\n' },
  { name: 'hooks/', data: '' },
  { name: 'hooks/hooks.json', data: JSON.stringify(hooks, null, 2) + '\n' },
  ...(wsl ? [] : [{ name: 'hooks/guard.sh', data: script, mode: 0o755 }]),
];

const tmpZip = `${out}.${process.pid}.tmp.zip`;
const tmpGuard = `${wslGuard}.${process.pid}.tmp`;
let failed;
try {
  if (wsl) {
    mkdirSync(dirname(wslGuard), { recursive: true, mode: 0o700 });
    writeFileSync(tmpGuard, script, { mode: 0o755 });
    renameSync(tmpGuard, wslGuard);
  }
  writeFileSync(tmpZip, storedZip(files));
  renameSync(tmpZip, out);
} catch (err) {
  failed = err;
} finally {
  rmSync(tmpZip, { force: true });
  rmSync(tmpGuard, { force: true });
}
// After the cleanup: fail() exits, and a finally would not run.
if (failed) fail(`플러그인 파일을 만들지 못했습니다: ${failed.code ?? failed.name}`);

console.log(
  term(process.stdout).layout([
    `✓ Cowork 플러그인 파일을 만들었습니다: ${keep(windowsPath(out))}`,
    `이 파일을 Claude 데스크톱 앱의 플러그인 화면에서 올리세요. 설치를 마친 Cowork 세션부터 훅이 동작합니다.${wsl ? ` 훅은 WSL 배포판 ${distro}의 TrustButMask를 부르니, 이 배포판을 지우거나 이름을 바꾸면 다시 만들어 올리세요.` : ''} 순서는 설명서의 Cowork 절에 있습니다.`,
  ]),
);
