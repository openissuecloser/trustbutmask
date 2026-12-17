// `trustbutmask update [--yes]`: takes the new commits of the branch this clone tracks (a
// fast-forward only), then runs install.mjs again for every installed profile with the env vars and
// flags it was installed with. Shows the versions and each newer CHANGELOG section's **할 일** first
// and asks, unless --yes. The steps and why in that order: src/update.ts.
// Exit codes: 0 updated, already up to date, or declined; 1 stopped (changed files, detached HEAD,
// own commits, no network, a Node too old for the new version: undone) or install failed.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { service } from '../src/service.ts';
import { INSTALL_ENV_KEYS, makeStateDir, updatePendingPath } from '../src/switch.ts';
import { type InstallRun, installRuns, runUpdate } from '../src/update.ts';
import { printUsage, unknownArg } from './help.ts';
import { hint } from './launcher.mjs';
import { keep, shellArg, term } from './term.mjs';
import { checkUser } from './check-user.mjs';
import { t } from '../hooks/i18n.mjs';

// Before git: under sudo the pull would leave root-owned objects in the user's clone.
checkUser();

const argv = process.argv.slice(2);
const self = hint('update', `node ${shellArg(fileURLToPath(import.meta.url))}`);
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), `${keep(self)} [--yes]`]] },
  t('update.help'),
  { title: t('usage.options'), rows: [['--yes', t('update.yesHelp')]] },
]);
if (printUsage(argv, HELP)) process.exit(0);
const bad = unknownArg(argv, ['--yes']);
if (bad !== undefined) {
  console.error(`✗ ${t('usage.unknownArg', bad)}\n  ${t('update.onlyYes')}`);
  process.exit(1);
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = homedir();
const pendingPath = updatePendingPath(home);
let svc: ReturnType<typeof service> | undefined;
try {
  svc = service();
} catch {
  /* no service manager */
}
const serviceInfo = { installed: Boolean(svc?.installed()), env: (k: string) => svc?.env(k) || undefined };

const code = await runUpdate({
  // No prompt for credentials: a public clone needs none, and a hidden prompt would hang the update.
  git: (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }),
  out: (line = '') => console.log(line),
  err: (line) => console.error(line),
  interactive: Boolean(process.stdin.isTTY),
  yes: argv.includes('--yes'),
  async confirm(question) {
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`\n${question}`);
    rl.close();
    return /^y(es)?$/i.test(answer.trim());
  },
  // Fresh processes: the files just pulled, not the ones this process loaded.
  checkNode: () => spawnSync(process.execPath, [join(repo, 'scripts', 'check-node.mjs')], { stdio: 'inherit' }).status === 0,
  install(run: InstallRun) {
    const env = { ...process.env };
    for (const k of INSTALL_ENV_KEYS) delete env[k];
    Object.assign(env, run.env);
    const r = spawnSync(process.execPath, [join(repo, 'scripts', 'install.mjs'), ...run.args], { stdio: 'inherit', env });
    return r.status ?? 1;
  },
  async restartService() {
    if (!svc) return false;
    await svc.stop();
    return svc.start();
  },
  runs: () => installRuns(home, serviceInfo),
  pending: {
    // One for the machine, as the profiles are; the clone it was set from is the one to finish it.
    get() {
      try {
        const m = JSON.parse(readFileSync(pendingPath, 'utf8'));
        return m?.repo === repo && typeof m.commit === 'string' ? m.commit : undefined;
      } catch {
        return undefined;
      }
    },
    set(commit) {
      makeStateDir(dirname(pendingPath));
      writeFileSync(pendingPath, `${JSON.stringify({ repo, commit, at: new Date().toISOString() })}\n`);
    },
    clear: () => rmSync(pendingPath, { force: true }),
  },
  self,
});
process.exit(code);
