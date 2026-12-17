import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkVaultMode, dpapiFilePath, KeyStoreUnavailable, keyFilePath, keyLocation, keyToolGap, noKeyStoreOf, openKey, SERVICE_PATH, type Exec as KeyExec } from '../src/keystore.ts';
import { service, ServiceUnavailable, type Exec } from '../src/service.ts';
import { tempDir } from './tmp.ts';

const dir = () => tempDir('trustbutmask-plat-');
const KEY = Buffer.alloc(32, 7).toString('base64');

/** Fake child process: answers by "cmd sub", records calls. A thrown object mimics execFileSync errors. */
function fake(answers: Record<string, string | { status?: number; code?: string; stdout?: string; stderr?: string }>) {
  const calls: { cmd: string; args: string[]; input?: string }[] = [];
  const exec = ((cmd: string, args: string[], opts?: { input?: string }) => {
    calls.push({ cmd, args, input: opts?.input });
    const k = [cmd, ...args.filter((a) => !a.startsWith('-')).slice(0, 1)].join(' ');
    const a = answers[k];
    if (a === undefined) return '';
    if (typeof a === 'string') return a;
    throw Object.assign(new Error(`${k} failed`), a);
  }) as KeyExec & Exec;
  return { exec, calls };
}

// ---- keystore ----

test('key file: opt-in creates a 0600 key once, later runs pick it up without the env var', () => {
  const vaultPath = join(dir(), 'state', 'vault.bin');
  const a = openKey({ vaultPath, create: true, mode: 'file', platform: 'linux', wsl: false, exec: fake({}).exec });
  assert.equal(a.file, true);
  assert.equal(a.key.length, 32);
  assert.equal(statSync(keyFilePath(vaultPath)).mode & 0o777, 0o600);
  // No mode, OS store would fail: the existing file wins and no store is asked.
  const f = fake({});
  const b = openKey({ vaultPath, create: false, platform: 'linux', wsl: false, exec: f.exec });
  assert.deepEqual(b.key, a.key);
  assert.equal(f.calls.length, 0);
  assert.match(keyLocation({ vaultPath }), /^키 파일 /);
});

test('key file: a missing key with an existing vault is an error, never a new key', () => {
  const vaultPath = join(dir(), 'vault.bin');
  assert.throws(() => openKey({ vaultPath, create: false, mode: 'file' }), /없어 값 기억 파일을 풀 수 없습니다/);
  assert.equal(existsSync(keyFilePath(vaultPath)), false);
  writeFileSync(keyFilePath(vaultPath), 'c2hvcnQ=');
  assert.throws(() => openKey({ vaultPath, create: false }), /32바이트 키가 아닙니다/);
});

/** Stateful secret-tool: lookup misses until store; `onStore` can tamper with what is kept. */
function keyring(opts: { lookupErr?: { status?: number; code?: string; stderr?: string }; onStore?: (v: string) => string } = {}) {
  let kept: string | undefined;
  const calls: { args: string[]; input?: string }[] = [];
  const exec = ((cmd: string, args: string[], o?: { input?: string }) => {
    assert.equal(cmd, 'secret-tool');
    calls.push({ args, input: o?.input });
    if (args[0] === 'store') {
      kept = opts.onStore ? opts.onStore(o!.input!) : o!.input!;
      return '';
    }
    if (opts.lookupErr) throw Object.assign(new Error('lookup failed'), opts.lookupErr);
    if (kept === undefined) throw Object.assign(new Error('exit 1'), { status: 1, stderr: '' });
    return kept;
  }) as KeyExec;
  return { exec, calls };
}

test('secret-tool: missing stores via stdin under a per-vault item and reads it back; found is reused', () => {
  const vaultPath = join(dir(), 'vault.bin');
  const k = keyring();
  const made = openKey({ vaultPath, create: true, platform: 'linux', wsl: false, exec: k.exec });
  const store = k.calls.find((c) => c.args[0] === 'store')!;
  assert.equal(store.input, made.key.toString('base64'));
  assert.ok(!store.args.some((a) => a.includes(store.input!)), 'secret not on argv');
  assert.deepEqual(store.args.slice(-2), ['vault', vaultPath], 'one item per vault path');
  assert.equal(k.calls.at(-1)!.args[0], 'lookup', 'read back after storing');
  assert.deepEqual(openKey({ vaultPath, create: false, platform: 'linux', wsl: false, exec: k.exec }).key, made.key);
  assert.throws(() => openKey({ vaultPath, create: false, platform: 'linux', wsl: false, exec: keyring().exec }), /없어 값 기억 파일을 풀 수 없습니다/);
});

test('secret-tool: a key replaced by another process while being created is refused', () => {
  const other = Buffer.alloc(32, 9).toString('base64');
  const k = keyring({ onStore: () => other });
  assert.throws(() => openKey({ vaultPath: join(dir(), 'vault.bin'), create: true, platform: 'linux', wsl: false, exec: k.exec }), /다른 프로세스가 바꿨습니다/);
});

