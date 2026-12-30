import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { defaultInspectorVenv } from '../src/config.ts';
import { Inspector } from '../src/inspect.ts';
import { inspectorLaunch, judgeLaunch, judgeThreads, launchProblemText, MAC_JUDGE_PROFILE, MAC_PROFILE, type Launch, type SandboxHost } from '../src/sandbox.ts';
import { tempDir } from './tmp.ts';

const REPO = '/home/u/src/trustbutmask';
const VENV = '/home/u/.local/state/trustbutmask/inspector';
const UV = '/home/u/.local/share/uv/python';

function host(platform: NodeJS.Platform, files: string[], links: Record<string, string> = {}): SandboxHost {
  return {
    platform,
    home: '/home/u',
    exists: (p) => files.includes(p) || p in links,
    // The venv's python links to uv's, through a folder named by the minor version.
    realpath: (p) => p === `${VENV}/bin/python` ? `${UV}/cpython-3.12.16/bin/python3.12` : p,
    link: (p) => links[p],
    read: (p) => p === `${VENV}/pyvenv.cfg` ? `home = ${UV}/cpython-3.12/bin\nversion = 3.12.16\n` : undefined,
  };
}
const opts = (h: SandboxHost) => ({ python: `${VENV}/bin/python`, repo: REPO, port: 8787, env: { ANTHROPIC_API_KEY: 'sk-test', LANG: 'ko_KR.UTF-8', TRUSTBUTMASK_INSPECT_MAX_PAGES: '5' }, host: h });
const pair = (args: string[], flag: string) => args.flatMap((a, i) => (a === flag ? [`${args[i + 1]} ${args[i + 2]}`] : []));

test('sandbox: macOS runs the inspector under sandbox-exec, the folders it may read as parameters', () => {
  const run = inspectorLaunch(opts(host('darwin', [`${VENV}/bin/python`, '/usr/bin/sandbox-exec']))) as Launch;
  assert.equal(run.command, '/usr/bin/sandbox-exec');
  assert.deepEqual(run.args.slice(0, 2), ['-p', MAC_PROFILE]);
  const params = run.args.flatMap((a, i) => (run.args[i - 1] === '-D' ? [a] : []));
  assert.deepEqual(params, [`PYHOME=${UV}/cpython-3.12.16`, `VENV=${VENV}`, `APP=${REPO}/inspector`, 'HOME=/home/u', `REPO=${REPO}`]);
  assert.deepEqual(run.args.slice(-3), [`${VENV}/bin/python`, '-I', `${REPO}/inspector/inspector.py`]);
  // Deny by default; no network, no writes, no system services; the home folder hidden, then given back in part.
  for (const rule of ['(deny default)', '(deny network*)', '(deny file-write*)', '(deny mach-lookup)', '(subpath (param "HOME"))', '(allow file-read* (subpath (param "PYHOME")) (subpath (param "VENV")) (subpath (param "APP")))']) {
    assert.ok(MAC_PROFILE.includes(rule), rule);
  }
  assert.ok(MAC_PROFILE.indexOf('(deny file-read*') < MAC_PROFILE.indexOf('(allow file-read* (subpath (param "PYHOME"))'), 'the folders it needs come after the deny (last rule wins)');
});

test('sandbox: an environment of its own, with what the start-up check needs; the proxy\'s variables stay out', () => {
  const { env } = inspectorLaunch(opts(host('darwin', [`${VENV}/bin/python`, '/usr/bin/sandbox-exec', `${REPO}/package.json`, '/home/u/.ssh', '/home/u/.local/state/trustbutmask']))) as Launch;
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.LANG, 'ko_KR.UTF-8');
  assert.equal(env.TRUSTBUTMASK_INSPECT_MAX_PAGES, '5');
  assert.equal(env.TRUSTBUTMASK_SANDBOX, '1');
  assert.equal(env.TRUSTBUTMASK_SANDBOX_PORT, '8787');
  // What exists of the repository and the folders with secrets, for the check to find hidden.
  assert.deepEqual(JSON.parse(env.TRUSTBUTMASK_SANDBOX_PROBE), [`${REPO}/package.json`, '/home/u/.ssh', '/home/u/.local/state/trustbutmask']);
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:9');
});

