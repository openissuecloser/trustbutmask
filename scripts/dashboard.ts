// `npm run dashboard`: print the dashboard address, with the token the proxy keeps next to the
// vault. `--open` also opens it in the browser. The token stays in the address fragment (#...),
// which browsers never send to the server or put in a Referer.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defaultVaultPath, readConfig, resolvePort } from '../src/config.ts';
import { DASHBOARD_PATH, dashboardTokenPath, dashboardUrl } from '../src/dashboard.ts';
import { service } from '../src/service.ts';

const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

// An installed agent runs with exactly its own env (missing key = default); the shell's env
// counts only without one. Same resolution as src/server.ts.
let installed = false;
let svc: ReturnType<typeof service> | undefined;
try {
  svc = service();
  installed = svc.installed();
} catch {
  // no service manager here (npm start only)
}
const env = (name: string) => (installed ? svc!.env(name) : process.env[name]) || undefined;
const vaultPath = env('TRUSTBUTMASK_VAULT_FILE') ?? defaultVaultPath();

let port = 8787;
try {
  port = resolvePort(env('TRUSTBUTMASK_PORT'), readConfig(env('TRUSTBUTMASK_CONFIG')));
} catch (err) {
  fail(`설정을 읽을 수 없습니다: ${(err as Error).message}`);
}

const tokenPath = dashboardTokenPath(vaultPath);
let token = '';
try {
  token = readFileSync(tokenPath, 'utf8').trim();
} catch {
  fail(`대시보드 토큰(${tokenPath})이 없습니다. 프록시를 한 번 시작하면 만들어집니다.`);
}

const running = await fetch(`http://127.0.0.1:${port}${DASHBOARD_PATH}/`, { method: 'HEAD' })
  .then((r) => r.ok)
  .catch(() => false);
if (!running) console.error(`[warn] ${port} 포트에서 대시보드가 응답하지 않습니다. 프록시가 떠 있는지 확인하세요.`);

const url = dashboardUrl(port, token);
console.log(url);
if (process.argv.includes('--open')) {
  try {
    execFileSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
  } catch {
    console.error('[warn] 브라우저를 열지 못했습니다. 위 주소를 직접 여세요.');
  }
}
