import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { JudgeServer } from '../src/judge-server.ts';
import type { JudgeProblem, Launch } from '../src/sandbox.ts';
import { tempDir } from './tmp.ts';

const FAKE = join(import.meta.dirname, 'fixtures', 'fake-judge.mjs');
// Where a process may not listen on a Unix socket (Claude Code's sandbox), the stand-in cannot serve.
const canListen = (() => {
  const socket = join(tempDir(), 'probe.sock');
  return spawnSync(process.execPath, ['-e', `require('node:net').createServer().listen(${JSON.stringify(socket)}, function () { this.close(); })`]).status === 0;
})();
const skip = canListen ? false : 'cannot listen on a Unix socket here';

function server(mode: string, opts: { readyMs?: number; idleMs?: number; requestMs?: number; readyWait?: number; launch?: () => Launch | JudgeProblem } = {}) {
  const dir = tempDir();
  const socket = join(dir, 'judge.sock');
  const pids = join(dir, 'pids');
  const log: string[] = [];
  const judge = new JudgeServer({
    socket,
    launch: opts.launch ?? (() => ({ command: process.execPath, args: [FAKE, socket, mode, String(opts.readyMs ?? 0), pids], env: {} })),
    idleMs: opts.idleMs,
    readyMs: opts.readyWait ?? 10_000,
    requestMs: opts.requestMs,
    log: (l) => log.push(l),
  });
  const started = () => (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').length : 0);
  return { judge, socket, log, started };
}

test('judge server: started on the first request, waited for until ready, then kept for the next one', { skip }, async () => {
  const { judge, started, socket } = server('ok', { readyMs: 600 });
  try {
    assert.equal(judge.running, false);
    const a = await judge.post('/completion', { prompt: 'a' });
    assert.deepEqual((a as { json: { got: unknown; count: number } }).json.got, { prompt: 'a' });
    const b = await judge.post('/completion', { prompt: 'b' });
    assert.equal((b as { json: { count: number } }).json.count, 2, 'the same process');
    assert.equal(started(), 1);
    assert.ok(judge.running && existsSync(socket));
  } finally {
    judge.close();
  }
  assert.equal(judge.running, false);
  assert.deepEqual(await judge.post('/completion', {}), { error: 'closed' });
});

test('judge server: requests go one at a time, in order', { skip }, async () => {
  const { judge } = server('ok');
  try {
    const replies = await Promise.all([1, 2, 3].map((n) => judge.post('/completion', { n })));
    assert.deepEqual(replies.map((r) => (r as { json: { got: { n: number }; count: number } }).json), [1, 2, 3].map((n) => ({ got: { n }, count: n, pid: (replies[0] as { json: { pid: number } }).json.pid })));
  } finally {
    judge.close();
  }
});

test('judge server: closed after the idle time without a request, started again for the next', { skip }, async () => {
  const { judge, started, socket } = server('ok', { idleMs: 200 });
  try {
    assert.ok('json' in (await judge.post('/completion', {})));
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(judge.running, false);
    assert.equal(existsSync(socket), false, 'its socket removed');
    const again = await judge.post('/completion', {});
    assert.equal((again as { json: { count: number } }).json.count, 1, 'a new process');
    assert.equal(started(), 2);
  } finally {
    judge.close();
  }
});

test('judge server: a process gone before it is ready fails the request, said once, not tried again for a while', { skip }, async () => {
  const { judge, started, log } = server('exit');
  try {
    assert.deepEqual(await judge.post('/completion', {}), { error: 'start-failed' });
    assert.deepEqual(await judge.post('/completion', {}), { error: 'unavailable' });
    assert.equal(started(), 1);
    assert.deepEqual(log, ['[judge] 판정 서버가 준비되기 전에 끝났습니다(종료 코드 3).']);
  } finally {
    judge.close();
  }
});

test('judge server: never ready in time: stopped, the request failed', { skip }, async () => {
  const { judge, log } = server('hang', { readyWait: 700 });
  try {
    assert.deepEqual(await judge.post('/completion', {}), { error: 'start-failed' });
    assert.equal(judge.running, false);
    assert.deepEqual(log, ['[judge] 판정 서버가 시간 안에 준비되지 않아 닫습니다.']);
  } finally {
    judge.close();
  }
});

test('judge server: a request with no answer in time stops the server; the next starts it again', { skip }, async () => {
  const { judge, log, started } = server('stall', { requestMs: 300 });
  try {
    assert.deepEqual(await judge.post('/completion', {}), { error: 'timeout' });
    assert.equal(judge.running, false);
    assert.deepEqual(log, ['[judge] 판정이 시간 안에 끝나지 않아 판정 서버를 닫습니다.']);
    assert.deepEqual(await judge.post('/completion', {}), { error: 'timeout' });
    assert.equal(started(), 2);
  } finally {
    judge.close();
  }
});

test('judge server: a process that dies on a request fails that one; the next starts it again', { skip }, async () => {
  const { judge, started } = server('crash');
  try {
    const first = await judge.post('/completion', {});
    assert.ok('error' in first && ['crashed', 'bad-reply'].includes(first.error), JSON.stringify(first));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(judge.running, false);
    await judge.post('/completion', {});
    assert.equal(started(), 2);
  } finally {
    judge.close();
  }
});

test('judge server: not set up (or no sandbox): no process, the problem kept for the caller, said once', async () => {
  const { judge, log } = server('ok', { launch: () => ({ why: 'missing', what: 'model' }) });
  assert.deepEqual(await judge.post('/completion', {}), { error: 'unavailable' });
  assert.deepEqual(await judge.post('/completion', {}), { error: 'unavailable' });
  assert.deepEqual(judge.setupProblem, { why: 'missing', what: 'model' });
  assert.equal(judge.running, false);
  assert.deepEqual(log, ['[judge] 판정 서버를 띄우지 않습니다(받은 파일이 없습니다). npm run judge-setup으로 설치하세요.']);
  judge.close();
  const wide = server('ok', { launch: () => ({ why: 'wide', folder: '/home/someone' }) });
  await wide.judge.post('/completion', {});
  assert.deepEqual(wide.log, ['[judge] 판정 서버를 띄우지 않습니다(판정 서버의 폴더(/home/someone)가 홈 폴더나 비밀이 든 폴더를 감쌉니다). docs/context-block.md를 확인하세요.']);
  wide.judge.close();
});

test('judge server: closed while it starts or answers: the request fails as closed, nothing logged', { skip }, async () => {
  const { judge, log } = server('ok', { readyMs: 600 });
  const starting = judge.post('/completion', {});
  await new Promise((r) => setTimeout(r, 200));
  judge.close();
  assert.deepEqual(await starting, { error: 'closed' });
  const busy = server('stall');
  const waiting = busy.judge.post('/completion', {});
  await new Promise((r) => setTimeout(r, 300));
  busy.judge.close();
  assert.deepEqual(await waiting, { error: 'closed' });
  assert.deepEqual([...log, ...busy.log], []);
});
