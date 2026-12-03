import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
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

for (const file of ['fp-scan.ts', 'redos-scan.ts', 'regex-check.ts', 'verify.ts', 'leak-test.ts', 'binary-eval.ts', 'dashboard.ts', 'inspector-setup.mjs']) {
  const name = file.replace(/\.m?[jt]s$/, '');
  test(`${name} --help prints its usage line and exits 0`, () => {
    const script = fileURLToPath(new URL(`../scripts/${file}`, import.meta.url));
    const out = execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8', timeout: 20_000 });
    assert.match(out, new RegExp('^`npm run ' + name));
  });
}
