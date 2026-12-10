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
  { indent: 0, gap: 1, rows: [['사용법:', `${keep(USAGE_CMD)} ${USAGE_CMD.startsWith('npm ') ? '[-- --model <이름>]' : '[--model <이름>]'}`]] },
  `AI 관찰 모드의 탐지 모델을 설치합니다. OCR 검사기를 먼저 설치해야 합니다(${keep(hint('inspector-setup', 'npm run inspector-setup'))}). ${keep('Hugging Face')}에서 고정한 버전의 모델 파일을 받아 SHA-256을 확인하고, TrustButMask와 같은 샌드박스에서 모델마다 한 번 띄워 확인합니다. 기본은 두 모델을 모두 설치합니다: ${DEFAULT_SHADOW_MODEL}(사람 이름·주소·조직 이름), ${SECOND_SHADOW_MODEL}(비밀번호·키·내부 번호).`,
  { title: '옵션', rows: [['--model <이름>', `한 모델만 설치합니다(${Object.keys(SHADOW_MODELS).join(', ')})`]] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail } = report(process.stderr);
const tout = term(process.stdout);
const RERUN = USAGE_CMD;

// Both models by default: the first (names, addresses, organizations) and the second (secrets and
// internal numbers, about 300MB to fetch and 950MB in memory when it runs). --model sets up one.
let names = [DEFAULT_SHADOW_MODEL, SECOND_SHADOW_MODEL];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--model') fail(`모르는 ${argv[i].startsWith('-') ? '옵션' : '인자'}입니다: ${argv[i]}`, '쓸 수 있는 옵션은 --model(모델 이름)뿐입니다.', [RERUN]);
  const name = argv[++i];
  if (!name || !Object.hasOwn(SHADOW_MODELS, name)) fail(`--model 다음에 모델 이름을 적으세요: ${Object.keys(SHADOW_MODELS).join(', ')}`, [RERUN]);
  names = [name];
}
const root = fileURLToPath(new URL('..', import.meta.url));
const venv = defaultInspectorVenv();
const python = join(venv, 'bin', 'python');

const TOTAL = 3;
const step = (n, title, detail) => console.log(`\n${tout.bold(`[${n}/${TOTAL}] ${title}`)}${detail ? `  ${tout.dim(detail)}` : ''}`);

console.log(tout.bold('TrustButMask AI 관찰 모드 탐지 모델 설치'));
if (!existsSync(python)) fail('OCR 검사기가 설치되어 있지 않습니다. 탐지 모델은 그 Python 환경과 샌드박스를 함께 씁니다.', '먼저 설치한 뒤 다시 실행하세요.', [hint('inspector-setup', 'npm run inspector-setup')], [RERUN]);

step(1, '패키지', 'inspector/requirements-shadow.txt (tokenizers)');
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
    fail('OCR 검사기의 Python 환경에 pip가 없습니다(uv로 만든 환경일 수 있습니다).', 'uv를 설치하거나 pip를 넣은 뒤 다시 실행하세요.', [`${python} -m ensurepip`], [RERUN]);
  }
}
try {
  // --no-deps: the file pins tokenizers alone (its Hub client is for downloads, not used here;
  // uv or pip may warn that huggingface-hub is missing, which is harmless).
  if (has('uv')) execFileSync('uv', ['pip', 'install', '--no-deps', '--require-hashes', '--only-binary', ':all:', '-r', requirements], { stdio: 'inherit', env: { ...process.env, VIRTUAL_ENV: venv } });
  else execFileSync(python, ['-m', 'pip', 'install', '--no-deps', '--require-hashes', '--only-binary', ':all:', '-r', requirements], { stdio: 'inherit' });
} catch {
  fail('패키지를 설치하지 못했습니다. 위의 오류를 확인하세요.', [RERUN]);
}

step(2, '모델 파일', names.length > 1 ? '두 모델을 받습니다. 두 번째(비밀번호·키·내부 번호)는 약 300MB입니다.' : '');
for (const name of names) {
  const spec = SHADOW_MODELS[name];
  const dir = shadowModelDir(name);
  console.log(`${spec.name} (${spec.license}) → ${tilde(dir)}`);
  try {
    const got = await fetchModel(spec, dir, { kept: (f) => console.log(`  ${f.to}  ${tout.dim(`${(f.size / 1e6).toFixed(1)}MB, 해시 일치`)}`) });
    if (!got) console.log('  이미 받아 두었습니다(해시 일치).');
  } catch (err) {
    if (!(err instanceof ModelFetchError)) throw err;
    fail(`모델을 받지 못했습니다: ${err.message}.`, '다시 실행해도 같으면 프로젝트에 알려 주세요.', [RERUN]);
  }
}

step(3, '샌드박스', 'TrustButMask처럼 네트워크·쓰기·홈 폴더를 막은 채 띄워 봅니다.');
const listener = createServer((s) => s.destroy());
listener.on('error', (err) => fail(`샌드박스를 확인할 포트를 열지 못했습니다(${err.code ?? err.name}).`, [RERUN]));
listener.listen(0, '127.0.0.1', async () => {
  for (const name of names) {
    const dir = shadowModelDir(name);
    const run = inspectorLaunch({ python, repo: root, port: listener.address().port, env: process.env, script: 'shadow.py', reads: [dir], vars: { TRUSTBUTMASK_SHADOW_MODEL: dir, TRUSTBUTMASK_SHADOW_KINDS: SHADOW_MODELS[name].kinds } });
    if ('why' in run) fail(`${launchProblemText(run)}.`, [RERUN]);
    const error = await new Promise((done) => ping(run, done));
    if (error === 'models-missing') fail('탐지 모델 파일을 읽지 못했습니다. 위의 오류를 확인하세요.', '다시 실행하면 파일을 다시 확인합니다.', [RERUN]);
    if (error === 'unavailable') fail('탐지 모델에 필요한 패키지가 빠졌거나 샌드박스가 막아야 할 것을 막지 못했습니다. 위의 오류를 확인하세요.', [RERUN]);
    if (error) fail(`샌드박스 안에서 탐지 모델이 준비되지 않았습니다(${error}). 위의 오류를 확인하세요.`, [RERUN]);
    console.log(`${tout.green('✓')} 탐지 모델 준비됨  ${tout.dim(tilde(dir))}`);
  }
  listener.close();
  const second = names.includes(SECOND_SHADOW_MODEL);
  for (const l of tout.wrap(`켜려면 설정에 "shadowMode": true를 넣고 TrustButMask를 다시 시작하세요(${second ? '이미 켜 두었어도 비밀번호·키·내부 번호를 찾는 두 번째 모델은 다시 시작해야 씁니다' : '이미 켜 두었으면 다시 시작하지 않아도 다음 글부터 읽습니다'}).`, 2)) console.log(`\n  ${l}`);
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
      return done('알 수 없는 응답');
    }
    done(reply?.ready === true ? undefined : typeof reply?.error === 'string' ? reply.error : '알 수 없는 응답');
  });
  // close, not exit: after stdout is read, so an answer written just before exiting is not lost.
  proc.on('close', (code) => {
    if (!answered) done(`응답 없이 끝남, 종료 코드 ${code}`);
  });
  proc.stdin.write(JSON.stringify({ id: 0, ping: true }) + '\n');
}
