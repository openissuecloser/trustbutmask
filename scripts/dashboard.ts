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
import { t } from '../hooks/i18n.mjs';

const argv = process.argv.slice(2);
// Only the command is kept whole: its options may go on the next line (npm needs `--` before them).
const USAGE_CMD = hint('dashboard', 'npm run dashboard');
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), `${keep(USAGE_CMD)} ${USAGE_CMD.startsWith('npm ') ? '[-- --open]' : '[--open]'}`]] },
  t('dash.help'),
  { title: t('usage.options'), rows: [['--open', t('dash.openHelp')]] },
]);
if (printUsage(argv, HELP)) process.exit(0);
const { fail, warn } = report(process.stderr);
const unknown = argv.find((a) => a !== '--open');
if (unknown !== undefined) fail(t('usage.unknownArg', unknown), t('dash.onlyOpen'), [`${USAGE_CMD}${USAGE_CMD.startsWith('npm ') ? ' --' : ''} --open`]);

// Same resolution as src/server.ts: the installed service's own env, else this shell's.
const { svc, installed, env } = proxyEnv();
const vaultPath = env('TRUSTBUTMASK_VAULT_FILE') ?? defaultVaultPath();

/** How to (re)start the proxy, as lines under a message: the service's commands, or npm start. */
function startSteps(): (string | string[])[] {
  if (!installed || !svc) return [t('dash.startProxy'), ['npm start']];
  // A service stopped with its stop command (launchctl bootout) is no longer loaded: restart would not find it.
  const st = svc.status();
  const loaded = st === 'unknown' || st.loaded;
  const steps = loaded ? [t('dash.restartLabel'), svc.hint.restart] : [t('dash.startLabel'), svc.hint.start];
  return [t('dash.startService', loaded), steps, [t('dash.logLabel'), svc.hint.logs]];
}

function readPort(): number {
  try {
    return resolvePort(env('TRUSTBUTMASK_PORT'), readConfig(env('TRUSTBUTMASK_CONFIG')));
  } catch (err) {
    return fail(t('dash.badConfig'), tilde((err as Error).message), t('dash.fixConfig'));
  }
}
const port = readPort();

const tokenPath = dashboardTokenPath(vaultPath);
let token = '';
try {
  token = readFileSync(tokenPath, 'utf8').trim();
} catch {
  fail(t('dash.noToken', tilde(tokenPath)), t('dash.tokenMade'), ...startSteps());
}

const running = await fetch(`http://127.0.0.1:${port}${DASHBOARD_PATH}/`, { method: 'HEAD' })
  .then((r) => r.ok)
  .catch(() => false);
if (!running) warn(t('dash.notAnswering', port), ...startSteps());

const url = dashboardUrl(port, token);
console.log(url);
if (argv.includes('--open')) {
  try {
    execFileSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
  } catch {
    warn(t('dash.openFailed'));
  }
}
