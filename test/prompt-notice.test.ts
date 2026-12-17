import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { markTold, readInput } from '../hooks/notice.mjs';
import { hookOutput as promptOutput, promptNotice } from '../hooks/prompt-notice.mjs';
import { hookOutput } from '../hooks/session-status.mjs';

const hook = fileURLToPath(new URL('../hooks/prompt-notice.mjs', import.meta.url));
const ENV = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' };

function answering(exposed?: string) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const headers: Record<string, string> = { 'x-trustbutmask': '1' };
    if (exposed) headers['x-trustbutmask-exposed'] = exposed;
    return new Response(null, { status: 200, headers });
  }) as typeof fetch;
  return { f, calls };
}

test('prompt notice: a secret exposed since the session was last told is named once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    const input = { session_id: 'sess-1', prompt: 'hi' };
    assert.equal(await promptNotice(input, ENV, answering().f, dir), undefined, 'nothing listed');
    // Told at session start of what was there (session-status marks it).
    markTold(dir, 'sess-1', 1000);
    assert.equal(await promptNotice(input, ENV, answering('1 1000').f, dir), undefined, 'already told at start');
    const line = await promptNotice(input, ENV, answering('2 2000').f, dir, 500, dir); // a home without the trustbutmask command
    assert.match(line ?? '', /^⚠️ TrustButMask: Anthropic에 노출된 비밀을 새로 찾았습니다\(모두 2개\)\. 키를 교체하세요\. TrustButMask 폴더에서 npm run dashboard -- --open을 실행하면 목록이 보입니다$/);
    assert.equal(await promptNotice(input, ENV, answering('2 2000').f, dir), undefined, 'not again in this session');
    // A session with no record (its start line failed, or it began before the install) is told what
    // is listed, not that it was found just now; the list is this computer's, not one session's.
    const listed = await promptNotice({ session_id: 'sess-2' }, ENV, answering('2 2000').f, dir, 500, dir);
    assert.match(listed ?? '', /^⚠️ TrustButMask: Anthropic에 노출된 비밀이 2개 있습니다\./);
    assert.equal(await promptNotice({ session_id: 'sess-2' }, ENV, answering('2 2000').f, dir), undefined, 'once');
    // Cleared on the dashboard, then a new one: told again.
    assert.equal(await promptNotice(input, ENV, answering().f, dir), undefined);
    assert.match((await promptNotice(input, ENV, answering('1 3000').f, dir, 500, dir)) ?? '', /모두 1개/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prompt notice: no usable session id, a non-local base URL, another server or no answer say nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    for (const id of [undefined, '', '../x', 'a/b', 'x'.repeat(129), 5]) {
      const a = answering('1 1000');
      assert.equal(await promptNotice({ session_id: id }, ENV, a.f, dir), undefined, String(id));
      assert.equal(a.calls.length, 0, 'nothing asked');
    }
    assert.deepEqual(readdirSync(dir), [], 'and nothing written');
    for (const base of [undefined, 'https://api.anthropic.com', 'http://example.com:8787', 'not a url']) {
      const a = answering('1 1000');
      assert.equal(await promptNotice({ session_id: 's' }, base === undefined ? {} : { ANTHROPIC_BASE_URL: base }, a.f, dir), undefined);
      assert.equal(a.calls.length, 0, `${base}: nothing sent`);
    }
    const other = (async () => new Response(null, { status: 200, headers: { 'x-trustbutmask-exposed': '1 1000' } })) as typeof fetch;
    assert.equal(await promptNotice({ session_id: 's' }, ENV, other, dir), undefined, 'not this proxy');
    const down = (async () => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    assert.equal(await promptNotice({ session_id: 's' }, ENV, down, dir), undefined);
    const hang = ((_u: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as typeof fetch;
    assert.equal(await promptNotice({ session_id: 's' }, ENV, hang, dir, 20), undefined, 'its own timeout ends it');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prompt notice: a folder it cannot write to keeps it quiet instead of repeating the line before every prompt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    const blocked = join(dir, 'file');
    writeFileSync(blocked, ''); // a file where the folder should be: nothing can be made inside
    const notices = join(blocked, 'notices');
    assert.equal(markTold(notices, 's', 5), false);
    for (let i = 0; i < 3; i++) assert.equal(await promptNotice({ session_id: 's' }, ENV, answering('1 1000').f, notices), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('session status run as a hook: the exposed secrets it names are marked told next to the vault, so the prompt hook stays quiet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    const env = { ...ENV, TRUSTBUTMASK_VAULT_FILE: join(dir, 'vault.bin') };
    const out = JSON.parse(await hookOutput({ session_id: 'abc' }, env, answering('3 4000').f, dir)); // dir as the home: no trustbutmask command read from this machine's
    assert.match(out.systemMessage, /^🟢 .*\n⚠️ Anthropic에 노출된 비밀이 3개 있습니다/);
    assert.equal(readFileSync(join(dir, 'notices', 'exposed-abc'), 'utf8'), '4000');
    assert.equal(await promptNotice({ session_id: 'abc' }, env, answering('3 4000').f), undefined, 'told at start, not again');
    assert.match((await promptNotice({ session_id: 'abc' }, env, answering('4 5000').f, undefined, 500, dir)) ?? '', /새로 찾았습니다\(모두 4개\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a session that started with none listed is told of the first one as found just now', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    const env = { ...ENV, TRUSTBUTMASK_VAULT_FILE: join(dir, 'vault.bin') };
    assert.doesNotMatch(JSON.parse(await hookOutput({ session_id: 'clean' }, env, answering().f, dir)).systemMessage, /노출된 비밀/);
    assert.equal(await promptNotice({ session_id: 'clean' }, env, answering().f), undefined);
    assert.match((await promptNotice({ session_id: 'clean' }, env, answering('1 900').f, undefined, 500, dir)) ?? '', /새로 찾았습니다\(모두 1개\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prompt notice output: one JSON line with only the systemMessage, or nothing at all', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    assert.equal(await promptOutput({ session_id: 'o' }, ENV, answering().f, dir), '', 'nothing to tell: no output');
    const out = await promptOutput({ session_id: 'o' }, ENV, answering('2 10').f, dir, dir); // dir as the home: not this machine's command
    assert.ok(out.endsWith('\n') && !out.slice(0, -1).includes('\n'), 'one line');
    const v = JSON.parse(out);
    assert.deepEqual(Object.keys(v), ['systemMessage']);
    assert.match(v.systemMessage, /노출된 비밀이 2개 있습니다/);
    assert.equal(await promptOutput({ session_id: 'o' }, ENV, answering('2 10').f, dir), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook input: stdin that is never closed gives up instead of waiting out the hook timeout', async () => {
  const open = new PassThrough();
  open.write('{"session_id":"x"');
  const t0 = Date.now();
  assert.deepEqual(await readInput(open, 50), {});
  assert.ok(Date.now() - t0 < 1000);
  const closed = new PassThrough();
  closed.end('{"session_id":"x"}');
  assert.deepEqual(await readInput(closed, 1000), { session_id: 'x' });
});

test('prompt notice: sessions not heard of for 30 days are forgotten when another is marked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    writeFileSync(join(dir, 'exposed-old'), '5');
    writeFileSync(join(dir, 'other-file'), '');
    const old = (Date.now() - 31 * 24 * 3600 * 1000) / 1000;
    utimesSync(join(dir, 'exposed-old'), old, old);
    utimesSync(join(dir, 'other-file'), old, old);
    markTold(dir, 'new', 7);
    assert.deepEqual(readdirSync(dir).sort(), ['exposed-new', 'other-file']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prompt notice: run as a hook it prints only a systemMessage, or nothing, and always exits 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-notice-'));
  try {
    const env = { PATH: process.env.PATH, TRUSTBUTMASK_VAULT_FILE: join(dir, 'vault.bin') };
    // No proxy in the base URL: nothing at all on stdout (plain stdout would reach Claude's context).
    for (const input of ['{"session_id":"s1","prompt":"x"}', 'not json', '']) {
      const r = spawnSync(process.execPath, [hook], { input, env, encoding: 'utf8' });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    }
    // A closed port: still nothing.
    const r = spawnSync(process.execPath, [hook], { input: '{"session_id":"s1"}', env: { ...env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' }, encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.ok(!existsSync(join(dir, 'notices', 'exposed-s1')), 'nothing marked without an answer');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
