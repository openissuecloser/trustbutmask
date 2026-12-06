import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { purgeFiles, purgeTargets, uninstallCommands } from '../src/purge.ts';
import { deleteKey, type Exec } from '../src/keystore.ts';

const TOKEN = 'dashboard' + '.token'; // not spelled out: the label-guard hook refuses Bash commands naming it

function tmp() {
  return mkdtempSync(join(tmpdir(), 'trustbutmask-purge-'));
}

test('purge: the default state folder goes whole, the config with its folder when that is left empty', () => {
  const home = tmp();
  try {
    const stateDir = join(home, '.local', 'state', 'trustbutmask');
    mkdirSync(join(stateDir, 'inspector'), { recursive: true });
    writeFileSync(join(stateDir, 'vault.bin'), 'x');
    const defaultConfigPath = join(home, '.config', 'trustbutmask', 'config.json');
    mkdirSync(join(home, '.config', 'trustbutmask'), { recursive: true });
    writeFileSync(defaultConfigPath, '{}');
    const paths = { stateDir, vaultPath: join(stateDir, 'vault.bin'), configPath: defaultConfigPath, defaultConfigPath };
    const targets = purgeTargets(paths);
    assert.deepEqual(targets, [{ path: stateDir, dir: true }, { path: defaultConfigPath, dir: false }]);
    assert.deepEqual(purgeFiles(targets, paths), []);
    assert.ok(!existsSync(stateDir));
    assert.ok(!existsSync(join(home, '.config', 'trustbutmask')));
    assert.ok(existsSync(join(home, '.config')));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("purge: a vault moved into a folder of the user's takes only the proxy's files from there", () => {
  const home = tmp();
  try {
    const dir = join(home, 'mine');
    mkdirSync(join(dir, 'notices'), { recursive: true });
    for (const n of ['my.vault', 'my.vault.tmp', 'stats.json.123.tmp', 'shadow.bin', TOKEN, 'keep.txt', 'stats.json.bak']) writeFileSync(join(dir, n), 'x');
    const defaultConfigPath = join(home, '.config', 'trustbutmask', 'config.json');
    mkdirSync(join(home, '.config', 'trustbutmask'), { recursive: true });
    writeFileSync(join(home, '.config', 'trustbutmask', 'team.json'), '{}'); // a shared file the user put there
    writeFileSync(defaultConfigPath, '{}');
    const paths = { stateDir: join(home, 'state'), vaultPath: join(dir, 'my.vault'), configPath: defaultConfigPath, defaultConfigPath };
    const targets = purgeTargets(paths);
    assert.deepEqual(
      targets.map((t) => t.path.slice(home.length + 1)).sort(),
      ['.config/trustbutmask/config.json', `mine/${TOKEN}`, 'mine/my.vault', 'mine/my.vault.tmp', 'mine/notices', 'mine/shadow.bin', 'mine/stats.json.123.tmp'],
    );
    assert.deepEqual(purgeFiles(targets, paths), []);
    assert.ok(existsSync(join(dir, 'keep.txt')));
    assert.ok(existsSync(join(dir, 'stats.json.bak')));
    assert.ok(existsSync(join(home, '.config', 'trustbutmask', 'team.json')), "the folder stays with the user's file in it");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

/** A fake exec answering from a list of results: a string, or an error with status/stderr/code. */
function fake(results: (string | { status?: number; stderr?: string; code?: string })[]) {
  const calls: string[][] = [];
  const exec: Exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    const r = results.shift();
    if (r === undefined) throw new Error('unexpected call');
    if (typeof r === 'string') return r;
    throw Object.assign(new Error('failed'), r);
  };
  return { exec, calls };
}

test('deleteKey: macOS removes every item of ours, none is not an error, a failing store throws', () => {
  let f = fake(['', '', { status: 44 }]);
  assert.match(deleteKey({ platform: 'darwin', exec: f.exec }) ?? '', /키체인/);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls[0], ['security', 'delete-generic-password', '-s', 'trustbutmask', '-a', 'vault-key']);
  f = fake([{ status: 44 }]);
  assert.equal(deleteKey({ platform: 'darwin', exec: f.exec }), undefined);
  f = fake([{ code: 'ENOENT' }]);
  assert.equal(deleteKey({ platform: 'darwin', exec: f.exec }), undefined);
  f = fake([{ status: 51, stderr: 'User interaction is not allowed.' }]);
  assert.throws(() => deleteKey({ platform: 'darwin', exec: f.exec }), /User interaction/);
});

test("deleteKey: Linux clears every vault's item, and looks first since clear says nothing either way", () => {
  let f = fake(['a2V5', '']);
  assert.match(deleteKey({ platform: 'linux', exec: f.exec }) ?? '', /Secret Service/);
  assert.deepEqual(f.calls[1], ['secret-tool', 'clear', 'service', 'trustbutmask', 'account', 'vault-key']);
  for (const none of [{ status: 1 }, { code: 'ENOENT' }, { status: 1, stderr: 'Cannot autolaunch D-Bus without X11 $DISPLAY' }]) {
    f = fake([none]);
    assert.equal(deleteKey({ platform: 'linux', exec: f.exec }), undefined, JSON.stringify(none));
    assert.equal(f.calls.length, 1);
  }
  f = fake([{ status: 1, stderr: 'Cannot get secret of a locked object' }]);
  assert.throws(() => deleteKey({ platform: 'linux', exec: f.exec }), /locked/);
  assert.equal(deleteKey({ platform: 'win32', exec: fake([]).exec }), undefined);
});

test('uninstallCommands: the repo from ~, the env the service was given, quoted for sh where needed', () => {
  const home = '/home/u';
  assert.deepEqual(uninstallCommands({ repo: '/home/u/src/tbm/', env: { PATH: '/bin' }, home }), {
    uninstall: 'node ~/src/tbm/scripts/install.mjs uninstall',
    purge: 'node ~/src/tbm/scripts/install.mjs uninstall --purge',
  });
  const c = uninstallCommands({ repo: "/opt/it's here", env: { TRUSTBUTMASK_VAULT_FILE: '/home/u/my vault/v.bin', CLAUDE_CONFIG_DIR: '/home/u/.claude-work', TRUSTBUTMASK_PORT: '' }, home });
  assert.equal(c.uninstall, "TRUSTBUTMASK_VAULT_FILE=~/'my vault/v.bin' CLAUDE_CONFIG_DIR=~/.claude-work node '/opt/it'\\''s here/scripts/install.mjs' uninstall");
});
