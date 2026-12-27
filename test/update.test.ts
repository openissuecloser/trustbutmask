import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profileFor, recordDir } from '../src/switch.ts';
import { compareVersions, type InstallRun, installRuns, newerSections, repoEnv, runUpdate, type UpdateDeps } from '../src/update.ts';

test('update: versions compare by number, other text as 0.0.0', () => {
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0);
  assert.ok(compareVersions('0.8.0', '0.8.1') < 0);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('Unreleased', '0.0.0'), 0);
});

const CHANGELOG = `# 변경 기록

## [Unreleased]

### 변경

- 무엇.

## [0.3.0] - 2026-12-10

요약.

**할 일:** 설정을 고친다.

- 첫째.
- 둘째.

### 추가

- 새것.

## [0.2.0] - 2026-12-01

### 수정

- 고침.

## [0.1.0] - 2026-11-01

**할 일:** 옛 할 일.
`;

test('update: git runs in this repository whatever repository the environment names', (t) => {
  // In a git hook or `git rebase -x`, GIT_DIR names the repository that started it, and -C does not win over it.
  const dir = mkdtempSync(join(tmpdir(), 'tbm-gitenv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clean = repoEnv({ PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' });
  const git = (repo: string, args: string[], env: NodeJS.ProcessEnv) => execFileSync('git', ['-C', join(dir, repo), ...args], { encoding: 'utf8', env }).trim();
  for (const repo of ['ours', 'other']) {
    mkdirSync(join(dir, repo));
    git(repo, ['init', '-q'], clean);
    git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', repo], clean);
  }
  // Configuration given in the environment (safe.directory, a proxy) is the machine's, not one repository's: kept.
  const config = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'tbm.fromenv', GIT_CONFIG_VALUE_0: 'yes' };
  const hook = { ...clean, ...config, GIT_DIR: join(dir, 'other', '.git'), GIT_WORK_TREE: join(dir, 'other'), GIT_INDEX_FILE: join(dir, 'other', '.git', 'index'), GIT_AUTHOR_NAME: 'kept' };
  assert.equal(git('ours', ['log', '-1', '--format=%s'], hook), 'other', 'as git does it: the environment wins');
  const env = repoEnv(hook);
  assert.equal(git('ours', ['log', '-1', '--format=%s'], env), 'ours');
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(env.GIT_AUTHOR_NAME, 'kept', 'the rest of the environment stays');
  assert.equal(git('ours', ['config', '--get', 'tbm.fromenv'], env), 'yes');
});

test('update: the sections newer than the running version, with their **할 일** up to the next heading', () => {
  assert.deepEqual(newerSections(CHANGELOG, '0.1.0'), [
    { version: 'Unreleased', todo: undefined },
    { version: '0.3.0', todo: '**할 일:** 설정을 고친다.\n\n- 첫째.\n- 둘째.' },
    { version: '0.2.0', todo: undefined },
  ]);
  assert.deepEqual(newerSections(CHANGELOG, '0.3.0'), [{ version: 'Unreleased', todo: undefined }]);
  // An empty [Unreleased] is no news.
  assert.deepEqual(newerSections('## [Unreleased]\n\n## [0.1.0]\n', '0.1.0'), []);
});

test('update: in English, the **To do** block before **할 일**, up to it; a section without one gives the Korean', () => {
  const log = '## [0.3.0] - 2026-12-20\n\n**To do:** fix the settings.\n\n- One.\n\n**할 일:** 설정을 고친다.\n\n- 첫째.\n\n### 추가\n\n- 새것.\n\n## [0.2.0] - 2026-12-01\n\n**할 일:** 옛 할 일.\n\n## [0.1.0]\n';
  assert.deepEqual(newerSections(log, '0.1.0', 'en'), [
    { version: '0.3.0', todo: '**To do:** fix the settings.\n\n- One.' },
    { version: '0.2.0', todo: '**할 일:** 옛 할 일.' },
  ]);
  assert.deepEqual(newerSections(log, '0.1.0', 'ko'), [
    { version: '0.3.0', todo: '**할 일:** 설정을 고친다.\n\n- 첫째.' },
    { version: '0.2.0', todo: '**할 일:** 옛 할 일.' },
  ], 'Korean: never the English lines, as the update code of older versions reads it too');
  assert.equal(newerSections('## [0.3.0]\n\n**To do:** only English.\n\n### 추가\n', '0.1.0', 'en')[0].todo, '**To do:** only English.');
});