test('secret-tool: no Secret Service is "unavailable"; a locked or broken one is a failure that never stores', () => {
  const vaultPath = join(dir(), 'vault.bin');
  for (const stderr of ['Cannot autolaunch D-Bus without X11 $DISPLAY', 'The name org.freedesktop.secrets was not provided by any .service files']) {
    assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: false, exec: keyring({ lookupErr: { status: 1, stderr } }).exec }), KeyStoreUnavailable);
  }
  // Which one it is: a missing tool can be installed (the session line and the dashboard say so); no service cannot.
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: false, exec: keyring({ lookupErr: { code: 'ENOENT' } }).exec }), (e: unknown) => e instanceof KeyStoreUnavailable && noKeyStoreOf(e) === 'secret-tool');
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: false, exec: keyring({ lookupErr: { status: 1, stderr: 'Cannot autolaunch D-Bus without X11 $DISPLAY' } }).exec }), (e: unknown) => e instanceof KeyStoreUnavailable && noKeyStoreOf(e) === 'none');
  const locked = keyring({ lookupErr: { status: 1, stderr: 'Cannot get secret of a locked object' } });
  assert.throws(
    () => openKey({ vaultPath, create: true, platform: 'linux', wsl: false, exec: locked.exec }),
    (e: Error) => !(e instanceof KeyStoreUnavailable) && /locked/.test(e.message),
  );
  assert.ok(!locked.calls.some((c) => c.args[0] === 'store'));
});

/**
 * WSL: secret-tool answers per `secret` (default: not installed), powershell.exe fakes DPAPI by
 * prefixing the user (a blob made for another user does not open). The op comes from the decoded
 * -EncodedCommand, so the test also checks the script really is Protect or Unprotect.
 */
function wslExec(opts: { secret?: { status?: number; code?: string; stderr?: string } | 'keyring'; ps?: { code?: string; status?: number; stderr?: string }; user?: string; noPath?: boolean; onProtect?: () => void } = {}) {
  const calls: { cmd: string; args: string[]; input?: string; timeout?: number }[] = [];
  const ring = opts.secret === 'keyring' ? keyring() : undefined;
  const user = opts.user ?? 'alice';
  const exec = ((cmd: string, args: string[], o: { input?: string; timeout?: number }) => {
    calls.push({ cmd, args, input: o?.input, timeout: o?.timeout });
    if (cmd === 'secret-tool') {
      if (ring) return ring.exec(cmd, args, o);
      throw Object.assign(new Error('secret-tool failed'), opts.secret ?? { code: 'ENOENT' });
    }
    assert.match(cmd, /(^|\/)powershell\.exe$/);
    if (opts.noPath && cmd === 'powershell.exe') throw Object.assign(new Error('not found'), { code: 'ENOENT' });
    if (opts.ps) throw Object.assign(new Error('powershell failed'), opts.ps);
    const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
    const op = /ProtectedData\]::(Protect|Unprotect)\(/.exec(script)![1];
    assert.match(script, /'CurrentUser'/);
    const input = o.input!.trim();
    if (op === 'Protect') opts.onProtect?.();
    if (op === 'Protect') return Buffer.from(`${user}:${input}`).toString('base64');
    const plain = Buffer.from(input, 'base64').toString();
    if (!plain.startsWith(`${user}:`)) throw Object.assign(new Error('exit 1'), { status: 1, stderr: 'Key not valid for use in specified state.' });
    return plain.slice(user.length + 1);
  }) as KeyExec;
  return { exec, calls };
}

test('WSL: no Secret Service falls back to DPAPI; the key never touches argv or the file in the clear', () => {
  const vaultPath = join(dir(), 'state', 'vault.bin');
  const w = wslExec();
  const made = openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: w.exec });
  assert.equal(made.file, false);
  const path = dpapiFilePath(vaultPath);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const b64 = made.key.toString('base64');
  assert.ok(!readFileSync(path, 'utf8').includes(b64), 'blob is not the key');
  assert.ok(!w.calls.some((c) => c.args.some((a) => a.includes(b64))), 'secret not on argv');
  assert.deepEqual(w.calls.filter((c) => /powershell/.test(c.cmd)).map((c) => c.input === b64), [true, false], 'protect, then a round-trip check');
  assert.equal(existsSync(keyFilePath(vaultPath)), false);
  assert.ok(w.calls.filter((c) => /powershell/.test(c.cmd)).every((c) => c.timeout! > 0), 'interop can hang: bounded');
  assert.deepEqual(readdirSync(dirname(path)), ['vault.dpapi'], 'no temp file left');
  // Later runs go straight to the file, even if a keyring has appeared since.
  const again = wslExec({ secret: 'keyring' });
  assert.deepEqual(openKey({ vaultPath, create: false, platform: 'linux', wsl: true, exec: again.exec }).key, made.key);
  assert.ok(!again.calls.some((c) => c.cmd === 'secret-tool'));
  assert.equal(keyLocation({ vaultPath, platform: 'linux', wsl: true }), `DPAPI 키 파일 ${path}`);
  // Another Windows user cannot open it, and that is a failure, not "no store".
  assert.throws(
    () => openKey({ vaultPath, create: false, platform: 'linux', wsl: true, exec: wslExec({ user: 'mallory' }).exec }),
    (e: Error) => !(e instanceof KeyStoreUnavailable) && /Key not valid/.test(e.message),
  );
});

