// What `trustbutmask cowork-plugin` (scripts/cowork-plugin.mjs) writes: the guard script and the
// plugin's hooks.json, for macOS and for WSL. Apart from that script so tests can build both on
// any system. Plain JS like the other scripts the CLI runs.
import { hookRun, shellQuote } from './hook-command.mjs';
import { t } from '../hooks/i18n.mjs';

// Said when the repo's hook or its node is gone (the TrustButMask folder moved, Node removed).
const GONE =
  'Blocked by TrustButMask: the Cowork plugin cannot find its hook (the TrustButMask folder or its Node moved), so the tool was not run. ' +
  'Ask the user to run `trustbutmask cowork-plugin` and upload the new plugin in the Claude app; this is not something to work around.';

/**
 * The guard: runs label-guard.mjs with the service's node when both are there, else says why and
 * exits 2. The app shows the hook's command above its message when it blocks, so the command
 * stays one short line and the paths of this repo live here.
 */
export const guardScript = (guard, node) =>
  `#!/bin/sh\n# Made by trustbutmask cowork-plugin.\nif [ -f ${shellQuote(guard)} ] && [ -x ${shellQuote(node)} ]; then\n  ${hookRun('label-guard.mjs', 'exec')}\nfi\nprintf '%s\\n' ${shellQuote(GONE)} >&2\nexit 2\n`;

/**
 * hooks.json. matcher "*": every tool, MCP ones included (the app's messages and artifacts are MCP
 * tools).
 * - macOS (wsl undefined): the guard is hooks/guard.sh inside the plugin, run by sh. `|| exit 2`:
 *   any other failure, guard.sh itself missing included, blocks too.
 * - WSL ({ distro, user, guard }): the app runs on Windows and runs plugin hooks there, not in its VM, so
 *   the hook starts wsl.exe, which runs the guard in this distribution; the hook's input and exit
 *   code pass through it. The guard cannot be in the plugin (a Windows folder): `guard` is its
 *   path in WSL relative to the home folder, where --cd '~' starts.
 *   Shell form, one line that Git Bash and PowerShell (the shell without Git Bash) read alike.
 *   Not exec form (command + args): a Claude Code that ignored args would run a bare wsl.exe,
 *   a shell in the default distribution reading the hook's input, the model's tool input, as
 *   commands. No argument starts with "/": Git Bash (MSYS) rewrites such an argument to a native
 *   program into a Windows path (/bin/sh → C:/Program Files/Git/usr/bin/sh), quotes or not; so
 *   sh by name and the guard relative to home. Each argument only letters, digits and . _ - /,
 *   single-quoted: nothing either shell reads specially (PowerShell takes curly quotes as quotes).
 *   onFailure "block": wsl.exe missing, the distribution gone or a timeout block the tool instead
 *   of letting it run (Claude Code 2.1.295 and later). PowerShell turns the guard's exit 2 into 1,
 *   so without Git Bash the block rests on onFailure (or on Claude Code blocking any exit but 0
 *   from a PowerShell hook).
 */
export function pluginHooks(wsl) {
  if (!wsl) return hooksWith({ type: 'command', command: 'sh "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh" || exit 2' });
  const q = (s) => {
    if (!/^[\w.][\w./-]*$/.test(s)) throw new Error(t('cowork.badHookArg', JSON.stringify(s)));
    return `'${s}'`;
  };
  // -u: this user, whose home holds the guard, not the distribution's default user.
  return hooksWith({ type: 'command', command: `wsl.exe -d ${q(wsl.distro)} -u ${q(wsl.user)} --cd '~' -e sh ${q(wsl.guard)}`, onFailure: 'block' });
}
const hooksWith = (hook) => ({ hooks: { PreToolUse: [{ matcher: '*', hooks: [hook] }] } });

/**
 * This Windows user's folder from `cmd.exe /d /u /c echo %USERPROFILE%` (/u: UTF-16 into a pipe;
 * without it cmd writes the console codepage, CP949 on Korean Windows, and C:\Users\김철수 would
 * come out garbled), as seen from WSL with the C drive at `drive`. Undefined when it is not on C:
 * or did not expand.
 */
export function profileFromCmd(out, drive) {
  // echo's line end may come as the single bytes 0D 0A, one U+0A0D when read as UTF-16.
  const text = Buffer.from(out).toString('utf16le').replace(/^\ufeff/, '').replace(/[\r\n\u0a0d\0]+$/, '');
  const m = /^[Cc]:\\([^\r\n%]+)$/.exec(text);
  return m ? [drive, ...m[1].split('\\').filter(Boolean)].join('/') : undefined;
}