function records(home: string) {
  const dir = recordDir(home);
  mkdirSync(dir, { recursive: true });
  return dir;
}
/** A profile folder with its settings file: installRuns skips one whose file is gone. */
function settingsIn(dir: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), '{}');
}
const service = (env: Record<string, string> = {}, installed = true) => ({ installed, env: (k: string) => env[k] });

test('update: installs to redo come from each profile\'s record, the service\'s profile last and alone with the service', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-update-'));
  try {
    const dir = records(home);
    const b = join(home, 'profile-b');
    settingsIn(join(home, '.claude'));
    settingsIn(b);
    writeFileSync(profileFor(undefined, home).run, JSON.stringify({ env: { TRUSTBUTMASK_PORT: '9700' }, args: ['--harden', 'uninstall', '--purge'] }));
    writeFileSync(profileFor(b, home).run, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: b, TRUSTBUTMASK_VAULT: 'memory', PATH: '/evil' }, args: ['--dev'] }));
    // The service was installed last from profile b.
    let plan = installRuns(home, service({ CLAUDE_CONFIG_DIR: b }));
    assert.deepEqual(plan.runs.map((r) => [r.label, r.env, r.args, r.legacy]), [
      [join(home, '.claude'), { TRUSTBUTMASK_PORT: '9700' }, ['--harden', '--no-service'], false],
      [b, { CLAUDE_CONFIG_DIR: b, TRUSTBUTMASK_VAULT: 'memory' }, ['--dev'], false],
    ], 'only install flags and env keys are taken from a record');
    assert.equal(plan.restart, false);
    // Profile b was installed again with --no-service afterwards: nobody reinstalls the service.
    writeFileSync(profileFor(b, home).run, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: b }, args: ['--no-service'] }));
    assert.equal(installRuns(home, service({ CLAUDE_CONFIG_DIR: b })).restart, true);
    // No service at all: an update never adds one.
    plan = installRuns(home, service({}, false));
    assert.ok(plan.runs.every((r) => r.args.includes('--no-service')));
    assert.equal(plan.restart, false);
    // A record whose name does not match its folder is not run.
    writeFileSync(join(dir, 'installed-run-0123456789ab.json'), JSON.stringify({ env: { CLAUDE_CONFIG_DIR: join(home, 'other') }, args: [] }));
    assert.equal(installRuns(home, service({ CLAUDE_CONFIG_DIR: b })).runs.length, 2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('update: a profile installed before the run record takes the service\'s env, its --harden from its record', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-update-'));
  try {
    records(home);
    settingsIn(join(home, '.claude'));
    const p = profileFor(undefined, home);
    writeFileSync(p.marker, 'http://127.0.0.1:9700');
    writeFileSync(p.harden, '{}');
    const plan = installRuns(home, service({ TRUSTBUTMASK_PORT: '9700', TRUSTBUTMASK_CONFIG: '/c.json' }));
    assert.deepEqual(plan.runs, [{ env: { TRUSTBUTMASK_CONFIG: '/c.json', TRUSTBUTMASK_PORT: '9700' }, args: ['--harden'], label: join(home, '.claude'), legacy: true }]);
    assert.equal(plan.restart, false);
    assert.deepEqual(installRuns(home, service({}, false)).runs[0].args, ['--no-service', '--harden']);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---- runUpdate against real git: a bare "origin", a publisher clone, and the user's clone ----

function gitEnv(root: string) {
  const empty = join(root, 'gitconfig');
  writeFileSync(empty, '');
  // This machine's git config (signing, hooks, default branch) must not change what these see.
  return { ...process.env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
}

function repos() {
  const root = mkdtempSync(join(tmpdir(), 'trustbutmask-update-git-'));
  const env = gitEnv(root);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
  const origin = join(root, 'origin.git');
  const pub = join(root, 'pub');
  const user = join(root, 'user');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
  execFileSync('git', ['init', '-q', '-b', 'main', pub], { env });
  const publish = (version: string, changelog: string) => {
    writeFileSync(join(pub, 'package.json'), JSON.stringify({ version }));
    writeFileSync(join(pub, 'CHANGELOG.md'), changelog);
    git(pub, 'add', '-A');
    git(pub, 'commit', '-q', '-m', version);
    git(pub, 'push', '-q', origin, 'main');
  };
  publish('0.1.0', '## [0.1.0]\n');
  execFileSync('git', ['clone', '-q', origin, user], { env });
  return { root, git, user, publish, done: () => rmSync(root, { recursive: true, force: true }) };
}

function deps(r: ReturnType<typeof repos>, over: Partial<UpdateDeps> = {}) {
  const lines: string[] = [];
  const installs: InstallRun[] = [];
  const flag: { pending: string | undefined } = { pending: undefined };
  const d: UpdateDeps = {
    git: (args) => r.git(r.user, ...args),
    out: (l = '') => lines.push(l),
    err: (l) => lines.push(`ERR ${l}`),
    confirm: async () => true,
    interactive: true,
    yes: false,
    checkNode: () => true,
    install: (run) => {
      installs.push(run);
      return 0;
    },
    restartService: async () => true,
    runs: () => ({ runs: [{ env: {}, args: [], label: 'p1', legacy: false }], restart: false }),
    pending: {
      get: () => flag.pending,
      set: (commit) => {
        flag.pending = commit;
      },
      clear: () => {
        flag.pending = undefined;
      },
    },
    self: 'trustbutmask update',
    ...over,
  };
  return { d, lines, installs, flag, text: () => lines.join('\n') };
}

const head = (r: ReturnType<typeof repos>) => r.git(r.user, 'rev-parse', 'HEAD').trim();
const version = (r: ReturnType<typeof repos>) => JSON.parse(readFileSync(join(r.user, 'package.json'), 'utf8')).version;

test('update: up to date says so and runs nothing', async () => {
  const r = repos();
  try {
    const t = deps(r);
    assert.equal(await runUpdate(t.d), 0);
    assert.match(t.text(), /이미 최신입니다 \(0\.1\.0\)/);
    assert.equal(t.installs.length, 0);
  } finally {
    r.done();
  }
});

test('update: shows the versions and what to do, asks, pulls, then installs every profile with the new code', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', `## [0.2.0]\n\n**할 일:** 설정을 고친다.\n\n### 추가\n\n- 새것.\n\n## [0.1.0]\n`);
    let asked = false;
    const t = deps(r, {
      confirm: async () => {
        asked = true;
        return true;
      },
      runs: () => ({ runs: [{ env: {}, args: ['--no-service'], label: 'p1', legacy: false }, { env: {}, args: [], label: 'p2', legacy: true }], restart: false }),
    });
    assert.equal(await runUpdate(t.d), 0, t.text());
    assert.ok(asked);
    assert.match(t.text(), /0\.1\.0 → 0\.2\.0 \(커밋 1개\)/);
    assert.match(t.text(), /\[0\.2\.0\]\n {4}\*\*할 일:\*\* 설정을 고친다\./);
    assert.match(t.text(), /설치 스크립트를 다시 실행합니다: p1, p2/);
    assert.match(t.text(), /설치 옵션 기록이 없어/, 'a legacy profile is named');
    assert.equal(version(r), '0.2.0');
    assert.deepEqual(t.installs.map((i) => i.label), ['p1', 'p2']);
    assert.match(t.text(), /업데이트했습니다: 0\.1\.0 → 0\.2\.0/);
  } finally {
    r.done();
  }
});

test('update: declined, or nobody to ask without --yes, changes nothing', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', '## [0.2.0]\n');
    const before = head(r);
    const no = deps(r, { confirm: async () => false });
    assert.equal(await runUpdate(no.d), 0);
    assert.match(no.text(), /아무것도 바꾸지 않았습니다/);
    const piped = deps(r, { interactive: false });
    assert.equal(await runUpdate(piped.d), 1);
    assert.match(piped.text(), /--yes를 붙이세요/);
    assert.equal(head(r), before);
    assert.equal(no.installs.length + piped.installs.length, 0);
    // --yes: no question.
    const yes = deps(r, { interactive: false, yes: true, confirm: async () => assert.fail('asked') });
    assert.equal(await runUpdate(yes.d), 0, yes.text());
    assert.equal(version(r), '0.2.0');
  } finally {
    r.done();
  }
});

