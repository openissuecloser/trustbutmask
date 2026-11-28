// Config checks shared by the server and scripts (src/config.ts), and the allow-regex warning.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkConfig, readConfig, resolvePort } from '../src/config.ts';
import { contextLookaround } from '../src/patterns.ts';
import { tempDir } from './tmp.ts';

test('config: unknown keys, wrong types and bad ports are rejected with the path', () => {
  const bad: [unknown, RegExp][] = [
    [{ dictonary: ['x'] }, /모르는 키입니다: "dictonary"/],
    [{ $schema: 'x' }, /모르는 키/],
    [{ allowBinary: 'false' }, /allowBinary/],
    [{ port: 0 }, /port/],
    [{ port: '8787' }, /port/],
    [{ domains: 'acme.example.net' }, /domains/],
    [{ allow: [{ pattern: 'x', regex: 'true' }] }, /allow 항목이 잘못됐습니다/],
    [[], /JSON 객체/],
  ];
  for (const [c, re] of bad) assert.throws(() => checkConfig(c, '/cfg.json'), (e: Error) => re.test(e.message) && e.message.startsWith('/cfg.json:'), JSON.stringify(c));
  assert.doesNotThrow(() => checkConfig({ port: 8788, upstream: 'https://x', dictionary: ['a', { pattern: 'b\\d', regex: true }], allow: [], domains: ['acme.example.net'], allowBinary: false }, 'p'));
});

test('readConfig: missing file is defaults, malformed JSON names the file', () => {
  const dir = tempDir('trustbutmask-cfg-');
  assert.deepEqual(readConfig(join(dir, 'none.json')), {});
  writeFileSync(join(dir, 'bad.json'), '{"port": 8787,}');
  assert.throws(() => readConfig(join(dir, 'bad.json')), (e: Error) => e.message.startsWith(join(dir, 'bad.json')));
});

test('resolvePort: empty env is unset; only decimal 1-65535', () => {
  assert.equal(resolvePort(undefined, {}), 8787);
  assert.equal(resolvePort('', { port: 9000 }), 9000);
  assert.equal(resolvePort('8788', { port: 9000 }), 8788);
  for (const v of ['0', '65536', '0x2253', '8787.0', '1e3', ' 8787', 'abc']) assert.throws(() => resolvePort(v, {}), /TRUSTBUTMASK_PORT/, v);
});

test('contextLookaround: lookbehind at the start or lookahead closing at the end', () => {
  for (const p of ['(?<=ID:)\\d+', '(?<!x)a', 'a(?=b)', 'a(?!b)']) assert.ok(contextLookaround(p), p);
  for (const p of ['(?!qa-admin)qa\\w+', '(?=.*\\d)\\w+', 'a(?=b)c', 'a\\(?=b\\)', '[(?=]x', 'a[)](?=b)x', '(?<n>a)']) assert.ok(!contextLookaround(p), p);
});
