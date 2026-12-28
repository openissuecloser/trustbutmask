import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptOldRecords, installedProfiles, profileFor, proxyRisks, rerunCommand, setSwitch, switchStatus } from '../src/switch.ts';

const URL_A = 'http://127.0.0.1:8787';
const repo = join(import.meta.dirname, '..');
// What install merges: the switch only puts the URL back where the label-guard hook still is.
const HOOKS = { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: "'/usr/bin/node' '/x/hooks/label-guard.mjs'" }] }] };

/** A throwaway HOME with the default profile installed: its settings.json and installed-base-url. */
function home(settings: unknown = { env: { ANTHROPIC_BASE_URL: URL_A, FOO: '1' }, hooks: HOOKS, model: 'x' }) {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  mkdirSync(join(h, '.claude'));
  mkdirSync(join(h, '.local', 'state', 'trustbutmask'), { recursive: true });
  writeFileSync(join(h, '.claude', 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings));
  writeFileSync(join(h, '.local', 'state', 'trustbutmask', 'installed-base-url'), URL_A);
  return h;
}
const read = (h: string) => JSON.parse(readFileSync(join(h, '.claude', 'settings.json'), 'utf8'));
const offFile = (h: string) => join(h, '.local', 'state', 'trustbutmask', 'installed-off');

