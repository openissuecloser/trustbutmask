import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolvePort } from '../src/config.ts';
import { recordDir } from '../src/switch.ts';
import { service } from '../src/service.ts';
import { t } from '../hooks/i18n.mjs';
import { inLanguage } from './language.ts';

const script = join(import.meta.dirname, '..', 'scripts', 'install.mjs');

// This machine's proxy settings would add a warning to every run.
const PROXY_ENV = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY', 'NO_PROXY', 'no_proxy'];

/** Runs install.mjs settings-only against a throwaway HOME holding this settings.json text. */
function install(settings: string, args: string[] = [], config?: unknown, extraEnv: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  const path = join(home, '.claude', 'settings.json');
  mkdirSync(join(home, '.claude'));
  writeFileSync(path, settings);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', ...PROXY_ENV]) delete env[k];
  if (config !== undefined) {
    env.TRUSTBUTMASK_CONFIG = join(home, 'config.json');
    writeFileSync(env.TRUSTBUTMASK_CONFIG, JSON.stringify(config));
  }
  Object.assign(env, extraEnv);
  try {
    const r = spawnSync(process.execPath, [script, ...args, '--no-service'], { env, encoding: 'utf8' });
    const kept = `${path}.hooks.bak`;
    return {
      status: r.status,
      stderr: r.stderr,
      after: readFileSync(path, 'utf8'),
      bak: existsSync(`${path}.bak`),
      // the copy kept when a hook of ours changed by hand is replaced: its text and mode
      hooksBak: existsSync(kept) ? { text: readFileSync(kept, 'utf8'), mode: statSync(kept).mode & 0o777 } : undefined,
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('install: settings shapes it cannot merge are refused before anything is written', () => {
  for (const [settings, why] of [
    ['{"hooks": []}', /hooks는 객체/], // used to "succeed" with the hook silently dropped
    ['{"hooks": {"PreToolUse": {}}}', /hooks.PreToolUse는 배열/],
    ['{"env": "x"}', /env는 객체/],
    ['{"env": {"ANTHROPIC_BASE_URL": 1}}', /ANTHROPIC_BASE_URL은 문자열/],
    ['[]', /올바른 JSON 객체가 아닙니다/],
  ] as const) {
    const r = install(settings);
    assert.equal(r.status, 1, settings);
    assert.match(r.stderr, why, settings);
    assert.equal(r.after, settings, `${settings}: left untouched`);
  }
  // uninstall says how to remove the agent anyway
  assert.match(install('{"hooks": []}', ['uninstall']).stderr, /--no-settings/);
});

test('install: a proxy variable without NO_PROXY for 127.0.0.1 is warned of, where to fix it named', () => {
  const warn = /환경변수 HTTPS_PROXY가 설정되어 있고 NO_PROXY가 127\.0\.0\.1을 빼 주지 않습니다/;
  const proxy = { HTTPS_PROXY: 'http://proxy.example.test:3128' };
  const shell = install('{}', [], undefined, proxy);
  assert.equal(shell.status, 0, shell.stderr);
  assert.match(shell.stderr, warn);
  assert.match(shell.stderr, /않습니다\. 이대로면 /);
  assert.match(shell.stderr, /셸 설정의 NO_PROXY/);
  assert.match(shell.stderr, /export NO_PROXY=/);
  // Covered in the shell, or by settings env (which replaces the shell's): nothing said.
  assert.doesNotMatch(install('{}', [], undefined, { ...proxy, NO_PROXY: 'example.test,127.0.0.1' }).stderr, warn);
  assert.doesNotMatch(install(JSON.stringify({ env: { NO_PROXY: '127.0.0.1' } }), [], undefined, proxy).stderr, warn);
  // A settings NO_PROXY that misses it replaces a shell one that has it: that file is the one to edit.
  const settings = install(JSON.stringify({ env: { NO_PROXY: 'example.test' } }), [], undefined, { ...proxy, NO_PROXY: '127.0.0.1' });
  assert.match(settings.stderr, warn);
  assert.match(settings.stderr, /settings\.json의 env\.NO_PROXY/);
  assert.doesNotMatch(settings.stderr, /export NO_PROXY=/);
  // Named by the key the file uses.
  assert.match(install(JSON.stringify({ env: { no_proxy: 'example.test' } }), [], undefined, proxy).stderr, /settings\.json의 env\.no_proxy에/);
  // The proxy variable set in settings env counts too; uninstall says nothing, nor does a run that
  // keeps another address (requests do not come to the proxy at all: said separately).
  assert.match(install(JSON.stringify({ env: proxy }), []).stderr, warn);
  assert.doesNotMatch(install('{}', ['uninstall'], undefined, proxy).stderr, warn);
  const kept = install(JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gateway.example.test' } }), [], undefined, proxy);
  assert.doesNotMatch(kept.stderr, warn);
  assert.match(kept.stderr, /그대로 두었습니다/);
  // Without the service (or a service manager), the rerun restarts nothing: the running proxy keeps the old upstream.
  assert.match(kept.stderr, /직접 다시 시작해야 upstream이 적용됩니다/);
});

test('install: switched off, a rerun still warns of the proxy variable, since connecting puts the address back', () => {
  const h = home('{}');
  try {
    assert.equal(h.run().status, 0);
    // What npm run disconnect leaves: the address out of settings, the off record in place.
    h.edit((s) => delete s.env.ANTHROPIC_BASE_URL);
    writeFileSync(join(recordDir(h.dir), 'installed-off'), String(Date.now()));
    const r = h.run([], { HTTPS_PROXY: 'http://proxy.example.test:3128' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.s.env?.ANTHROPIC_BASE_URL, undefined, 'still off');
    assert.match(r.stderr, /환경변수 HTTPS_PROXY가 설정되어 있고 NO_PROXY가 127\.0\.0\.1을 빼 주지 않습니다\. 다시 연결하면/);
  } finally {
    h.done();
  }
});

test('install: null hooks/env count as absent, as the merge treats them', () => {
  const r = install('{"hooks": null, "env": null}');
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  assert.match(s.hooks.PreToolUse[0].hooks[0].command, /label-guard\.mjs/);
  assert.match(s.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('install: a normal settings file gets the hook and the base URL, other entries kept', () => {
  const r = install(JSON.stringify({ env: { FOO: '1' }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'other' }] }] } }));
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  assert.equal(s.env.FOO, '1');
  assert.match(s.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(s.hooks.PreToolUse.length, 2);
  assert.match(s.hooks.PreToolUse[1].hooks[0].command, /label-guard\.mjs/);
});

test('install: a config the server would refuse (bad regex, bad domain, missing shared file) stops it before anything is written', () => {
  for (const config of [{ dictionary: [{ pattern: '(', regex: true }] }, { domains: ['not a domain'] }, { include: ['/nonexistent/trustbutmask-team.json'] }]) {
    const r = install('{}', [], config);
    assert.equal(r.status, 1, JSON.stringify(config));
    assert.equal(r.after, '{}', 'settings left untouched');
  }
});

test('install: a settings file already holding our hook is not taken as the pre-install backup', () => {
  const hook = (command: string) => JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command }] }] } });
  assert.equal(install(hook("'/n' '/x/hooks/label-guard.mjs'")).bak, false);
  assert.equal(install('{"env": {"FOO": "1"}}').bak, true);
  // The user's own hook of that file name, or the name elsewhere in the file, is no hook of ours: the
  // file is theirs, and this is the run that changes it first.
  assert.equal(install(hook('node ~/.claude/hooks/my-label-guard.mjs')).bak, true);
  assert.equal(install('{"permissions": {"allow": ["Bash(node hooks/session-status.mjs:*)"]}}').bak, true);
});

test("install: the user's own hooks that only share a file name with ours stay through install, rerun and uninstall", () => {
  const cmd = (command: string) => ({ hooks: [{ type: 'command', command }] });
  const theirs = {
    PreToolUse: [
      cmd('node ~/.claude/hooks/my-label-guard.mjs'),
      cmd('/usr/local/bin/label-guard.mjs --strict'),
      // our two quoted words with something else around them: not what this script writes
      cmd("echo 'checking' '/opt/tools/hooks/label-guard.mjs'"),
      // this clone's path as part of a longer one
      cmd(`/usr/bin/node ${join(import.meta.dirname, '..', 'hooks', 'label-guard.mjs')}.bak`),
      cmd(`/usr/bin/node /backup${join(import.meta.dirname, '..', 'hooks', 'label-guard.mjs')}`),
    ],
    SessionStart: [
      cmd('node /opt/tools/hooks/session-status.mjs --git'),
      cmd("node '/opt/tools/hooks/session-status.mjs'"),
      cmd("'/usr/bin/node' '/opt/tools/hooks/session-status.mjs' --git"),
      // an if of their own around it, and a variable of their own in front
      cmd("if [ -f /opt/on ]; then /opt/tools/mine.sh; else '/usr/bin/node' '/opt/tools/hooks/session-status.mjs'; fi"),
      cmd("MODE='strict' '/usr/bin/node' '/opt/tools/hooks/session-status.mjs'"),
    ],
    UserPromptSubmit: [cmd('node ~/.claude/hooks/slack-prompt-notice.mjs')],
  };
  const r = install(JSON.stringify({ hooks: theirs }));
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  for (const [k, list] of Object.entries(theirs)) {
    assert.deepEqual(s.hooks[k].slice(0, list.length), list, k);
    assert.equal(s.hooks[k].length, list.length + 1, `${k}: ours added after theirs`);
  }
  assert.equal(r.bak, true);
  const again = JSON.parse(install(r.after).after);
  for (const [k, list] of Object.entries(theirs)) assert.equal(again.hooks[k].length, list.length + 1, `${k}: ours replaced, not added twice`);
  assert.deepEqual(JSON.parse(install(r.after, ['uninstall']).after).hooks, theirs);
});

