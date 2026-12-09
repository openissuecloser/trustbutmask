// `trustbutmask cowork-plugin [--out <file>]`: writes the plugin zip that guards Claude desktop's
// Cowork agent. That agent runs Claude Code with its own settings folder, so the label-guard hook
// install.mjs puts in ~/.claude/settings.json never loads there; a plugin the user uploads in the
// app does run its hooks on this machine (seen 2026-12-07). The plugin holds only hooks/hooks.json
// with the same command install.mjs writes (hook-command.mjs: this node, this repo's
// hooks/label-guard.mjs), so `trustbutmask update` changes the hook without a new upload; moving
// the repo folder or removing that node needs the zip again.
// macOS only: the desktop app's other system is Windows, which TrustButMask does not support natively.
// Exit 0 when the zip is written, 1 otherwise.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNode } from './check-node.mjs';
import { checkUser } from './check-user.mjs';
import { hookRun, nodePath, shellQuote } from './hook-command.mjs';
import { hint } from './launcher.mjs';
import { keep, report, term, tilde } from './term.mjs';

checkNode();
// Under sudo the hook would name root's node and the zip would land as a root-owned file.
checkUser();
const { printUsage } = await import('./help.ts');

const argv = process.argv.slice(2);
const USAGE_CMD = hint('cowork-plugin', 'node scripts/cowork-plugin.mjs');
const DEFAULT_OUT = join(homedir(), 'Downloads', 'trustbutmask-cowork.zip');
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [['사용법:', `${keep(USAGE_CMD)} [--out <파일>]`]] },
  `Claude 데스크톱 앱의 Cowork에 올릴 플러그인 파일(zip)을 만듭니다. 이 플러그인은 Claude Code에 설치한 것과 같은 훅으로, 복원하지 않은 자리표시자가 든 도구 실행을 막습니다. 저장소 폴더를 옮기거나 Node를 바꾸면 다시 만들어 올려야 합니다.`,
  { title: '옵션', rows: [['--out <파일>', `만들 파일 경로(기본 ${keep(tilde(DEFAULT_OUT))})`]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail } = report(process.stderr);
let out = DEFAULT_OUT;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--out') fail(`모르는 ${argv[i].startsWith('-') ? '옵션' : '인자'}입니다: ${argv[i]}`, '쓸 수 있는 옵션은 --out(만들 파일 경로)뿐입니다.');
  const v = argv[++i];
  if (!v || v.startsWith('-')) fail('--out 다음에 만들 파일 경로를 적으세요.');
  out = resolve(v);
}
if (process.platform !== 'darwin') fail('Cowork 플러그인은 macOS에서만 만들 수 있습니다.', 'Claude 데스크톱 앱의 다른 지원 OS인 Windows는 TrustButMask가 직접 지원하지 않습니다.');
if (!out.endsWith('.zip')) fail('--out 파일 이름은 .zip으로 끝나야 합니다.');
if (!existsSync(dirname(out))) fail(`폴더가 없습니다: ${tilde(dirname(out))}`, '--out으로 있는 폴더 안의 경로를 정하세요.');

const repo = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const plugin = {
  name: 'trustbutmask',
  version,
  description: 'TrustButMask: blocks a tool whose input still holds a masked placeholder (the same hook as in Claude Code).',
};
// matcher "*": every tool, MCP ones included (the app's messages and artifacts are MCP tools).
// With the repo folder moved or the node gone, node would exit 1 and the agent would run the tool
// unguarded, with nothing said: here that blocks (exit 2) and says why. Each tool then stops until
// the zip is made again, the safe side for the only guard Cowork has.
// The check lives in hooks/guard.sh: the app shows the hook's command above its message when it
// blocks (with the variable expanded to the app's copy of the plugin), so the command stays one
// short line instead of the whole check with this repo's paths. `|| exit 2`: any other
// failure, guard.sh itself missing included, blocks too.
const guard = join(repo, 'hooks', 'label-guard.mjs');
const node = nodePath();
const gone = 'Blocked by TrustButMask: the Cowork plugin cannot find its hook (the TrustButMask folder or its Node moved), so the tool was not run. Ask the user to run `trustbutmask cowork-plugin` and upload the new plugin in the Claude app; this is not something to work around.';
const script = `#!/bin/sh\n# Made by trustbutmask cowork-plugin.\nif [ -f ${shellQuote(guard)} ] && [ -x ${shellQuote(node)} ]; then\n  ${hookRun('label-guard.mjs', 'exec')}\nfi\nprintf '%s\\n' ${shellQuote(gone)} >&2\nexit 2\n`;
const command = 'sh "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh" || exit 2';
const hooks = { hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command }] }] } };

const tmpZip = `${out}.${process.pid}.tmp.zip`;
let dir;
let failed;
try {
  dir = mkdtempSync(join(tmpdir(), 'tbm-cowork-'));
  mkdirSync(join(dir, '.claude-plugin'));
  mkdirSync(join(dir, 'hooks'));
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify(plugin, null, 2) + '\n');
  writeFileSync(join(dir, 'hooks', 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n');
  writeFileSync(join(dir, 'hooks', 'guard.sh'), script, { mode: 0o755 });
  // zip adds to an archive that is already there: write a new one next to it, then put it in place.
  execFileSync('/usr/bin/zip', ['-q', '-r', '-X', tmpZip, '.claude-plugin', 'hooks'], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
  renameSync(tmpZip, out);
} catch (err) {
  failed = err;
} finally {
  if (dir) rmSync(dir, { recursive: true, force: true });
  rmSync(tmpZip, { force: true });
}
// After the cleanup: fail() exits, and a finally would not run.
if (failed) fail(`플러그인 파일을 만들지 못했습니다: ${failed.code ?? failed.name}`);

console.log(
  term(process.stdout).layout([
    `✓ Cowork 플러그인 파일을 만들었습니다: ${keep(tilde(out))}`,
    '이 파일을 Claude 데스크톱 앱의 플러그인 화면에서 올리세요. 설치를 마친 Cowork 세션부터 훅이 동작합니다. 순서는 설명서의 Cowork 절에 있습니다.',
  ]),
);
