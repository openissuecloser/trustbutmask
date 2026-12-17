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

// Before any .ts import: on an old Node they fail with errors that do not name the cause.
checkNode();
// Before anything is written: under sudo it would land in root's home or as root-owned files in the user's.
checkUser();
const { printUsage } = await import('./help.ts');
const { defaultConfigPath, defaultInspectorVenv, readConfig } = await import('../src/config.ts');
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
  { indent: 0, gap: 1, rows: [['사용법:', `${keep(USAGE_CMD)} ${USAGE_CMD.startsWith('npm ') ? '[-- --python <python>]' : '[--python <python>]'}`]] },
  `이미지·PDF의 글자를 읽는 OCR 검사기를 설치합니다(설정 inspectBinary). ${keep(tilde(defaultInspectorVenv()))}에 Python 가상 환경을 만들어 버전과 해시를 고정한 패키지를 설치하고, OCR 모델을 미리 받은 뒤 TrustButMask와 같은 샌드박스에서 한 번 띄워 확인합니다. uv가 있으면 uv를, 없으면 ${keep('python3 -m venv')}와 pip를 씁니다. uv 없이 설치할 때 Python 환경이 이미 있으면 그대로 씁니다.`,
  { title: '옵션', rows: [['--python <python>', '쓸 Python(3.11 이상)을 이름이나 경로로 정합니다(uv가 있으면 3.12 같은 버전으로도 정할 수 있습니다)']] },
]);
if (printUsage(argv, HELP)) process.exit(0);

const { fail, warn } = report(process.stderr);
const tout = term(process.stdout);
// The usage line's command: npm needs `--` before the options, the trustbutmask command does not.
const withArgs = (args) => `${USAGE_CMD}${USAGE_CMD.startsWith('npm ') ? ' --' : ''} ${args}`;
let RERUN = USAGE_CMD;
const WITH_PYTHON = withArgs('--python python3.12');
// inspector.py warm_up: a set-up engine that reads nothing is not fixed by setting up again.
const CHECK_LINE_HINT = "위에 'did not read its check line'이 보이면 OCR 엔진이 시험 줄의 숫자를 읽지 못한 것입니다. 다시 실행해도 같으면 프로젝트에 알려 주세요.";

let pyArg;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--python') fail(`모르는 ${argv[i].startsWith('-') ? '옵션' : '인자'}입니다: ${argv[i]}`, '쓸 수 있는 옵션은 --python(쓸 Python 지정)뿐입니다.', [WITH_PYTHON]);
  pyArg = argv[++i];
  if (!pyArg || pyArg.startsWith('-')) fail('--python 다음에 쓸 Python의 이름이나 경로를 적으세요.', [WITH_PYTHON]);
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
const notFound = () => fail(`--python으로 지정한 Python(${tilde(pyArg)})을 찾을 수 없습니다.`, '이름이나 경로를 확인한 뒤 다시 실행하세요.', [WITH_PYTHON]);
// A path is checked before anything is written; a bare name or a version (uv: 3.12) when it is used.
if (pyArg?.includes('/') && !existsSync(pyArg)) notFound();

const TOTAL = 4;
/** A step header, so our lines stand out among uv's and pip's own output. */
function step(n, title, detail) {
  console.log(`\n${tout.bold(`[${n}/${TOTAL}] ${title}`)}${detail ? `  ${tout.dim(detail)}` : ''}`);
}
// The tool's own error is already on the screen (stdio inherited): what failed on top, no stack trace.
const run = (cmd, args, what, more = [], env = {}) => {
  try {
    execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  } catch {
    fail(`${what} 위의 오류를 확인하세요.`, ...more, [RERUN]);
  }
};
const VENV_FAIL = 'Python 환경을 만들지 못했습니다.';
const PIP_FAIL = '패키지를 설치하지 못했습니다.';

