// `npm run shadow-setup [-- --model <name>]`: sets up shadow mode's detection models (docs/model-shadow.md,
// still being built): the tokenizers package into the inspector's venv (inspector/requirements-shadow.txt,
// hashes checked, wheels only, no dependencies: the Hub client it would pull in is not needed to read a
// local file), each model's files from Hugging Face at a pinned revision, each checked against its
// SHA-256 (src/shadow-models.ts), then one start of each model in the sandbox the proxy uses. Both
// models by default (names, addresses and organizations; secrets and internal numbers), one with
// --model. Needs the inspector set up first (npm run inspector-setup). Writes to the real home: run
// it outside a sandbox. Exit 0 when every model answered ready, 1 otherwise.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNode } from './check-node.mjs';
import { checkUser } from './check-user.mjs';
import { hint } from './launcher.mjs';
import { keep, report, term, tilde } from './term.mjs';
import { t } from '../hooks/i18n.mjs';

checkNode();
// Before the model is written into the state folder: not as root-owned files.
checkUser();
const { printUsage } = await import('./help.ts');
const { defaultInspectorVenv } = await import('../src/config.ts');
const { inspectorLaunch, launchProblemText } = await import('../src/sandbox.ts');
const { DEFAULT_SHADOW_MODEL, fetchModel, ModelFetchError, SECOND_SHADOW_MODEL, SHADOW_MODELS, shadowModelDir } = await import('../src/shadow-models.ts');

const argv = process.argv.slice(2);
// Only the command is kept whole: its options may go on the next line (npm needs `--` before them).
const USAGE_CMD = hint('shadow-setup', 'npm run shadow-setup');
// The sandbox's messages (launchProblemText) name the same command as this script's own (a full path off PATH).
const { useCliAs } = await import('../src/cli-hint.ts');
useCliAs(() => !USAGE_CMD.startsWith('npm ') && USAGE_CMD.slice(0, -' shadow-setup'.length));
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), `${keep(USAGE_CMD)} ${USAGE_CMD.startsWith('npm ') ? `[-- --model ${t('usage.argName')}]` : `[--model ${t('usage.argName')}]`}`]] },
  t('modelSetup.help', keep(hint('inspector-setup', 'npm run inspector-setup')), keep('Hugging Face'), DEFAULT_SHADOW_MODEL, SECOND_SHADOW_MODEL),
  { title: t('usage.options'), rows: [[`--model ${t('usage.argName')}`, t('modelSetup.modelHelp', Object.keys(SHADOW_MODELS).join(', '))]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail } = report(process.stderr);
const tout = term(process.stdout);
const RERUN = USAGE_CMD;

// Both models by default: the first (names, addresses, organizations) and the second (secrets and
// internal numbers, about 300MB to fetch and 950MB in memory when it runs). --model sets up one.
let names = [DEFAULT_SHADOW_MODEL, SECOND_SHADOW_MODEL];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--model') fail(t('usage.unknownArg', argv[i]), t('modelSetup.onlyModel'), [RERUN]);
  const name = argv[++i];
  if (!name || !Object.hasOwn(SHADOW_MODELS, name)) fail(t('modelSetup.modelMissing', Object.keys(SHADOW_MODELS).join(', ')), [RERUN]);
  names = [name];
}
const root = fileURLToPath(new URL('..', import.meta.url));
const venv = defaultInspectorVenv();
const python = join(venv, 'bin', 'python');

const TOTAL = 3;
const step = (n, title, detail) => console.log(`\n${tout.bold(`[${n}/${TOTAL}] ${title}`)}${detail ? `  ${tout.dim(detail)}` : ''}`);

console.log(tout.bold(t('modelSetup.title')));
if (!existsSync(python)) fail(t('modelSetup.noInspector'), t('modelSetup.noInspectorFix'), [hint('inspector-setup', 'npm run inspector-setup')], [RERUN]);

