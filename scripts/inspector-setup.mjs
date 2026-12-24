// `npm run inspector-setup [-- --python <python3.11+>]`: sets up the inspector (config
// "inspectBinary"): a Python venv with the packages of inspector/requirements.txt (exact versions,
// hashes checked, wheels only), then one start of the inspector so the OCR models are downloaded
// now (RapidOCR checks their SHA-256) and not on the first file. The proxy itself keeps no
// dependencies: only this venv has them. Last, one start in the sandbox the proxy uses
// (src/sandbox.ts): a missing sandbox tool (bubblewrap on Linux) is said here.
//
// Uses uv when it is installed (it can fetch a Python too; --python is then anything uv takes,
// such as 3.12), else python3 -m venv and pip (--python: a python3.11+ name or path).
// The venv goes to ~/.local/state/trustbutmask/inspector (TRUSTBUTMASK_INSPECTOR_PYTHON points the
// proxy at another python instead). Writes to the real home: run it outside a sandbox.
// Exit 0 when the inspector answered ready, 1 otherwise.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkUser } from './check-user.mjs';
import { checkNode } from './check-node.mjs';
import { hint } from './launcher.mjs';
import { keep, report, shellArg, term, tilde } from './term.mjs';
import { t } from '../hooks/i18n.mjs';

// Before any .ts import: on an old Node they fail with errors that do not name the cause.
checkNode();
// Before anything is written: under sudo it would land in root's home or as root-owned files in the user's.
checkUser();
const { printUsage } = await import('./help.ts');
const { defaultConfigPath, defaultInspectorVenv, pdfMode, readConfig } = await import('../src/config.ts');
const { proxyEnv } = await import('../src/service.ts');
const { inspectorLaunch, launchProblemText } = await import('../src/sandbox.ts');

const argv = process.argv.slice(2);
// Only the command is kept whole: its options may go on the next line (npm needs `--` before them).
const USAGE_CMD = hint('inspector-setup', 'npm run inspector-setup');
// The sandbox's messages (launchProblemText) name the same command as this script's own (a full path off PATH).
const { useCliAs } = await import('../src/cli-hint.ts');
const { makeStateDir } = await import('../src/switch.ts');
useCliAs(() => !USAGE_CMD.startsWith('npm ') && USAGE_CMD.slice(0, -' inspector-setup'.length));
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), `${keep(USAGE_CMD)} ${USAGE_CMD.startsWith('npm ') ? '[-- --python <python>]' : '[--python <python>]'}`]] },
  t('ocrSetup.help', keep(tilde(defaultInspectorVenv())), keep('python3 -m venv')),
  { title: t('usage.options'), rows: [['--python <python>', t('ocrSetup.pythonHelp')]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail, warn } = report(process.stderr);
const tout = term(process.stdout);
// The usage line's command: npm needs `--` before the options, the trustbutmask command does not.
const withArgs = (args) => `${USAGE_CMD}${USAGE_CMD.startsWith('npm ') ? ' --' : ''} ${args}`;
let RERUN = USAGE_CMD;
const WITH_PYTHON = withArgs('--python python3.12');
// inspector.py warm_up: a set-up engine that reads nothing is not fixed by setting up again.
const CHECK_LINE_HINT = t('ocrSetup.checkLine');

let pyArg;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--python') fail(t('usage.unknownArg', argv[i]), t('ocrSetup.onlyPython'), [WITH_PYTHON]);
  pyArg = argv[++i];
  if (!pyArg || pyArg.startsWith('-')) fail(t('ocrSetup.pythonMissing'), [WITH_PYTHON]);
}
// Running it again means the same Python.
if (pyArg) RERUN = withArgs(`--python ${shellArg(pyArg)}`);

const root = fileURLToPath(new URL('..', import.meta.url));
const venv = defaultInspectorVenv();
const python = join(venv, 'bin', 'python');
const requirements = join(root, 'inspector', 'requirements.txt');

const has = (cmd) => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const notFound = () => fail(t('ocrSetup.pythonNotFound', tilde(pyArg)), t('ocrSetup.pythonNotFoundFix'), [WITH_PYTHON]);
// A path is checked before anything is written; a bare name or a version (uv: 3.12) when it is used.
if (pyArg?.includes('/') && !existsSync(pyArg)) notFound();