console.log(tout.bold('TrustButMask OCR 검사기 설치'));
// The state folder before uv or venv makes it with the umask's mode. A failure here shows as the venv step's.
try {
  makeStateDir(dirname(venv));
} catch {}
if (has('uv')) {
  step(1, 'Python 환경', `${tilde(venv)} (uv)`);
  const hint = pyArg ? [`--python으로 지정한 Python(${tilde(pyArg)})을 uv가 찾지 못했다면 이름이나 버전을 바꿔 다시 실행하세요.`, [WITH_PYTHON]] : [];
  run('uv', ['venv', '--allow-existing', '--python', pyArg ?? '3.12', venv], VENV_FAIL, hint);
  step(2, '패키지', 'inspector/requirements.txt');
  run('uv', ['pip', 'install', '--require-hashes', '--only-binary', ':all:', '-r', requirements], PIP_FAIL, [], { VIRTUAL_ENV: venv });
} else {
  const base = pyArg ?? 'python3';
  if (!has(base)) {
    if (pyArg) notFound();
    fail('uv도 python3도 찾을 수 없습니다.', 'uv(https://docs.astral.sh/uv/)나 Python 3.11 이상을 설치한 뒤 다시 실행하세요. uv는 맞는 Python을 직접 받아 옵니다.', [RERUN]);
  }
  let version = '';
  try {
    version = execFileSync(base, ['-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    /* below */
  }
  // Not a Python (--python node), or one that fails to start.
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`${tilde(base)}에서 Python 버전을 알 수 없습니다. Python이 맞는지 확인하세요.`, [WITH_PYTHON]);
  const [major, minor] = version.split('.').map(Number);
  if (major < 3 || (major === 3 && minor < 11)) {
    fail(`Python 3.11 이상이 필요합니다(${tilde(base)}: ${version}).`, 'uv를 설치하거나, 3.11 이상을 --python으로 지정해 다시 실행하세요.', [WITH_PYTHON]);
  }
  step(1, 'Python 환경', `${tilde(venv)} (${tilde(base)} ${version}, venv)`);
  if (existsSync(python)) console.log('Python 환경이 이미 있어 그대로 씁니다.');
  else run(base, ['-m', 'venv', venv], VENV_FAIL);
  step(2, '패키지', 'inspector/requirements.txt');
  run(python, ['-m', 'pip', 'install', '--require-hashes', '--only-binary', ':all:', '-r', requirements], PIP_FAIL);
}

step(3, 'OCR 모델', 'OCR 검사기를 한 번 띄워 받습니다. 처음에는 수십 MB를 내려받습니다.');
// Outside the sandbox: the models are downloaded now, and the proxy's sandbox has no network.
ping(python, ['-I', join(root, 'inspector', 'inspector.py')], process.env, [], (error) => {
  if (error === 'models-missing') fail('OCR 모델을 받지 못했습니다. 위의 오류를 확인하세요.', '인터넷에 연결된 상태에서 다시 실행하세요.', [RERUN]);
  if (error === 'unavailable') fail('OCR 검사기에 필요한 패키지가 빠졌거나 OCR이 시험 글자를 읽지 못했습니다. 위의 오류를 확인하세요.', '패키지가 빠졌다면 다시 실행해 설치합니다.', CHECK_LINE_HINT, [RERUN]);
  fail(`OCR 검사기가 준비되지 않았습니다${error ? `(${error})` : ''}. 위의 오류를 확인하세요.`, [RERUN]);
}, sandboxed);

/**
 * Step 4: the same start the proxy makes (src/sandbox.ts), with a port listening for the
 * inspector's check that it cannot connect out: it must answer ready from inside the sandbox.
 */
function sandboxed() {
  step(4, '샌드박스', 'TrustButMask처럼 네트워크·쓰기·홈 폴더를 막은 채 띄워 봅니다.');
  // The tests (test/inspector-setup.test.ts) run where nothing may listen nor nest a sandbox
  // (Claude Code's own): their fake python answers the ping as it is, with no sandbox around it.
  if (process.env.TRUSTBUTMASK_TEST_SANDBOX_STEP === 'unsandboxed') {
    check({ command: python, args: ['-I', join(root, 'inspector', 'inspector.py')], env: process.env }, () => {});
    return;
  }
  const listener = createServer((s) => s.destroy());
  listener.on('error', (err) => fail(`샌드박스를 확인할 포트를 열지 못했습니다(${err.code ?? err.name}).`, [RERUN]));
  listener.listen(0, '127.0.0.1', () => {
    const run = inspectorLaunch({ python, repo: root, port: listener.address().port, env: process.env });
    if ('why' in run) fail(`${launchProblemText(run)}.`, '설치한 뒤 다시 실행하세요.', [RERUN]);
    check(run, () => listener.close());
  });
}

// bwrap that cannot make its namespaces says so on stderr (above) and exits before the ping.
const BWRAP_HINT = [
  'Linux에서 bubblewrap이 뜨지 못했다면(위에 "setting up uid map", "No permissions to create new namespace", "Operation not permitted"), 이 시스템이 일반 사용자의 사용자 네임스페이스를 막고 있는 것입니다.',
  'Ubuntu 23.10 이후는 AppArmor가 막습니다. 배포판의 bubblewrap 패키지(/usr/bin/bwrap)를 쓰고 있는지, 관리자가 kernel.apparmor_restrict_unprivileged_userns나 user.max_user_namespaces를 0으로 두지 않았는지 확인하세요.',
];

function check(run, closing) {
  const hint = process.platform === 'linux' ? BWRAP_HINT : [];
  ping(run.command, run.args, run.env, hint, (error) => {
    closing();
    fail(`샌드박스 안에서 OCR 검사기가 준비되지 않았습니다${error ? `(${error})` : ''}. 위의 오류를 확인하세요.`, "위에 'the sandbox does not block'이 보이면 샌드박스가 막아야 할 것을 막지 못한 것입니다. 다시 실행해도 같으면 프로젝트에 알려 주세요.", CHECK_LINE_HINT, [RERUN]);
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
  proc.on('error', (err) => fail(`OCR 검사기를 띄우지 못했습니다(${err.code ?? err.name}).`, [RERUN]));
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
      fail('OCR 검사기가 알 수 없는 응답을 보냈습니다.', `받은 줄: ${line.slice(0, 200)}`, '다시 실행해도 같으면 프로젝트에 알려 주세요.', [RERUN]);
    }
    if (reply?.ready !== true) failed(typeof reply?.error === 'string' ? reply.error : undefined);
    else proc.once('close', ready); // after it exits: the next step starts another
  });
  proc.on('exit', (code) => {
    if (!answered) fail(`OCR 검사기가 응답 없이 끝났습니다(종료 코드 ${code}). 위의 오류를 확인하세요.`, ...hint, [RERUN]);
  });
  proc.stdin.write(JSON.stringify({ id: 0, ping: true }) + '\n');
}

