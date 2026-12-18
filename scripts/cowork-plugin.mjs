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
import { t } from '../hooks/i18n.mjs';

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
  { indent: 0, gap: 1, rows: [[t('usage.label'), `${keep(USAGE_CMD)} [--out ${t('usage.argFile')}]`]] },
  t('cowork.help'),
  { title: t('usage.options'), rows: [[`--out ${t('usage.argFile')}`, t('cowork.outHelp', wsl, NAME, wsl ? '' : keep(tilde(join(home, 'Downloads', NAME))))]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail } = report(process.stderr);
let out;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--out') fail(t('usage.unknownArg', argv[i]), t('cowork.onlyOut'));
  const v = argv[++i];
  if (!v || v.startsWith('-')) fail(t('cowork.outMissing'));
  // A Windows path (C:\…) would be one odd file name in the current folder.
  if (/^[A-Za-z]:[\\/]/.test(v)) fail(t('cowork.outWindows'), t('cowork.outWindowsExample'));
  out = resolve(v);
}
if (process.platform !== 'darwin' && !wsl) fail(t('cowork.platform'), t('cowork.platformWhy'));
const distro = process.env.WSL_DISTRO_NAME;
if (wsl && !distro) fail(t('cowork.noDistro'), t('cowork.noDistroFix'));
const drive = wsl ? cDrive(readMounts()) : '';
if (!out) {
  const base = wsl ? windowsHome() : home;
  if (!base) fail(t('cowork.noWinHome'), t('cowork.noWinHomeFix', join(drive, 'Users', t('cowork.userArg'), 'Downloads', NAME)));
  out = join(base, 'Downloads', NAME);
}
if (!out.endsWith('.zip')) fail(t('cowork.notZip'));
if (!existsSync(dirname(out))) fail(t('cowork.noFolder', tilde(dirname(out))), t('cowork.noFolderFix'));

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
  description: 'TrustButMask: stops tool runs whose input holds a placeholder that was not restored (the same hook as in Claude Code).',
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
if (wsl && userInfo().homedir !== home) fail(t('cowork.homeDiffers', home, userInfo().homedir), t('cowork.homeDiffersFix'));
const wslGuard = join(home, GUARD_IN_HOME);
let hooks;
try {
  hooks = pluginHooks(wsl ? { distro, user: userInfo().username, guard: GUARD_IN_HOME } : undefined);
} catch (err) {
  fail(err.message, t('cowork.badNames'));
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
if (failed) fail(t('cowork.writeFailed', failed.code ?? failed.name));

console.log(
  term(process.stdout).layout([
    `✓ ${t('cowork.made', keep(windowsPath(out)))}`,
    t('cowork.upload', wsl ? distro : undefined),
  ]),
);