test('update: a clone that is not plainly a copy is left alone (changed files, detached, own commits, no upstream)', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', '## [0.2.0]\n');
    const before = head(r);
    writeFileSync(join(r.user, 'package.json'), '{"version":"9.9.9"}');
    let t = deps(r);
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /파일을 고친 것이 있어/);
    assert.match(t.text(), /M package\.json/);
    r.git(r.user, 'checkout', '-q', '--', '.');
    // Untracked files are no obstacle to a fast-forward: not a reason to stop.
    writeFileSync(join(r.user, 'notes.txt'), 'x');
    r.git(r.user, 'checkout', '-q', '--detach');
    t = deps(r);
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /detached HEAD/);
    r.git(r.user, 'checkout', '-q', 'main');
    writeFileSync(join(r.user, 'mine.txt'), 'x');
    r.git(r.user, 'add', 'mine.txt');
    r.git(r.user, 'commit', '-q', '-m', 'mine');
    t = deps(r);
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /origin\/main에 없는 커밋이 있어/);
    r.git(r.user, 'reset', '-q', '--hard', before);
    r.git(r.user, 'branch', '-q', '--unset-upstream');
    t = deps(r);
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /따라가는 원격 브랜치가 없어/);
    assert.equal(head(r), before);
    assert.equal(t.installs.length, 0);
  } finally {
    r.done();
  }
});