test('sandbox: Linux runs it under bwrap with new namespaces, the system and its three folders read-only', () => {
  const h = host('linux', [`${VENV}/bin/python`, '/usr/bin/bwrap', '/usr', '/etc', '/lib64'], { '/lib': 'usr/lib', '/bin': 'usr/bin' });
  const run = inspectorLaunch(opts(h)) as Launch;
  assert.equal(run.command, '/usr/bin/bwrap');
  for (const flag of ['--unshare-all', '--die-with-parent', '--new-session', '--clearenv']) assert.ok(run.args.includes(flag), flag);
  assert.ok(!run.args.includes('--share-net'));
  assert.ok(!run.args.includes('--bind'), 'nothing writable');
  // The root, with the folders made for the binds, read-only after them.
  assert.ok(run.args.indexOf('--remount-ro') > run.args.lastIndexOf('--ro-bind') && run.args[run.args.indexOf('--remount-ro') + 1] === '/');
  assert.deepEqual(pair(run.args, '--symlink'), ['usr/lib /lib', 'usr/bin /bin']);
  const binds = pair(run.args, '--ro-bind');
  assert.deepEqual(binds, ['/usr /usr', '/lib64 /lib64', '/etc /etc', `${UV}/cpython-3.12.16 ${UV}/cpython-3.12.16`, `${VENV} ${VENV}`, `${REPO}/inspector ${REPO}/inspector`, `${UV}/cpython-3.12 ${UV}/cpython-3.12`]);
  // Not the home folder, nor the repository around inspector/.
  assert.ok(!binds.some((b) => b.startsWith('/home/u ') || b.startsWith(`${REPO} `)));
  assert.equal(pair(run.args, '--setenv').find((e) => e.startsWith('TRUSTBUTMASK_SANDBOX ')), 'TRUSTBUTMASK_SANDBOX 1');
  assert.deepEqual(run.args.slice(-3), [`${VENV}/bin/python`, '-I', `${REPO}/inspector/inspector.py`]);
});

test('sandbox: no python, no sandbox tool, or a system without one: it does not start, and says why', () => {
  assert.deepEqual(inspectorLaunch(opts(host('darwin', ['/usr/bin/sandbox-exec']))), { why: 'python' });
  assert.deepEqual(inspectorLaunch(opts(host('linux', [`${VENV}/bin/python`]))), { why: 'sandbox', tool: 'bwrap' });
  assert.deepEqual(inspectorLaunch(opts(host('freebsd', [`${VENV}/bin/python`]))), { why: 'platform', platform: 'freebsd' });
});

test('sandbox: a Python whose folder takes in the home folder or a folder with secrets is refused', () => {
  const at = (python: string, protect?: string[]) => inspectorLaunch({ ...opts(host('darwin', [python, '/usr/bin/sandbox-exec'])), python, protect });
  // Built with --prefix=~/.local: its folder holds the vault's.
  assert.deepEqual(at('/home/u/.local/bin/python3'), { why: 'wide', folder: '/home/u/.local' });
  // In ~/bin: the whole home folder.
  assert.deepEqual(at('/home/u/bin/python3'), { why: 'wide', folder: '/home/u' });
  // Around a vault moved elsewhere (TRUSTBUTMASK_VAULT_FILE), or the repository.
  assert.deepEqual(at('/srv/bin/python3', ['/srv/tbm']), { why: 'wide', folder: '/srv' });
  assert.deepEqual(at('/home/u/src/bin/python3'), { why: 'wide', folder: '/home/u/src' });
  // Beside them is fine: uv's Pythons, a venv in the state folder, the system's.
  assert.equal('why' in at(`${UV}/cpython-3.12.16/bin/python3.12`), false);
  assert.equal('why' in at('/usr/bin/python3', ['/srv/tbm']), false);
  assert.match(launchProblemText({ why: 'wide', folder: '/home/u' }), /\/home\/u.*npm run inspector-setup -- --python/);
});

