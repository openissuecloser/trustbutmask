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

const USAGE = `사용법: ${hint('connect | disconnect | status', 'npm run connect | npm run disconnect | node scripts/switch.ts status')}`;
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
  console.error(`✗ 모르는 ${unknown.startsWith('-') ? '옵션' : '인자'}입니다: ${unknown}\n  ${USAGE}`);
  process.exit(1);
}

const arg = WORDS[word];
// Under sudo the switch would write root's settings (or root-owned files in the user's home). status
// creates nothing (at most it deletes a stale installed-off record).
if (arg !== 'status') checkUser();
const home = homedir();

function show(st: SwitchStatus): void {
  const label = { on: '연결됨', off: '끊김 · 마스킹 안 함', mixed: '일부 프로필만 끊김', none: st.profiles.length ? '연결하거나 끊을 수 있는 프로필 없음' : '설치 안 됨' }[st.state];
  console.log(`프록시 연결: ${label}${(st.state === 'off' || st.state === 'mixed') && st.since ? ` (${new Date(st.since).toLocaleString()}부터)` : ''}`);
  for (const p of st.profiles) {
    if (p.state === 'other') console.log(`  ! ${p.settings}: ANTHROPIC_BASE_URL이 다른 주소라 그대로 두었습니다.`);
    if (p.state === 'nohooks') {
      // That profile's own rerun: its folder, flags and env (src/switch.ts rerunCommand).
      const prof = installedProfiles(home).find((q) => q.settings === p.settings);
      const r = prof && rerunCommand(prof, INSTALL, home);
      console.log(`  ! ${p.settings}: TrustButMask 훅이 없어 그대로 두었습니다. 설치 스크립트를 다시 실행하세요${r?.recorded ? '' : `. 설치할 때 붙인 옵션·환경변수가 있으면 그대로 붙이세요`}.`);
      if (r) console.log(`      ${r.cmd}`);
    }
    if (p.state === 'gone') console.log(`  ! ${p.settings}: 파일이 없어 그대로 두었습니다.`);
    if (p.state === 'unreadable') console.log(`  ! ${p.settings}: 올바른 settings 파일이 아니라 그대로 두었습니다.`);
  }
}

let st: SwitchStatus;
try {
  st = arg === 'status' ? switchStatus(home) : setSwitch(home, arg === 'on');
} catch (err) {
  // Profiles before the one that failed are switched already: say where things stand.
  console.error(`✗ 바꾸지 못했습니다: ${(err as Error).message}`);
  show(switchStatus(home));
  process.exit(1);
}
show(st);
if (st.state === 'none') {
  console.error(st.profiles.length ? `연결하거나 끊을 수 있는 프로필이 없습니다. 위 이유를 보고 고친 뒤 그 프로필의 설치 스크립트를 다시 실행하세요. 설치할 때 붙인 옵션·환경변수는 그대로 붙이세요. 최근 버전으로 설치했다면 그 값이 ${runRecords(home)}에 남아 있습니다.` : '설치된 프로필이 없습니다. 먼저 node scripts/install.mjs로 설치하세요.');
  process.exit(1);
}
if (arg === 'off' && st.state !== 'on') {
  console.log(`
- 새로 여는 Claude Code 세션은 TrustButMask를 거치지 않고 Anthropic에 바로 보냅니다. 마스킹하지 않습니다.
- 열려 있는 세션은 계속 거쳐 가며 마스킹합니다. 끊긴 상태로 쓰려면 그 세션을 닫고 다시 여세요.
- 끊긴 동안 지난 대화를 이어 열면(--resume, --continue) 그 대화의 지난 내용도 마스킹되지 않은 채 나갑니다.
- 다시 연결하려면: ${CONNECT} (대시보드의 관리 탭에서도 됩니다)`);
}
// Connected, but a proxy variable sends Claude Code's requests to that proxy instead: the same check as
// the session status line, here because connecting is when it starts, and the VS Code extension
// shows no status line. Inside Claude Code's sandboxed Bash the sandbox sets its own proxy variables
// (NO_PROXY with 127.0.0.1), so a clean result there says nothing of the user's shell; and a settings
// NO_PROXY without 127.0.0.1 replaces the sandbox's, so a warning there may be the sandbox's proxy.
const risks = arg !== 'off' && st.state !== 'off' ? proxyRisks(home) : [];
for (const r of risks) {
  console.log(`
⚠️ ${r.settings}: 환경변수 ${r.via}가 설정되어 있고 NO_PROXY가 이 주소(${r.host})를 빼 주지 않습니다. Claude Code가 마스킹하기 전 요청과 로그인 정보를 TrustButMask가 아닌 그 프록시로 평문으로 보냅니다.
  ${r.inSettings ? `${r.settings}의 env.${r.inSettings}` : 'Claude Code를 띄우는 셸 설정의 NO_PROXY'}에 ${r.host} 항목을 더하고 Claude Code를 다시 시작하세요(docs/operations.md "세션 시작 상태 훅").${r.inSettings ? '' : `\n  export NO_PROXY="\${NO_PROXY:+$NO_PROXY,}${r.host}"`}`);
}
if (risks.length) {
  // Off does not reach open sessions (src/switch.ts): they must be closed too.
  console.log(`  고치기 전까지는 ${DISCONNECT}로 끊으세요. 끊어도 열려 있는 Claude Code 세션은 계속 그 프록시로 평문을 보내므로 그 세션도 닫으세요. 고친 뒤 ${CONNECT}로 다시 연결합니다.`);
}
if (arg === 'on' && st.state === 'on' && !risks.length) {
  console.log('- 열려 있는 세션도 다음 메시지부터 TrustButMask를 거쳐 마스킹합니다.');
}
// Asked to connect or disconnect and not every profile is so (one left alone above): a script checking $? must not take it as done.
if (arg !== 'status' && st.state !== arg) {
  console.error(arg === 'on' ? '✗ 아직 끊긴 프로필이 있습니다. 위 이유를 확인하세요.' : '✗ 아직 연결된 프로필이 있습니다. 위 이유를 확인하세요.');
  process.exit(1);
}
// Connected, but not through TrustButMask: not done either.
if (arg === 'on' && risks.length) {
  console.error('✗ 연결했지만 Claude Code가 다른 프록시로 보냅니다. 위 안내를 따르세요.');
  process.exit(1);
}
