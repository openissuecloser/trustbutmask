// `npm run dashboard [-- --open]`: print the dashboard address, with the token the proxy keeps next
// to the vault. `--open` also opens it in the browser. The token stays in the address fragment
// (#...), which browsers never send to the server or put in a Referer.
//
// stdout holds the address only; what went wrong and what to do goes to stderr.
// Exit 0 with the address (also when the proxy does not answer: a warning), 1 when there is none.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defaultVaultPath, readConfig, resolvePort } from '../src/config.ts';
import { DASHBOARD_PATH, dashboardTokenPath, dashboardUrl } from '../src/dashboard.ts';
import { proxyEnv } from '../src/service.ts';
import { printUsage } from './help.ts';
import { hint } from './launcher.mjs';
import { keep, report, term, tilde } from './term.mjs';

const argv = process.argv.slice(2);
// Only the command is kept whole: its options may go on the next line (npm needs `--` before them).
const USAGE_CMD = hint('dashboard', 'npm run dashboard');
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [['사용법:', `${keep(USAGE_CMD)} ${USAGE_CMD.startsWith('npm ') ? '[-- --open]' : '[--open]'}`]] },
  '대시보드 주소를 보입니다. 주소에 대시보드를 여는 토큰이 들어 있으니 다른 사람에게 보내지 마세요. TrustButMask가 응답하지 않아도 대시보드 토큰이 있으면 주소를 보이고, 무엇을 할지 함께 알립니다.',
  { title: '옵션', rows: [['--open', '브라우저로도 엽니다']] },
]);
if (printUsage(argv, HELP)) process.exit(0);
const { fail, warn } = report(process.stderr);
const unknown = argv.find((a) => a !== '--open');
if (unknown !== undefined) fail(`모르는 ${unknown.startsWith('-') ? '옵션' : '인자'}입니다: ${unknown}`, '쓸 수 있는 옵션은 --open(브라우저로 열기)뿐입니다.', [`${USAGE_CMD}${USAGE_CMD.startsWith('npm ') ? ' --' : ''} --open`]);

// Same resolution as src/server.ts: the installed service's own env, else this shell's.
const { svc, installed, env } = proxyEnv();
const vaultPath = env('TRUSTBUTMASK_VAULT_FILE') ?? defaultVaultPath();

/** How to (re)start the proxy, as lines under a message: the service's commands, or npm start. */
function startSteps(): (string | string[])[] {
  if (!installed || !svc) return ['TrustButMask를 띄우세요.', ['npm start']];
  // A service stopped with its stop command (launchctl bootout) is no longer loaded: restart would not find it.
  const st = svc.status();
  const loaded = st === 'unknown' || st.loaded;
  const steps = loaded ? ['다시 시작', svc.hint.restart] : ['시작', svc.hint.start];
  return [`상시 실행 서비스를 ${steps[0]}하세요. 그래도 안 되면 로그를 확인하세요.`, steps, ['로그', svc.hint.logs]];
}

function readPort(): number {
  try {
    return resolvePort(env('TRUSTBUTMASK_PORT'), readConfig(env('TRUSTBUTMASK_CONFIG')));
  } catch (err) {
    return fail('설정을 읽을 수 없습니다.', tilde((err as Error).message), '설정 파일을 고친 뒤 다시 실행하세요.');
  }
}
const port = readPort();

const tokenPath = dashboardTokenPath(vaultPath);
let token = '';
try {
  token = readFileSync(tokenPath, 'utf8').trim();
} catch {
  fail(`대시보드 토큰이 없습니다(${tilde(tokenPath)}).`, 'TrustButMask가 처음 시작할 때 만듭니다.', ...startSteps());
}

const running = await fetch(`http://127.0.0.1:${port}${DASHBOARD_PATH}/`, { method: 'HEAD' })
  .then((r) => r.ok)
  .catch(() => false);
if (!running) warn(`${port} 포트에서 대시보드가 응답하지 않습니다. 아래 주소는 TrustButMask가 뜬 뒤에 열립니다.`, ...startSteps());

const url = dashboardUrl(port, token);
console.log(url);
if (argv.includes('--open')) {
  try {
    execFileSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
  } catch {
    warn('브라우저를 열지 못했습니다. 위 주소를 직접 여세요.');
  }
}