step(1, t('setup.stepPackages'), 'inspector/requirements-shadow.txt (tokenizers)');
const requirements = join(root, 'inspector', 'requirements-shadow.txt');
const has = (cmd) => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
// A venv uv made has no pip of its own: said here rather than as pip's "No module named pip".
if (!has('uv')) {
  try {
    execFileSync(python, ['-m', 'pip', '--version'], { stdio: 'ignore' });
  } catch {
    fail(t('modelSetup.noPip'), t('modelSetup.noPipFix'), [`${python} -m ensurepip`], [RERUN]);
  }
}
try {
  // --no-deps: the file pins tokenizers alone (its Hub client is for downloads, not used here;
  // uv or pip may warn that huggingface-hub is missing, which is harmless).
  if (has('uv')) execFileSync('uv', ['pip', 'install', '--no-deps', '--require-hashes', '--only-binary', ':all:', '-r', requirements], { stdio: 'inherit', env: { ...process.env, VIRTUAL_ENV: venv } });
  else execFileSync(python, ['-m', 'pip', 'install', '--no-deps', '--require-hashes', '--only-binary', ':all:', '-r', requirements], { stdio: 'inherit' });
} catch {
  fail(t('setup.pipFailed'), [RERUN]);
}

step(2, t('modelSetup.stepFiles'), names.length > 1 ? t('modelSetup.filesBoth') : '');
for (const name of names) {
  const spec = SHADOW_MODELS[name];
  const dir = shadowModelDir(name);
  console.log(`${spec.name} (${spec.license}) → ${tilde(dir)}`);
  try {
    const got = await fetchModel(spec, dir, { kept: (f) => console.log(`  ${f.to}  ${tout.dim(t('modelSetup.fileKept', `${(f.size / 1e6).toFixed(1)}MB`))}`) });
    if (!got) console.log(`  ${t('modelSetup.allKept')}`);
  } catch (err) {
    if (!(err instanceof ModelFetchError)) throw err;
    fail(t('modelSetup.fetchFailed', err.message), t('setup.reportIfAgain'), [RERUN]);
  }
}

step(3, t('setup.stepSandbox'), t('setup.sandboxDetail'));
const listener = createServer((s) => s.destroy());
listener.on('error', (err) => fail(t('setup.portFailed', err.code ?? err.name), [RERUN]));
listener.listen(0, '127.0.0.1', async () => {
  for (const name of names) {
    const dir = shadowModelDir(name);
    const run = inspectorLaunch({ python, repo: root, port: listener.address().port, env: process.env, script: 'shadow.py', reads: [dir], vars: { TRUSTBUTMASK_SHADOW_MODEL: dir, TRUSTBUTMASK_SHADOW_KINDS: SHADOW_MODELS[name].kinds } });
    if ('why' in run) fail(`${launchProblemText(run)}.`, [RERUN]);
    const error = await new Promise((done) => ping(run, done));
    if (error === 'models-missing') fail(t('modelSetup.filesMissing'), t('modelSetup.filesMissingFix'), [RERUN]);
    if (error === 'unavailable') fail(t('modelSetup.unavailable'), [RERUN]);
    if (error) fail(t('modelSetup.notReady', error), [RERUN]);
    console.log(`${tout.green('✓')} ${t('modelSetup.ready')}  ${tout.dim(tilde(dir))}`);
  }
  listener.close();
  const second = names.includes(SECOND_SHADOW_MODEL);
  for (const l of tout.wrap(t('modelSetup.turnOn', second), 2)) console.log(`\n  ${l}`);
});

function ping(run, done) {
  const proc = spawn(run.command, run.args, { stdio: ['pipe', 'pipe', 'inherit'], env: run.env });
  proc.on('error', (err) => done(err.code ?? err.name));
  proc.stdin.on('error', () => {});
  proc.stdout.setEncoding('utf8');
  let out = '';
  let answered = false;
  proc.stdout.on('data', (c) => {
    if (answered) return;
    out += c;
    if (!out.includes('\n')) return;
    answered = true;
    proc.stdin.end();
    let reply;
    try {
      reply = JSON.parse(out.slice(0, out.indexOf('\n')));
    } catch {
      return done(t('modelSetup.unknownReply'));
    }
    done(reply?.ready === true ? undefined : typeof reply?.error === 'string' ? reply.error : t('modelSetup.unknownReply'));
  });
  // close, not exit: after stdout is read, so an answer written just before exiting is not lost.
  proc.on('close', (code) => {
    if (!answered) done(t('modelSetup.noReply', code));
  });
  proc.stdin.write(JSON.stringify({ id: 0, ping: true }) + '\n');
}
