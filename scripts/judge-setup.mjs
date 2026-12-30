// `npm run judge-setup [-- --model <name>]`: sets up the judge server for the recording step of
// blocking defined secrets (docs/context-block.md "기록만 하는 단계 설계", still being built):
// llama.cpp's pinned build for this system from its GitHub release and a Gemma 4 GGUF model from
// Hugging Face at a pinned revision, each checked against its SHA-256 (src/judge-files.ts), then one
// start of the server in the sandbox the proxy will use (src/sandbox.ts judgeLaunch) with a one-token
// answer. 12B by default; --model gemma-4-26b-a4b for computers with 32GB or more. The model set up
// last is the one used. Writes to the real home: run it outside a sandbox. Exit 0 when the server
// answered, 1 otherwise.

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { checkNode } from './check-node.mjs';
import { checkUser } from './check-user.mjs';
import { keep, report, term, tilde } from './term.mjs';
import { t } from '../hooks/i18n.mjs';

checkNode();
// Before the files are written into the state folder: not as root-owned files.
checkUser();
const { printUsage } = await import('./help.ts');
const { judgeLaunch, judgeThreads, JUDGE_SOCKET } = await import('../src/sandbox.ts');
const { JudgeServer } = await import('../src/judge-server.ts');
const { ModelFetchError } = await import('../src/shadow-models.ts');
const { chooseJudgeModel, DEFAULT_JUDGE_MODEL, fetchPinned, JUDGE_MODELS, judgeDir, judgeExe, judgeModelFile, judgeRunDir, LLAMA_BUILD, LLAMA_BUILDS, matchesPinned } = await import('../src/judge-files.ts');

const argv = process.argv.slice(2);
const USAGE_CMD = 'npm run judge-setup';
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), `${keep(USAGE_CMD)} [-- --model ${t('usage.argName')}]`]] },
  t('judgeSetup.help', keep('GitHub'), keep('Hugging Face'), DEFAULT_JUDGE_MODEL),
  { title: t('usage.options'), rows: [[`--model ${t('usage.argName')}`, t('judgeSetup.modelHelp', Object.keys(JUDGE_MODELS).join(', '))]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail } = report(process.stderr);
const tout = term(process.stdout);
const RERUN = USAGE_CMD;

let name = DEFAULT_JUDGE_MODEL;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--model') fail(t('usage.unknownArg', argv[i]), t('modelSetup.onlyModel'), [RERUN]);
  const next = argv[++i];
  if (!next || !Object.hasOwn(JUDGE_MODELS, next)) fail(t('modelSetup.modelMissing', Object.keys(JUDGE_MODELS).join(', ')), [RERUN]);
  name = next;
}
const build = LLAMA_BUILDS[`${process.platform}-${process.arch}`];
const model = JUDGE_MODELS[name];

const TOTAL = 3;
const step = (n, title, detail) => console.log(`\n${tout.bold(`[${n}/${TOTAL}] ${title}`)}${detail ? `  ${tout.dim(detail)}` : ''}`);

console.log(tout.bold(t('judgeSetup.title')));
if (!build) fail(t('judgeSetup.unsupported', `${process.platform}-${process.arch}`));

const dir = judgeDir();
// The owner's only, made so or narrowed if made before: the socket's folder is the server's to write.
for (const d of [dir, join(dir, 'models'), judgeRunDir(dir)]) {
  mkdirSync(d, { recursive: true, mode: 0o700 });
  chmodSync(d, 0o700);
}