test('install: what an older version or a clone since moved wrote, and a hand-added hook of this clone, are replaced', () => {
  const repo = join(import.meta.dirname, '..');
  const old = {
    PreToolUse: [
      "'/old/bin/node' '/old/place/oldname/hooks/label-guard.mjs'",
      "TRUSTBUTMASK_VAULT_FILE='/old/vault.bin' '/old/bin/node' '/old/place/hooks/label-guard.mjs'",
      // a quote in the old folder's name, as shellQuote wrote it
      "TRUSTBUTMASK_VAULT_FILE='/old/it'\\''s here/vault.bin' '/old/bin/node' '/old/it'\\''s here/hooks/label-guard.mjs'",
      // docs/operations.md: added by hand, unquoted
      `/usr/bin/node ${join(repo, 'hooks', 'label-guard.mjs')}`,
    ],
    SessionStart: [
      "'/old/bin/node' '/old/place/hooks/session-status.mjs'",
      "if [ ! -f '/old/place/hooks/session-status.mjs' ]; then printf '%s\\n' '{}'; elif [ ! -x '/old/bin/node' ]; then printf '%s\\n' '{}'; else exec '/old/bin/node' '/old/place/hooks/session-status.mjs'; fi",
      "if [ ! -f '/old/place/hooks/session-status.mjs' ]; then printf '%s\\n' '{}'; elif [ ! -x '/old/bin/node' ]; then printf '%s\\n' '{}'; else TRUSTBUTMASK_VAULT_FILE='/old/vault.bin' exec '/old/bin/node' '/old/place/hooks/session-status.mjs'; fi",
    ],
    // ours of this clone, changed by hand: still the hook that runs our file
    UserPromptSubmit: ["'/old/bin/node' '/old/place/hooks/prompt-notice.mjs'", `my-check && '/usr/bin/node' '${join(repo, 'hooks', 'prompt-notice.mjs')}' --mine`],
  };
  const hooks = Object.fromEntries(Object.entries(old).map(([k, list]) => [k, list.map((command) => ({ hooks: [{ type: 'command', command }] }))]));
  const r = install(JSON.stringify({ hooks }));
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  for (const k of Object.keys(old)) {
    assert.equal(s.hooks[k].length, 1, k);
    assert.ok(s.hooks[k][0].hooks[0].command.includes(join(repo, 'hooks')), k);
  }
  assert.equal(r.bak, false, 'a file this script wrote before');
  assert.equal(JSON.parse(install(JSON.stringify({ hooks }), ['uninstall']).after).hooks, undefined);
});

test('install: a hook of ours changed by hand is replaced with the file as it was kept, the user\'s alone, and said', () => {
  const repo = join(import.meta.dirname, '..');
  const hook = (command: string) => JSON.stringify({ env: { FOO: '1' }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command }] }] } });
  const edited = hook(`my-check && '/usr/bin/node' '${join(repo, 'hooks', 'prompt-notice.mjs')}' --mine`);
  const r = install(edited);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.after).hooks.UserPromptSubmit.length, 1);
  assert.doesNotMatch(r.after, /my-check/);
  assert.deepEqual(r.hooksBak, { text: edited, mode: 0o600 });
  assert.match(r.stderr, /손으로 넣었거나 고친 TrustButMask 훅 명령 1개를[\s\S]*바꿨습니다[\s\S]*바꾸기 전 settings 사본[\s\S]*settings\.json\.hooks\.bak/);
  assert.equal(r.bak, false, 'the pre-install backup is another file, kept for a file no install wrote');
  // taken out by an uninstall: the same copy, said as taken out
  const gone = install(edited, ['uninstall']);
  assert.equal(JSON.parse(gone.after).hooks, undefined);
  assert.deepEqual(gone.hooksBak, { text: edited, mode: 0o600 });
  assert.match(gone.stderr, /손으로 넣었거나 고친[\s\S]*뺐습니다[\s\S]*빼기 전 settings 사본/);
  // two of them: both are in the one copy, and the count is said
  const two = JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `'/usr/bin/node' '${join(repo, 'hooks', 'label-guard.mjs')}' --mine` }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: `my-check && '/usr/bin/node' '${join(repo, 'hooks', 'prompt-notice.mjs')}'` }] }],
    },
  });
  const both = install(two);
  assert.equal(both.hooksBak?.text, two);
  assert.match(both.stderr, /훅 명령 2개를/);
  // English says one or many
  const en = (count: number, removed: boolean) => inLanguage('en', () => t('install.hookByHand', '~/x', removed, count));
  assert.match(en(1, false), /^A TrustButMask hook command put in or changed by hand was replaced with the install script's command\. Anything you had added to it is /);
  assert.match(en(2, true), /^2 TrustButMask hook commands put in or changed by hand were removed\. Anything you had added to them is /);
  // added by hand as docs/operations.md has it (unquoted): ours by the path alone as well
  assert.ok(install(hook(`/usr/bin/node ${join(repo, 'hooks', 'prompt-notice.mjs')}`)).hooksBak);
  // what this script wrote, now or before (an older version, a clone since moved), loses nothing: no copy, nothing said
  for (const ours of [r.after, hook("'/old/bin/node' '/old/place/hooks/prompt-notice.mjs'"), hook('node ~/.claude/hooks/my-prompt-notice.mjs')]) {
    const again = install(ours);
    assert.equal(again.hooksBak, undefined, ours);
    assert.doesNotMatch(again.stderr, /손으로 넣었거나/, ours);
  }
  // --unharden leaves the hooks as they are
  assert.equal(install(edited, ['--unharden']).hooksBak, undefined);
});

