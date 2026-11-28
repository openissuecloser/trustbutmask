import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