test('WSL: a working Secret Service is used first; a locked one or a missing item never falls back', () => {
  const vaultPath = join(dir(), 'vault.bin');
  const ring = wslExec({ secret: 'keyring' });
  openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: ring.exec });
  assert.ok(!ring.calls.some((c) => /powershell/.test(c.cmd)));
  assert.equal(existsSync(dpapiFilePath(vaultPath)), false);
  const locked = wslExec({ secret: { status: 1, stderr: 'Cannot get secret of a locked object' } });
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: locked.exec }), /locked/);
  assert.ok(!locked.calls.some((c) => /powershell/.test(c.cmd)));
  const empty = wslExec({ secret: 'keyring' });
  assert.throws(() => openKey({ vaultPath: join(dir(), 'vault.bin'), create: false, platform: 'linux', wsl: true, exec: empty.exec }), /Secret Service 항목 .*이\(가\) 없어/);
  assert.ok(!empty.calls.some((c) => /powershell/.test(c.cmd)));
});

test('WSL: interop off is "unavailable" and writes nothing; plain Linux never tries DPAPI', () => {
  for (const ps of [{ code: 'ENOEXEC' }, { code: 'ENOENT' }]) {
    const vaultPath = join(dir(), 'vault.bin');
    // secret-tool missing too, but installing it alone would not help: the cause is 'none', not 'secret-tool'.
    assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: wslExec({ ps }).exec }), (e: unknown) => e instanceof KeyStoreUnavailable && noKeyStoreOf(e) === 'none');
    assert.equal(existsSync(dpapiFilePath(vaultPath)), false);
  }
  // A service without the Windows PATH still finds it at the default location.
  const svc = wslExec({ noPath: true });
  openKey({ vaultPath: join(dir(), 'vault.bin'), create: true, platform: 'linux', wsl: true, exec: svc.exec });
  assert.ok(svc.calls.some((c) => c.cmd.startsWith('/mnt/c/')));
  const vaultPath = join(dir(), 'vault.bin');
  const plain = wslExec();
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: false, exec: plain.exec }), KeyStoreUnavailable);
  assert.ok(!plain.calls.some((c) => /powershell/.test(c.cmd)));
  assert.match(keyLocation({ vaultPath, platform: 'linux', wsl: true }), /^Secret Service 항목 .* 또는 DPAPI 키 파일 /);
  assert.match(keyLocation({ vaultPath, platform: 'linux', wsl: false }), /^Secret Service 항목 [^ ]+( [^ ]+)*$/);
});

test('WSL: PowerShell that runs but fails is "unavailable" only while nothing depends on it', () => {
  // Policy-blocked PowerShell (Constrained Language, -EncodedCommand refused) on a first run: no key to lose.
  const vaultPath = join(dir(), 'vault.bin');
  for (const ps of [{ status: 1, stderr: 'Cannot invoke method. Method invocation is supported only on core types in this language mode.' }, { code: 'ETIMEDOUT' }]) {
    assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: wslExec({ ps }).exec }), KeyStoreUnavailable);
    assert.equal(existsSync(dpapiFilePath(vaultPath)), false);
  }
  // Once the file exists, the same failure is fatal (a vault may depend on it).
  openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: wslExec().exec });
  assert.throws(
    () => openKey({ vaultPath, create: false, platform: 'linux', wsl: true, exec: wslExec({ ps: { code: 'ETIMEDOUT' } }).exec }),
    (e: Error) => !(e instanceof KeyStoreUnavailable) && /응답 없음/.test(e.message),
  );
  // A key no vault uses that cannot be opened (moved distro, reset password): say to delete it.
  assert.throws(
    () => openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: wslExec({ user: 'mallory' }).exec }),
    (e: Error) => !(e instanceof KeyStoreUnavailable) && /vault\.dpapi을\(를\) 쓰는 값 기억 파일은 없으니, 새 키를 만들려면 이 파일을 지우세요/.test(e.message),
  );
});