test('install: a config path that is relative or has a quoted ~ is refused, and a named config that is not there is said', () => {
  for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_VAULT_FILE']) {
    for (const [v, why] of [
      ['~/trustbutmask/there.json', '~로 시작합니다'],
      ['~', '~로 시작합니다'],
      ['conf/there.json', '절대 경로가 아닙니다'],
      ['./there.json', '절대 경로가 아닙니다'],
      ['~someone/there.json', '절대 경로가 아닙니다'],
    ]) {
      const r = install('{}', [], undefined, { [k]: v });
      assert.equal(r.status, 1, `${k}=${v}`);
      assert.ok(r.stderr.includes(`${k} 값이 ${why}(${v}).`), r.stderr);
      assert.equal(r.after, '{}', 'settings left untouched');
    }
    // Uninstall goes on: it removes what the records name.
    for (const v of ['~/trustbutmask/there.json', 'conf/there.json']) assert.equal(install('{}', ['uninstall'], undefined, { [k]: v }).status, 0, `${k}=${v}`);
    // A ~ further in is a name like any other (the request token is written next to the vault file).
    const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
    try {
      assert.equal(install('{}', [], undefined, { [k]: join(dir, '~', 'there.json') }).status, 0, k);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  // Refused before the state folder is touched: one an older version left open stays as it was.
  const h = home('{}');
  try {
    mkdirSync(recordDir(h.dir), { recursive: true, mode: 0o755 });
    chmodSync(recordDir(h.dir), 0o755);
    assert.equal(h.run([], { TRUSTBUTMASK_CONFIG: 'conf/there.json' }).status, 1);
    assert.equal(statSync(recordDir(h.dir)).mode & 0o777, 0o755);
    assert.deepEqual(readdirSync(recordDir(h.dir)), []);
  } finally {
    h.done();
  }
  const missing = /TRUSTBUTMASK_CONFIG로 지정한 설정 파일이 없습니다\(.*trustbutmask-confg\.json\)/;
  const typo = install('{}', [], undefined, { TRUSTBUTMASK_CONFIG: join(tmpdir(), 'trustbutmask-install-none', 'trustbutmask-confg.json') });
  assert.equal(typo.status, 0, typo.stderr);
  assert.match(typo.stderr, missing);
  assert.ok(JSON.parse(typo.after).env.ANTHROPIC_BASE_URL, 'the install went on');
  // There, or not named at all (the default path has no file in this home either): nothing said.
  assert.doesNotMatch(install('{}', [], {}).stderr, missing);
  assert.doesNotMatch(install('{}').stderr, missing);
  assert.doesNotMatch(install('{}', ['uninstall'], undefined, { TRUSTBUTMASK_CONFIG: join(tmpdir(), 'trustbutmask-install-none', 'trustbutmask-confg.json') }).stderr, missing);
});

test('install: a symlinked settings.json (dotfiles) stays a link, its target gets the merge', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  try {
    mkdirSync(join(home, '.claude'));
    const real = join(home, 'dotfiles-settings.json');
    writeFileSync(real, '{"env": {"FOO": "1"}}', { mode: 0o600 });
    symlinkSync(real, join(home, '.claude', 'settings.json'));
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR']) delete env[k];
    const r = spawnSync(process.execPath, [script, '--no-service'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(lstatSync(join(home, '.claude', 'settings.json')).isSymbolicLink());
    const s = JSON.parse(readFileSync(real, 'utf8'));
    assert.equal(s.env.FOO, '1');
    assert.match(s.hooks.PreToolUse[0].hooks[0].command, /label-guard\.mjs/);
    assert.equal(statSync(real).mode & 0o777, 0o600, 'mode kept');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('install: the hook runs with an absolute node, so a shell PATH without node cannot skip it', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'trustbutmask-hook-')), "it's here"); // a quote, to check the shell quoting
  const vaultFile = join(dir, 'vault.bin');
  const r = install('{}', [], undefined, { TRUSTBUTMASK_VAULT_FILE: vaultFile });
  assert.equal(r.status, 0, r.stderr);
  const command: string = JSON.parse(r.after).hooks.PreToolUse[0].hooks[0].command;
  assert.ok(!command.startsWith('node '), command);
  const run = (tool_name: string, tool_input: unknown) =>
    spawnSync('/bin/sh', ['-c', command], { input: JSON.stringify({ tool_name, tool_input }), env: { PATH: '' }, encoding: 'utf8' });
  assert.equal(run('Bash', { command: 'ls' }).status, 0);
  // The vault path reaches the hook: a token next to it is found and refused in a tool input.
  const token = 'a'.repeat(40);
  mkdirSync(dir, { recursive: true }); // install made it for the request token
  writeFileSync(join(dir, 'dashboard' + '.token'), token);
  try {
    assert.equal(run('Write', { content: token }).status, 2);
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test('install: the session status hook says when the install folder or its node is gone, instead of failing silently', (t) => {
  // Its own folder: install writes the request token next to the vault.
  const vaultDir = mkdtempSync(join(tmpdir(), 'tbm-vault-'));
  t.after(() => rmSync(vaultDir, { recursive: true, force: true }));
  const vaultFile = join(vaultDir, 'tbm-vault-test.bin');
  const r = install('{}', [], undefined, { TRUSTBUTMASK_VAULT_FILE: vaultFile });
  assert.equal(r.status, 0, r.stderr);
  const cmd: string = JSON.parse(r.after).hooks.SessionStart.at(-1).hooks[0].command;
  const repo = join(import.meta.dirname, '..');
  assert.ok(cmd.includes(`TRUSTBUTMASK_VAULT_FILE='${vaultFile}' exec '`), 'the vault path still reaches the hook');
  const node = /exec '([^']+)'/.exec(cmd)![1];
  const run = (c: string) => {
    const out = spawnSync('/bin/sh', ['-c', c], { input: '{}', encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: tmpdir(), TRUSTBUTMASK_TEST_LANGUAGE: 'ko' } });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout).systemMessage as string;
  };
  // In place: the hook itself answers (no proxy here: not the gone line).
  assert.doesNotMatch(run(cmd), /가 없습니다\. 그 (폴더|Node)를 쓰는 훅/);
  const moved = cmd.replaceAll(repo, `${repo}-moved`);
  const movedLine = run(moved);
  assert.match(movedLine, /^🔴 TrustButMask: 설치한 폴더\(.+-moved\)가 없습니다\. 그 폴더를 쓰는 훅.+ 폴더를 옮겼다면 새 폴더에서 설치 스크립트/);
  // The commands carry this install's env (CLAUDE_CONFIG_DIR goes the same way) and keep a --no-service
  // install's uninstall off the service other profiles may share.
  const vault = `TRUSTBUTMASK_VAULT_FILE=${vaultFile}`;
  assert.ok(movedLine.includes(`(${vault} node scripts/install.mjs --no-service).`), movedLine);
  assert.ok(movedLine.includes(`(${vault} node scripts/install.mjs uninstall --no-service).`), movedLine);
  // --dev too: a rerun without it would guard this repo folder again.
  const dev = install('{}', ['--dev']);
  assert.equal(dev.status, 0, dev.stderr);
  const devCmd: string = JSON.parse(dev.after).hooks.SessionStart.at(-1).hooks[0].command;
  assert.ok(run(devCmd.replaceAll(repo, `${repo}-moved`)).includes('(node scripts/install.mjs --no-service --dev).'));
  const noNode = cmd.replaceAll(node, `${node}-gone`);
  assert.match(run(noNode), /^🔴 TrustButMask: 설치할 때 정한 Node\(.+-gone\)가 없습니다\. .+ Node를 설치한 뒤/);
});

test('install: the session status hook is merged into SessionStart, replaced on a rerun and removed on uninstall', () => {
  const other = { matcher: 'startup', hooks: [{ type: 'command', command: 'other-start' }] };
  const r = install(JSON.stringify({ hooks: { SessionStart: [other] } }));
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  assert.deepEqual(s.hooks.SessionStart[0], other);
  assert.equal(s.hooks.SessionStart.length, 2);
  const ours = s.hooks.SessionStart[1];
  assert.equal(ours.matcher, 'startup|resume|clear');
  assert.match(ours.hooks[0].command, /session-status\.mjs'; fi$/);
  assert.ok(!ours.hooks[0].command.startsWith('node '), 'absolute node, as for the label guard');
  assert.equal(typeof ours.hooks[0].timeout, 'number');

  // A rerun replaces ours instead of adding a second one.
  const again = JSON.parse(install(r.after).after);
  assert.equal(again.hooks.SessionStart.length, 2);
  assert.equal(again.hooks.PreToolUse.length, 1);

  // Uninstall takes out only what install added; another hook in the same entry stays.
  const shared = { hooks: { SessionStart: [other, { matcher: '*', hooks: [{ type: 'command', command: 'mine' }, { type: 'command', command: "'/n' '/x/hooks/session-status.mjs'" }] }] } };
  const u = JSON.parse(install(JSON.stringify(shared), ['uninstall']).after);
  assert.deepEqual(u.hooks.SessionStart, [other, { matcher: '*', hooks: [{ type: 'command', command: 'mine' }] }]);
  assert.deepEqual(JSON.parse(install(r.after, ['uninstall']).after).hooks, { SessionStart: [other] });
});

test('install: a SessionStart that is not an array is refused before anything is written', () => {
  const settings = '{"hooks": {"SessionStart": {}}}';
  const r = install(settings);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hooks.SessionStart는 배열/);
  assert.equal(r.after, settings);
});

