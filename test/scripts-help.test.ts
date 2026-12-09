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

for (const file of ['fp-scan.ts', 'redos-scan.ts', 'regex-check.ts', 'typecheck.ts', 'verify.ts', 'leak-test.ts', 'binary-eval.ts', 'secret-scan.mjs']) {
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

// The commands users run (trustbutmask <command>) print Korean usage, not the English header
// comment, with a line under 옵션 for every option listed in its own refusal of an unknown one.
// install.mjs builds that list from KNOWN, so an option added there without help text fails here;
// the others name their one option by hand, so this holds them to their refusal text only.
for (const file of ['install.mjs', 'update.ts', 'inspector-setup.mjs', 'shadow-setup.mjs', 'dashboard.ts']) {
  test(`${file} --help prints Korean usage with a line for every option it takes`, () => {
    const script = fileURLToPath(new URL(`../scripts/${file}`, import.meta.url));
    const refusal = spawnSync(process.execPath, [script, '--bogus'], { encoding: 'utf8', timeout: 20_000, env: NOWHERE }).stderr;
    const listed = /쓸 수 있는 (?:것|옵션)은 (.+)뿐입니다/.exec(refusal)?.[1];
    assert.ok(listed, refusal);
    const options = [...listed.matchAll(/--[\w-]+/g)].map((m) => m[0]).filter((o) => o !== '--help');
    assert.ok(options.length > 0, refusal);
    const out = execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8', timeout: 20_000, env: NOWHERE });
    assert.match(out, /^사용법: /);
    assert.doesNotMatch(out, /^`|\bthe\b/m, 'the English header comment');
    const section = out.split(/^옵션$/m)[1] ?? '';
    for (const o of options) assert.match(section, new RegExp(`^  ${o}[ <]`, 'm'), o);
  });
}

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
