// `trustbutmask <command>`: what scripts/launcher.mjs installs in ~/.local/bin runs this, so the
// commands a user needs after installing work from any folder. Each runs the script `npm run` would,
// with the same node (the launcher's), in the folder the user is in: install.mjs then prints the
// commands to copy with full paths.
//   status                  whether Claude Code goes through the proxy (scripts/switch.ts status)
//   dashboard [--open]      the dashboard address (scripts/dashboard.ts)
//   connect | disconnect    the connection to the proxy (scripts/switch.ts)
//   update [--yes]          git pull, then install again as it was installed (scripts/update.ts)
//   install | uninstall …   scripts/install.mjs with these arguments
//   inspector-setup | shadow-setup …
//   cowork-plugin [--out <file>]  the plugin zip for Claude desktop's Cowork (scripts/cowork-plugin.mjs)
//   help | version          the list / the version; nothing else but --help after them
// Developer scripts (fp-scan, verify, …) stay npm scripts in the repo folder.
// Exit code: the script's; 1 for an unknown command or an argument help/version does not take; 1 when
// the script was killed by a signal.
// Plain JS like check-node.mjs: an old node gets its message, not a syntax error.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNode } from './check-node.mjs';
import { keep, term } from './term.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const script = (name) => join(repo, 'scripts', name);

/** command → [node flags, script, arguments put first]. */
const COMMANDS = {
  status: [[], 'switch.ts', ['status']],
  dashboard: [[], 'dashboard.ts', []],
  connect: [[], 'switch.ts', ['connect']],
  disconnect: [[], 'switch.ts', ['disconnect']],
  update: [[], 'update.ts', []],
  install: [[], 'install.mjs', []],
  uninstall: [[], 'install.mjs', ['uninstall']],
  'inspector-setup': [[], 'inspector-setup.mjs', []],
  // As package.json runs it: the model download goes through the user's HTTPS proxy, if any.
  'shadow-setup': [['--use-env-proxy'], 'shadow-setup.mjs', []],
  'cowork-plugin': [[], 'cowork-plugin.mjs', []],
};

// Each command with its one option written out, [옵션] where it takes several (see its --help).
const LIST = [
  ['status', 'Claude Code가 프록시를 거치는지 봅니다'],
  ['dashboard [--open]', '대시보드 주소를 보입니다(--open: 브라우저로 열기)'],
  ['connect', '프록시에 다시 연결합니다'],
  ['disconnect', '프록시 연결을 끊습니다(새 세션은 마스킹하지 않고 보냅니다)'],
  ['update [--yes]', '새 버전을 받고 설치할 때와 같은 옵션으로 다시 설치합니다'],
  ['install [옵션]', '설치 스크립트를 실행합니다'],
  ['uninstall [옵션]', '제거합니다'],
  ['inspector-setup [--python <python>]', '이미지·PDF 글자를 읽는 OCR 검사기를 설치합니다'],
  ['shadow-setup [--model <이름>]', 'AI 관찰 모드의 탐지 모델을 설치합니다'],
  ['cowork-plugin [--out <파일>]', 'Claude 데스크톱 앱의 Cowork에 올릴 플러그인 파일을 만듭니다'],
  ['version', '버전을 보입니다'],
];
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [['사용법:', keep('trustbutmask <명령> [옵션]')]] },
  { rows: LIST },
  `명령 뒤에 --help를 붙이면 그 명령의 사용법이 나옵니다(예: ${keep('trustbutmask install --help')}).\n설명서: ${keep(join(repo, 'docs', 'guide.md'))}`,
]);

const [cmd, ...rest] = process.argv.slice(2);
const wantsHelp = rest.includes('--help') || rest.includes('-h');
/** help and version take nothing but --help: a typo must not pass as if it had done something. */
function refuseExtra(usage) {
  const extra = rest.find((a) => a !== '--help' && a !== '-h');
  if (extra === undefined) return;
  // `help install`, as git takes it: say where that command's usage is.
  const more = LIST.some(([c]) => c.split(' ')[0] === extra) ? `\n  ${extra}의 사용법은 trustbutmask ${extra} --help로 봅니다.` : '';
  console.error(`✗ 모르는 ${extra.startsWith('-') ? '옵션' : '인자'}입니다: ${extra}\n  사용법: ${usage}${more}`);
  process.exit(1);
}
if (cmd === undefined || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  refuseExtra('trustbutmask help');
  console.log(HELP);
  process.exit(0);
}
if (cmd === 'version' || cmd === '--version' || cmd === '-v') {
  refuseExtra('trustbutmask version');
  if (wantsHelp) {
    console.log('사용법: trustbutmask version\n\nTrustButMask 버전을 보입니다.');
    process.exit(0);
  }
  console.log(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version);
  process.exit(0);
}
// hasOwnProperty, not Object.hasOwn (Node 16.9): this runs before checkNode.
if (!Object.prototype.hasOwnProperty.call(COMMANDS, cmd)) {
  console.error(`✗ 모르는 명령입니다: ${cmd}\n  trustbutmask help로 명령 목록을 봅니다.`);
  process.exit(1);
}
// As the npm pre-scripts do: before any .ts loads.
checkNode();
const [flags, file, first] = COMMANDS[cmd];
const r = spawnSync(process.execPath, [...flags, script(file), ...first, ...rest], { stdio: 'inherit' });
if (r.error) {
  console.error(`✗ 실행하지 못했습니다: ${r.error.message}`);
  process.exit(1);
}
process.exit(r.status ?? 1);
