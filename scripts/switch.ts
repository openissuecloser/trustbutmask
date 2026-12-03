// Masking on and off without uninstalling (src/switch.ts): every installed profile at once.
//   npm run off     new Claude Code sessions send straight to Anthropic, unmasked
//   npm run on      masked again, open sessions included from their next message
//   node scripts/switch.ts [status]
// Exit codes: 0 done (on/off: every profile it can switch is now so), 1 failed, not all switched
// (a profile left alone still off, say), or nothing installed.
import { homedir } from 'node:os';
import { setSwitch, type SwitchStatus, switchStatus } from '../src/switch.ts';

const USAGE = '사용법: npm run on | npm run off | node scripts/switch.ts status';
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}
const arg = argv[0] ?? 'status';
// One word only: `npm run off -- --force` must not switch as if nothing had been added.
const unknown = !['on', 'off', 'status'].includes(arg) ? arg : argv[1];
if (unknown !== undefined) {
  console.error(`✗ 모르는 ${unknown.startsWith('-') ? '옵션' : '인자'}입니다: ${unknown}\n  ${USAGE}`);
  process.exit(1);
}

const home = homedir();

function show(st: SwitchStatus): void {
  const label = { on: '켜짐', off: '꺼짐', mixed: '일부만 꺼짐', none: st.profiles.length ? '켜고 끌 수 있는 프로필 없음' : '설치 안 됨' }[st.state];
  console.log(`가리기: ${label}${(st.state === 'off' || st.state === 'mixed') && st.since ? ` (${new Date(st.since).toLocaleString()}부터)` : ''}`);
  for (const p of st.profiles) {
    if (p.state === 'other') console.log(`  ! ${p.settings}: ANTHROPIC_BASE_URL이 다른 주소라 그대로 두었습니다.`);
    if (p.state === 'nohooks') console.log(`  ! ${p.settings}: TrustButMask 훅이 없어 그대로 두었습니다. node scripts/install.mjs를 다시 실행하세요.`);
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
  console.error(st.profiles.length ? '켜거나 끌 수 있는 프로필이 없습니다. 위 이유를 보고 고친 뒤 node scripts/install.mjs를 다시 실행하세요.' : '설치된 프로필이 없습니다. 먼저 node scripts/install.mjs로 설치하세요.');
  process.exit(1);
}
if (arg === 'off' && st.state !== 'on') {
  console.log(`
- 새로 여는 Claude Code 세션은 가리지 않고 Anthropic에 바로 보냅니다.
- 열려 있는 세션은 계속 가립니다. 꺼진 상태로 쓰려면 그 세션을 닫고 다시 여세요.
- 꺼진 동안 지난 대화를 이어 열면(--resume, --continue) 그 대화의 지난 내용도 가리지 않고 나갑니다.
- 다시 켜려면: npm run on (대시보드의 관리 탭에서도 됩니다)`);
}
if (arg === 'on' && st.state === 'on') {
  console.log('- 열려 있는 세션도 다음 메시지부터 가립니다.');
}
// Asked for on or off and not every profile is so (one left alone above): a script checking $? must not take it as done.
if (arg !== 'status' && st.state !== arg) {
  console.error(arg === 'on' ? '✗ 아직 꺼진 프로필이 있습니다. 위 이유를 확인하세요.' : '✗ 아직 켜진 프로필이 있습니다. 위 이유를 확인하세요.');
  process.exit(1);
}