test('Inspector: a process gone before its first line is not set up: said once, tried again only after a while', async (t) => {
  const lines: string[] = [];
  let starts = 0;
  const ins = new Inspector({ command: 'x', args: [], launch: () => (starts++, { command: process.execPath, args: ['-e', 'process.exit(1)'], env: {} }), log: (l) => lines.push(l) });
  t.after(() => ins.close());
  assert.equal(await ins.start(), 'unavailable');
  assert.equal(ins.setupProblem, 'unavailable');
  assert.deepEqual(await ins.inspect('image/png', 'AAAA'), { error: 'unavailable' });
  assert.equal(starts, 1, 'not started again for the next file');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /응답 없이 끝났습니다\(종료 코드 1\)/);
});

test('Inspector: a launch that cannot start is not set up: files fail at once, said once in the log', async (t) => {
  const lines: string[] = [];
  const ins = new Inspector({ command: 'python', args: [], launch: () => ({ why: 'sandbox', tool: 'bwrap' }), log: (l) => lines.push(l) });
  t.after(() => ins.close());
  assert.equal(await ins.start(), 'unavailable');
  assert.equal(ins.setupProblem, 'unavailable');
  assert.deepEqual(await ins.inspect('image/png', 'AAAA'), { error: 'unavailable' });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /bubblewrap.*npm run inspector-setup/);
});

// The real sandbox, with any Python (the inspector's packages are not needed: a type it does not
// read is refused before any import). Not inside another sandbox (macOS cannot nest them, as in
// Claude Code's own), nor where bwrap is missing.
const venvPython = process.env.TRUSTBUTMASK_INSPECTOR_PYTHON || join(defaultInspectorVenv(), 'bin', 'python');
const anyPython = existsSync(venvPython) ? venvPython : spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout?.trim();
const realRun = anyPython ? inspectorLaunch({ python: anyPython, repo: join(import.meta.dirname, '..'), port: 9 }) : undefined;
const nests = process.platform !== 'darwin' || spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status === 0;
const skip = !realRun ? 'no Python' : 'why' in realRun ? `no sandbox (${realRun.why})` : !nests ? 'inside another sandbox' : false;