// Progress every 5% on a terminal: a model is gigabytes.
const progress = (size) => {
  if (!process.stdout.isTTY) return undefined;
  let shown = -1;
  return (bytes) => {
    const pct = Math.floor((bytes / size) * 20) * 5;
    if (pct === shown) return;
    shown = pct;
    process.stdout.write(`\r  ${t('judgeSetup.progress', pct, Math.round(bytes / 1e6), Math.round(size / 1e6))}`);
    if (bytes === size) process.stdout.write('\n');
  };
};
const fetched = async (f, path) => {
  try {
    await fetchPinned(f, path, { progress: progress(f.size) });
  } catch (err) {
    if (process.stdout.isTTY) process.stdout.write('\n');
    if (!(err instanceof ModelFetchError)) throw err;
    fail(t('judgeSetup.fetchFailed', err.message), t('setup.reportIfAgain'), [RERUN]);
  }
};

// The build: its archive's hash is kept beside the folder it was unpacked into, so a build already
// there is not fetched again (the archive itself is not kept).
step(1, t('judgeSetup.stepBuild'), `llama.cpp ${LLAMA_BUILD} (MIT)`);
const exe = judgeExe(dir);
const buildDir = join(dir, `llama-${LLAMA_BUILD}`);
const stamp = join(dir, `llama-${LLAMA_BUILD}.sha256`);
const unpacked = () => {
  try {
    return existsSync(exe) && readFileSync(stamp, 'utf8').trim() === build.sha256;
  } catch {
    return false;
  }
};
if (unpacked()) console.log(`  ${t('modelSetup.allKept')}`);
else {
  const archive = join(dir, 'llama.tar.gz');
  await fetched(build, archive);
  const into = join(dir, 'unpack');
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { mode: 0o700 });
  try {
    execFileSync('tar', ['-xzf', archive, '-C', into], { stdio: ['ignore', 'ignore', 'inherit'] });
  } catch {
    // fail exits: the finally below would not run.
    rmSync(into, { recursive: true, force: true });
    rmSync(archive, { force: true });
    fail(t('judgeSetup.unpackFailed'), [RERUN]);
  } finally {
    rmSync(archive, { force: true });
  }
  if (!existsSync(join(into, `llama-${LLAMA_BUILD}`, 'llama-server'))) fail(t('judgeSetup.unpackFailed'), [RERUN]);
  rmSync(stamp, { force: true });
  rmSync(buildDir, { recursive: true, force: true });
  renameSync(join(into, `llama-${LLAMA_BUILD}`), buildDir);
  rmSync(into, { recursive: true, force: true });
  writeFileSync(stamp, `${build.sha256}\n`, { mode: 0o600 });
  console.log(`  ${tilde(buildDir)}`);
}

step(2, t('judgeSetup.stepModel'), `${name} (${model.license})`);
const modelFile = judgeModelFile(name, dir);
console.log(`  ${t('judgeSetup.checking')}`);
if (await matchesPinned(modelFile, model.file)) console.log(`  ${t('modelSetup.allKept')}`);
else {
  await fetched(model.file, modelFile);
  console.log(`  ${tilde(modelFile)}`);
}

step(3, t('setup.stepSandbox'), t('judgeSetup.sandboxDetail'));
const run = judgeRunDir(dir);
const launch = () => judgeLaunch({ exe, model: modelFile, run, threads: judgeThreads(cpus().length) });
const first = launch();
if ('why' in first) fail(t('judgeSetup.notLaunched', first.why, 'folder' in first ? first.folder : ''), [RERUN]);
const server = new JudgeServer({ launch, socket: join(run, JUDGE_SOCKET), log: (line) => console.error(line) });
// Ctrl-C here would leave a multi-GB server behind on macOS, which has no die-with-parent.
const stop = () => {
  server.close();
  process.exit(130);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const reply = await server.post('/completion', { prompt: 'OK', n_predict: 1 });
process.off('SIGINT', stop);
process.off('SIGTERM', stop);
server.close();
if ('error' in reply) fail(t('judgeSetup.notReady', reply.error), [RERUN]);
chooseJudgeModel(name, dir);
console.log(`${tout.green('✓')} ${t('judgeSetup.ready')}  ${tout.dim(tilde(modelFile))}`);
for (const l of tout.wrap(t('judgeSetup.next'), 2)) console.log(`\n  ${l}`);