/** What the proxy now does with images and PDFs, from the config it reads (src/server.ts), else in general. */
function done() {
  console.log(`\n${tout.green('✓')} OCR 검사기 준비됨  ${tout.dim(tilde(venv))}`);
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
    const more = installed && svc ? [['다시 시작', svc.hint.restart]] : [];
    warn(`설정의 inspectBinary가 "off"라 TrustButMask는 이 OCR 검사기를 쓰지 않습니다.`, `쓰려면 ${tilde(configPath)}에서 inspectBinary를 빼거나 "strip"으로 바꾼 뒤 TrustButMask를 다시 시작하세요.`, ...more);
    return;
  }
  say(
    mode === 'strip'
      ? '이제 이미지·PDF 속 글자를 읽습니다. 마스킹할 값이 보이는 파일은 빼고 보냅니다.'
      : mode === 'block'
        ? '이제 이미지·PDF 속 글자를 읽습니다. 마스킹할 값이 보이는 파일이 든 요청은 차단합니다.'
        : '이제 이미지·PDF 속 글자를 읽습니다. 마스킹할 값이 보이는 파일은 설정(inspectBinary)에 따라 빼고 보내거나 요청을 차단합니다.',
  );
  if (cfg?.allowBinary === false) say('다만 설정의 allowBinary가 false라 지금은 이미지·PDF가 든 요청을 모두 차단합니다. 대시보드 설정에서 이미지·PDF를 켜면 검사해서 보냅니다.');
  say('실행 중인 TrustButMask도 다음 파일부터 씁니다. 다시 시작하지 않아도 됩니다.');
}
