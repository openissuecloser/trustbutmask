import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { goneLines, hint, launcherPath, launcherRuns, launcherScript, launcherState, MARK, onPath, removeLauncher, writeLauncher } from '../scripts/launcher.mjs';
import { cliCommand, useCliAs } from '../src/cli-hint.ts';
import { shellArg } from '../scripts/term.mjs';

const cli = join(import.meta.dirname, '..', 'scripts', 'cli.mjs');

function tmp() {
  return mkdtempSync(join(tmpdir(), 'trustbutmask-launcher-'));
}

test('launcher: runs the given node on the repo cli with the arguments as they are, odd paths quoted', () => {
  const home = tmp();
  try {
    // A stand-in for node that prints what it was given, in a folder with a space and a quote.
    const dir = join(home, "my 'tools");
    mkdirSync(dir);
    const fake = join(dir, 'node');
    writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do printf "[%s]" "$a"; done\n');
    chmodSync(fake, 0o755);
    const repo = join(home, 'repo $HOME');
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    writeFileSync(join(repo, 'scripts', 'cli.mjs'), '');
    assert.equal(writeLauncher({ home, node: fake, repo }), 'written');
    const p = launcherPath(home);
    assert.equal(statSync(p).mode & 0o777, 0o755);
    assert.equal(readFileSync(p, 'utf8').split('\n')[1], MARK);
    const r = spawnSync(p, ['dashboard', '--open', 'a b', '$X'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `[${join(repo, 'scripts', 'cli.mjs')}][dashboard][--open][a b][$X]`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('launcher: a folder or node that is gone is named with what to do, not left to node or sh', () => {
  const home = tmp();
  try {
    const fake = join(home, 'node');
    writeFileSync(fake, '#!/bin/sh\necho ran\n');
    chmodSync(fake, 0o755);
    const repo = join(home, "moved 'repo");
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    writeFileSync(join(repo, 'scripts', 'cli.mjs'), '');
    writeLauncher({ home, node: fake, repo });
    const p = launcherPath(home);
    assert.equal(spawnSync(p, ['status'], { encoding: 'utf8' }).stdout, 'ran\n');
    rmSync(fake);
    let r = spawnSync(p, ['status'], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^✗ TrustButMask: 설치할 때 정한 Node\(~\/node\)가 없습니다\. 그 Node를 쓰는 훅\(자리표시자 잔존 검사 포함\)이 돌지 않고/);
    assert.ok(r.stderr.includes(`(cd '${home}/moved '\\''repo' && node scripts/install.mjs).`), r.stderr);
    rmSync(repo, { recursive: true });
    r = spawnSync(p, ['status'], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^✗ TrustButMask: 설치한 폴더\(~\/moved 'repo\)가 없습니다/, 'the folder first: a rerun of install from it needs it');
    assert.match(r.stderr, /그 폴더에서 제거하세요\(node scripts\/install\.mjs uninstall\)/);
    assert.match(r.stderr, /\n  .*~\/\.local\/state\/trustbutmask\/installed-run\*\.json/);
    assert.equal(r.stdout, '');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('gone lines: a profile\'s env before each command, its flags on the reinstall, --no-service on the uninstall only when installed so', () => {
  const env = `CLAUDE_CONFIG_DIR=${shellArg("/p/it's here")}`;
  const plain = goneLines('/n', '/r', '/h', { env });
  assert.ok(plain.repo[1].includes(`(CLAUDE_CONFIG_DIR='/p/it'\\''s here' node scripts/install.mjs).`), plain.repo[1]);
  assert.ok(plain.repo[2].endsWith(`(CLAUDE_CONFIG_DIR='/p/it'\\''s here' node scripts/install.mjs uninstall).`), 'a service install takes its service out');
  const bare = goneLines('/n', '/r', '/h', { env, noService: true, flags: ['--no-service', '--dev'] });
  assert.ok(bare.repo[1].includes(`node scripts/install.mjs --no-service --dev).`), bare.repo[1]);
  assert.ok(bare.node[1].includes(`(cd /r && CLAUDE_CONFIG_DIR='/p/it'\\''s here' node scripts/install.mjs --no-service --dev).`), bare.node[1]);
  assert.ok(bare.repo[2].endsWith('node scripts/install.mjs uninstall --no-service).'), 'the service another profile may share stays');
  assert.match(goneLines('/n', '/r', '/h').repo[2], /\(node scripts\/install\.mjs uninstall\)\.$/, 'the launcher: no profile known');
});

test('launcher: rewritten only when it changes, someone else\'s file or link left alone, removed only when ours', () => {
  const home = tmp();
  try {
    const p = launcherPath(home);
    assert.equal(launcherState(home), 'none');
    assert.equal(removeLauncher(home), false);
    assert.equal(writeLauncher({ home, node: '/usr/bin/node', repo: '/a' }), 'written');
    assert.equal(launcherState(home), 'ours');
    assert.equal(writeLauncher({ home, node: '/usr/bin/node', repo: '/a' }), 'same');
    assert.equal(writeLauncher({ home, node: '/opt/node', repo: '/a' }), 'written', 'a new node path is written');
    assert.equal(readFileSync(p, 'utf8'), launcherScript('/opt/node', '/a'));
    assert.equal(removeLauncher(home), true);
    assert.equal(existsSync(p), false);
    // A file of the same name that this did not write.
    writeFileSync(p, '#!/bin/sh\necho mine\n');
    assert.equal(launcherState(home), 'foreign');
    assert.equal(writeLauncher({ home, node: '/usr/bin/node', repo: '/a' }), 'foreign');
    assert.equal(removeLauncher(home), false);
    assert.equal(readFileSync(p, 'utf8'), '#!/bin/sh\necho mine\n');
    // A symlink, even to a file holding our text: not ours to replace.
    rmSync(p);
    const target = join(home, 'elsewhere');
    writeFileSync(target, launcherScript('/usr/bin/node', '/a'));
    symlinkSync(target, p);
    assert.equal(launcherState(home), 'foreign');
    assert.equal(removeLauncher(home), false);
    assert.ok(existsSync(target));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('launcher: hints name the command once installed, by its full path off PATH', () => {
  const home = tmp();
  try {
    const dir = join(home, '.local', 'bin');
    assert.equal(hint('connect', 'npm run connect', home, dir), 'npm run connect');
    writeLauncher({ home, node: '/usr/bin/node', repo: '/a' });
    assert.equal(hint('connect', 'npm run connect', home, `/usr/bin:${dir}`), 'trustbutmask connect');
    assert.equal(hint('connect', 'npm run connect', home, '/usr/bin'), `${launcherPath(home)} connect`);
    assert.ok(onPath(`${dir}/`, `/bin:${dir}`), 'a trailing slash is the same folder');
    assert.ok(!onPath(dir, ''));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('launcher: the proxy names it only while it runs that proxy\'s repo; otherwise, and by default, the npm script', () => {
  const home = tmp();
  try {
    assert.ok(!launcherRuns('/a', home), 'none there');
    writeLauncher({ home, node: '/usr/bin/node', repo: "/opt/it's a" });
    assert.ok(launcherRuns("/opt/it's a", home));
    assert.ok(launcherRuns("/opt/it's a/", home), 'a trailing slash is the same folder (server.ts gives one)');
    assert.ok(!launcherRuns('/opt/it', home), 'not a prefix of it');
    assert.ok(!launcherRuns('/b', home), 'another clone');
    writeFileSync(launcherPath(home), "#!/bin/sh\nexec node '/opt/it'\\''s a/scripts/cli.mjs' \"$@\"\n");
    assert.ok(!launcherRuns("/opt/it's a", home), 'someone else\'s file (no MARK line)');

    assert.equal(cliCommand('inspector-setup'), 'npm run inspector-setup', 'off until a process turns it on');
    assert.equal(cliCommand('shadow-setup', '--model veil-small'), 'npm run shadow-setup -- --model veil-small');
    try {
      useCliAs(() => 'trustbutmask');
      assert.equal(cliCommand('shadow-setup', '--model veil-small'), 'trustbutmask shadow-setup --model veil-small');
      useCliAs(() => '/home/u/.local/bin/trustbutmask'); // a setup script run off PATH: what hint() gave it
      assert.equal(cliCommand('inspector-setup', '--python 3.12'), '/home/u/.local/bin/trustbutmask inspector-setup --python 3.12');
      useCliAs(() => {
        throw new Error('unreadable');
      });
      assert.equal(cliCommand('dashboard'), 'npm run dashboard', 'a failing check is the npm form');
    } finally {
      useCliAs(() => false);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('cli: help, version, an unknown command, and a command handed to its script with the arguments', () => {
  const home = tmp();
  try {
    const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home } });
    const help = run();
    assert.equal(help.status, 0);
    assert.match(help.stdout, /^사용법: trustbutmask <명령>/);
    for (const c of ['status', 'dashboard', 'connect', 'disconnect', 'update', 'install', 'uninstall', 'inspector-setup', 'shadow-setup']) assert.match(help.stdout, new RegExp(`\\n  ${c} `), c);
    const version = run('version');
    assert.equal(version.status, 0);
    assert.equal(version.stdout.trim(), JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version);
    const bad = run('stauts');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /모르는 명령입니다: stauts/);
    // Nothing installed in this home: switch.ts status says so and exits 1, the code passed on.
    const st = run('status');
    assert.equal(st.status, 1);
    assert.match(st.stdout, /프록시 연결: 설치 안 됨/);
    // Its own arguments reach it: an unknown one is refused by the script, not by the cli.
    const extra = run('update', '--frobnicate');
    assert.equal(extra.status, 1);
    assert.match(extra.stderr, /모르는 옵션입니다: --frobnicate/);
    // help and version are the cli's own: it refuses what they do not take.
    for (const [args, word] of [[['version', '--frobnicate'], '옵션'], [['help', 'install'], '인자'], [['-h', 'install'], '인자'], [['--version', '-x'], '옵션']] as const) {
      const r = run(...args);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, new RegExp(`모르는 ${word}입니다: ${args[1]}`), args.join(' '));
      assert.equal(r.stdout, '', args.join(' '));
    }
    for (const c of ['install', 'version']) assert.match(run('help', c).stderr, new RegExp(`trustbutmask ${c} --help로 봅니다`), c);
    assert.doesNotMatch(run('help', 'foo').stderr, /--help로 봅니다/);
    assert.equal(run('help', '--help').stdout, help.stdout);
    // The list says every command takes --help: each one listed answers it with its usage.
    const listed = [...help.stdout.matchAll(/^ {2}([a-z-]+) /gm)].map((m) => m[1]);
    assert.ok(listed.length >= 10 && listed.includes('version'), help.stdout);
    for (const c of listed) {
      const h = run(c, '--help');
      assert.equal(h.status, 0, `${c}: ${h.stderr}`);
      assert.match(h.stdout, /^사용법: /, c);
      // Not another script's usage: the lines before the first blank one name it (connect, disconnect and
      // status share switch.ts's, install and uninstall install.mjs's).
      assert.match(h.stdout.split('\n\n')[0], new RegExp(`\\b${c}\\b`), `${c}: ${h.stdout}`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