test('sandbox: the real one starts the inspector, whose start-up check finds network, writes and the repository blocked', { skip }, async () => {
  // A port listening, so the network check means something (where a test may listen: not in Claude Code's sandbox).
  const listener = createServer((s) => s.destroy());
  const port = await new Promise<number>((resolve) => {
    listener.once('error', () => resolve(9));
    listener.listen(0, '127.0.0.1', () => resolve((listener.address() as AddressInfo).port));
  });
  try {
    const ask = async (script: string | undefined, line: string) => {
      const run = inspectorLaunch({ python: anyPython!, repo: join(import.meta.dirname, '..'), port, script }) as Launch;
      return new Promise<{ stdout: string; stderr: string }>((resolve) => {
        execFile(run.command, run.args, { env: run.env, timeout: 30_000 }, (_e, stdout, stderr) => resolve({ stdout, stderr })).stdin!.end(line);
      });
    };
    const out = await ask(undefined, '{"id":1,"type":"text/plain","data":""}\n');
    assert.equal(out.stdout.trim(), '{"id": 1, "error": "unsupported-type"}', out.stderr);
    assert.equal(out.stderr, '');
    // The painter (inspector/redact.py) passes the same check before it reads the request.
    const painter = await ask('redact.py', '{"type":"text/plain","data":"","rects":[]}\n');
    assert.equal(painter.stdout.trim(), '{"error": "bad-request"}', painter.stderr);
    assert.equal(painter.stderr, '');
    // With the inspector's packages (Pillow), it paints inside the sandbox and answers with a PNG.
    if (anyPython === venvPython) {
      const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
      const painted = await ask('redact.py', JSON.stringify({ type: 'image/png', data: dot, rects: [[0, 0, 1, 1]] }) + '\n');
      const reply = JSON.parse(painted.stdout) as { data?: string };
      assert.ok(reply.data, painted.stdout + painted.stderr);
      assert.deepEqual([...Buffer.from(reply.data, 'base64').subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      assert.equal(painted.stderr, '');
    }
  } finally {
    listener.close();
  }
});

const JBIN = '/home/u/.local/state/trustbutmask/judge/llama-b13410';
const JMODEL = '/home/u/.local/state/trustbutmask/judge/models/gemma-4-12b.gguf';
const JRUN = '/home/u/.local/state/trustbutmask/judge/run';
const judgeOpts = (h: SandboxHost) => ({ exe: `${JBIN}/llama-server`, model: JMODEL, run: JRUN, threads: 4, host: h });

test('sandbox: the judge server runs under sandbox-exec at a lower priority, listening on a socket in its folder, CPU only', () => {
  const run = judgeLaunch(judgeOpts(host('darwin', [`${JBIN}/llama-server`, JMODEL, '/usr/bin/sandbox-exec', '/usr/bin/nice']))) as Launch;
  assert.equal(run.command, '/usr/bin/nice');
  assert.deepEqual(run.args.slice(0, 5), ['-n', '10', '/usr/bin/sandbox-exec', '-p', MAC_JUDGE_PROFILE]);
  const params = run.args.flatMap((a, i) => (run.args[i - 1] === '-D' ? [a] : []));
  assert.deepEqual(params, [`EXE=${JBIN}/llama-server`, `BIN=${JBIN}`, `MODEL=${JMODEL}`, `RUN=${JRUN}`, 'HOME=/home/u']);
  const server = run.args.slice(run.args.indexOf(`${JBIN}/llama-server`));
  assert.deepEqual(server, [`${JBIN}/llama-server`, '-m', JMODEL, '--host', `${JRUN}/judge.sock`, '--device', 'none', '-ngl', '0', '-t', '4', '--no-repack', '--cache-ram', '0', '-c', '16384', '-np', '1', '--jinja', '--no-webui']);
  // Nothing of the proxy's environment (llama-server reads LLAMA_ARG_* from it).
  assert.deepEqual(run.env, { PATH: '/usr/bin:/bin', HOME: JRUN });
  for (const rule of ['(deny default)', '(deny network*)', '(deny file-write*)', '(deny mach-lookup)', '(allow process-exec (literal (param "EXE")))', '(allow network-bind network-inbound (local unix-socket (subpath (param "RUN"))))']) {
    assert.ok(MAC_JUDGE_PROFILE.includes(rule), rule);
  }
  assert.ok(!MAC_JUDGE_PROFILE.includes('process-fork'));
  assert.ok(MAC_JUDGE_PROFILE.indexOf('(deny file-read*') < MAC_JUDGE_PROFILE.indexOf('(allow file-read* (subpath (param "BIN"))'), 'its files come after the deny (last rule wins)');
  // No nice: the same, at the proxy's priority.
  const plain = judgeLaunch(judgeOpts(host('darwin', [`${JBIN}/llama-server`, JMODEL, '/usr/bin/sandbox-exec']))) as Launch;
  assert.equal(plain.command, '/usr/bin/sandbox-exec');
});

test('sandbox: on Linux the judge server runs under bwrap, its files read-only and its socket folder the only one writable', () => {
  const h = host('linux', [`${JBIN}/llama-server`, JMODEL, '/usr/bin/bwrap', '/usr/bin/nice', '/usr', '/etc'], { '/lib': 'usr/lib' });
  const run = judgeLaunch(judgeOpts(h)) as Launch;
  assert.deepEqual(run.args.slice(0, 3), ['-n', '10', '/usr/bin/bwrap']);
  for (const flag of ['--unshare-all', '--die-with-parent', '--new-session', '--clearenv']) assert.ok(run.args.includes(flag), flag);
  assert.ok(!run.args.includes('--share-net'));
  assert.deepEqual(pair(run.args, '--ro-bind'), ['/usr /usr', '/etc /etc', `${JBIN} ${JBIN}`, `${JMODEL} ${JMODEL}`]);
  assert.deepEqual(pair(run.args, '--bind'), [`${JRUN} ${JRUN}`]);
  assert.ok(run.args.indexOf('--remount-ro') > run.args.indexOf('--bind'));
  assert.deepEqual(pair(run.args, '--setenv'), ['PATH /usr/bin:/bin', `HOME ${JRUN}`]);
  assert.equal(run.args[run.args.indexOf('--chdir') + 2], `${JBIN}/llama-server`);
});

test('sandbox: the judge server does not start without its files, a sandbox, a short enough socket path, or folders apart from the secrets', () => {
  const files = [`${JBIN}/llama-server`, JMODEL, '/usr/bin/sandbox-exec'];
  assert.deepEqual(judgeLaunch(judgeOpts(host('darwin', files.slice(1)))), { why: 'missing', what: 'server' });
  assert.deepEqual(judgeLaunch(judgeOpts(host('darwin', [files[0], files[2]]))), { why: 'missing', what: 'model' });
  assert.deepEqual(judgeLaunch(judgeOpts(host('darwin', files.slice(0, 2)))), { why: 'sandbox', tool: 'sandbox-exec' });
  assert.deepEqual(judgeLaunch(judgeOpts(host('linux', files.slice(0, 2)))), { why: 'sandbox', tool: 'bwrap' });
  assert.deepEqual(judgeLaunch(judgeOpts(host('freebsd', files.slice(0, 2)))), { why: 'platform', platform: 'freebsd' });
  const h = host('darwin', files);
  assert.deepEqual(judgeLaunch({ ...judgeOpts(h), run: `/home/u/${'x'.repeat(90)}` }), { why: 'socket' });
  // A socket folder or a build around the home folder or the state folder would hand them over.
  assert.deepEqual(judgeLaunch({ ...judgeOpts(h), run: '/home/u/.local/state' }), { why: 'wide', folder: '/home/u/.local/state' });
  assert.deepEqual(judgeLaunch({ ...judgeOpts(h), exe: '/home/u/llama-server' }), { why: 'missing', what: 'server' });
  assert.deepEqual(judgeLaunch({ ...judgeOpts(host('darwin', [...files, '/home/u/llama-server'])), exe: '/home/u/llama-server' }), { why: 'wide', folder: '/home/u' });
  assert.deepEqual(judgeLaunch({ ...judgeOpts(h), protect: [JRUN] }), { why: 'wide', folder: JRUN });
});

test('sandbox: half the cores for the judge server, between one and four', () => {
  assert.deepEqual([1, 2, 3, 8, 15, 64].map(judgeThreads), [1, 1, 1, 4, 4, 4]);
});

// The judge's profile with a stand-in for llama-server: what it may read, write and run. macOS only
// (Linux's bwrap is the inspector's, checked above), not inside another sandbox.
const judgeSkip = process.platform !== 'darwin' ? 'macOS only' : !nests ? 'inside another sandbox' : false;

test('sandbox: the real judge profile lets it read its files and write its folder, nothing else', { skip: judgeSkip }, () => {
  const dir = tempDir();
  const run = join(dir, 'run');
  mkdirSync(run);
  const model = join(dir, 'model.gguf');
  writeFileSync(model, 'model');
  const outside = join(dir, 'outside.txt');
  writeFileSync(outside, 'secret');
  const under = (exe: string, ...args: string[]) =>
    spawnSync('/usr/bin/sandbox-exec', ['-p', MAC_JUDGE_PROFILE, ...['EXE', exe, 'BIN', dirname(exe), 'MODEL', realpathSync(model), 'RUN', realpathSync(run), 'HOME', homedir()].flatMap((v, i, a) => (i % 2 ? [] : ['-D', `${v}=${a[i + 1]}`])), exe, ...args], { encoding: 'utf8' });
  assert.equal(under('/bin/cat', model).stdout, 'model');
  assert.notEqual(under('/bin/cat', outside).status, 0, 'a file beside it');
  assert.notEqual(under('/bin/cat', join(import.meta.dirname, '..', 'package.json')).status, 0, 'the repository');
  assert.equal(under('/usr/bin/touch', join(run, 'made')).status, 0);
  assert.notEqual(under('/usr/bin/touch', join(dir, 'made')).status, 0, 'outside its folder');
  // Only the program named: cat cannot be the shell.
  assert.notEqual(spawnSync('/usr/bin/sandbox-exec', ['-p', MAC_JUDGE_PROFILE, '-D', 'EXE=/bin/cat', '-D', 'BIN=/bin', '-D', `MODEL=${model}`, '-D', `RUN=${run}`, '-D', `HOME=${homedir()}`, '/bin/sh', '-c', 'true']).status, 0);
});
