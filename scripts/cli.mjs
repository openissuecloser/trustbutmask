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
//   language [ko|en]        the screen language (scripts/language.mjs)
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
import { t } from '../hooks/i18n.mjs';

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
  language: [[], 'language.mjs', []],
};

// Each command with its one option written out, [옵션] where it takes several (see its --help).
const LIST = [
  ['status', t('cli.status')],
  ['dashboard [--open]', t('cli.dashboard')],
  ['connect', t('cli.connect')],
  ['disconnect', t('cli.disconnect')],
  ['update [--yes]', t('cli.update')],
  [`install ${t('usage.argOptions')}`, t('cli.install')],
  [`uninstall ${t('usage.argOptions')}`, t('cli.uninstall')],
  ['inspector-setup [--python <python>]', t('cli.inspectorSetup')],
  [`shadow-setup [--model ${t('usage.argName')}]`, t('cli.shadowSetup')],
  [`cowork-plugin [--out ${t('usage.argFile')}]`, t('cli.coworkPlugin')],
  ['language [ko|en]', t('cli.language')],
  ['version', t('cli.version')],
];
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), keep(`trustbutmask ${t('usage.argCommand')} ${t('usage.argOptions')}`)]] },
  { rows: LIST },
  t('cli.more', keep('trustbutmask install --help'), keep(join(repo, 'docs', 'guide.md'))),
]);

const [cmd, ...rest] = process.argv.slice(2);
const wantsHelp = rest.includes('--help') || rest.includes('-h');
/** help and version take nothing but --help: a typo must not pass as if it had done something. */
function refuseExtra(usage) {
  const extra = rest.find((a) => a !== '--help' && a !== '-h');
  if (extra === undefined) return;
  // `help install`, as git takes it: say where that command's usage is.
  const more = LIST.some(([c]) => c.split(' ')[0] === extra) ? `\n  ${t('cli.helpOf', extra)}` : '';
  console.error(`✗ ${t('usage.unknownArg', extra)}\n  ${t('usage.line', usage)}${more}`);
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
    console.log(`${t('usage.line', 'trustbutmask version')}\n\n${t('cli.versionHelp')}`);
    process.exit(0);
  }
  console.log(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version);
  process.exit(0);
}
// hasOwnProperty, not Object.hasOwn (Node 16.9): this runs before checkNode.
if (!Object.prototype.hasOwnProperty.call(COMMANDS, cmd)) {
  console.error(`✗ ${t('cli.unknownCommand', cmd)}\n  ${t('cli.seeList')}`);
  process.exit(1);
}
// As the npm pre-scripts do: before any .ts loads.
checkNode();
const [flags, file, first] = COMMANDS[cmd];
const r = spawnSync(process.execPath, [...flags, script(file), ...first, ...rest], { stdio: 'inherit' });
if (r.error) {
  console.error(`✗ ${t('cli.runFailed', r.error.message)}`);
  process.exit(1);
}
process.exit(r.status ?? 1);
