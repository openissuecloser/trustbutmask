import './language.ts'; // Korean screen text, whatever the home or OS says
import { strict as assert } from 'node:assert';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

for (const file of ['fp-scan.ts', 'redos-scan.ts', 'regex-check.ts', 'typecheck.ts', 'verify.ts', 'leak-test.ts', 'binary-eval.ts', 'benchmark.ts', 'secret-scan.mjs', 'en-docs.ts']) {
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
for (const file of ['install.mjs', 'update.ts', 'inspector-setup.mjs', 'shadow-setup.mjs', 'judge-setup.mjs', 'dashboard.ts']) {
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
  ['scripts/en-docs.ts', ['--bogus']],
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

test('a busy port: the server log names the install rerun for its profile, as it was installed', async (t) => {
  const busy = createServer();
  const bound = await new Promise<boolean>((done) => busy.once('error', () => done(false)).listen(0, '127.0.0.1', () => done(true)));
  if (!bound) return t.skip('no local port can be bound here (a sandbox)');
  const port = (busy.address() as { port: number }).port;
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-port-'));
  try {
    const script = fileURLToPath(new URL('../src/server.ts', import.meta.url));
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, TRUSTBUTMASK_CONFIG: join(home, 'c.json'), TRUSTBUTMASK_VAULT: 'memory', TRUSTBUTMASK_PORT: String(port) };
    delete env.CLAUDE_CONFIG_DIR;
    delete env.TRUSTBUTMASK_VAULT_FILE;
    // Not spawnSync: the busy listener lives in this process's event loop.
    const start = async () => {
      const child = spawn(process.execPath, [script], { env });
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      const status = await new Promise<number | null>((done) => child.on('close', done));
      return { status, stderr };
    };
    // No run record (installed by an older version): this process's env, and the flags left to the user.
    // The port came from TRUSTBUTMASK_PORT, which wins over the config: that is the one to change, so
    // the command leaves it out rather than repeat the busy one.
    const bare = await start();
    assert.equal(bare.status, 1, bare.stderr);
    assert.match(bare.stderr, /그것을 멈추세요\. 다른 포트를 쓰려면 아래 명령 앞에 TRUSTBUTMASK_PORT=<다른 포트>를 붙여 설치 스크립트를 다시 실행하세요\. 설치할 때 붙인 옵션이 있으면 그대로 붙이세요\.\n\s+TRUSTBUTMASK_CONFIG=\S+ TRUSTBUTMASK_VAULT=memory node \S+\/scripts\/install\.mjs\n/, bare.stderr);
    // With one: its env and flags (a bare rerun would guard the repo folder again after --dev). The
    // port from the config this time: change it there, and the record's old port is left out too.
    mkdirSync(join(home, '.local', 'state', 'trustbutmask'), { recursive: true });
    writeFileSync(join(home, '.local', 'state', 'trustbutmask', 'installed-run.json'), JSON.stringify({ env: { TRUSTBUTMASK_PORT: String(port), TRUSTBUTMASK_VAULT: 'memory' }, args: ['--no-service', '--dev'] }));
    writeFileSync(join(home, 'c.json'), JSON.stringify({ port }));
    delete env.TRUSTBUTMASK_PORT;
    const recorded = await start();
    assert.equal(recorded.status, 1, recorded.stderr);
    assert.match(recorded.stderr, /설정의 "port"를 다른 값으로 바꾸세요\.\n\s+포트를 바꿨다면 Claude Code가 새 포트를 쓰도록 아래 명령으로 설치 스크립트를 다시 실행하세요\.\n\s+TRUSTBUTMASK_VAULT=memory node \S+\/scripts\/install\.mjs --no-service --dev\n/, recorded.stderr);
  } finally {
    busy.close();
    rmSync(home, { recursive: true, force: true });
  }
});