test('update: a new version this Node cannot run is undone before anything of it runs', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', '## [0.2.0]\n');
    const before = head(r);
    const t = deps(r, { checkNode: () => false });
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /이 Node로 실행할 수 없어 이전 버전\(0\.1\.0\)으로 되돌렸습니다/);
    assert.equal(head(r), before);
    assert.equal(version(r), '0.1.0');
    assert.equal(t.installs.length, 0);
    assert.equal(t.flag.pending, undefined, 'undone: a rerun has nothing to finish');
  } finally {
    r.done();
  }
});

test('update: an install that fails is not undone, and stops the rest; a service nobody reinstalls is restarted', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', '## [0.2.0]\n');
    const t = deps(r, {
      install: (run) => (run.label === 'p1' ? 2 : assert.fail('ran on')),
      runs: () => ({ runs: [{ env: {}, args: [], label: 'p1', legacy: false }, { env: {}, args: [], label: 'p2', legacy: false }], restart: false }),
    });
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /설치 스크립트가 실패했습니다\(p1\)\. 새 버전은 받아 두었습니다/);
    assert.match(t.text(), /이전 버전으로 되돌리지 마세요/);
    assert.equal(version(r), '0.2.0');
    assert.equal(t.flag.pending, head(r), 'marked with the commit pulled');
    // Nobody to ask: a rerun without --yes says so and runs nothing.
    const piped = deps(r, { runs: t.d.runs, pending: t.d.pending, interactive: false });
    assert.equal(await runUpdate(piped.d), 1);
    assert.match(piped.text(), /--yes를 붙이세요/);
    assert.equal(piped.installs.length, 0);
    // The rerun has nothing to pull but finishes the installs, from the first, offline too.
    let asked = false;
    const again = deps(r, {
      runs: t.d.runs,
      pending: t.d.pending,
      git: (args) => (args[0] === 'fetch' ? assert.fail('fetched') : r.git(r.user, ...args)),
      confirm: async () => {
        asked = true;
        return true;
      },
    });
    assert.equal(await runUpdate(again.d), 0, again.text());
    assert.ok(asked);
    assert.match(again.text(), /받아 둔 버전\(0\.2\.0\)의 설치를 마치지 못했습니다/);
    assert.match(again.text(), /이어서 설치 스크립트를 다시 실행합니다: p1, p2/);
    assert.deepEqual(again.installs.map((i) => i.label), ['p1', 'p2']);
    assert.equal(t.flag.pending, undefined);
    // Finished: the next run is up to date again.
    const third = deps(r, { pending: t.d.pending });
    assert.equal(await runUpdate(third.d), 0);
    assert.match(third.text(), /이미 최신입니다/);
    assert.equal(third.installs.length, 0);
    r.publish('0.3.0', '## [0.3.0]\n');
    let restarted = false;
    const s = deps(r, {
      restartService: async () => {
        restarted = true;
        return true;
      },
      runs: () => ({ runs: [], restart: true }),
    });
    assert.equal(await runUpdate(s.d), 0, s.text());
    assert.ok(restarted);
    assert.match(s.text(), /다시 설치할 프로필이 없어 받은 뒤 상시 실행만 다시 시작합니다/);
  } finally {
    r.done();
  }
});