test('WSL: a DPAPI file another process created meanwhile is not overwritten; the key file opt-in wins', () => {
  const vaultPath = join(dir(), 'vault.bin');
  const path = dpapiFilePath(vaultPath);
  const racing = wslExec({ onProtect: () => { if (!existsSync(path)) writeFileSync(path, 'theirs'); } });
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'linux', wsl: true, exec: racing.exec }), /다른 프로세스가 만들었습니다/);
  assert.equal(readFileSync(path, 'utf8'), 'theirs');
  assert.deepEqual(readdirSync(dirname(path)), ['vault.dpapi'], 'no temp file left');
  // TRUSTBUTMASK_VAULT=file is checked before anything else, DPAPI file or not.
  const f = wslExec();
  assert.equal(openKey({ vaultPath, create: true, mode: 'file', platform: 'linux', wsl: true, exec: f.exec }).file, true);
  assert.equal(f.calls.length, 0);
});

test('TRUSTBUTMASK_VAULT: only memory or file', () => {
  assert.equal(checkVaultMode(undefined), undefined);
  assert.equal(checkVaultMode(''), undefined);
  assert.equal(checkVaultMode('file'), 'file');
  assert.throws(() => checkVaultMode('flie'), /"memory"나 "file"이어야/);
});

/** A fake `security`: -i stores what its add-generic-password line carries, find returns it. */
function keychain(opts: { lookupStatus?: number } = {}) {
  const calls: { args: string[]; input?: string }[] = [];
  let kept: string | undefined;
  const exec = ((_cmd: string, args: string[], { input }: { input?: string }) => {
    calls.push({ args, input });
    if (args[0] === '-i') {
      kept = /-w (\S+)/.exec(input ?? '')![1];
      return '';
    }
    if (opts.lookupStatus !== undefined) throw Object.assign(new Error('failed'), { status: opts.lookupStatus });
    if (kept === undefined) throw Object.assign(new Error('not found'), { status: 44 });
    return kept;
  }) as KeyExec;
  return { exec, calls };
}

test('keychain: 44 creates through stdin and reads it back, other failures do not; no store on other platforms', () => {
  const vaultPath = join(dir(), 'vault.bin');
  const missing = keychain();
  const made = openKey({ vaultPath, create: true, platform: 'darwin', exec: missing.exec });
  const add = missing.calls.find((c) => c.args[0] === '-i')!;
  assert.match(add.input!, /^add-generic-password -s trustbutmask -a vault-key -w /);
  assert.ok(add.input!.includes(made.key.toString('base64')));
  assert.ok(!missing.calls.some((c) => c.args.some((a) => a.includes(made.key.toString('base64')))), 'secret not on argv');
  assert.equal(missing.calls.at(-1)!.args[0], 'find-generic-password', 'read back after storing');
  assert.deepEqual(openKey({ vaultPath, create: false, platform: 'darwin', exec: missing.exec }).key, made.key);
  const locked = keychain({ lookupStatus: 51 });
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'darwin', exec: locked.exec }));
  assert.ok(!locked.calls.some((c) => c.args[0] === '-i'));
  assert.throws(() => openKey({ vaultPath, create: true, platform: 'win32' }), KeyStoreUnavailable);
});

// ---- service ----

test('systemd: unit quoting survives the round trip; install runs the expected commands', async () => {
  const home = dir();
  const f = fake({});
  const svc = service({ platform: 'linux', home, xdgConfigHome: join(home, 'cfg'), exec: f.exec, wsl: false });
  assert.equal(svc.installed(), false);
  assert.deepEqual(svc.status(), { loaded: false, running: false }, 'no unit file: not ours, not running');
  const odd = 'a "q" \\b 100% $HOME';
  await svc.install({ node: '/usr/bin/node', script: '/srv/my repo/src/server.ts', cwd: '/srv/my repo', env: { TRUSTBUTMASK_CONFIG: odd, TRUSTBUTMASK_PORT: '9000' } });
  const unit = readFileSync(svc.file!, 'utf8');
  assert.match(unit, /^ExecStart="\/usr\/bin\/node" "\/srv\/my repo\/src\/server.ts"$/m);
  assert.match(unit, /^WorkingDirectory=\/srv\/my repo$/m, 'unquoted: systemd does not strip quotes here');
  assert.match(unit, /^StartLimitIntervalSec=0$/m);
  assert.match(unit, /^Environment="TRUSTBUTMASK_CONFIG=a \\"q\\" \\\\b 100%% \$HOME"$/m);
  assert.equal(svc.env('TRUSTBUTMASK_CONFIG'), odd);
  assert.equal(svc.env('TRUSTBUTMASK_PORT'), '9000');
  assert.equal(svc.env('TRUSTBUTMASK_VAULT'), undefined);
  assert.deepEqual(
    f.calls.map((c) => c.args.slice(1).join(' ')),
    ['show-environment', 'daemon-reload', 'enable trustbutmask.service', 'restart trustbutmask.service'],
  );
  await assert.rejects(svc.install({ node: 'n', script: 's', cwd: 'c', env: { TRUSTBUTMASK_CONFIG: 'a\nExecStartPre=x' } }), /줄바꿈/);
});