const TOTAL = 4;
/** A step header, so our lines stand out among uv's and pip's own output. */
function step(n, title, detail) {
  console.log(`\n${tout.bold(`[${n}/${TOTAL}] ${title}`)}${detail ? `  ${tout.dim(detail)}` : ''}`);
}
// The tool's own error is already on the screen (stdio inherited): what failed on top (pointing
// there), no stack trace.
const run = (cmd, args, failed, more = [], env = {}) => {
  try {
    execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  } catch {
    fail(failed, ...more, [RERUN]);
  }
};
const VENV_FAIL = t('ocrSetup.venvFailed');
const PIP_FAIL = t('setup.pipFailed');

console.log(tout.bold(t('ocrSetup.title')));
// The state folder before uv or venv makes it with the umask's mode. A failure here shows as the venv step's.
try {
  makeStateDir(dirname(venv));
} catch {}
if (has('uv')) {
  step(1, t('ocrSetup.stepPython'), `${tilde(venv)} (uv)`);
  const hint = pyArg ? [t('ocrSetup.uvNotFound', tilde(pyArg)), [WITH_PYTHON]] : [];
  run('uv', ['venv', '--allow-existing', '--python', pyArg ?? '3.12', venv], VENV_FAIL, hint);
  step(2, t('setup.stepPackages'), 'inspector/requirements.txt');
  run('uv', ['pip', 'install', '--require-hashes', '--only-binary', ':all:', '-r', requirements], PIP_FAIL, [], { VIRTUAL_ENV: venv });
} else {
  const base = pyArg ?? 'python3';
  if (!has(base)) {
    if (pyArg) notFound();
    fail(t('ocrSetup.noPython'), t('ocrSetup.noPythonFix'), [RERUN]);
  }
  let version = '';
  try {
    version = execFileSync(base, ['-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    /* below */
  }
  // Not a Python (--python node), or one that fails to start.
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail(t('ocrSetup.unknownVersion', tilde(base)), [WITH_PYTHON]);
  const [major, minor] = version.split('.').map(Number);
  if (major < 3 || (major === 3 && minor < 11)) {
    fail(t('ocrSetup.tooOld', tilde(base), version), t('ocrSetup.tooOldFix'), [WITH_PYTHON]);
  }
  step(1, t('ocrSetup.stepPython'), `${tilde(venv)} (${tilde(base)} ${version}, venv)`);
  if (existsSync(python)) console.log(t('ocrSetup.venvKept'));
  else run(base, ['-m', 'venv', venv], VENV_FAIL);
  step(2, t('setup.stepPackages'), 'inspector/requirements.txt');
  run(python, ['-m', 'pip', 'install', '--require-hashes', '--only-binary', ':all:', '-r', requirements], PIP_FAIL);
}

step(3, t('ocrSetup.stepModels'), t('ocrSetup.modelsDetail'));
// Outside the sandbox: the models are downloaded now, and the proxy's sandbox has no network.
ping(python, ['-I', join(root, 'inspector', 'inspector.py')], process.env, [], (error) => {
  if (error === 'models-missing') fail(t('ocrSetup.modelsMissing'), t('ocrSetup.modelsMissingFix'), [RERUN]);
  if (error === 'unavailable') fail(t('ocrSetup.unavailable'), t('ocrSetup.unavailableFix'), CHECK_LINE_HINT, [RERUN]);
  fail(t('ocrSetup.notReady', error), [RERUN]);
}, sandboxed);

/**
 * Step 4: the same start the proxy makes (src/sandbox.ts), with a port listening for the
 * inspector's check that it cannot connect out: it must answer ready from inside the sandbox.
 */
function sandboxed() {
  step(4, t('setup.stepSandbox'), t('setup.sandboxDetail'));
  // The tests (test/inspector-setup.test.ts) run where nothing may listen nor nest a sandbox
  // (Claude Code's own): their fake python answers the ping as it is, with no sandbox around it.
  if (process.env.TRUSTBUTMASK_TEST_SANDBOX_STEP === 'unsandboxed') {
    check({ command: python, args: ['-I', join(root, 'inspector', 'inspector.py')], env: process.env }, () => {});
    return;
  }
  const listener = createServer((s) => s.destroy());
  listener.on('error', (err) => fail(t('setup.portFailed', err.code ?? err.name), [RERUN]));
  listener.listen(0, '127.0.0.1', () => {
    const run = inspectorLaunch({ python, repo: root, port: listener.address().port, env: process.env });
    if ('why' in run) fail(`${launchProblemText(run)}.`, t('ocrSetup.installThenRerun'), [RERUN]);
    check(run, () => listener.close());
  });
}

// bwrap that cannot make its namespaces says so on stderr (above) and exits before the ping.
const BWRAP_HINT = [t('ocrSetup.bwrapUserns'), t('ocrSetup.bwrapApparmor')];

function check(run, closing) {
  const hint = process.platform === 'linux' ? BWRAP_HINT : [];
  ping(run.command, run.args, run.env, hint, (error) => {
    closing();
    fail(t('ocrSetup.sandboxNotReady', error), t('ocrSetup.notBlocking'), CHECK_LINE_HINT, [RERUN]);
  }, () => {
    closing();
    done();
  });
}

/**
 * Starts the inspector, sends a ping, and calls ready() on its ready answer, else failed(code);
 * hint: lines added when it exits without answering.
 */
function ping(command, args, env, hint, failed, ready) {
  const proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], env });
  proc.on('error', (err) => fail(t('ocrSetup.startFailed', err.code ?? err.name), [RERUN]));
  proc.stdin.on('error', () => {}); // a process gone before the ping: its exit says so below
  proc.stdout.setEncoding('utf8');
  let out = '';
  let answered = false;
  proc.stdout.on('data', (c) => {
    if (answered) return;
    out += c;
    if (!out.includes('\n')) return;
    answered = true;
    proc.stdin.end();
    const line = out.slice(0, out.indexOf('\n'));
    let reply;
    try {
      reply = JSON.parse(line);
    } catch {
      // The ping holds no values, so its answer can be shown: something other than the inspector printed it.
      fail(t('ocrSetup.unknownReply'), t('ocrSetup.gotLine', line.slice(0, 200)), t('setup.reportIfAgain'), [RERUN]);
    }
    if (reply?.ready !== true) failed(typeof reply?.error === 'string' ? reply.error : undefined);
    else proc.once('close', ready); // after it exits: the next step starts another
  });
  proc.on('exit', (code) => {
    if (!answered) fail(t('ocrSetup.exited', code), ...hint, [RERUN]);
  });
  proc.stdin.write(JSON.stringify({ id: 0, ping: true }) + '\n');
}

