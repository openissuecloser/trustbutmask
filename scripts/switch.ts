// Claude Code's connection to the proxy, cut and made again without uninstalling (src/switch.ts):
// every installed profile at once. Cut, nothing goes through the proxy, so nothing is masked.
//   npm run disconnect   new Claude Code sessions send straight to Anthropic, unmasked
//   npm run connect      through the proxy again, open sessions included from their next message
//   node scripts/switch.ts [status]
// on/off (npm run on, npm run off): the earlier names, still taken.
// Exit codes: 0 done (every profile it can switch is now so), 1 failed, not all switched
// (a profile left alone still off, say), nothing installed, or connected while a proxy variable
// sends Claude Code's requests to another proxy instead.
import { homedir } from 'node:os';
import { installedProfiles, proxyRisks, rerunCommand, setSwitch, type SwitchStatus, switchStatus } from '../src/switch.ts';
import { hint } from './launcher.mjs';
import { runRecords } from './term.mjs';
import { checkUser } from './check-user.mjs';
import { t } from '../hooks/i18n.mjs';

const USAGE = t('usage.line', hint('connect | disconnect | status', 'npm run connect | npm run disconnect | node scripts/switch.ts status'));
// The commands named in what follows: `trustbutmask …` once installed (scripts/launcher.mjs).
const CONNECT = hint('connect', 'npm run connect');
const DISCONNECT = hint('disconnect', 'npm run disconnect');
const INSTALL = hint('install', 'node scripts/install.mjs');
const WORDS: Record<string, 'on' | 'off' | 'status'> = { connect: 'on', disconnect: 'off', on: 'on', off: 'off', status: 'status' };
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}
const word = argv[0] ?? 'status';
// One word only: `npm run disconnect -- --force` must not switch as if nothing had been added.
const unknown = !Object.hasOwn(WORDS, word) ? word : argv[1];
if (unknown !== undefined) {
  console.error(`✗ ${t('usage.unknownArg', unknown)}\n  ${USAGE}`);
  process.exit(1);
}

const arg = WORDS[word];
// Under sudo the switch would write root's settings (or root-owned files in the user's home). status
// creates nothing (at most it deletes a stale installed-off record).
if (arg !== 'status') checkUser();
const home = homedir();

function show(st: SwitchStatus): void {
  // since: when it was cut, in this machine's way of writing a time
  const since = (st.state === 'off' || st.state === 'mixed') && st.since ? new Date(st.since).toLocaleString() : undefined;
  console.log(t('switch.status', st.state, st.profiles.length > 0, since));
  for (const p of st.profiles) {
    if (p.state === 'other') console.log(`  ! ${t('switch.otherUrl', p.settings)}`);
    if (p.state === 'nohooks') {
      // That profile's own rerun: its folder, flags and env (src/switch.ts rerunCommand).
      const prof = installedProfiles(home).find((q) => q.settings === p.settings);
      const r = prof && rerunCommand(prof, INSTALL, home);
      console.log(`  ! ${t('switch.noHooks', p.settings, !!r?.recorded)}`);
      if (r) console.log(`      ${r.cmd}`);
    }
    if (p.state === 'gone') console.log(`  ! ${t('switch.gone', p.settings)}`);
    if (p.state === 'unreadable') console.log(`  ! ${t('switch.unreadable', p.settings)}`);
  }
}

let st: SwitchStatus;
try {
  st = arg === 'status' ? switchStatus(home) : setSwitch(home, arg === 'on');
} catch (err) {
  // Profiles before the one that failed are switched already: say where things stand.
  console.error(`✗ ${t('switch.failed', (err as Error).message)}`);
  show(switchStatus(home));
  process.exit(1);
}
show(st);
if (st.state === 'none') {
  console.error(st.profiles.length ? t('switch.noneToSwitch', runRecords(home)) : t('switch.notInstalled', INSTALL));
  process.exit(1);
}
if (arg === 'off' && st.state !== 'on') {
  console.log(['', t('switch.offNew'), t('switch.offOpen'), t('switch.offResume'), t('switch.offReconnect', CONNECT)].join('\n- '));
}
// Connected, but a proxy variable sends Claude Code's requests to that proxy instead: the same check as
// the session status line, here because connecting is when it starts, and the VS Code extension
// shows no status line. Inside Claude Code's sandboxed Bash the sandbox sets its own proxy variables
// (NO_PROXY with 127.0.0.1), so a clean result there says nothing of the user's shell; and a settings
// NO_PROXY without 127.0.0.1 replaces the sandbox's, so a warning there may be the sandbox's proxy.
const risks = arg !== 'off' && st.state !== 'off' ? proxyRisks(home) : [];
for (const r of risks) {
  console.log(`
⚠️ ${t('switch.proxyRisk', r.settings, r.via, r.host)}
  ${t('switch.proxyFix', r.settings, r.inSettings, r.host)}${r.inSettings ? '' : `\n  export NO_PROXY="\${NO_PROXY:+$NO_PROXY,}${r.host}"`}`);
}
if (risks.length) {
  // Off does not reach open sessions (src/switch.ts): they must be closed too.
  console.log(`  ${t('switch.cutUntilFixed', DISCONNECT, CONNECT)}`);
}
if (arg === 'on' && st.state === 'on' && !risks.length) {
  console.log(`- ${t('switch.onOpen')}`);
}
// Asked to connect or disconnect and not every profile is so (one left alone above): a script checking $? must not take it as done.
if (arg !== 'status' && st.state !== arg) {
  console.error(`✗ ${t('switch.notAll', arg === 'on')}`);
  process.exit(1);
}
// Connected, but not through TrustButMask: not done either.
if (arg === 'on' && risks.length) {
  console.error(`✗ ${t('switch.otherProxy')}`);
  process.exit(1);
}
