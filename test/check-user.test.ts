import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { otherUser } from '../scripts/check-user.mjs';

// A PATH with node and nothing else (node's own folder may be /usr/bin, git and systemctl beside it):
// were the check ever to come too late, the scripts run below reach no git, launchctl or systemctl.
const nodeOnly = mkdtempSync(join(tmpdir(), 'trustbutmask-nodeonly-'));
symlinkSync(process.execPath, join(nodeOnly, 'node'));
after(() => rmSync(nodeOnly, { recursive: true, force: true }));

test('otherUser: root through sudo or doas from someone else, or a HOME owned by another user', () => {
  // Linux sudo: HOME=/root, owned by root, so only the sudo variables tell.
  assert.deepEqual(otherUser({ uid: 0, env: { SUDO_UID: '501', SUDO_USER: 'dev' }, homeOwner: 0 }), { via: 'sudo', user: 'dev' });
  // macOS sudo keeps the user's HOME: the sudo variables come first.
  assert.deepEqual(otherUser({ uid: 0, env: { SUDO_UID: '501' }, homeOwner: 501 }), { via: 'sudo', user: undefined });
  assert.deepEqual(otherUser({ uid: 0, env: { DOAS_USER: 'dev' }, homeOwner: 0 }), { via: 'doas', user: 'dev' });
  assert.deepEqual(otherUser({ uid: 0, env: { PKEXEC_UID: '1000' }, homeOwner: 0 }), { via: 'pkexec', user: undefined });
  // One command through sudo, even one a shell runs (sudo -i <command>).
  for (const SUDO_COMMAND of ['/usr/bin/node scripts/install.mjs', '/bin/bash -c node scripts/install.mjs', '/opt/homebrew/bin/node'])
    assert.deepEqual(otherUser({ uid: 0, env: { SUDO_UID: '501', SUDO_COMMAND }, homeOwner: 0 }), { via: 'sudo', user: undefined }, SUDO_COMMAND);
  // A sudo shell that kept the user's HOME (macOS sudo -s): still the user's folder.
  assert.deepEqual(otherUser({ uid: 0, env: { SUDO_UID: '501', SUDO_COMMAND: '/bin/zsh' }, homeOwner: 501 }), { via: 'sudo', user: undefined });
  // su without -, or sudo with its variables stripped: the HOME owner tells.
  assert.deepEqual(otherUser({ uid: 0, env: {}, homeOwner: 501 }), { via: 'home', owner: 501, uid: 0 });
  assert.deepEqual(otherUser({ uid: 501, env: {}, homeOwner: 0 }), { via: 'home', owner: 0, uid: 501 });
});

test("otherUser: root as itself (a container), sudo from root to root, a root shell with root's HOME, sudo -u to another user with its own HOME, and what cannot be told pass", () => {
  assert.equal(otherUser({ uid: 0, env: {}, homeOwner: 0 }), undefined);
  assert.equal(otherUser({ uid: 0, env: { SUDO_UID: '0', SUDO_USER: 'root' }, homeOwner: 0 }), undefined);
  assert.equal(otherUser({ uid: 0, env: { DOAS_USER: 'root' }, homeOwner: 0 }), undefined);
  assert.equal(otherUser({ uid: 0, env: { PKEXEC_UID: '0' }, homeOwner: 0 }), undefined);
  // A root shell (sudo -i, sudo -s) with root's own HOME: Claude Code run there is root's.
  for (const SUDO_COMMAND of ['/bin/bash', '/usr/bin/zsh', 'sh', '/bin/-bash', '/usr/bin/su', '/bin/su'])
    assert.equal(otherUser({ uid: 0, env: { SUDO_UID: '501', SUDO_USER: 'dev', SUDO_COMMAND }, homeOwner: 0 }), undefined, SUDO_COMMAND);
  assert.equal(otherUser({ uid: 502, env: { SUDO_UID: '501' }, homeOwner: 502 }), undefined);
  assert.equal(otherUser({ uid: 501, env: {}, homeOwner: 501 }), undefined);
  // Windows has no uid; a HOME not made yet has no owner.
  assert.equal(otherUser({ uid: undefined, env: { SUDO_UID: '501' }, homeOwner: 0 }), undefined);
  assert.equal(otherUser({ uid: 501, env: {}, homeOwner: undefined }), undefined);
});