test('systemd: status from is-active, unknown when systemctl cannot answer; missing systemd is ServiceUnavailable', async () => {
  const home = dir();
  const make = (a: Parameters<typeof fake>[0]) => service({ platform: 'linux', home, xdgConfigHome: home, exec: fake(a).exec, wsl: false });
  await make({}).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  assert.deepEqual(make({ 'systemctl is-active': 'active\n' }).status(), { loaded: true, running: true });
  assert.deepEqual(make({ 'systemctl is-active': { status: 3, stdout: 'inactive\n' } }).status(), { loaded: false, running: false });
  assert.deepEqual(make({ 'systemctl is-active': { status: 3, stdout: 'failed\n' } }).status(), { loaded: false, running: false });
  assert.equal(make({ 'systemctl is-active': { status: 1, stderr: 'Failed to connect to bus' } }).status(), 'unknown');
  assert.equal(make({ 'systemctl is-active': { code: 'ENOENT' } }).status(), 'unknown');
  const none = service({ platform: 'linux', home: dir(), exec: fake({ 'systemctl show-environment': { code: 'ENOENT' } }).exec, xdgConfigHome: dir(), wsl: false });
  await assert.rejects(none.install({ node: 'n', script: 's', cwd: 'c', env: {} }), ServiceUnavailable);
  assert.equal(existsSync(none.file!), false, 'nothing written');
});