test('update: a pending update the Node cannot run stops before any install; a pull that fails leaves nothing pending', async () => {
  const r = repos();
  try {
    const t = deps(r, { checkNode: () => false });
    t.flag.pending = head(r);
    assert.equal(await runUpdate(t.d), 1);
    assert.match(t.text(), /받아 둔 버전은 이 Node로 실행할 수 없습니다/);
    assert.equal(t.installs.length, 0);
    assert.equal(t.flag.pending, head(r));
    r.publish('0.2.0', '## [0.2.0]\n');
    const m = deps(r, { git: (args) => (args[0] === 'merge' ? assert.fail('merge refused') : r.git(r.user, ...args)) });
    assert.equal(await runUpdate(m.d), 1);
    assert.match(m.text(), /받지 못했습니다/);
    assert.equal(m.flag.pending, undefined);
    assert.equal(m.installs.length, 0);
  } finally {
    r.done();
  }
});

test('update: a profile whose settings file is gone is skipped and named, not made again', async () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-update-'));
  const r = repos();
  try {
    records(home);
    const b = join(home, 'profile-b');
    const c = join(home, 'profile-c');
    settingsIn(b);
    writeFileSync(profileFor(b, home).run, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: b }, args: [] }));
    writeFileSync(profileFor(c, home).run, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: c }, args: [] }));
    // A service-only install has no settings to need.
    writeFileSync(profileFor(undefined, home).run, JSON.stringify({ env: {}, args: ['--no-settings'] }));
    const plan = installRuns(home, service({}, false));
    assert.deepEqual(plan.runs.map((x) => x.label).sort(), [join(home, '.claude'), b].sort());
    assert.deepEqual(plan.skipped, [c]);
    r.publish('0.2.0', '## [0.2.0]\n');
    const t = deps(r, { runs: () => plan });
    assert.equal(await runUpdate(t.d), 0, t.text());
    assert.match(t.text(), /settings 파일이 없어 건너뜁니다\(지운 프로필\): .*profile-c/);
  } finally {
    r.done();
    rmSync(home, { recursive: true, force: true });
  }
});

