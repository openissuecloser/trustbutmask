import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { nodeInstallCommands, regexModifiersFixed, regexModifiersWork, tooOld } from '../scripts/check-node.mjs';

// The children's own HOME: the language comes from the home's state folder (hooks/i18n.mjs), not the real one's.
const ownHome = mkdtempSync(join(tmpdir(), 'tbm-check-node-'));
after(() => rmSync(ownHome, { recursive: true, force: true }));
const OWN_HOME = { ...process.env, HOME: ownHome };

test('Node version floor: 24.12 (25 from 25.4), with or without a leading v', () => {
  for (const v of ['18.20.0', '22.18.0', '23.6.0', '23.11.1', 'v24.0.0', '24.11.1', '25.0.0', '25.3.0']) assert.equal(tooOld(v), true, v);
  for (const v of ['24.12.0', 'v24.22.3', '25.4.0', '25.9.0', 'v26.13.1', '100.0.0']) assert.equal(tooOld(v), false, v);
});

test('the running Node applies a regex modifier to every alternative (the bug the floor stands for)', () => {
  assert.equal(regexModifiersWork(), true);
});

test('the rest of the modifier bug: seen as fixed from Node 26.14.0 (earlier ones may or may not have it backported)', () => {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > 26 || (major === 26 && minor >= 14)) assert.equal(regexModifiersFixed(), true);
  else assert.equal(typeof regexModifiersFixed(), 'boolean');
});

test('a Node with the rest of the modifier bug: install and the server warn (user regexes, fixed version, the install rerun) and go on; other scripts say nothing', () => {
  const script = new URL('../scripts/check-node.mjs', import.meta.url).href;
  const run = (opts: string) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(script)}).then((m) => { m.checkNode(process.versions.node, { env: {}, platform: 'darwin', ${opts} }); console.log('went on'); })`], { encoding: 'utf8', env: OWN_HOME });
  const bad = run('warnModifiers: true, modifiersFixed: false');
  assert.equal(bad.status, 0);
  assert.equal(bad.stdout, 'went on\n');
  assert.match(bad.stderr, /^! 이 Node\([^)\s]+\)의 정규식 엔진에는 수식자 그룹/);
  assert.match(bad.stderr, /dictionary\(마스킹할 단어\) 정규식에 \(\?i:…\)를 썼다면/);
  assert.match(bad.stderr, /Node 26\.14\.0부터 고쳐졌습니다\./);
  assert.match(bad.stderr, /--no-service·--dev[^\n]*installed-run\*\.json에 남아 있습니다/);
  assert.match(bad.stderr, /\n {4}node \/\S+\/scripts\/install\.mjs\n$/);
  for (const opts of ['warnModifiers: true, modifiersFixed: true', 'modifiersFixed: false']) {
    const quiet = run(opts);
    assert.equal(quiet.status, 0, opts);
    assert.equal(quiet.stderr, '', opts);
  }
});

test('install and the server ask for the modifier warning; check-node.mjs run alone (npm pre-scripts) does not', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  assert.match(read('../scripts/install.mjs'), /^checkNode\(undefined, \{ warnModifiers: !process\.argv\.slice\(2\)\.some\(\(a\) => a === 'uninstall' \|\| a === '--help' \|\| a === '-h'\) \}\);$/m);
  assert.match(read('../src/server.ts'), /^checkNode\(undefined, \{ warnModifiers: true \}\);$/m);
  assert.match(read('../scripts/check-node.mjs'), /fileURLToPath\(import\.meta\.url\) === process\.argv\[1\]\) checkNode\(\);$/m);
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
    const env = { HOME: dirname(dirname(process.execPath)), PATH: bin(root, ['fnm', 'brew']), TRUSTBUTMASK_TEST_LANGUAGE: 'ko' };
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
    const run = (platform: string) => spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(script)}).then((m) => m.checkNode('22.18.0', { env: {}, home: ${JSON.stringify(home)}, platform: ${JSON.stringify(platform)} }))`], { encoding: 'utf8', env: OWN_HOME }).stderr;
    assert.match(run('darwin'), /https:\/\/nodejs\.org/);
    assert.doesNotMatch(run('darwin'), /apt/);
    assert.match(run('linux'), /배포판 패키지\(apt·dnf\)의 nodejs는 대개 너무 오래돼/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
