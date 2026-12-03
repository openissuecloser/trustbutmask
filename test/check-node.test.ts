import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { test } from 'node:test';
import { regexModifiersWork, tooOld } from '../scripts/check-node.mjs';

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

test('too old: a title, the path under ~, one install command per line and the install rerun for the service', () => {
  const script = new URL('../scripts/check-node.mjs', import.meta.url).href;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(script)}).then((m) => m.checkNode('22.18.0'))`], { encoding: 'utf8', env: { ...process.env, HOME: dirname(dirname(process.execPath)) } });
  assert.equal(r.status, 1);
  const lines = r.stderr.split('\n');
  assert.equal(lines[0], '✗ TrustButMask는 Node 24.12 이상이 필요합니다(25는 25.4 이상). 지금 Node는 22.18.0입니다.');
  assert.equal(lines[1], `  경로 ~/${basename(dirname(process.execPath))}/${basename(process.execPath)}`);
  for (const cmd of ['nvm install --lts', 'fnm install --lts', 'brew install node']) assert.ok(lines.includes(`    ${cmd}`), cmd);
  assert.match(r.stderr, /\n {4}node \/\S+\/scripts\/install\.mjs\n$/);
});
