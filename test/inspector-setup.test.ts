import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from './tmp.ts';

// `npm run inspector-setup` in a made-up home, with no uv on PATH and a shell script standing in
// for both the base python and the venv's: it answers --version, the version check, -m venv/pip,
// and the inspector's ping with $REPLY_LINE. Nothing is installed or downloaded.
const FAKE_PYTHON = `#!/bin/sh
case "$1" in
  --version) echo "Python $FAKE_VERSION"; exit 0;;
  -c) echo "$FAKE_VERSION"; exit 0;;
  -m) exit 0;;
  -I) read line; printf '%s\\n' "$REPLY_LINE"; exit 0;;
esac
exit 9
`;

function setup(opts: { reply?: string; version?: string; config?: object; args?: string[] } = {}) {
  const home = tempDir();
  const bin = join(home, 'bin');
  const venvBin = join(home, '.local', 'state', 'trustbutmask', 'inspector', 'bin');
  mkdirSync(bin);
  mkdirSync(venvBin, { recursive: true });
  for (const f of [join(bin, 'python3'), join(venvBin, 'python')]) {
    writeFileSync(f, FAKE_PYTHON);
    chmodSync(f, 0o755);
  }
  const config = join(home, 'config.json');
  if (opts.config) writeFileSync(config, JSON.stringify(opts.config));
  const script = fileURLToPath(new URL('../scripts/inspector-setup.mjs', import.meta.url));
  const env = {
    HOME: home,
    TRUSTBUTMASK_TEST_LANGUAGE: 'ko',
    XDG_CONFIG_HOME: join(home, '.config'),
    PATH: bin,
    TRUSTBUTMASK_CONFIG: config,
    FAKE_VERSION: opts.version ?? '3.12.1',
    REPLY_LINE: opts.reply ?? '{"id":0,"ready":true}',
    TRUSTBUTMASK_TEST_SANDBOX_STEP: 'unsandboxed',
  };
  return spawnSync(process.execPath, [script, ...(opts.args ?? ['--python', join(bin, 'python3')])], { encoding: 'utf8', env, timeout: 20_000 });
}

test('inspector-setup: step headers stand out from the tools, then one done line saying what happens to files', () => {
  const r = setup();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\n\[1\/4\] Python 환경 {2}~\/\.local\/state\/trustbutmask\/inspector \(~\/bin\/python3 3\.12\.1, venv\)\n/);
  assert.match(r.stdout, /\n\[2\/4\] 패키지 /);
  assert.match(r.stdout, /\n\[3\/4\] OCR 모델 /);
  assert.match(r.stdout, /\n\[4\/4\] 샌드박스 /);
  assert.match(r.stdout, /\n✓ OCR 검사기 준비됨 {2}~\/\.local\/state\/trustbutmask\/inspector\n/);
  assert.match(r.stdout, /빼고 보냅니다\./);
});

test('inspector-setup: the done line follows the config the proxy reads', () => {
  const block = setup({ config: { inspectBinary: 'block' } });
  assert.equal(block.status, 0, block.stderr);
  assert.match(block.stdout, /요청은 차단합니다\./);
  assert.doesNotMatch(block.stdout, /빼고 보냅니다/);
  const off = setup({ config: { inspectBinary: 'off' } });
  assert.equal(off.status, 0, off.stderr);
  assert.match(off.stderr, /^! 설정의 inspectBinary가 "off"라 TrustButMask는 이 OCR 검사기를 쓰지 않습니다\.\n/);
  assert.doesNotMatch(off.stdout, /보냅니다|차단합니다/);
  const closed = setup({ config: { allowBinary: false } });
  assert.match(closed.stdout, /allowBinary가 false라/);
});

test('inspector-setup: a line that is not JSON fails with a message, not a stack trace', () => {
  const r = setup({ reply: 'Traceback (most recent call last):' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^✗ OCR 검사기가 알 수 없는 응답을 보냈습니다\.\n {2}받은 줄: Traceback/);
  assert.doesNotMatch(r.stderr, /SyntaxError|at JSON\.parse/);
  assert.match(r.stderr, /\n {4}npm run inspector-setup -- --python \S+\n/);
});

test('inspector-setup: models that did not download are named', () => {
  const r = setup({ reply: '{"id":0,"error":"models-missing"}' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^✗ OCR 모델을 받지 못했습니다\./);
});

test('inspector-setup: a --python that is not there is named, with a rerun command on its own line', () => {
  for (const name of ['python3.99', '/nonexistent/python3.12']) {
    const r = setup({ args: ['--python', name] });
    assert.equal(r.status, 1);
    assert.equal(r.stderr.split('\n')[0], `✗ --python으로 지정한 Python(${name})을 찾을 수 없습니다.`);
    assert.match(r.stderr, /\n {4}npm run inspector-setup -- --python python3\.12\n/);
  }
  const old = setup({ version: '3.9.6' });
  assert.equal(old.status, 1);
  assert.match(old.stderr, /^✗ Python 3\.11 이상이 필요합니다\(~\/bin\/python3: 3\.9\.6\)\./);
});

test('inspector-setup: --python without a value and unknown options are refused before anything runs', () => {
  const bare = setup({ args: ['--python'] });
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /^✗ --python 다음에/);
  const typo = setup({ args: ['--pyton', '3.12'] });
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /^✗ 모르는 옵션입니다: --pyton\n/);
  assert.equal(typo.stdout, '');
});

test('inspector-setup: a --python that does not answer like Python is named, not a stack trace', () => {
  const r = setup({ version: 'not a version' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^✗ .*python3에서 Python 버전을 알 수 없습니다\./m);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});

test('inspector-setup: the rerun command keeps the --python it was given', () => {
  const r = setup({ reply: 'not json' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\n {4}npm run inspector-setup -- --python \S+\/bin\/python3\n/);
});
