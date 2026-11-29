// Sets up the inspector (config "inspectBinary"): a Python venv with the packages of
// inspector/requirements.txt (exact versions, hashes checked, wheels only), then one start of the
// inspector so the OCR models are downloaded now (RapidOCR checks their SHA-256) and not on the
// first file. The proxy itself keeps no dependencies: only this venv has them.
//
//   npm run inspector-setup [-- --python <python3.11+>]
//
// Uses uv when it is installed (it can fetch a Python too), else python3 -m venv and pip.
// The venv goes to ~/.local/state/trustbutmask/inspector (TRUSTBUTMASK_INSPECTOR_PYTHON points the
// proxy at another python instead).

import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const venv = join(homedir(), '.local', 'state', 'trustbutmask', 'inspector');
const python = join(venv, 'bin', 'python');
const requirements = join(root, 'inspector', 'requirements.txt');
const argv = process.argv.slice(2);
const pyArg = argv.indexOf('--python') >= 0 ? argv[argv.indexOf('--python') + 1] : undefined;

const has = (cmd) => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
function fail(msg) {
  console.error(`[fatal] ${msg}`);
  process.exit(1);
}
// The tool's own error is already on the screen (stdio inherited): one line on top, no stack trace.
const run = (cmd, args, env) => {
  try {
    execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  } catch {
    fail(`${cmd} ${args[0]}이(가) 실패했습니다. 위의 오류를 확인하세요.`);
  }
};

if (has('uv')) {
  console.log(`uv로 ${venv}에 Python 환경을 만듭니다.`);
  run('uv', ['venv', '--allow-existing', '--python', pyArg ?? '3.12', venv]);
  run('uv', ['pip', 'install', '--require-hashes', '--only-binary', ':all:', '-r', requirements], { VIRTUAL_ENV: venv });
} else {
  const base = pyArg ?? 'python3';
  if (!has(base)) fail('uv도 python3도 없습니다. uv(https://docs.astral.sh/uv/)나 Python 3.11 이상을 설치한 뒤 다시 실행하세요.');
  const ok = execFileSync(base, ['-c', 'import sys; print(int(sys.version_info >= (3, 11)))'], { encoding: 'utf8' }).trim() === '1';
  if (!ok) fail(`${base}가 3.11보다 낮습니다. --python으로 3.11 이상을 지정하거나 uv를 설치하세요.`);
  console.log(`${base} -m venv로 ${venv}에 Python 환경을 만듭니다.`);
  if (!existsSync(python)) run(base, ['-m', 'venv', venv]);
  run(python, ['-m', 'pip', 'install', '--require-hashes', '--only-binary', ':all:', '-r', requirements]);
}

console.log('검사 프로그램을 한 번 띄워 OCR 모델을 받습니다(처음에는 수십 MB를 내려받습니다).');
const proc = spawn(python, ['-I', join(root, 'inspector', 'inspector.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
proc.stdout.setEncoding('utf8');
let out = '';
proc.stdout.on('data', (c) => {
  out += c;
  if (!out.includes('\n')) return;
  const reply = JSON.parse(out.slice(0, out.indexOf('\n')));
  proc.stdin.end();
  if (reply.ready !== true) fail('검사 프로그램이 준비되지 않았습니다. 위의 오류를 확인하세요.');
  console.log('준비됐습니다. 프록시를 다시 시작하세요. 이미지·PDF를 보내려면 대시보드 설정에서 이미지·PDF 보내기를 켜거나 설정에 "allowBinary": true를 넣습니다.');
});
proc.on('exit', (code) => {
  if (!out.includes('\n')) fail(`검사 프로그램이 응답 없이 끝났습니다(종료 코드 ${code}).`);
});
proc.stdin.write(JSON.stringify({ id: 0, ping: true }) + '\n');