test('update: a record never asks install for --harden with --no-settings, which it refuses', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-update-'));
  try {
    records(home);
    writeFileSync(profileFor(undefined, home).run, JSON.stringify({ env: {}, args: ['--no-settings', '--harden'] }));
    assert.deepEqual(installRuns(home, service({}, false)).runs[0].args, ['--no-settings', '--no-service']);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('update: a profile installed before the run record without a service keeps the port of the URL it wrote', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-update-'));
  const saved = process.env.TRUSTBUTMASK_CONFIG;
  try {
    records(home);
    // No config file: the port install would take now is the default.
    process.env.TRUSTBUTMASK_CONFIG = join(home, 'none.json');
    const p = profileFor(undefined, home);
    settingsIn(join(home, '.claude'));
    writeFileSync(p.marker, 'http://127.0.0.1:9700');
    assert.deepEqual(installRuns(home, service({}, false)).runs[0].env, { TRUSTBUTMASK_PORT: '9700' });
    writeFileSync(p.marker, 'http://127.0.0.1:9608');
    assert.deepEqual(installRuns(home, service({}, false)).runs[0].env, {}, 'the default port is not pinned');
  } finally {
    if (saved === undefined) delete process.env.TRUSTBUTMASK_CONFIG;
    else process.env.TRUSTBUTMASK_CONFIG = saved;
    rmSync(home, { recursive: true, force: true });
  }
});

test('update: records an older install left under the unresolved path name are planned once, by the folder\'s tag', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-update-'));
  try {
    const dir = records(home);
    mkdirSync(join(home, 'real'));
    symlinkSync(join(home, 'real'), join(home, 'link'));
    const b = join(home, 'link', 'profile');
    settingsIn(b);
    const now = profileFor(b, home);
    const old = `-${createHash('sha256').update(b).digest('hex').slice(0, 12)}`;
    // A service-only install (--no-settings): only its run record names the folder.
    writeFileSync(join(dir, `installed-run${old}.json`), JSON.stringify({ env: { CLAUDE_CONFIG_DIR: b }, args: ['--no-settings'] }));
    let plan = installRuns(home, service({ CLAUDE_CONFIG_DIR: b }));
    assert.deepEqual(plan.runs.map((r) => [r.label, r.args, r.legacy]), [[b, ['--no-settings'], false]]);
    assert.equal(plan.restart, false, 'the service\'s profile, found by its tag, reinstalls it');
    assert.ok(existsSync(now.run));
    // Installed before the run record, then again once the folder existed: both names, planned once.
    rmSync(now.run);
    writeFileSync(join(dir, `installed-base-url${old}`), 'http://127.0.0.1:9608');
    writeFileSync(join(dir, `installed-settings${old}`), join(b, 'settings.json'));
    writeFileSync(now.marker, 'http://127.0.0.1:9608');
    writeFileSync(now.profile!, join(b, 'settings.json'));
    plan = installRuns(home, service({ CLAUDE_CONFIG_DIR: b }));
    assert.deepEqual(plan.runs.map((r) => [r.label, r.legacy]), [[b, true]]);
    assert.ok(!existsSync(join(dir, `installed-settings${old}`)));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('update: a mark for another commit than the clone has is dropped, not finished', async () => {
  const r = repos();
  try {
    const t = deps(r);
    t.flag.pending = '0'.repeat(40);
    assert.equal(await runUpdate(t.d), 0);
    assert.match(t.text(), /이미 최신입니다/);
    assert.equal(t.installs.length, 0);
    assert.equal(t.flag.pending, undefined);
  } finally {
    r.done();
  }
});

test('update: what a failed update owes is not lost: a newer fix is pulled and installed, a pull by hand still installs', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', '## [0.2.0]\n');
    const failed = deps(r, { install: () => 2 });
    assert.equal(await runUpdate(failed.d), 1);
    // A fix comes out: the rerun pulls it rather than repeat the failed version's installs.
    r.publish('0.2.1', '## [0.2.1]\n');
    const fixed = deps(r, { pending: failed.d.pending });
    assert.equal(await runUpdate(fixed.d), 0, fixed.text());
    assert.match(fixed.text(), /0\.2\.0 → 0\.2\.1/);
    assert.match(fixed.text(), /받아 둔 버전의 설치를 마치지 못해, 새 버전을 받은 뒤 함께 설치합니다/);
    assert.equal(fixed.installs.length, 1);
    assert.equal(failed.flag.pending, undefined);
    // Failed again, then pulled by hand past it: the installs are still owed.
    r.publish('0.2.2', '## [0.2.2]\n');
    const again = deps(r, { install: () => 2, pending: failed.d.pending });
    assert.equal(await runUpdate(again.d), 1);
    r.publish('0.2.3', '## [0.2.3]\n');
    r.git(r.user, 'pull', '-q', '--ff-only');
    const byHand = deps(r, { pending: failed.d.pending });
    assert.equal(await runUpdate(byHand.d), 0, byHand.text());
    assert.match(byHand.text(), /받아 둔 버전\(0\.2\.3\)의 설치를 마치지 못했습니다/);
    assert.equal(byHand.installs.length, 1);
    // Owed again; a newer version this Node cannot run is undone, and what was owed before still is.
    r.publish('0.2.4', '## [0.2.4]\n');
    assert.equal(await runUpdate(deps(r, { install: () => 2, pending: failed.d.pending }).d), 1);
    const before = head(r);
    r.publish('0.3.0', '## [0.3.0]\n');
    const old = deps(r, { checkNode: () => false, pending: failed.d.pending });
    assert.equal(await runUpdate(old.d), 1);
    assert.equal(head(r), before);
    assert.equal(failed.flag.pending, before);
  } finally {
    r.done();
  }
});

test('update: owed installs finish when a newer version needs a newer Node, stay owed across a pull, and never run over own commits offline', async () => {
  const r = repos();
  try {
    r.publish('0.2.0', '## [0.2.0]\n');
    const failed = deps(r, { install: () => 2 });
    assert.equal(await runUpdate(failed.d), 1);
    const at020 = head(r);
    // Owed already: the mark stays at what the clone had before a pull, which stays under HEAD.
    r.publish('0.2.1', '## [0.2.1]\n');
    assert.equal(await runUpdate(deps(r, { install: () => 2, pending: failed.d.pending }).d), 1);
    assert.equal(failed.flag.pending, at020);
    const at021 = head(r);
    // A newer version this Node cannot run: undone, then what this clone has is finished.
    r.publish('0.3.0', '## [0.3.0]\n');
    let checks = 0;
    const node = deps(r, { checkNode: () => ++checks > 1, pending: failed.d.pending });
    assert.equal(await runUpdate(node.d), 1, node.text());
    assert.equal(head(r), at021);
    assert.match(node.text(), /이 Node로 실행할 수 없어 이전 버전\(0\.2\.1\)으로 되돌렸습니다/);
    assert.match(node.text(), /받아 둔 버전\(0\.2\.1\)의 설치를 마쳤습니다/);
    assert.equal(node.installs.length, 1);
    assert.equal(failed.flag.pending, undefined);
    // Owed again, then a commit of the user's: offline, nothing runs over it.
    const again = deps(r, { install: () => 2, pending: failed.d.pending, checkNode: () => true });
    r.git(r.user, 'reset', '-q', '--hard', at020);
    assert.equal(await runUpdate(again.d), 1);
    writeFileSync(join(r.user, 'mine.txt'), 'x');
    r.git(r.user, 'add', 'mine.txt');
    r.git(r.user, 'commit', '-q', '-m', 'mine');
    const offline = deps(r, { pending: failed.d.pending, git: (args) => (args[0] === 'fetch' ? assert.fail('offline') : r.git(r.user, ...args)) });
    assert.equal(await runUpdate(offline.d), 1);
    assert.match(offline.text(), /없는 커밋이 있어 업데이트하지 않았습니다/);
    assert.equal(offline.installs.length, 0);
  } finally {
    r.done();
  }
});