test('switch: off takes out only the base URL and records it; on puts the same URL back', () => {
  const h = home();
  try {
    assert.equal(switchStatus(h).state, 'on');
    const off = setSwitch(h, false, new Date('2026-01-02T03:04:05Z'));
    assert.equal(off.state, 'off');
    assert.equal(off.since, '2026-01-02T03:04:05.000Z');
    assert.deepEqual(read(h), { env: { FOO: '1' }, hooks: HOOKS, model: 'x' });
    assert.ok(existsSync(offFile(h)));
    // Twice: nothing changes, the first time stays.
    assert.equal(setSwitch(h, false, new Date('2027-01-01T00:00:00Z')).since, '2026-01-02T03:04:05.000Z');
    const on = setSwitch(h, true);
    assert.equal(on.state, 'on');
    assert.equal(on.since, undefined);
    assert.deepEqual(read(h), { env: { FOO: '1', ANTHROPIC_BASE_URL: URL_A }, hooks: HOOKS, model: 'x' });
    assert.ok(!existsSync(offFile(h)));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: an env left empty by off goes, and on brings it back', () => {
  const h = home({ env: { ANTHROPIC_BASE_URL: URL_A }, hooks: HOOKS });
  try {
    setSwitch(h, false);
    assert.deepEqual(read(h), { hooks: HOOKS });
    setSwitch(h, true);
    assert.deepEqual(read(h), { hooks: HOOKS, env: { ANTHROPIC_BASE_URL: URL_A } });
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: another URL, or a settings file that is not an object, is left alone', () => {
  for (const [settings, state] of [
    [{ env: { ANTHROPIC_BASE_URL: 'https://other.example.com' }, hooks: HOOKS }, 'other'],
    [{ env: { ANTHROPIC_BASE_URL: '' }, hooks: HOOKS }, 'other'],
    ['[]', 'unreadable'],
    ['{"env": "x"}', 'unreadable'],
    ['not json', 'unreadable'],
  ] as const) {
    const h = home(settings);
    const before = readFileSync(join(h, '.claude', 'settings.json'), 'utf8');
    try {
      const st = setSwitch(h, false);
      assert.equal(st.state, 'none', String(settings));
      assert.equal(st.profiles[0].state, state, String(settings));
      assert.equal(readFileSync(join(h, '.claude', 'settings.json'), 'utf8'), before);
      assert.ok(!existsSync(offFile(h)), 'no off record for a profile it did not switch');
      setSwitch(h, true);
      assert.equal(readFileSync(join(h, '.claude', 'settings.json'), 'utf8'), before);
    } finally {
      rmSync(h, { recursive: true, force: true });
    }
  }
});

test('switch: a base URL taken out by hand counts as off, and on puts it back', () => {
  const h = home({ env: { FOO: '1' }, hooks: HOOKS });
  try {
    assert.equal(switchStatus(h).state, 'off');
    assert.equal(setSwitch(h, true).state, 'on');
    assert.equal(read(h).env.ANTHROPIC_BASE_URL, URL_A);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: settings without the label-guard hook (a pre-install copy put back) are not turned on', () => {
  const h = home({ env: { FOO: '1' } });
  try {
    writeFileSync(offFile(h), '2026-01-01T00:00:00.000Z\n');
    const st = setSwitch(h, true);
    assert.equal(st.profiles[0].state, 'nohooks');
    assert.equal(st.state, 'off', 'still off: recorded so, and new sessions skip the proxy');
    assert.deepEqual(read(h), { env: { FOO: '1' } }, 'no URL without the hook that guards tool inputs');
    assert.ok(existsSync(offFile(h)));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("switch: the user's own hook that only shares the file name is not the hook the switch needs", () => {
  // What settings.json.bak holds when install found such a hook: put back, there is no hook of ours.
  for (const command of ['node ~/.claude/hooks/my-label-guard.mjs', "'/usr/bin/node' '/x/hooks/session-status.mjs'"]) {
    const h = home({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command }] }] } });
    try {
      assert.equal(setSwitch(h, true).profiles[0].state, 'nohooks', command);
      assert.equal(read(h).env, undefined, command);
    } finally {
      rmSync(h, { recursive: true, force: true });
    }
  }
});

test('switch: switched off and the hooks gone since (a copy put back): still off on the page, on leaves it alone', () => {
  const h = home();
  try {
    setSwitch(h, false);
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ model: 'x' }));
    const st = switchStatus(h);
    assert.equal(st.state, 'off', 'new sessions still skip the proxy: not silent');
    assert.equal(st.profiles[0].state, 'nohooks');
    assert.ok(st.since);
    assert.equal(setSwitch(h, true).state, 'off');
    assert.deepEqual(read(h), { model: 'x' });
    // Never switched off, hooks taken out by hand: nothing to show as off.
    rmSync(offFile(h));
    assert.equal(switchStatus(h).state, 'none');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: a settings file deleted without an uninstall is gone, not off, and on does not create it', () => {
  const h = home();
  const other = join(h, 'deleted-profile');
  try {
    // A second profile whose folder went away: not "mixed" for the first one.
    const b = profileFor(other, h);
    writeFileSync(b.marker, 'http://127.0.0.1:9000');
    writeFileSync(b.profile!, b.settings);
    const st = switchStatus(h);
    assert.equal(st.state, 'on');
    assert.deepEqual(st.profiles.map((p) => p.state).sort(), ['gone', 'on']);
    setSwitch(h, false);
    assert.equal(setSwitch(h, true).state, 'on');
    assert.ok(!existsSync(other), 'the deleted folder stays deleted');
    assert.ok(!existsSync(b.off));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: an off record next to settings that are on (put back by hand) goes when the state is read', () => {
  const h = home();
  try {
    writeFileSync(offFile(h), '2026-01-01T00:00:00.000Z\n');
    const st = switchStatus(h);
    assert.equal(st.state, 'on');
    assert.equal(st.since, undefined);
    // Kept, it would make the hook say "off on purpose" once the URL disappears some other way.
    assert.ok(!existsSync(offFile(h)));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: another URL set by hand while off still counts as off; on leaves it alone', () => {
  const h = home();
  try {
    setSwitch(h, false);
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' }, hooks: HOOKS }));
    assert.equal(switchStatus(h).state, 'off');
    assert.equal(setSwitch(h, true).profiles[0].state, 'other');
    assert.equal(read(h).env.ANTHROPIC_BASE_URL, 'https://gw.example.com');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: a settings write that fails leaves no off record behind', { skip: process.getuid?.() === 0 }, () => {
  const h = home();
  const dir = join(h, '.claude');
  chmodSync(dir, 0o500); // the temporary file cannot be created next to settings.json
  try {
    assert.throws(() => setSwitch(h, false));
    assert.ok(!existsSync(offFile(h)), 'settings still on: no record claiming off');
  } finally {
    chmodSync(dir, 0o700);
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: every installed profile at once; mixed while they differ', () => {
  const h = home();
  const other = join(h, 'profile-b');
  mkdirSync(other);
  const onB = JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9000' }, hooks: HOOKS });
  try {
    const b = profileFor(other, h);
    assert.notEqual(b.marker, profileFor(undefined, h).marker);
    writeFileSync(join(other, 'settings.json'), onB);
    writeFileSync(b.marker, 'http://127.0.0.1:9000');
    writeFileSync(b.profile!, b.settings);
    assert.equal(installedProfiles(h).length, 2);
    setSwitch(h, false);
    assert.deepEqual(JSON.parse(readFileSync(b.settings, 'utf8')), { hooks: HOOKS });
    assert.ok(existsSync(b.off));
    // One turned back on by hand: mixed.
    writeFileSync(b.settings, onB);
    assert.equal(switchStatus(h).state, 'mixed');
    setSwitch(h, true);
    assert.equal(switchStatus(h).state, 'on');
    assert.equal(read(h).env.ANTHROPIC_BASE_URL, URL_A);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: CLAUDE_CONFIG_DIR naming the default folder keeps the plain record names', () => {
  const h = home();
  try {
    assert.equal(profileFor(join(h, '.claude'), h).marker, profileFor(undefined, h).marker);
    assert.equal(profileFor(`${join(h, '.claude')}/`, h).off, offFile(h));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: a CLAUDE_CONFIG_DIR under a symlink keeps its record names once the folder exists', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    mkdirSync(join(h, 'real'));
    symlinkSync(join(h, 'real'), join(h, 'link'));
    const dir = join(h, 'link', 'profile', 'nested');
    const before = profileFor(dir, h).marker;
    mkdirSync(dir, { recursive: true });
    assert.equal(profileFor(dir, h).marker, before);
    assert.equal(profileFor(join(h, 'real', 'profile', 'nested'), h).marker, before, 'the same folder by its real path');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: a CLAUDE_CONFIG_DIR made by install under a symlink is uninstalled with its records', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    mkdirSync(join(h, 'real'));
    symlinkSync(join(h, 'real'), join(h, 'link'));
    const dir = join(h, 'link', 'profile');
    const env = { CLAUDE_CONFIG_DIR: dir };
    const r = run(h, 'install.mjs', ['--no-service'], env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(profileFor(dir, h).marker));
    const u = run(h, 'install.mjs', ['uninstall', '--no-service'], env);
    assert.equal(u.status, 0, u.stderr);
    assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).env?.ANTHROPIC_BASE_URL, undefined);
    assert.deepEqual(readdirSync(join(h, '.local', 'state', 'trustbutmask')).filter((n) => n.startsWith('installed-')), []);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: records an older install left under the unresolved path tag are renamed and then removed', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    mkdirSync(join(h, 'real', 'profile'), { recursive: true });
    symlinkSync(join(h, 'real'), join(h, 'link'));
    const dir = join(h, 'link', 'profile');
    const env = { CLAUDE_CONFIG_DIR: dir };
    assert.equal(run(h, 'install.mjs', ['--no-service'], env).status, 0);
    // As an older install named them: the hash of the path as given, before install made the folder.
    const old = `-${createHash('sha256').update(dir).digest('hex').slice(0, 12)}`;
    const now = profileFor(dir, h);
    const state = join(h, '.local', 'state', 'trustbutmask');
    const renamed = (p: string) => p.replace(now.marker.slice(join(state, 'installed-base-url').length), old);
    for (const p of [now.marker, now.profile!, now.guard]) renameSync(p, renamed(p));
    writeFileSync(renamed(now.off), '2026-01-01T00:00:00.000Z\n');
    assert.ok(!existsSync(now.marker));
    assert.equal(adoptOldRecords(dir, h), true);
    assert.ok(existsSync(now.marker) && existsSync(now.profile!) && existsSync(now.guard) && existsSync(now.off));
    assert.equal(adoptOldRecords(dir, h), false, 'nothing left to rename');
    // Left under the old name again: uninstall renames it first and removes it with the rest.
    renameSync(now.marker, renamed(now.marker));
    const u = run(h, 'install.mjs', ['uninstall', '--no-service'], env);
    assert.equal(u.status, 0, u.stderr);
    assert.deepEqual(readdirSync(state).filter((n) => n.startsWith('installed-')), []);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: old and new names both there (an older rerun once the folder existed): one set, the first install\'s rules still taken out', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    mkdirSync(join(h, 'real', 'profile'), { recursive: true });
    symlinkSync(join(h, 'real'), join(h, 'link'));
    const dir = join(h, 'link', 'profile');
    const env = { CLAUDE_CONFIG_DIR: dir };
    assert.equal(run(h, 'install.mjs', ['--no-service'], env).status, 0);
    const now = profileFor(dir, h);
    const state = join(h, '.local', 'state', 'trustbutmask');
    const old = `-${createHash('sha256').update(dir).digest('hex').slice(0, 12)}`;
    const oldName = (p: string) => p.replace(now.marker.slice(join(state, 'installed-base-url').length), old);
    // The first install's records, with a rule the rerun found in place and so did not record as its own.
    const firstRule = 'Read(//first/install/rule)';
    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
    settings.permissions.deny.push(firstRule);
    // The port changed since the first install, and the switch put the first install's URL back.
    settings.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:1';
    writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings));
    writeFileSync(oldName(now.marker), 'http://127.0.0.1:1');
    writeFileSync(oldName(now.profile!), join(dir, 'settings.json'));
    writeFileSync(oldName(now.guard), JSON.stringify({ deny: [firstRule], createdPermissions: true, createdDeny: true }));
    // The rerun found the lists in place: it created neither.
    const rerun = JSON.parse(readFileSync(now.guard, 'utf8'));
    writeFileSync(now.guard, JSON.stringify({ ...rerun, createdPermissions: false, createdDeny: false }));
    assert.equal(installedProfiles(h).length, 2, 'listed twice before');
    const u = run(h, 'install.mjs', ['uninstall', '--no-service'], env);
    assert.equal(u.status, 0, u.stderr);
    assert.doesNotMatch(u.stdout, /다른 프로필/);
    assert.deepEqual(readdirSync(state).filter((n) => n.startsWith('installed-')), []);
    const after = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
    assert.equal(after.permissions, undefined, 'the merged guard record takes out the first install\'s rule and the list it created');
    assert.equal(after.env?.ANTHROPIC_BASE_URL, undefined, 'the URL record the settings held was kept, so its URL goes');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: nothing installed is none, and nothing is written', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    assert.equal(switchStatus(h).state, 'none');
    assert.equal(setSwitch(h, false).state, 'none');
    assert.ok(!existsSync(join(h, '.local')));
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch: a symlinked settings.json (dotfiles) stays a link, its target gets the change', () => {
  const h = home();
  const target = join(h, 'dotfiles-settings.json');
  writeFileSync(target, JSON.stringify({ env: { ANTHROPIC_BASE_URL: URL_A }, hooks: HOOKS }));
  chmodSync(target, 0o600);
  const link = join(h, '.claude', 'settings.json');
  rmSync(link);
  symlinkSync(target, link);
  try {
    setSwitch(h, false);
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.deepEqual(JSON.parse(readFileSync(target, 'utf8')), { hooks: HOOKS });
    assert.equal(lstatSync(target).mode & 0o777, 0o600);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

// ---- the command and install.mjs, against a throwaway HOME ----

// Proxy variables of the shell running the tests would add the warning below to every command.
const PROXY_ENV = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY', 'NO_PROXY', 'no_proxy'];
function run(h: string, script: string, args: string[], extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, HOME: h };
  for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', ...PROXY_ENV]) delete env[k];
  Object.assign(env, extra);
  return spawnSync(process.execPath, [join(repo, 'scripts', script), ...args], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' });
}

test('rerunCommand: a profile as it was installed, from its run record; without one its folder and the fallback env', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    const dir = join(h, '.local', 'state', 'trustbutmask');
    mkdirSync(dir, { recursive: true });
    const other = join(h, 'other dir');
    const p = profileFor(other, h);
    const none = rerunCommand(p, 'node install.mjs', h, { fallback: { TRUSTBUTMASK_PORT: '8799', CLAUDE_CONFIG_DIR: '/elsewhere' } });
    assert.deepEqual(none, { cmd: `TRUSTBUTMASK_PORT=8799 CLAUDE_CONFIG_DIR='${other}' node install.mjs`, recorded: false });
    assert.deepEqual(rerunCommand(profileFor(undefined, h), 'node install.mjs', h), { cmd: 'node install.mjs', recorded: false });
    // Recorded: its env and flags only, not the fallback; flags install would not take for this are dropped.
    writeFileSync(p.run, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: other, TRUSTBUTMASK_PORT: '8787', TRUSTBUTMASK_VAULT: 'memory', PATH: '/x' }, args: ['--no-service', 'uninstall', '--dev'] }));
    assert.deepEqual(rerunCommand(p, 'node install.mjs', h, { fallback: { TRUSTBUTMASK_PORT: '8799' } }), { cmd: `TRUSTBUTMASK_PORT=8787 TRUSTBUTMASK_VAULT=memory CLAUDE_CONFIG_DIR='${other}' node install.mjs --no-service --dev`, recorded: true });
    // omit: a key the caller has the user give anew (the busy port).
    assert.equal(rerunCommand(p, 'node install.mjs', h, { omit: ['TRUSTBUTMASK_PORT'] }).cmd, `TRUSTBUTMASK_VAULT=memory CLAUDE_CONFIG_DIR='${other}' node install.mjs --no-service --dev`);
    // A record whose folder is not its file name's (copied by hand from the default profile's) is none:
    // its command would reinstall the default profile instead.
    writeFileSync(p.run, JSON.stringify({ env: { TRUSTBUTMASK_VAULT: 'memory' }, args: ['--dev'] }));
    assert.deepEqual(rerunCommand(p, 'node install.mjs', h), { cmd: `CLAUDE_CONFIG_DIR='${other}' node install.mjs`, recorded: false });
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('switch command: disconnect says what it means for open and resumed sessions; connect, status, and the old on/off', () => {
  const h = home();
  try {
    const off = run(h, 'switch.ts', ['disconnect']);
    assert.equal(off.status, 0, off.stderr);
    assert.match(off.stdout, /프록시 연결: 연결 끊김/);
    assert.match(off.stdout, /거치지 않고 보호 없이 Anthropic에 바로 보냅니다/);
    assert.match(off.stdout, /열려 있는 세션은 계속 거쳐 가며 마스킹합니다/);
    assert.match(off.stdout, /--resume/);
    assert.match(off.stdout, /npm run connect/);
    assert.match(run(h, 'switch.ts', ['status']).stdout, /프록시 연결: 연결 끊김/);
    const on = run(h, 'switch.ts', ['connect']);
    assert.equal(on.status, 0, on.stderr);
    assert.match(on.stdout, /프록시 연결: 연결됨/);
    // The earlier names still work.
    assert.match(run(h, 'switch.ts', ['off']).stdout, /프록시 연결: 연결 끊김/);
    assert.match(run(h, 'switch.ts', ['on']).stdout, /프록시 연결: 연결됨/);
    assert.equal(run(h, 'switch.ts', ['bogus']).status, 1);
    assert.equal(run(h, 'switch.ts', ['toString']).status, 1);
    // Off, then the hooks gone: on cannot switch it, and says so in its exit code too.
    run(h, 'switch.ts', ['disconnect']);
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ model: 'x' }));
    const stuck = run(h, 'switch.ts', ['connect']);
    assert.equal(stuck.status, 1);
    assert.match(stuck.stdout, /훅이 없어 그대로 두었습니다/);
    assert.match(stuck.stderr, /아직 끊긴 프로필이 있습니다/);
    // The rerun it names is that profile's: without a record only the plain command, and the flags
    // and env are the user's to repeat; with one, the env and flags the install ran with.
    assert.match(stuck.stdout, /옵션·환경변수가 있으면 그대로 붙이세요\.\n {6}node scripts\/install\.mjs\n/);
    writeFileSync(join(h, '.local', 'state', 'trustbutmask', 'installed-run.json'), JSON.stringify({ env: { TRUSTBUTMASK_PORT: '8787' }, args: ['--no-service', '--dev'] }));
    const told = run(h, 'switch.ts', ['connect']).stdout;
    assert.match(told, /다시 실행하세요\.\n {6}TRUSTBUTMASK_PORT=8787 node scripts\/install\.mjs --no-service --dev\n/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
  const empty = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  try {
    const r = run(empty, 'switch.ts', ['disconnect']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /install\.mjs/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test('switch command: connect and status warn when a proxy variable takes Claude Code off the proxy', () => {
  const PROXY = { HTTPS_PROXY: 'http://proxy.example.test:3128' };
  const h = home();
  try {
    run(h, 'switch.ts', ['disconnect']);
    // Off: nothing goes to the proxy variable's proxy through ours, so nothing to say.
    assert.doesNotMatch(run(h, 'switch.ts', ['status'], PROXY).stdout, /⚠️/);
    const on = run(h, 'switch.ts', ['connect'], PROXY);
    assert.equal(on.status, 1, 'connected, but not through TrustButMask');
    assert.match(on.stdout, /프록시 연결: 연결됨/);
    assert.match(on.stdout, /npm run disconnect로 끊으세요\. 끊어도 열려 있는 Claude Code 세션은/);
    assert.match(on.stderr, /연결했지만 Claude Code가 다른 프록시로 보냅니다/);
    assert.match(on.stdout, /환경변수 HTTPS_PROXY가 설정되어 있고 NO_PROXY가 이 주소\(127\.0\.0\.1\)를 빼 주지 않습니다/);
    assert.match(on.stdout, /셸 설정의 NO_PROXY에 127\.0\.0\.1 항목을 더하고/);
    assert.match(on.stdout, /export NO_PROXY="\$\{NO_PROXY:\+\$NO_PROXY,\}127\.0\.0\.1"/);
    assert.doesNotMatch(on.stdout, /다음 메시지부터 프록시를 거쳐 마스킹합니다/, 'not while they go to the other proxy');
    const st = run(h, 'switch.ts', ['status'], PROXY);
    assert.match(st.stdout, /⚠️/);
    assert.equal(st.status, 0, 'status only reports');
    // Covered by NO_PROXY: connected as usual.
    run(h, 'switch.ts', ['disconnect']);
    const ok = run(h, 'switch.ts', ['connect'], { ...PROXY, no_proxy: 'example.test,127.0.0.1' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.doesNotMatch(ok.stdout, /⚠️/);
    assert.match(ok.stdout, /다음 메시지부터 프록시를 거쳐 마스킹합니다/);
    assert.doesNotMatch(run(h, 'switch.ts', ['disconnect'], PROXY).stdout, /⚠️/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
  // A NO_PROXY in settings env replaces the shell's: that is the one named, with no shell command.
  const s = home({ env: { ANTHROPIC_BASE_URL: URL_A, NO_PROXY: 'example.test' }, hooks: HOOKS });
  try {
    const r = run(s, 'switch.ts', ['status'], { ...PROXY, NO_PROXY: '127.0.0.1' });
    assert.match(r.stdout, /settings\.json의 env\.NO_PROXY에 127\.0\.0\.1 항목을 더하고/);
    assert.doesNotMatch(r.stdout, /export NO_PROXY/);
    // No proxy variable anywhere: nothing.
    assert.equal(proxyRisks(s, {}).length, 0);
    // The variable in settings env counts as in the shell.
    const p = home({ env: { ANTHROPIC_BASE_URL: URL_A, https_proxy: 'http://proxy.example.test:3128' }, hooks: HOOKS });
    try {
      assert.deepEqual(proxyRisks(p, {}).map((x) => [x.via, x.host, x.inSettings]), [['https_proxy', '127.0.0.1', undefined]]);
      assert.equal(proxyRisks(p, { NO_PROXY: '127.0.0.0/8' }).length, 0);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  } finally {
    rmSync(s, { recursive: true, force: true });
  }
});

test('install: a rerun keeps a switched-off profile off, with the new URL recorded for on', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  mkdirSync(join(h, '.claude'));
  writeFileSync(join(h, '.claude', 'settings.json'), '{}');
  try {
    assert.equal(run(h, 'install.mjs', ['--no-service']).status, 0);
    const url = read(h).env.ANTHROPIC_BASE_URL;
    setSwitch(h, false);
    // As after a port change: the marker holds an older URL.
    writeFileSync(join(h, '.local', 'state', 'trustbutmask', 'installed-base-url'), 'http://127.0.0.1:1');
    const r = run(h, 'install.mjs', ['--no-service']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /끊어 둔 상태라 그대로 두었습니다/);
    // The trustbutmask command the first run installed (scripts/launcher.mjs), by its full path: not on this PATH.
    assert.match(r.stdout, /\.local\/bin\/trustbutmask connect\n/, 'connecting is the next step, not restarting sessions');
    assert.doesNotMatch(r.stdout, /그래야 설정이 적용됩니다/);
    assert.equal(read(h).env?.ANTHROPIC_BASE_URL, undefined);
    assert.match(read(h).hooks.SessionStart[0].hooks[0].command, /session-status\.mjs/, 'hooks still merged');
    assert.equal(readFileSync(join(h, '.local', 'state', 'trustbutmask', 'installed-base-url'), 'utf8'), url);
    setSwitch(h, true);
    assert.equal(read(h).env.ANTHROPIC_BASE_URL, url);
    // Put back by hand while recorded off, then installed again: on, and the record goes.
    setSwitch(h, false);
    const s = read(h);
    s.env = { ...s.env, ANTHROPIC_BASE_URL: url };
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify(s));
    assert.equal(run(h, 'install.mjs', ['--no-service']).status, 0);
    assert.ok(!existsSync(offFile(h)));
    // Uninstalled while off: the off record goes with the others.
    setSwitch(h, false);
    assert.equal(run(h, 'install.mjs', ['uninstall', '--no-service']).status, 0);
    assert.ok(!existsSync(offFile(h)));
    assert.equal(switchStatus(h).state, 'none');
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test('install: uninstalling the service names a switched-off profile apart: hooks and records left', () => {
  const h = mkdtempSync(join(tmpdir(), 'trustbutmask-switch-'));
  const a = join(h, 'a');
  mkdirSync(a);
  mkdirSync(join(h, '.claude'));
  writeFileSync(join(h, '.claude', 'settings.json'), '{}');
  // Fake service tools first on PATH: the real login agent of this machine is never touched.
  const bin = join(h, 'bin');
  mkdirSync(bin);
  for (const t of ['launchctl', 'systemctl']) {
    writeFileSync(join(bin, t), '#!/bin/sh\nexit 1\n');
    chmodSync(join(bin, t), 0o755);
  }
  const go = (config: string | undefined, args: string[]) => {
    const env: Record<string, string | undefined> = { ...process.env, HOME: h, CLAUDE_CONFIG_DIR: config, PATH: `${bin}:${process.env.PATH}` };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE']) delete env[k];
    if (config === undefined) delete env.CLAUDE_CONFIG_DIR;
    return spawnSync(process.execPath, [join(repo, 'scripts', 'install.mjs'), ...args], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' });
  };
  try {
    assert.equal(go(a, ['--no-service']).status, 0);
    assert.equal(go(undefined, ['--no-service']).status, 0);
    setSwitch(h, false);
    const r = go(undefined, ['uninstall']);
    assert.doesNotMatch(r.stderr, /아직 이 프록시를 가리킵니다/);
    assert.match(r.stderr, /프록시 연결을 끊어 둔 프로필이라[\s\S]*훅과 설치 기록이 남아 있습니다[\s\S]*uninstall --no-service/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});
