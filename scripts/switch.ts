// Claude Code's connection to the proxy, cut and made again without uninstalling (src/switch.ts):
// every installed profile at once. Cut, nothing goes through the proxy, so nothing is masked.
//   npm run disconnect   new Claude Code sessions send straight to Anthropic, unmasked
//   npm run connect      through the proxy again, open sessions included from their next message
//   node scripts/switch.ts [status]
// on/off (npm run on, npm run off): the earlier names, still taken.
// Exit codes: 0 done (every profile it can switch is now so), 1 failed, not all switched
// (a profile left alone still off, say), or nothing installed.
import { homedir } from 'node:os';
import { setSwitch, type SwitchStatus, switchStatus } from '../src/switch.ts';

const USAGE = '사용법: npm run connect | npm run disconnect | node scripts/switch.ts status';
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
const home = homedir();

function show(st: SwitchStatus): void {
  const label = { on: '연결됨', off: '끊김 · 가리지 않음', mixed: '일부 프로필만 끊김', none: st.profiles.length ? '연결하거나 끊을 수 있는 프로필 없음' : '설치 안 됨' }[st.state];
  console.log(`프록시 연결: ${label}${(st.state === 'off' || st.state === 'mixed') && st.since ? ` (${new Date(st.since).toLocaleString()}부터)` : ''}`);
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
  console.error(st.profiles.length ? '연결하거나 끊을 수 있는 프로필이 없습니다. 위 이유를 보고 고친 뒤 node scripts/install.mjs를 다시 실행하세요.' : '설치된 프로필이 없습니다. 먼저 node scripts/install.mjs로 설치하세요.');
  process.exit(1);
}
if (arg === 'off' && st.state !== 'on') {
  console.log(`
- 새로 여는 Claude Code 세션은 TrustButMask를 거치지 않고 Anthropic에 바로 보냅니다. 가리지 않습니다.
- 열려 있는 세션은 계속 거쳐 가며 가립니다. 끊긴 상태로 쓰려면 그 세션을 닫고 다시 여세요.
- 끊긴 동안 지난 대화를 이어 열면(--resume, --continue) 그 대화의 지난 내용도 가리지 않고 나갑니다.
- 다시 연결하려면: npm run connect (대시보드의 관리 탭에서도 됩니다)`);
}
if (arg === 'on' && st.state === 'on') {
  console.log('- 열려 있는 세션도 다음 메시지부터 TrustButMask를 거쳐 가립니다.');
}
// Asked to connect or disconnect and not every profile is so (one left alone above): a script checking $? must not take it as done.
if (arg !== 'status' && st.state !== arg) {
  console.error(arg === 'on' ? '✗ 아직 끊긴 프로필이 있습니다. 위 이유를 확인하세요.' : '✗ 아직 연결된 프로필이 있습니다. 위 이유를 확인하세요.');
  process.exit(1);
}
