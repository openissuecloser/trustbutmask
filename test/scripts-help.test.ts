import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { headerComment, wantsHelp } from '../scripts/help.ts';

test('headerComment keeps only the leading // lines, without the marks', () => {
  assert.equal(headerComment('// one\n//\n// two\n\nimport x;\n// later'), 'one\n\ntwo');
  assert.equal(headerComment('import x;'), '');
});

test('wantsHelp sees --help and -h anywhere', () => {
  assert.ok(wantsHelp(['--json', '--help']));
  assert.ok(wantsHelp(['-h']));
  assert.ok(!wantsHelp(['--json', 'folder']));
});

for (const file of ['fp-scan.ts', 'redos-scan.ts', 'regex-check.ts', 'typecheck.ts', 'verify.ts', 'leak-test.ts', 'binary-eval.ts', 'dashboard.ts', 'inspector-setup.mjs', 'secret-scan.mjs']) {
  const name = file.replace(/\.m?[jt]s$/, '');
  test(`${name} --help prints its usage line and exits 0`, () => {
    const script = fileURLToPath(new URL(`../scripts/${file}`, import.meta.url));
    const out = execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8', timeout: 20_000 });
    assert.match(out, new RegExp('^`npm run ' + name));
  });
}

test('unknownArg skips option values and lets --help through', async () => {
  const { unknownArg } = await import('../scripts/help.ts');
  assert.equal(unknownArg(['--json', '--seed', '3'], ['--json'], ['--seed']), undefined);
  assert.equal(unknownArg(['--seed', '--json'], ['--json'], ['--seed']), undefined, 'the word after a valued option is its value, not checked as an option');
  assert.equal(unknownArg(['--varaints'], ['--variants']), '--varaints');
  assert.equal(unknownArg(['-h'], []), undefined);
});

// HOME points nowhere, so nothing real could be read or changed.
const NOWHERE = { ...process.env, HOME: '/nonexistent-trustbutmask-home', TRUSTBUTMASK_CONFIG: '/nonexistent-trustbutmask-home/c.json', TRUSTBUTMASK_VAULT: 'memory' };

test('install --help prints its header and changes nothing', () => {
  const script = fileURLToPath(new URL('../scripts/install.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8', timeout: 20_000, env: NOWHERE });
  assert.match(out, /node scripts\/install\.mjs uninstall/);
});

// Every command refuses an argument it does not know, before doing anything: a typo must not run
// it without the option the user meant.
for (const [file, args] of [
  ['scripts/fp-scan.ts', ['--bogus']],
  ['scripts/redos-scan.ts', ['--bogus']],
  ['scripts/regex-check.ts', ['--bogus']],
  ['scripts/verify.ts', ['--varaints']],
  ['scripts/leak-test.ts', ['--bogus']],
  ['scripts/binary-eval.ts', ['--bogus']],
  ['scripts/dashboard.ts', ['--bogus']],
  ['scripts/inspector-setup.mjs', ['--bogus']],
  ['scripts/secret-scan.mjs', ['--bogus']],
  ['scripts/install.mjs', ['--harde']],
  ['scripts/install.mjs', ['unistall']],
  ['scripts/switch.ts', ['--bogus']],
  ['scripts/switch.ts', ['off', '--force']],
] as const) {
  test(`${file} ${args.join(' ')} is refused as an unknown option`, () => {
    const script = fileURLToPath(new URL(`../${file}`, import.meta.url));
    const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 20_000, env: NOWHERE });
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, new RegExp(`모르는 (옵션|인자)입니다: ${args.at(-1)}`), r.stderr);
  });
}

test('npm start refuses arguments: settings come from the config file and env only', () => {
  const script = fileURLToPath(new URL('../src/server.ts', import.meta.url));
  const r = spawnSync(process.execPath, [script, '--port', '9000'], { encoding: 'utf8', timeout: 20_000, env: NOWHERE });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\[fatal\] npm start는 옵션을 받지 않습니다/);
});