test('WSL keep-awake: install puts the Run value in and starts it once; uninstall takes both out', async () => {
  const home = dir();
  let running: number[] = [];
  const killed: number[] = [];
  const wsl = { distro: 'Ubuntu-24.04', user: 'jdoe', home, loginHome: home, drive: '/mnt/c', pids: () => running, kill: (p: number) => killed.push(p) };
  const f = fake({});
  const svc = service({ platform: 'linux', home, xdgConfigHome: home, exec: f.exec, launch: f.exec, wsl });
  const r = await svc.install({ node: 'n', script: 's', cwd: 'c', env: {} });
  const line = 'conhost.exe --headless wsl.exe -d Ubuntu-24.04 -u jdoe --cd ~ -e sh .local/state/trustbutmask/keep-awake.sh';
  const win = f.calls.filter((c) => c.cmd !== 'systemctl');
  assert.deepEqual(win.map((c) => [c.cmd, ...c.args]), [
    // One value per distro: another distro's is neither overwritten nor taken out.
    ['reg.exe', 'add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'TrustButMask (Ubuntu-24.04)', '/t', 'REG_SZ', '/d', line, '/f'],
    ['cmd.exe', '/d', '/c', 'start', ...line.split(' ')],
  ]);
  assert.ok(r.details.some((d) => /시작 앱의 TrustButMask \(Ubuntu-24\.04\)/.test(d)));
  assert.ok(!r.warn);
  assert.ok(r.details.some((d) => /enable-linger\(권장\)/.test(d)));
  const script = readFileSync(join(home, '.local/state/trustbutmask/keep-awake.sh'), 'utf8');
  assert.match(script, /^exec env TRUSTBUTMASK_KEEPALIVE=1 sleep infinity$/m);
  assert.equal(statSync(join(home, '.local/state/trustbutmask')).mode & 0o777, 0o700);

  // Reinstall while one runs: the value again, no second one.
  running = [4242];
  const again = fake({});
  await service({ platform: 'linux', home, xdgConfigHome: home, exec: again.exec, launch: again.exec, wsl }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  assert.deepEqual(again.calls.filter((c) => c.cmd !== 'systemctl').map((c) => `${c.cmd} ${c.args[0]}`), ['reg.exe add']);

  const un = fake({});
  const u = service({ platform: 'linux', home, xdgConfigHome: home, exec: un.exec, launch: un.exec, wsl }).uninstall();
  assert.deepEqual(un.calls.filter((c) => c.cmd === 'reg.exe').map((c) => c.args.slice(0, 3).join(' ')), [`query ${RUN} /v`, `delete ${RUN} /v`]);
  assert.ok(un.calls.filter((c) => c.cmd === 'reg.exe').every((c) => c.args[3] === 'TrustButMask (Ubuntu-24.04)'));
  assert.deepEqual(killed, [4242]);
  assert.equal(existsSync(join(home, '.local/state/trustbutmask/keep-awake.sh')), false);
  assert.ok(u.changed && u.details.some((d) => /제거함/.test(d)));

  // Unit removed by hand, value left behind: uninstall still takes it out, but stops no proxy
  // (install.mjs reads changed as the proxy having been stopped).
  running = [];
  const left = fake({});
  const l = service({ platform: 'linux', home, xdgConfigHome: home, exec: left.exec, launch: left.exec, wsl }).uninstall();
  assert.equal(l.changed, false);
  assert.match(l.text, /깨워 두기만/);
  assert.deepEqual(left.calls.map((c) => c.args[0]), ['query', 'delete']);
  // Nothing there: reg ran and found none, nothing deleted, nothing said.
  const nothing = fake({ 'reg.exe query': { status: 1, stderr: 'ERROR: not found' } });
  const n = service({ platform: 'linux', home, xdgConfigHome: home, exec: nothing.exec, launch: nothing.exec, wsl }).uninstall();
  assert.equal(n.changed, false);
  assert.equal(n.text, '등록된 것 없음');
  assert.deepEqual(nothing.calls.map((c) => c.args[0]), ['query']);
  // reg could not run at all (interop off): cannot tell, so the user is told where to look.
  const off = fake({ 'reg.exe query': { code: 'ENOENT' }, '/mnt/c/Windows/System32/reg.exe query': { code: 'ENOENT' } });
  const o = service({ platform: 'linux', home, xdgConfigHome: home, exec: off.exec, launch: off.exec, wsl }).uninstall();
  assert.ok(o.details.some((d) => /확인하지 못함.*시작 앱에 TrustButMask \(Ubuntu-24\.04\)/.test(d)));
  assert.equal(o.warn, true);
  assert.match(o.text, /확인하지 못함/, 'not "removed": nothing was');
  // Uninstalled where the distro name is not known (ssh, cron): told, not silently left behind.
  const anon = fake({});
  const a = service({ platform: 'linux', home, xdgConfigHome: home, exec: anon.exec, launch: anon.exec, wsl: { ...wsl, distro: '' } }).uninstall();
  assert.deepEqual(anon.calls, []);
  assert.ok(a.warn && a.details.some((d) => /WSL_DISTRO_NAME을 모름\)\. WSL 터미널에서 다시 제거하거나, .*TrustButMask \(…\)/.test(d)));
  // No unit, a script left behind, distro unknown: the script goes, but the title must not say all was removed.
  writeFileSync(join(home, '.local/state/trustbutmask/keep-awake.sh'), '');
  const part = service({ platform: 'linux', home, xdgConfigHome: home, exec: anon.exec, launch: anon.exec, wsl: { ...wsl, distro: '' } }).uninstall();
  assert.equal(part.text, 'WSL 깨워 두기를 일부만 제거함');
  assert.equal(existsSync(join(home, '.local/state/trustbutmask/keep-awake.sh')), false);
  // Only the script was left: it is what the detail names, not the unit file that is not there.
  writeFileSync(join(home, '.local/state/trustbutmask/keep-awake.sh'), '');
  const only = service({ platform: 'linux', home, xdgConfigHome: home, exec: nothing.exec, launch: nothing.exec, wsl }).uninstall();
  assert.equal(only.text, 'WSL 깨워 두기만 남아 있어 제거함');
  assert.deepEqual(only.details, [join(home, '.local/state/trustbutmask/keep-awake.sh')]);
});

const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

test('WSL keep-awake: HOME other than the account home (a test, sudo -E) never reaches Windows or kills anything', async () => {
  const home = dir();
  const killed: number[] = [];
  const wsl = { distro: 'Ubuntu', user: 'jdoe', home, loginHome: '/home/jdoe', drive: '/mnt/c', pids: () => [7], kill: (p: number) => killed.push(p) };
  const f = fake({});
  const svc = service({ platform: 'linux', home, xdgConfigHome: home, exec: f.exec, launch: f.exec, wsl });
  const r = await svc.install({ node: 'n', script: 's', cwd: 'c', env: {} });
  const u = svc.uninstall();
  assert.ok(f.calls.every((c) => c.cmd === 'systemctl'));
  assert.deepEqual(killed, []);
  assert.equal(existsSync(join(home, '.local/state/trustbutmask/keep-awake.sh')), false);
  assert.ok(r.warn && r.details.some((d) => /넣지 않음: HOME/.test(d)), 'a warning line, not a dim detail');
  assert.ok(u.warn && u.details.some((d) => /확인하지 못함.*HOME/.test(d)));
});

test('WSL keep-awake: a failure is a warning, never a failed install; odd names are not put in', async () => {
  const home = dir();
  const base = { distro: 'Ubuntu', user: 'jdoe', home, loginHome: home, drive: '/mnt/c', pids: (): number[] => [], kill: () => {} };
  // reg.exe not on PATH: the one in System32 is tried.
  const f = fake({ 'reg.exe add': { code: 'ENOENT' }, 'cmd.exe /d': { code: 'ENOENT' } });
  const r = await service({ platform: 'linux', home, xdgConfigHome: home, exec: f.exec, launch: f.exec, wsl: base }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  assert.deepEqual(f.calls.filter((c) => c.cmd !== 'systemctl').map((c) => c.cmd), ['reg.exe', '/mnt/c/Windows/System32/reg.exe', 'cmd.exe', '/mnt/c/Windows/System32/cmd.exe']);
  assert.equal(r.changed, true);
  // Interop off: nothing runs at all.
  const off = fake({ 'reg.exe add': { code: 'ENOENT' }, '/mnt/c/Windows/System32/reg.exe add': { code: 'ENOENT' } });
  const o = await service({ platform: 'linux', home, xdgConfigHome: home, exec: off.exec, launch: off.exec, wsl: base }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  assert.ok(o.warn && o.details.some((d) => /넣지 못함.*터미널/.test(d)));
  assert.equal(off.calls.some((c) => c.cmd.endsWith('cmd.exe')), false);
  // Started now failing: installed anyway, told to keep a terminal open until the next sign-in.
  const late = fake({ 'cmd.exe /d': { status: 1, stderr: 'boom' } });
  const s = await service({ platform: 'linux', home, xdgConfigHome: home, exec: late.exec, launch: late.exec, wsl: base }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  assert.ok(s.warn && s.details.some((d) => /지금은 띄우지 못함\(종료 코드 1\)/.test(d)));
  assert.ok(!s.details.some((d) => d.includes('boom')), "the program's own output (CP949 on a Korean Windows) is never shown");
  // Timed out, yet it started: nothing to warn about.
  let started: number[] = [];
  const slow = fake({ 'cmd.exe /d': { code: 'ETIMEDOUT' } });
  const launch = ((c: string, a: string[]) => {
    started = [9];
    return slow.exec(c, a);
  }) as Exec;
  const t = await service({ platform: 'linux', home, xdgConfigHome: home, exec: slow.exec, launch, wsl: { ...base, pids: () => started } }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  assert.ok(!t.warn && !t.details.some((d) => /띄우지 못함/.test(d)));
  for (const odd of [{ distro: '' }, { distro: 'my distro' }, { distro: '-x' }, { user: "o'neil" }, { user: '/abs' }]) {
    const g = fake({});
    const d = await service({ platform: 'linux', home, xdgConfigHome: home, exec: g.exec, launch: g.exec, wsl: { ...base, ...odd } }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
    assert.deepEqual(g.calls.filter((c) => c.cmd !== 'systemctl'), [], JSON.stringify(odd));
    assert.ok(d.details.some((x) => /넣지 않음/.test(x)));
  }
  // Not WSL: no Windows program, ever.
  const plain = fake({});
  await service({ platform: 'linux', home, xdgConfigHome: home, exec: plain.exec, launch: plain.exec, wsl: false }).install({ node: 'n', script: 's', cwd: 'c', env: {} });
  service({ platform: 'linux', home, xdgConfigHome: home, exec: plain.exec, launch: plain.exec, wsl: false }).uninstall();
  assert.ok(plain.calls.every((c) => c.cmd === 'systemctl'));
});

test('launchd: status mapping and env read back from the plist', async () => {
  const home = dir();
  const make = (a: Parameters<typeof fake>[0]) => service({ platform: 'darwin', home, uid: 501, exec: fake(a).exec });
  assert.deepEqual(make({ 'launchctl print': '\tstate = running\n' }).status(), { loaded: true, running: true });
  assert.deepEqual(make({ 'launchctl print': '\tstate = not running\n' }).status(), { loaded: true, running: false });
  assert.deepEqual(make({ 'launchctl print': { status: 113, stderr: 'Could not find service "com.trustbutmask"' } }).status(), { loaded: false, running: false });
  assert.equal(make({ 'launchctl print': { status: 5, stderr: 'boom' } }).status(), 'unknown');
  const f = fake({ 'plutil EnvironmentVariables.TRUSTBUTMASK_CONFIG': { status: 1 }, 'launchctl print': { status: 113, stderr: 'Could not find service "com.trustbutmask"' } });
  const svc = service({ platform: 'darwin', home, uid: 501, exec: f.exec, sleep: async () => {} });
  await svc.install({ node: '/n', script: '/s', cwd: '/c', env: { TRUSTBUTMASK_CONFIG: 'a&b<c' } });
  assert.match(readFileSync(svc.file!, 'utf8'), /<string>a&amp;b&lt;c<\/string>/);
  assert.equal(svc.env('TRUSTBUTMASK_CONFIG'), 'a&b<c');
  assert.ok(f.calls.some((c) => c.args.join(' ') === `bootstrap gui/501 ${svc.file}`));
});

test('launchd: reinstall while running waits for the old agent to unload and retries bootstrap', async () => {
  // launchd: bootout returns at once, the agent stays loaded for a few polls, and bootstrap fails
  // with EIO until it is gone.
  let loadedPolls = -1; // -1: running, not yet booted out
  let eio = 0;
  const calls: string[] = [];
  const exec = ((cmd: string, args: string[]) => {
    calls.push(args[0]);
    if (args[0] === 'bootout') loadedPolls = 3;
    if (args[0] === 'print') {
      if (loadedPolls !== 0) {
        if (loadedPolls > 0) loadedPolls--;
        return '\tstate = running\n';
      }
      throw Object.assign(new Error('print failed'), { status: 113, stderr: 'Could not find service "com.trustbutmask"' });
    }
    if (args[0] === 'bootstrap' && eio++ < 2) throw Object.assign(new Error('Bootstrap failed: 5: Input/output error'), { status: 5 });
    return '';
  }) as Exec;
  const svc = service({ platform: 'darwin', home: dir(), uid: 501, exec, sleep: async () => {} });
  await svc.install({ node: '/n', script: '/s', cwd: '/c', env: {} });
  assert.equal(calls.filter((c) => c === 'print').length, 4, 'polled until unloaded');
  assert.equal(calls.filter((c) => c === 'bootstrap').length, 3, 'retried past EIO');
  assert.ok(calls.indexOf('bootstrap') > calls.lastIndexOf('print'), 'bootstrap only after the old agent is gone');

  // A bootstrap that never takes is an error (install.mjs then stops before writing settings).
  const failing = service({
    platform: 'darwin', home: dir(), uid: 501, sleep: async () => {},
    exec: ((_c: string, args: string[]) => {
      if (args[0] === 'print') throw Object.assign(new Error('x'), { stderr: 'Could not find service' });
      if (args[0] === 'bootstrap') throw Object.assign(new Error('Bootstrap failed: 5: Input/output error'), { status: 5 });
      return '';
    }) as Exec,
  });
  await assert.rejects(failing.install({ node: '/n', script: '/s', cwd: '/c', env: {} }), /30초 동안 계속 실패/);

  // Never unloads (or launchctl print cannot tell): refuse before writing the plist or bootstrapping.
  const stuckCalls: string[] = [];
  const stuck = service({
    platform: 'darwin', home: dir(), uid: 501, sleep: async () => {},
    exec: ((_c: string, args: string[]) => {
      stuckCalls.push(args[0]);
      if (args[0] === 'print') throw Object.assign(new Error('x'), { status: 5, stderr: 'boom' });
      return '';
    }) as Exec,
  });
  await assert.rejects(stuck.install({ node: '/n', script: '/s', cwd: '/c', env: {} }), /25초 안에 멈추지 않았습니다/);
  assert.equal(existsSync(stuck.file!), false, 'plist not written');
  assert.ok(!stuckCalls.includes('bootstrap'));
});

test('no service manager (Windows): nothing installed, nothing running, install refuses', async () => {
  const svc = service({ platform: 'win32', home: dir() });
  assert.equal(svc.kind, 'none');
  assert.deepEqual(svc.status(), { loaded: false, running: false });
  await assert.rejects(svc.install({ node: 'n', script: 's', cwd: 'c', env: {} }), ServiceUnavailable);
});

test('keyToolGap: only Linux outside WSL with nothing else chosen, looked for where the proxy will look', () => {
  const base = dir();
  const vaultPath = join(base, 'vault.bin');
  const bin = join(base, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'secret-tool'), '');
  const empty = join(base, 'empty');
  mkdirSync(empty);
  const linux = { vaultPath, platform: 'linux' as const, wsl: false };
  // Started by hand: this shell's PATH decides.
  assert.deepEqual(keyToolGap({ ...linux, service: false, path: empty }), { shellOnly: false, vaultExists: false });
  assert.equal(keyToolGap({ ...linux, service: false, path: `${empty}:${bin}` }), undefined);
  // A service: the system folders decide (a test machine has none of this fake tool), and a shell-only one is named.
  if (!SERVICE_PATH.split(':').some((d) => existsSync(join(d, 'secret-tool')))) {
    assert.deepEqual(keyToolGap({ ...linux, service: true, path: `${empty}:${bin}` }), { shellOnly: true, vaultExists: false });
    assert.deepEqual(keyToolGap({ ...linux, service: true, path: empty }), { shellOnly: false, vaultExists: false });
  }
  assert.equal(keyToolGap({ ...linux, service: false, path: empty, mode: 'memory' }), undefined, 'memory-only by choice');
  assert.equal(keyToolGap({ ...linux, service: false, path: empty, mode: 'file' }), undefined, 'key file chosen');
  assert.equal(keyToolGap({ ...linux, service: false, path: empty, wsl: true }), undefined, 'WSL falls back to DPAPI');
  assert.equal(keyToolGap({ ...linux, service: false, path: empty, platform: 'darwin' }), undefined);
  // A vault already there: the proxy will not start (install makes it the first step).
  writeFileSync(vaultPath, '');
  assert.deepEqual(keyToolGap({ ...linux, service: false, path: empty }), { shellOnly: false, vaultExists: true });
  writeFileSync(keyFilePath(vaultPath), '');
  assert.equal(keyToolGap({ ...linux, service: false, path: empty }), undefined, 'a key file is used once there');
});
