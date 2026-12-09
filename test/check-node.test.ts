import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { nodeInstallCommands, regexModifiersWork, tooOld } from '../scripts/check-node.mjs';

test('Node version floor: 24.12 (25 from 25.4), with or without a leading v', () => {
  for (const v of ['18.20.0', '22.18.0', '23.6.0', '23.11.1', 'v24.0.0', '24.11.1', '25.0.0', '25.3.0']) assert.equal(tooOld(v), true, v);
  for (const v of ['24.12.0', 'v24.22.3', '25.4.0', '25.9.0', 'v26.13.1', '100.0.0']) assert.equal(tooOld(v), false, v);
});

test('the running Node applies a regex modifier to every alternative (the bug the floor stands for)', () => {
  assert.equal(regexModifiersWork(), true);
});

test('check-node.mjs run directly passes on the running Node', () => {
  execFileSync(process.execPath, [new URL('../scripts/check-node.mjs', import.meta.url).pathname]);
});

/** A folder with stand-ins for these commands, for PATH. */
function bin(root: string, names: string[]) {
  const dir = join(root, 'bin');
  mkdirSync(dir, { recursive: true });
  for (const n of names) {
    writeFileSync(join(dir, n), '#!/bin/sh\n');
    chmodSync(join(dir, n), 0o755);
  }
  return dir;
}

test('too old: a title, the path under ~, the install commands of the tools found here and the install rerun for the service', () => {
  const root = mkdtempSync(join(tmpdir(), 'trustbutmask-node-'));
  try {
    const script = new URL('../scripts/check-node.mjs', import.meta.url).href;
    const env = { HOME: dirname(dirname(process.execPath)), PATH: bin(root, ['fnm', 'brew']) };
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(script)}).then((m) => m.checkNode('22.18.0'))`], { encoding: 'utf8', env });
    assert.equal(r.status, 1);
    const lines = r.stderr.split('\n');
    assert.equal(lines[0], '✗ TrustButMask는 Node 24.12 이상이 필요합니다(25는 25.4 이상). 지금 Node는 22.18.0입니다.');
    assert.equal(lines[1], `  경로 ~/${basename(dirname(process.execPath))}/${basename(process.execPath)}`);
    for (const cmd of ['fnm install --lts', 'brew install node']) assert.ok(lines.includes(`    ${cmd}`), cmd);
    assert.ok(!lines.includes('    nvm install --lts'), 'no nvm here');
    assert.match(r.stderr, /\n {4}node \/\S+\/scripts\/install\.mjs\n$/);
    // It knows no profile: the rerun's flags and env are where the install left them.
    assert.match(r.stderr, /--no-service·--dev[^\n]*~\/\.local\/state\/trustbutmask\/installed-run\*\.json에 남아 있습니다/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Node install commands: only the version managers found here; none points at nodejs.org, on Linux past the old apt package', () => {
  const root = mkdtempSync(join(tmpdir(), 'trustbutmask-node-'));
  try {
    const home = join(root, 'home');
    mkdirSync(home);
    assert.deepEqual(nodeInstallCommands({ env: { PATH: bin(root, ['brew']) }, home }), ['brew install node']);
    assert.deepEqual(nodeInstallCommands({ env: { PATH: '', NVM_DIR: join(home, '.nvm') }, home }), ['nvm install --lts']);
    mkdirSync(join(home, '.nvm'));
    writeFileSync(join(home, '.nvm', 'nvm.sh'), '');
    assert.deepEqual(nodeInstallCommands({ env: { PATH: '' }, home }), ['nvm install --lts'], 'nvm without NVM_DIR in this shell');
    rmSync(join(home, '.nvm'), { recursive: true });
    assert.deepEqual(nodeInstallCommands({ env: { PATH: '' }, home }), []);
    const script = new URL('../scripts/check-node.mjs', import.meta.url).href;
    const run = (platform: string) => spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(script)}).then((m) => m.checkNode('22.18.0', { env: {}, home: ${JSON.stringify(home)}, platform: ${JSON.stringify(platform)} }))`], { encoding: 'utf8' }).stderr;
    assert.match(run('darwin'), /https:\/\/nodejs\.org/);
    assert.doesNotMatch(run('darwin'), /apt/);
    assert.match(run('linux'), /배포판 패키지\(apt·dnf\)의 nodejs는 대개 너무 오래돼/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