const ownHome = mkdtempSync(join(tmpdir(), 'tbm-check-user-'));
after(() => rmSync(ownHome, { recursive: true, force: true }));
const checkUserWith = (opts: string) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(new URL('../scripts/check-user.mjs', import.meta.url).href)}).then((m) => m.checkUser(${opts}))`], {
    encoding: 'utf8',
    // Its own HOME: the language comes from the home's state folder (hooks/i18n.mjs), not the real one's.
    env: { ...process.env, HOME: ownHome, NO_COLOR: '1' },
  });

test('checkUser under sudo: stops with exit 1, names the user and says to run it again without sudo', () => {
  const r = checkUserWith(`{ uid: 0, env: { SUDO_UID: '501', SUDO_USER: 'dev' }, home: ${JSON.stringify(homedir())} }`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /✗ sudo로 실행해서 멈췄습니다\. TrustButMask는 Claude Code를 쓰는 사용자\(dev\)로 실행해야 합니다\./);
  assert.match(r.stderr, /sudo 없이 같은 명령을 다시 실행하세요\./);
  assert.match(r.stderr, /아무것도 바꾸지 않았습니다\./);
});

test('checkUser with a HOME owned by another user: stops with exit 1 and names the folder', () => {
  const uid = statSync('/').uid + 12345;
  const r = checkUserWith(`{ uid: ${uid}, env: {}, home: '/' }`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /✗ 홈 폴더\(\/\)의 주인이 지금 사용자가 아니라서 멈췄습니다\./);
});

// Not where HOME belongs to another uid (a CI container job running as root): refused there by design.
test('checkUser as the user who owns HOME: passes', { skip: process.getuid?.() !== statSync(homedir()).uid }, () => {
  const r = checkUserWith('');
  assert.equal(r.status, 0, r.stderr);
});

// Each command that writes the user's state stops before writing when HOME is another user's
// ('/' is root's). Not as root: '/' would be the runner's own and the command would go on.
for (const [name, args] of [
  ['install.mjs', []],
  ['install.mjs', ['uninstall']],
  ['update.ts', ['--yes']],
  ['switch.ts', ['disconnect']],
  ['inspector-setup.mjs', []],
  ['shadow-setup.mjs', []],
  ['judge-setup.mjs', []],
  ['language.mjs', ['en']],
] as const) {
  test(`${name} ${args.join(' ')}: stops with a HOME owned by another user, nothing written`, { skip: process.getuid?.() === 0 || process.platform === 'win32' }, () => {
    const r = spawnSync(process.execPath, [new URL(`../scripts/${name}`, import.meta.url).pathname, ...args], {
      encoding: 'utf8',
      env: { PATH: nodeOnly, HOME: '/', NO_COLOR: '1', TRUSTBUTMASK_TEST_LANGUAGE: 'ko' },
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /✗ 홈 폴더\(\/\)의 주인이 지금 사용자가 아니라서 멈췄습니다\./);
    assert.equal(r.stdout, '');
  });
}

test('switch.ts status only reads: not stopped with a HOME owned by another user', { skip: process.getuid?.() === 0 || process.platform === 'win32' }, () => {
  const r = spawnSync(process.execPath, [new URL('../scripts/switch.ts', import.meta.url).pathname, 'status'], {
    encoding: 'utf8',
    env: { PATH: nodeOnly, HOME: '/', NO_COLOR: '1', TRUSTBUTMASK_TEST_LANGUAGE: 'ko' },
  });
  assert.doesNotMatch(r.stderr, /멈췄습니다/);
  assert.match(r.stdout + r.stderr, /설치 안 됨/);
});