/** What the proxy now does with images and PDFs, from the config it reads (src/server.ts), else in general. */
function done() {
  console.log(`\n${tout.green('✓')} ${t('ocrSetup.ready')}  ${tout.dim(tilde(venv))}`);
  const say = (text) => {
    for (const l of tout.wrap(text, 2)) console.log(`  ${l}`);
  };
  let cfg;
  let configPath = defaultConfigPath();
  let svc;
  let installed = false;
  try {
    const p = proxyEnv();
    ({ svc, installed } = p);
    configPath = p.env('TRUSTBUTMASK_CONFIG') ?? configPath;
    cfg = readConfig(configPath);
  } catch {
    // unreadable config: the server would not start either; said in general terms below
  }
  const mode = cfg ? (cfg.inspectBinary ?? 'strip') : undefined;
  if (mode === 'off') {
    // Read at startup only: the running proxy started without an inspector.
    const more = installed && svc ? [[t('ocrSetup.restartLabel'), svc.hint.restart]] : [];
    warn(t('ocrSetup.off'), t('ocrSetup.offFix', tilde(configPath)), ...more);
    return;
  }
  say(t('ocrSetup.done', mode, cfg ? pdfMode(cfg) : undefined));
  if (cfg?.allowBinary === false) say(t('ocrSetup.allBlocked'));
  say(t('ocrSetup.noRestart'));
}