/** Several runs against one throwaway HOME, so the markers install.mjs keeps carry over between them. */
function home(settings: string) {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  const path = join(dir, '.claude', 'settings.json');
  mkdirSync(join(dir, '.claude'));
  writeFileSync(path, settings);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir };
  for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', ...PROXY_ENV]) delete env[k];
  return {
    dir,
    run(args: string[] = [], extra: Record<string, string> = {}) {
      const r = spawnSync(process.execPath, [script, ...args, '--no-service'], { env: { ...env, ...extra }, encoding: 'utf8' });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, s: JSON.parse(readFileSync(path, 'utf8')) };
    },
    edit(f: (s: any) => void) {
      const s = JSON.parse(readFileSync(path, 'utf8'));
      f(s);
      writeFileSync(path, JSON.stringify(s));
    },
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** The deny rules besides the guard rules every install adds (absolute Read/Edit paths). */
const own = (deny: string[]) => deny.filter((r) => !/^(Read|Edit)\(\/\//.test(r));
// Built, not written whole: the label-guard hook refuses commands naming the token file.
const TOKEN_FILE = 'dashboard' + '.token';

const HARDEN_ENV = ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING', 'DISABLE_FEEDBACK_COMMAND', 'CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY'];

test('install: without --harden nothing that turns Claude Code features off is added', () => {
  const r = install('{}');
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  for (const k of HARDEN_ENV) assert.equal(s.env[k], undefined, k);
  assert.equal(s.disableRemoteControl, undefined);
  assert.equal(s.enableArtifact, undefined);
  assert.equal(s.disableClaudeAiConnectors, undefined);
  assert.deepEqual(own(s.permissions.deny), []);
});

test('install: Claude may not read the dashboard token or a vault key, nor write the state folder, the config or the service file', () => {
  const h = home(JSON.stringify({ permissions: { allow: ['Bash(ls)'], deny: ['WebFetch'] } }));
  try {
    const r = h.run();
    assert.equal(r.status, 0, r.stderr);
    const real = realpathSync(h.dir);
    const state = join(real, '.local', 'state', 'trustbutmask');
    const rules: string[] = r.s.permissions.deny;
    assert.equal(rules[0], 'WebFetch');
    // "//": an absolute path to Claude Code ("/" alone is relative to the settings file), and the real
    // one (the sandbox matches resolved paths), though the folders do not exist yet.
    for (const want of [`Read(/${state}/${TOKEN_FILE})`, `Read(/${state}/vault.key)`, `Read(/${state}/vault.dpapi)`, `Edit(/${state}/**)`, `Edit(/${join(real, '.config', 'trustbutmask', 'config.json')})`]) {
      assert.ok(rules.includes(want), `${want} in ${rules.join(' ')}`);
    }
    if (process.platform === 'darwin') assert.ok(rules.includes(`Edit(/${join(real, 'Library', 'LaunchAgents', 'com.trustbutmask.plist')})`));
    // The repo too: the service runs its code. --dev leaves it out, and a rerun without it puts it back.
    const repoRule = `Edit(/${realpathSync(join(import.meta.dirname, '..'))}/**)`;
    assert.ok(rules.includes(repoRule), rules.join(' '));
    const dev = h.run(['--dev']);
    assert.ok(!dev.s.permissions.deny.includes(repoRule));
    assert.match(dev.stdout, /--dev: 이 저장소 폴더는 빼 둠/);
    assert.ok(h.run().s.permissions.deny.includes(repoRule));
    assert.match(r.stdout, /파일 보호/);
    assert.deepEqual(r.s.permissions.allow, ['Bash(ls)']);
    // A rerun changes nothing.
    assert.match(h.run().stdout, /바꿀 것 없음/);
    // Moved vault and config: their rules replace the old ones.
    const vault = join(real, 'elsewhere', 'vault.bin');
    const config = join(real, 'cfg.json');
    const moved: string[] = h.run([], { TRUSTBUTMASK_VAULT_FILE: vault, TRUSTBUTMASK_CONFIG: config }).s.permissions.deny;
    assert.ok(moved.includes(`Read(/${join(real, 'elsewhere', TOKEN_FILE)})`));
    assert.ok(moved.includes(`Edit(/${join(real, 'elsewhere')}/**)`));
    assert.ok(moved.includes(`Edit(/${state}/**)`), 'the install records stay in the state folder');
    assert.ok(moved.includes(`Edit(/${config})`));
    assert.ok(!moved.includes(`Read(/${state}/${TOKEN_FILE})`), 'the old token rule went');
    assert.ok(!moved.includes(`Edit(/${join(real, '.config', 'trustbutmask', 'config.json')})`));
    // The same rule the user wrote stays theirs through uninstall.
    h.edit((s) => s.permissions.deny.push(`Edit(/${config})`));
    const un = h.run(['uninstall']);
    assert.equal(un.status, 0, un.stderr);
    assert.deepEqual(un.s.permissions, { allow: ['Bash(ls)'], deny: ['WebFetch', `Edit(/${config})`] });
    assert.ok(!existsSync(join(state, 'installed-guard.json')));
  } finally {
    h.done();
  }
});

test('install: ends with the steps to take and the command that removes it, for the same profile', () => {
  const h = home('{}');
  try {
    const r = h.run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^다음 할 일\n {2}1\. 열려 있는 Claude Code 세션을 다시 시작하세요/m);
    // By the trustbutmask command it installed (scripts/launcher.mjs): its full path, as this PATH lacks its folder.
    assert.ok(r.stdout.endsWith(`${join(h.dir, '.local', 'bin', 'trustbutmask')} uninstall --no-service\n`), r.stdout);
    assert.match(r.stdout, new RegExp(`업데이트할 때 +\\S+/trustbutmask update\n`));
    assert.doesNotMatch(r.stdout, /CLAUDE_CONFIG_DIR=/);
    // No example phone number: a screenshot of the output would be left out for holding one.
    assert.doesNotMatch(r.stdout, /\d{2,3}-\d{3,4}-\d{4}/);
    // Run again with nothing to change: no restart step, checking comes first.
    const again = h.run();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /바꿀 것 없음/);
    // (An install with --no-settings must not fall into the uninstall suggestions either; that path
    // needs a real service, which these runs never touch, so it is not checked here.)
    assert.doesNotMatch(again.stdout, /세션을 다시 시작하세요/);
    assert.match(again.stdout, /^다음 할 일\n {2}1\. 작동을 확인하세요/m);
    const profile = join(h.dir, 'profile');
    const named = h.run([], { CLAUDE_CONFIG_DIR: profile });
    assert.equal(named.status, 0, named.stderr);
    assert.ok(named.stdout.endsWith(`CLAUDE_CONFIG_DIR=${profile} ${join(h.dir, '.local', 'bin', 'trustbutmask')} uninstall --no-service\n`), named.stdout);
    // Uninstall and --unharden name no removal command; piped output carries no color codes.
    for (const args of [['uninstall'], ['--unharden']]) assert.doesNotMatch(h.run(args).stdout, /제거할 때/, args.join());
    assert.doesNotMatch(r.stdout, /\x1b\[/);
    // The env it was given goes into the commands to copy, so a rerun keeps the same vault and port.
    const port = h.run([], { TRUSTBUTMASK_PORT: '8799' });
    assert.equal(port.status, 0, port.stderr);
    assert.ok(port.stdout.endsWith(`TRUSTBUTMASK_PORT=8799 ${join(h.dir, '.local', 'bin', 'trustbutmask')} uninstall --no-service\n`), port.stdout);
    // Taking settings out with no service here still says to restart sessions, without the stopped-proxy part.
    const un = h.run(['uninstall']);
    assert.match(un.stdout, /^ {2}1\. 열려 있는 Claude Code 세션을 다시 시작하세요\.$/m);
  } finally {
    h.done();
  }
});

test('install: a rerun moves the URL it wrote for an older default port to the new one', () => {
  const old = 'http://127.0.0.1:8787';
  const h = home(JSON.stringify({ env: { ANTHROPIC_BASE_URL: old } }));
  try {
    const marker = join(recordDir(h.dir), 'installed-base-url');
    mkdirSync(recordDir(h.dir), { recursive: true });
    writeFileSync(marker, old);
    const now = `http://127.0.0.1:${resolvePort(undefined, {})}`;
    assert.notEqual(now, old);
    const r = h.run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.s.env.ANTHROPIC_BASE_URL, now);
    assert.equal(readFileSync(marker, 'utf8'), now);
    // A port given by the user moves it the same way.
    const p = h.run([], { TRUSTBUTMASK_PORT: '8799' });
    assert.equal(p.s.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8799');
    assert.equal(readFileSync(marker, 'utf8'), 'http://127.0.0.1:8799');
  } finally {
    h.done();
  }
});

test('install: the state folder is the user\'s alone, an older one made with the umask\'s mode narrowed', () => {
  // The vault elsewhere: the request token goes beside it, so the records are what first make the folder.
  const fresh = home('{}');
  try {
    const r = fresh.run([], { TRUSTBUTMASK_VAULT_FILE: join(fresh.dir, 'v', 'vault.bin') });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(statSync(recordDir(fresh.dir)).mode & 0o777, 0o700);
  } finally {
    fresh.done();
  }
  const old = home('{}');
  try {
    mkdirSync(recordDir(old.dir), { recursive: true });
    chmodSync(recordDir(old.dir), 0o755);
    const r = old.run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(statSync(recordDir(old.dir)).mode & 0o777, 0o700);
    assert.doesNotMatch(r.stderr, /권한을 좁히지 못했습니다/);
  } finally {
    old.done();
  }
});

test('install: names the claude.ai connectors at the end while they stay on, and only then', () => {
  const run = (settings: string, args: string[] = [], env: Record<string, string> = {}) => {
    const h = home(settings);
    try {
      const r = h.run(args, { ENABLE_CLAUDEAI_MCP_SERVERS: '', ...env });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    } finally {
      h.done();
    }
  };
  const said = (...a: Parameters<typeof run>) => /^권장\n  claude\.ai 커넥터/m.test(run(...a));
  assert.equal(said('{}'), true);
  assert.equal(said('{"env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "1"}}'), true);
  assert.equal(said('{}', ['--harden']), false);
  // The rerun it names repeats this install's --no-service and --dev: without them it would add the
  // service, or guard this repo folder again. The uninstall named last keeps off the service too.
  const flags = home('{}');
  try {
    const out = flags.run(['--dev'], { ENABLE_CLAUDEAI_MCP_SERVERS: '' }).stdout;
    assert.match(out, /\/trustbutmask install --no-service --dev --harden$/m);
    assert.match(out, /\/trustbutmask uninstall --no-service$/m);
    // So does the install into the folder settings.json's own CLAUDE_CONFIG_DIR names: Claude Code
    // may read that one, and its --harden as well.
    const other = join(flags.dir, 'other');
    flags.edit((s) => (s.env = { CLAUDE_CONFIG_DIR: other }));
    const named = flags.run(['--dev', '--harden'], { ENABLE_CLAUDEAI_MCP_SERVERS: '' });
    assert.equal(named.status, 0, named.stderr);
    assert.ok(named.stderr.includes(`CLAUDE_CONFIG_DIR=${other} node scripts/install.mjs --no-service --dev --harden\n`), named.stderr);
    // --unharden and uninstall name their own step there. The node form: an uninstall removes the
    // trustbutmask command after this is worked out. The service is this run's to take out.
    const soft = flags.run(['--unharden', '--dev']);
    assert.equal(soft.status, 0, soft.stderr);
    assert.ok(soft.stderr.includes(`그 폴더에서도 --harden 설정을 빼세요.`), soft.stderr);
    assert.ok(soft.stderr.includes(`CLAUDE_CONFIG_DIR=${other} node scripts/install.mjs --unharden\n`), soft.stderr);
    const gone = flags.run(['uninstall', '--dev']);
    assert.equal(gone.status, 0, gone.stderr);
    assert.ok(gone.stderr.includes(`그 폴더에서도 제거하세요.`), gone.stderr);
    assert.ok(gone.stderr.includes(`CLAUDE_CONFIG_DIR=${other} node scripts/install.mjs uninstall --no-service\n`), gone.stderr);
  } finally {
    flags.done();
  }
  for (const off of ['false', '0', ' OFF ', 'no']) assert.equal(said(JSON.stringify({ env: { ENABLE_CLAUDEAI_MCP_SERVERS: off } })), false, off);
  assert.equal(said('{"env": {"ENABLE_CLAUDEAI_MCP_SERVERS": false}}'), false, 'a JSON boolean');
  assert.equal(said('{}', [], { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }), false, 'off in the shell');
  // settings.json env wins over the shell's
  assert.equal(said('{"env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "1"}}', [], { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }), true);
  assert.equal(said('{"env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "false"}}', [], { ENABLE_CLAUDEAI_MCP_SERVERS: '1' }), false);
  // A value the user set in settings.json is kept by --harden too: with or without the flag, the hint
  // says to change that value, not to rerun --harden. With none there, it names --harden.
  for (const args of [[], ['--harden']]) {
    const kept = run('{"env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "1"}}', args);
    assert.match(kept, /ENABLE_CLAUDEAI_MCP_SERVERS를 "false"로/, args.join());
    assert.doesNotMatch(kept, /--harden으로 다시/, args.join());
  }
  // --harden does not turn them off behind that value with its settings key either.
  const keptOn = home('{"env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "1"}}');
  try {
    const r = keptOn.run(['--harden'], { ENABLE_CLAUDEAI_MCP_SERVERS: '' });
    assert.equal(r.s.disableClaudeAiConnectors, undefined);
    assert.equal(r.s.env.ENABLE_CLAUDEAI_MCP_SERVERS, '1');
  } finally {
    keptOn.done();
  }
  // The user's own key next to that value is theirs: a rerun and uninstall leave it.
  const both = home('{"disableClaudeAiConnectors": true, "env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "1"}}');
  try {
    for (const how of [['--harden'], ['--harden'], ['uninstall']]) {
      const r = both.run(how, { ENABLE_CLAUDEAI_MCP_SERVERS: '' });
      assert.equal(r.s.disableClaudeAiConnectors, true, how[0]);
    }
  } finally {
    both.done();
  }
  // Off by the settings key the user set: nothing to say, whatever env says.
  assert.equal(said('{"disableClaudeAiConnectors": true}'), false);
  assert.equal(said('{"disableClaudeAiConnectors": true, "env": {"ENABLE_CLAUDEAI_MCP_SERVERS": "1"}}'), false);
  assert.equal(said('{"disableClaudeAiConnectors": false}'), true);
  const envs: Record<string, string>[] = [{}, { ENABLE_CLAUDEAI_MCP_SERVERS: '1' }];
  for (const env of envs) {
    const plain = run('{}', [], env);
    assert.match(plain, /--harden으로 다시/);
    assert.doesNotMatch(plain, /"false"로 바꾸세요/);
  }
  assert.equal(said('{}', ['--no-settings']), false, 'settings not read');
  assert.equal(said('{}', ['uninstall']), false);
  assert.equal(said('{}', ['--unharden']), false);
  // A rerun keeps an earlier --harden: no hint then either.
  const h = home('{}');
  try {
    h.run(['--harden']);
    assert.doesNotMatch(h.run().stdout, /^권장$/m);
  } finally {
    h.done();
  }
});

test('install --harden: merges the keys, says what it turned on, and a rerun changes nothing', () => {
  const h = home(JSON.stringify({ env: { FOO: '1' }, permissions: { deny: ['WebFetch'] } }));
  try {
    const r = h.run(['--harden']);
    assert.equal(r.status, 0, r.stderr);
    for (const k of HARDEN_ENV) assert.equal(r.s.env[k], '1', k);
    assert.equal(r.s.env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false');
    assert.equal(r.s.env.FOO, '1');
    assert.equal(r.s.disableRemoteControl, true);
    assert.equal(r.s.enableArtifact, false);
    assert.equal(r.s.disableClaudeAiConnectors, true);
    assert.deepEqual(own(r.s.permissions.deny), ['WebFetch', 'RemoteTrigger']);
    assert.match(r.stdout, /DISABLE_TELEMETRY/);
    assert.match(r.stdout, /disableRemoteControl/);
    const again = h.run(['--harden']);
    assert.deepEqual(again.s, r.s);
    assert.match(again.stdout, /바꿀 것 없음/);
    // A rerun without the flag keeps them: only uninstall or --unharden takes them out.
    assert.deepEqual(h.run().s, r.s);
  } finally {
    h.done();
  }
});

test('install: a symlinked config gets a rule for the link as well as its target', () => {
  const h = home('{}');
  try {
    const real = realpathSync(h.dir);
    const target = join(real, 'dotfiles', 'tbm.json');
    mkdirSync(dirname(target));
    writeFileSync(target, '{}');
    const link = join(real, '.config', 'trustbutmask', 'config.json');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);
    const rules: string[] = h.run().s.permissions.deny;
    // The link sits in a folder nothing guards: without its own rule it could be swapped for a file.
    assert.ok(rules.includes(`Edit(/${link})`), rules.join(' '));
    assert.ok(rules.includes(`Edit(/${target})`), rules.join(' '));
  } finally {
    h.done();
  }
});

test('install --harden, --unharden, then uninstall: lists --harden created do not stay behind emptied', () => {
  const h = home('{}');
  try {
    h.run(['--harden']);
    h.run(['--unharden']);
    h.run();
    const r = h.run(['uninstall']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.s.permissions, undefined, JSON.stringify(r.s));
  } finally {
    h.done();
  }
});

test('install --harden: a key the user set otherwise is kept, with a warning', () => {
  const h = home(JSON.stringify({ env: { DISABLE_TELEMETRY: '' }, enableArtifact: true }));
  try {
    const r = h.run(['--harden']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.s.env.DISABLE_TELEMETRY, '');
    assert.equal(r.s.enableArtifact, true);
    assert.match(r.stderr, /env\.DISABLE_TELEMETRY가 이미 ""로/);
    assert.match(r.stderr, /enableArtifact가 이미 true로/);
    assert.equal(r.s.env.DISABLE_ERROR_REPORTING, '1');
  } finally {
    h.done();
  }
});

test('install --harden: uninstall and --unharden take out only what it added', () => {
  // The user had three of the keys with the same values before: those stay theirs.
  const mine = { env: { DISABLE_FEEDBACK_COMMAND: '1', FOO: '1' }, disableRemoteControl: true, disableClaudeAiConnectors: true, permissions: { deny: ['RemoteTrigger', 'WebFetch'] } };
  for (const how of [['uninstall'], ['--unharden']]) {
    const h = home(JSON.stringify(mine));
    try {
      assert.equal(h.run(['--harden']).status, 0);
      const r = h.run(how);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(r.s.env.DISABLE_FEEDBACK_COMMAND, '1', how[0]);
      assert.equal(r.s.env.FOO, '1');
      assert.equal(r.s.disableRemoteControl, true);
      assert.equal(r.s.disableClaudeAiConnectors, true);
      assert.deepEqual({ ...r.s.permissions, deny: own(r.s.permissions.deny) }, { deny: ['RemoteTrigger', 'WebFetch'] });
      // The guard rules go with uninstall only.
      assert.equal(r.s.permissions.deny.length === 2, how[0] === 'uninstall', how[0]);
      for (const k of [...HARDEN_ENV, 'ENABLE_CLAUDEAI_MCP_SERVERS'].filter((k) => k !== 'DISABLE_FEEDBACK_COMMAND')) assert.equal(r.s.env[k], undefined, `${how[0]}: ${k}`);
      assert.equal(r.s.enableArtifact, undefined);
    } finally {
      h.done();
    }
  }
  // A key the user changed after --harden is theirs now and stays.
  const h = home('{}');
  try {
    h.run(['--harden']);
    h.edit((s) => {
      s.env.DISABLE_TELEMETRY = 'yes';
    });
    const r = h.run(['uninstall']);
    assert.equal(r.s.env.DISABLE_TELEMETRY, 'yes');
    assert.equal(r.s.env.DISABLE_ERROR_REPORTING, undefined);
    assert.equal(r.s.permissions, undefined, 'an emptied deny list and permissions go too');
  } finally {
    h.done();
  }
  // Connectors turned back on in settings env after --harden: a rerun takes its connector key out,
  // as a first --harden on that file would not add it, and nothing of it is left after uninstall.
  const on = home('{}');
  try {
    on.run(['--harden']);
    on.edit((s) => {
      s.env.ENABLE_CLAUDEAI_MCP_SERVERS = '1';
    });
    const r = on.run(['--harden'], { ENABLE_CLAUDEAI_MCP_SERVERS: '' });
    assert.equal(r.s.disableClaudeAiConnectors, undefined);
    assert.equal(r.s.env.ENABLE_CLAUDEAI_MCP_SERVERS, '1');
    assert.match(r.stdout, /ENABLE_CLAUDEAI_MCP_SERVERS를 "false"로/);
    const u = on.run(['uninstall'], { ENABLE_CLAUDEAI_MCP_SERVERS: '' });
    assert.equal(u.s.disableClaudeAiConnectors, undefined);
    assert.equal(u.s.env?.ENABLE_CLAUDEAI_MCP_SERVERS, '1');
  } finally {
    on.done();
  }
});

test('install --harden: a permissions shape it cannot merge is refused before anything is written', () => {
  for (const [settings, why] of [
    ['{"permissions": []}', /permissions는 객체/],
    ['{"permissions": {"deny": "x"}}', /permissions.deny는 배열/],
  ] as const) {
    const r = install(settings, ['--harden']);
    assert.equal(r.status, 1, settings);
    assert.match(r.stderr, why);
    assert.equal(r.after, settings);
    // Every install adds the guard rules, so a plain one is refused too; uninstall without them goes on.
    assert.equal(install(settings).status, 1, settings);
    assert.equal(install(settings, ['uninstall']).status, 0, settings);
  }
  assert.equal(install('{}', ['--harden', 'uninstall']).status, 1);
});

test('install --harden: uninstall and --unharden take out one RemoteTrigger, not the same rule the user added too', () => {
  const h = home(JSON.stringify({ permissions: { deny: ['WebFetch'] } }));
  try {
    h.run(['--harden']);
    h.edit((s) => s.permissions.deny.push('RemoteTrigger'));
    const r = h.run(['--unharden']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(own(r.s.permissions.deny), ['WebFetch', 'RemoteTrigger']);
  } finally {
    h.done();
  }
});

test('install --harden: an empty permissions or deny the user had is kept after uninstall', () => {
  for (const settings of ['{"permissions": {"deny": []}}', '{"permissions": {}}', '{"permissions": {"allow": ["Read"]}}']) {
    const h = home(settings);
    try {
      assert.deepEqual(own(h.run(['--harden']).s.permissions.deny), ['RemoteTrigger']);
      const r = h.run(['uninstall']);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(r.s.permissions, JSON.parse(settings).permissions, settings);
    } finally {
      h.done();
    }
  }
});

test('install --unharden: on its own it installs nothing and leaves the rest of an install alone', () => {
  const h = home('{"env": {"FOO": "1"}}');
  try {
    const r = h.run(['--unharden']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.s, { env: { FOO: '1' } });
    assert.ok(!existsSync(join(h.dir, '.local', 'state', 'trustbutmask', 'installed-base-url')));
    const installed = h.run(['--harden']).s;
    const u = h.run(['--unharden']).s;
    assert.deepEqual(u.hooks, installed.hooks, 'hooks stay');
    assert.equal(u.env.ANTHROPIC_BASE_URL, installed.env.ANTHROPIC_BASE_URL);
    assert.equal(u.env.DISABLE_TELEMETRY, undefined);
  } finally {
    h.done();
  }
});

test('install --harden / --unharden: refused with --no-settings, nothing changed', () => {
  for (const flag of ['--harden', '--unharden']) {
    const r = install('{}', [flag, '--no-settings']);
    assert.equal(r.status, 1, flag);
    assert.match(r.stderr, /--no-settings/);
    assert.equal(r.after, '{}');
  }
});

// Root writes into a read-only directory anyway, so the failure cannot be made there.
test('install: a settings write that fails leaves the markers as they were', { skip: process.getuid?.() === 0 }, () => {
  const h = home('{}');
  const state = join(h.dir, '.local', 'state', 'trustbutmask');
  const claude = join(h.dir, '.claude');
  try {
    chmodSync(claude, 0o555);
    const failed = h.run(['--harden']);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /쓰지 못했습니다/);
    assert.doesNotMatch(failed.stdout, /켬/);
    assert.ok(!existsSync(join(state, 'installed-harden.json')), 'no harden marker for keys never written');
    assert.ok(!existsSync(join(state, 'installed-guard.json')), 'no guard marker either');
    assert.ok(!existsSync(join(state, 'installed-base-url')), 'no base URL marker either');
    assert.deepEqual(failed.s, {});

    chmodSync(claude, 0o755);
    const on = h.run(['--harden']).s;
    assert.equal(on.env.DISABLE_TELEMETRY, '1');
    chmodSync(claude, 0o555);
    for (const how of [['--unharden'], ['uninstall']]) {
      const r = h.run(how);
      assert.equal(r.status, 1, how[0]);
      assert.deepEqual(r.s, on);
      assert.ok(existsSync(join(state, 'installed-harden.json')), `${how[0]}: harden marker kept`);
      assert.ok(existsSync(join(state, 'installed-base-url')), `${how[0]}: base URL marker kept`);
    }
    // Once the file can be written, a rerun still knows which keys are ours.
    chmodSync(claude, 0o755);
    const r = h.run(['--unharden']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.s.env.DISABLE_TELEMETRY, undefined);
    assert.deepEqual(own(r.s.permissions.deny), []);
    assert.ok(!existsSync(join(state, 'installed-harden.json')));
  } finally {
    chmodSync(claude, 0o755);
    h.done();
  }
});

test('install: with CLAUDE_CONFIG_DIR set, its settings.json is the one merged, and uninstall takes it back out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  const config = join(dir, 'claude-config');
  const path = join(config, 'settings.json');
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: config };
  for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE']) delete env[k];
  const run = (args: string[] = []) => spawnSync(process.execPath, [script, ...args, '--no-service'], { env, encoding: 'utf8' });
  try {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(readFileSync(path, 'utf8'));
    assert.match(s.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(JSON.stringify(s.hooks).includes('label-guard.mjs'));
    assert.ok(!existsSync(join(dir, '.claude', 'settings.json')), 'the default file Claude Code would not read is left alone');
    assert.equal(run(['uninstall']).status, 0);
    const after = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(after.env?.ANTHROPIC_BASE_URL, undefined);
    assert.ok(!JSON.stringify(after).includes('label-guard.mjs'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('install: an empty CLAUDE_CONFIG_DIR is unset, a relative one is refused with nothing written', () => {
  const r = install('{}', [], undefined, { CLAUDE_CONFIG_DIR: '' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.after.includes('label-guard.mjs'), 'the default settings.json got the hook');
  const rel = install('{}', [], undefined, { CLAUDE_CONFIG_DIR: 'relative/claude' });
  assert.equal(rel.status, 1);
  assert.match(rel.stderr, /CLAUDE_CONFIG_DIR가 절대 경로가 아닙니다/);
  assert.equal(rel.after, '{}');
});

test('install: each CLAUDE_CONFIG_DIR profile keeps its own install records', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  const a = join(dir, 'a');
  const b = join(dir, 'b');
  mkdirSync(a);
  mkdirSync(b);
  // Profile b already had one of the --harden values itself: it must survive uninstalling b.
  writeFileSync(join(b, 'settings.json'), JSON.stringify({ env: { DISABLE_TELEMETRY: '1' } }));
  const run = (config: string, args: string[] = []) => {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: config };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE']) delete env[k];
    const r = spawnSync(process.execPath, [script, ...args, '--no-service'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(readFileSync(join(config, 'settings.json'), 'utf8'));
  };
  try {
    run(a, ['--harden']);
    run(b, ['--harden']);
    const afterA = run(a, ['uninstall']);
    assert.equal(afterA.env?.DISABLE_TELEMETRY, undefined, 'a: the key this script wrote is taken out');
    assert.equal(afterA.env?.ANTHROPIC_BASE_URL, undefined);
    const afterB = run(b, ['uninstall']);
    assert.equal(afterB.env?.DISABLE_TELEMETRY, '1', "b: the user's own value stays");
    assert.equal(afterB.env?.ANTHROPIC_BASE_URL, undefined, 'b: its URL is still known to be ours after a was uninstalled');
    assert.equal(afterB.env?.DISABLE_ERROR_REPORTING, undefined, 'b: the keys written to b are taken out');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('install: CLAUDE_CONFIG_DIR naming the default folder (trailing slash, symlink) keeps the plain install records', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.json'), '{}');
  symlinkSync(join(dir, '.claude'), join(dir, 'link'));
  const run = (config: string | undefined, args: string[] = []) => {
    const env: Record<string, string | undefined> = { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: config };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE']) delete env[k];
    if (config === undefined) delete env.CLAUDE_CONFIG_DIR;
    const r = spawnSync(process.execPath, [script, ...args, '--no-service'], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return { stderr: r.stderr, s: JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8')) };
  };
  try {
    for (const named of [join(dir, '.claude') + '/', join(dir, 'link')]) {
      run(undefined, ['--harden']);
      const { s, stderr } = run(named, ['uninstall']);
      assert.equal(s.env?.DISABLE_TELEMETRY, undefined, `${named}: the --harden keys written without the variable are taken out`);
      assert.equal(s.env?.ANTHROPIC_BASE_URL, undefined, named);
      assert.doesNotMatch(stderr, /upstream/, named);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('install: uninstalling the service names the other profiles whose settings still point at it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  const a = join(dir, 'a');
  mkdirSync(a);
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.json'), '{}');
  // Fake service tools first on PATH: the real login agent of this machine is never touched.
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  for (const t of ['launchctl', 'systemctl']) {
    writeFileSync(join(bin, t), '#!/bin/sh\nexit 1\n');
    chmodSync(join(bin, t), 0o755);
  }
  const run = (config: string | undefined, args: string[]) => {
    const env: Record<string, string | undefined> = { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: config, PATH: `${bin}:${process.env.PATH}` };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE']) delete env[k];
    if (config === undefined) delete env.CLAUDE_CONFIG_DIR;
    return spawnSync(process.execPath, [script, ...args], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' });
  };
  try {
    assert.equal(run(a, ['--no-service']).status, 0);
    assert.equal(run(undefined, ['--no-service']).status, 0);
    // Settings only: the service stays, so nothing to say about other profiles.
    assert.doesNotMatch(run(undefined, ['uninstall', '--no-service']).stderr, /아직 이 프록시를 가리킵니다/);
    assert.equal(run(undefined, ['--no-service']).status, 0);
    const r = run(undefined, ['uninstall']);
    assert.match(r.stderr, new RegExp(`${join(a, 'settings.json').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}는 아직 이 프록시를 가리킵니다[\\s\\S]*CLAUDE_CONFIG_DIR=`));
    // Uninstalling profile a names the default profile in turn.
    assert.equal(run(undefined, ['--no-service']).status, 0);
    assert.match(run(a, ['uninstall']).stderr, /\.claude\/settings\.json는 아직 이 프록시를 가리킵니다/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('install: the prompt notice hook is merged into UserPromptSubmit, replaced on a rerun and removed on uninstall', () => {
  const other = { hooks: [{ type: 'command', command: 'other-prompt' }] };
  const r = install(JSON.stringify({ hooks: { UserPromptSubmit: [other] } }));
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.after);
  assert.deepEqual(s.hooks.UserPromptSubmit[0], other);
  assert.equal(s.hooks.UserPromptSubmit.length, 2);
  const ours = s.hooks.UserPromptSubmit[1].hooks[0];
  assert.match(ours.command, /prompt-notice\.mjs'$/);
  assert.ok(!ours.command.startsWith('node '), 'absolute node');
  assert.equal(typeof ours.timeout, 'number');
  assert.equal(JSON.parse(install(r.after).after).hooks.UserPromptSubmit.length, 2, 'a rerun replaces ours');
  // A moved vault: the notice hooks keep their records next to it, as label-guard finds the token there.
  const moved = JSON.parse(install('{}', [], undefined, { TRUSTBUTMASK_VAULT_FILE: '/v/vault.bin' }).after);
  assert.match(moved.hooks.UserPromptSubmit[0].hooks[0].command, /^TRUSTBUTMASK_VAULT_FILE='\/v\/vault\.bin' /);
  assert.match(moved.hooks.SessionStart[0].hooks[0].command, /; else TRUSTBUTMASK_VAULT_FILE='\/v\/vault\.bin' exec '/);
  assert.deepEqual(JSON.parse(install(r.after, ['uninstall']).after).hooks, { UserPromptSubmit: [other] });
  const bad = install('{"hooks": {"UserPromptSubmit": {}}}');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /hooks.UserPromptSubmit는 배열/);
});

// A port nothing listens on, for the check for a proxy still running. Only a refused connection counts
// as stopped: where the connection cannot be made at all (a sandbox), --purge rightly refuses.
const FREE_PORT = 59321;
const refused = await fetch(`http://127.0.0.1:${FREE_PORT}/`).then(() => false, (err) => err?.cause?.code === 'ECONNREFUSED');

/**
 * Runs install.mjs with these args against a throwaway HOME holding a vault. PATH is empty, so
 * launchctl/systemctl are out of reach: a refusal that failed to stop must not touch this machine's service.
 */
function purgeRun(args: string[], setup: (home: string) => void = () => {}, check: (home: string) => void = () => {}) {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-purge-'));
  mkdirSync(join(home, '.claude'));
  writeFileSync(join(home, '.claude', 'settings.json'), '{}');
  const state = recordDir(home);
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'vault.bin'), 'x');
  setup(home);
  try {
    // PATH empty is what keeps launchctl, systemctl, security and secret-tool (this user's real
    // service and keychain, not this HOME's) out of reach: never drop it.
    const env = { HOME: home, PATH: '', TRUSTBUTMASK_PORT: String(FREE_PORT), TRUSTBUTMASK_TEST_LANGUAGE: 'ko' };
    assert.equal(env.PATH, '');
    const r = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', input: '' });
    check(home);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, vaultKept: existsSync(join(state, 'vault.bin')) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('install --purge: refused unless it also takes out the service and settings', () => {
  for (const args of [['--purge'], ['uninstall', '--purge', '--no-service'], ['uninstall', '--purge', '--no-settings'], ['uninstall', '--purge', '--dev'], ['uninstall', '--yes']]) {
    const r = purgeRun(args);
    assert.equal(r.status, 1, args.join(' '));
    assert.ok(r.vaultKept, args.join(' '));
  }
});

test('install --purge: asks first, and with nobody to answer deletes nothing', () => {
  const r = purgeRun(['uninstall', '--purge']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--yes/);
  assert.ok(r.vaultKept);
});

test('install --purge: another profile still installed keeps the shared vault', () => {
  const r = purgeRun(['uninstall', '--purge', '--yes'], (home) => {
    writeFileSync(join(recordDir(home), 'installed-settings-0123abcd'), join(home, 'work', 'settings.json'));
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /다른 Claude Code 프로필/);
  assert.match(r.stderr, /CLAUDE_CONFIG_DIR=\S*work\S* .*uninstall --no-service/);
  assert.ok(r.vaultKept);
});

test('install --purge: a profile with only guard or --harden records (no URL record) is not deleted out from under it', () => {
  const r = purgeRun(['uninstall', '--purge', '--yes'], (home) => {
    writeFileSync(join(recordDir(home), 'installed-guard-deadbeef.json'), '{"deny":[]}');
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /installed-guard-deadbeef\.json/);
  assert.ok(r.vaultKept);
});

test('install --purge --yes: a proxy it cannot tell is stopped (no refusal, a sandbox) keeps everything', { skip: refused && 'connections are refused here' }, () => {
  const r = purgeRun(['uninstall', '--purge', '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /응답해 지우지 않았습니다/);
  assert.ok(r.vaultKept);
});

test('install --purge --yes: takes out the settings, then the state folder and the config', { skip: !refused && `nothing refuses connections on port ${FREE_PORT} here` }, () => {
  const r = purgeRun(
    ['uninstall', '--purge', '--yes'],
    (home) => {
      // An install's settings and records, an inspector, a config.
      const before = spawnSync(process.execPath, [script, '--no-service'], { env: { HOME: home, PATH: '', TRUSTBUTMASK_TEST_LANGUAGE: 'ko' }, encoding: 'utf8' });
      assert.equal(before.status, 0, before.stderr);
      mkdirSync(join(recordDir(home), 'inspector'));
      mkdirSync(join(home, '.config', 'trustbutmask'), { recursive: true });
      writeFileSync(join(home, '.config', 'trustbutmask', 'config.json'), '{}');
      // the copy kept when a hook changed by hand was replaced: the user's, so left and named
      writeFileSync(join(home, '.claude', 'settings.json.hooks.bak'), '{}');
    },
    (home) => {
      assert.deepEqual(JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')), {});
      assert.ok(existsSync(join(home, '.claude', 'settings.json.hooks.bak')));
      assert.ok(!existsSync(recordDir(home)));
      assert.ok(!existsSync(join(home, '.config', 'trustbutmask')));
    },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.vaultKept);
  assert.match(r.stdout, /claude purge/);
  assert.match(r.stdout, /settings\.json\.hooks\.bak\s+손으로 넣었거나 고친 훅 명령을 바꾸거나 빼기 전 settings 사본입니다/);
});

test('install: writes the trustbutmask command and how it ran; uninstall of the last profile takes both out', () => {
  const h = home('{}');
  try {
    const bin = join(h.dir, '.local', 'bin', 'trustbutmask');
    const runRecord = (tag = '') => join(recordDir(h.dir), `installed-run${tag}.json`);
    const r = h.run(['--dev'], { TRUSTBUTMASK_PORT: '8799', PATH: '/usr/bin:/bin' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(bin, 'utf8'), /^#!\/bin\/sh\n# trustbutmask launcher/);
    assert.match(r.stdout, /✓ 명령 +trustbutmask 만듦/);
    // Not on this PATH: what to add, the shell rc left alone.
    assert.match(r.stderr, /\.local\/bin가 PATH에 없어/);
    assert.match(r.stderr, /export PATH="\$HOME\/\.local\/bin:\$PATH"/);
    assert.deepEqual(JSON.parse(readFileSync(runRecord(), 'utf8')), { env: { TRUSTBUTMASK_PORT: '8799' }, args: ['--no-service', '--dev'] });
    // The command is guarded like the service definition.
    assert.ok(r.s.permissions.deny.includes(`Edit(/${realpathSync(join(h.dir, '.local', 'bin'))}/trustbutmask)`), JSON.stringify(r.s.permissions.deny));
    // On PATH: no note. A rerun records what this run was given.
    const again = h.run([], { PATH: `${join(h.dir, '.local', 'bin')}:/usr/bin:/bin` });
    assert.doesNotMatch(again.stderr, /PATH에 없어/);
    assert.match(again.stdout, /trustbutmask 바꿀 것 없음/);
    assert.match(again.stdout, /업데이트할 때 +trustbutmask update\n/);
    assert.deepEqual(JSON.parse(readFileSync(runRecord(), 'utf8')), { env: {}, args: ['--no-service'] });
    // --harden is recorded by its keys being in place, a later plain rerun included; --unharden drops it.
    h.run(['--harden']);
    assert.deepEqual(JSON.parse(readFileSync(runRecord(), 'utf8')).args, ['--no-service', '--harden']);
    h.run([]);
    assert.deepEqual(JSON.parse(readFileSync(runRecord(), 'utf8')).args, ['--no-service', '--harden']);
    // A service-only run on a profile whose settings point here keeps its settings flags.
    h.run(['--harden']);
    h.run(['--no-settings']);
    assert.deepEqual(JSON.parse(readFileSync(runRecord(), 'utf8')).args, ['--no-service', '--harden']);
    // uninstall takes the --harden keys out itself; with --unharden it would drop the guard rules too.
    const both = h.run(['uninstall', '--unharden']);
    assert.equal(both.status, 1);
    assert.match(both.stderr, /--unharden은 uninstall과 함께 쓸 수 없습니다/);
    h.run(['--unharden']);
    assert.deepEqual(JSON.parse(readFileSync(runRecord(), 'utf8')).args, ['--no-service']);
    // An uninstall that leaves settings alone leaves the profile installed, and the command.
    assert.equal(h.run(['uninstall', '--no-settings']).status, 0);
    assert.ok(existsSync(bin));
    assert.ok(existsSync(runRecord()));
    // Another profile keeps the command when this one goes; the last one takes it out.
    // (Its folder made first: the records of a folder that did not exist yet are named by the path as
    // given, and macOS's /tmp is a link, so uninstall would look for other names.)
    const profile = join(h.dir, 'profile');
    mkdirSync(profile);
    assert.equal(h.run([], { CLAUDE_CONFIG_DIR: profile }).status, 0);
    const un = h.run(['uninstall']);
    assert.equal(un.status, 0, un.stderr);
    assert.ok(existsSync(bin), 'another profile still uses it');
    assert.equal(existsSync(runRecord()), false);
    const last = h.run(['uninstall'], { CLAUDE_CONFIG_DIR: profile });
    assert.equal(last.status, 0, last.stderr);
    assert.match(last.stdout, /✓ 명령 +~\/\.local\/bin\/trustbutmask 지움/);
    assert.equal(existsSync(bin), false);
  } finally {
    h.done();
  }
});

test('install: a service-only run on a profile never set up records --no-settings, never --harden; the last profile keeps the command while a service is left', () => {
  const h = home('{}');
  try {
    const bin = join(h.dir, '.local', 'bin', 'trustbutmask');
    const runRecord = join(recordDir(h.dir), 'installed-run.json');
    assert.equal(h.run(['--no-settings']).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(runRecord, 'utf8')).args, ['--no-service', '--no-settings']);
    assert.equal(h.run(['--dev']).status, 0);
    // The guard record is not written when every rule was already the user's: the URL record still
    // says the settings point here, so a service-only run keeps them in the record.
    rmSync(join(recordDir(h.dir), 'installed-guard.json'), { force: true });
    assert.equal(h.run(['--no-settings']).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(runRecord, 'utf8')).args, ['--no-service', '--dev']);
    // Installed before the record existed: how is not known, so a service-only run writes none.
    rmSync(runRecord);
    assert.equal(h.run(['--no-settings']).status, 0);
    assert.equal(existsSync(runRecord), false);
    assert.equal(h.run([]).status, 0);
    // The service of this machine, stood in for by its definition file in this home.
    const xdg = join(h.dir, '.config');
    const file = service({ home: h.dir, xdgConfigHome: xdg }).file;
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '');
      // A profile known by its guard record alone is not what keeps it here: the service is.
      const other = join(recordDir(h.dir), 'installed-guard-0123456789ab.json');
      writeFileSync(other, '{"deny":[]}');
      const un = h.run(['uninstall'], { XDG_CONFIG_HOME: xdg });
      assert.equal(un.status, 0, un.stderr);
      assert.ok(existsSync(bin), 'the service left still needs trustbutmask update and uninstall');
      assert.match(un.stdout + un.stderr, /상시 실행은 남아 있어 TrustButMask가 계속 돕니다/);
      assert.doesNotMatch(un.stdout + un.stderr, /알 수 없는 설치 기록/);
      rmSync(other);
      // Then the service goes too (its file gone here: the real one is left alone by --no-service).
      rmSync(file);
      const svcOut = h.run(['uninstall', '--no-settings'], { XDG_CONFIG_HOME: xdg });
      assert.equal(svcOut.status, 0, svcOut.stderr);
      assert.equal(existsSync(bin), false, 'nothing left to use it on');
      h.run([]);
    }
    assert.equal(h.run(['uninstall'], { XDG_CONFIG_HOME: xdg }).status, 0);
    assert.equal(existsSync(bin), false);
  } finally {
    h.done();
  }
});

test('install: the command stays while a profile is known only by its guard record, and says which; a lone run record does not hold it', () => {
  const h = home('{}');
  try {
    const bin = join(h.dir, '.local', 'bin', 'trustbutmask');
    const dir = recordDir(h.dir);
    assert.equal(h.run([]).status, 0);
    // Settings installed, the URL and guard records not there (another address; rules the user's):
    // an uninstall that leaves settings alone leaves the profile installed.
    rmSync(join(dir, 'installed-base-url'));
    rmSync(join(dir, 'installed-guard.json'), { force: true });
    writeFileSync(join(dir, 'installed-guard-0123456789ab.json'), '{"deny":[]}');
    const keep = h.run(['uninstall', '--no-settings']);
    assert.equal(keep.status, 0);
    assert.ok(existsSync(bin));
    assert.doesNotMatch(keep.stdout + keep.stderr, /알 수 없는 설치 기록/, 'this profile, not that record, keeps it');
    // Another profile otherProfiles() cannot name, known by its guard record alone: kept, and named.
    const un = h.run(['uninstall']);
    assert.equal(un.status, 0);
    assert.ok(existsSync(bin), 'another profile still uses it');
    assert.match(un.stdout + un.stderr, /어느 프로필인지 알 수 없는 설치 기록이 남아 있어 .*installed-guard-0123456789ab\.json/);
    rmSync(join(dir, 'installed-guard-0123456789ab.json'));
    // A run record alone may be a service-only install: nothing of it left without the service.
    writeFileSync(join(dir, 'installed-run-0123456789ab.json'), '{"env":{},"args":["--no-settings"]}');
    h.run([]);
    assert.equal(h.run(['uninstall']).status, 0);
    assert.equal(existsSync(bin), false);
  } finally {
    h.done();
  }
});

test('install: a trustbutmask file it did not write is left alone, with the npm form in the steps', () => {
  const h = home('{}');
  try {
    const bin = join(h.dir, '.local', 'bin', 'trustbutmask');
    mkdirSync(dirname(bin), { recursive: true });
    writeFileSync(bin, '#!/bin/sh\necho mine\n');
    const r = h.run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /! 명령 +~\/\.local\/bin\/trustbutmask에 TrustButMask가 만들지 않은 파일이 있어 그대로 두었습니다/);
    assert.match(r.stdout, /\n {5}npm (--prefix \S+ )?run dashboard -- --open\n/);
    assert.doesNotMatch(r.stdout, /업데이트할 때/);
    assert.equal(readFileSync(bin, 'utf8'), '#!/bin/sh\necho mine\n');
    h.run(['uninstall']);
    assert.equal(readFileSync(bin, 'utf8'), '#!/bin/sh\necho mine\n');
  } finally {
    h.done();
  }
});

test('install: writes the language the rules give; one from the OS is said in both languages; uninstall writes none', () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  try {
    mkdirSync(join(home, '.claude'));
    writeFileSync(join(home, '.claude', 'settings.json'), '{}');
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: '', TRUSTBUTMASK_TEST_LANGUAGE: 'en' };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', ...PROXY_ENV]) delete env[k];
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args, '--no-service'], { env, encoding: 'utf8' });
    const file = join(home, '.local', 'state', 'trustbutmask', 'language');
    let r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file, 'utf8'), 'en\n', 'a new install: the OS language (here the test variable), kept for good');
    assert.match(r.stdout, /Language\s+English \(from your OS language\)\. 한국어로 바꾸려면: \S+ language ko/);
    r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /from your OS/, 'from the file now: no note');
    writeFileSync(file, 'ko');
    r = run('uninstall');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file, 'utf8'), 'ko', 'uninstall leaves the file as it was');
    rmSync(file);
    r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file, 'utf8'), 'en\n');
    // Records from an install before the choice, no file: Korean, written without a note.
    rmSync(file);
    writeFileSync(join(home, '.local', 'state', 'trustbutmask', 'installed-base-url'), 'http://127.0.0.1:9608');
    r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file, 'utf8'), 'ko\n');
    assert.doesNotMatch(r.stdout, /OS 언어|from your OS/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('install: a language from the OS that cannot be written stops it before the settings change', { skip: process.getuid?.() === 0 && 'root writes anyway' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'trustbutmask-install-'));
  try {
    mkdirSync(join(home, '.claude'));
    const settings = join(home, '.claude', 'settings.json');
    writeFileSync(settings, '{}');
    // A file where the language file should go in: neither written nor renamed over (a folder).
    mkdirSync(join(home, '.local', 'state', 'trustbutmask', 'language'), { recursive: true });
    writeFileSync(join(home, '.local', 'state', 'trustbutmask', 'language', 'x'), '');
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: '', TRUSTBUTMASK_TEST_LANGUAGE: 'en' };
    for (const k of ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT', 'TRUSTBUTMASK_VAULT_FILE', 'CLAUDE_CONFIG_DIR', ...PROXY_ENV]) delete env[k];
    const r = spawnSync(process.execPath, [script, '--no-service'], { env, encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /Could not write the language file/);
    assert.match(r.stderr, /The settings and the background service are unchanged/);
    assert.equal(readFileSync(settings, 'utf8'), '{}', 'settings untouched');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
