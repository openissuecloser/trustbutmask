import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import { isGone, type Slot } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

const enc = new TextEncoder();
const post = (text: string) =>
  new Request('http://27.0.0.1:8787/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: text }] }),
  });
const okJson = () => Response.json({ id: 'r', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
// A fake address built at runtime (not a real one).
const email = (n: number) => `someone${n}` + '@' + 'zentrox-mail.example.net';

test('a vault that cannot be saved blocks the request, and keeps blocking until a save succeeds', async () => {
  let fail = true;
  const saved: Slot[][] = [];
  let sent = 0;
  const p = createProxy({
    upstream: 'https://api.example.test',
    fetch: (async () => (sent++, okJson())) as typeof fetch,
    log: () => {},
    store: {
      load: () => [],
      save: (s: Slot[]) => {
        if (fail) throw Object.assign(new Error('ENOSPC: no space left, open /home/someone/.local/state/trustbutmask/vault.bin.tmp'), { code: 'ENOSPC' });
        saved.push(s);
      },
    },
  });

  const first = await p.handle(post(`mail ${email(1)}`));
  assert.equal(first.status, 400);
  const message = (await first.json()).error.message;
  assert.match(message, /값 기억 파일을 저장하지 못해.*ENOSPC/);
  assert.ok(!message.includes('/home/'), 'the path (a user name) is not sent back');
  assert.equal(sent, 0, 'nothing went upstream');

  // The value is already in memory, so this request adds nothing: it must still be refused.
  assert.equal((await p.handle(post(`mail ${email(1)}`))).status, 400);
  assert.equal((await p.handle(post('no values here'))).status, 400, 'even a request with nothing new waits for the save');
  assert.equal(sent, 0);

  fail = false;
  assert.equal((await p.handle(post(`mail ${email(1)}`))).status, 200);
  assert.equal(sent, 1);
  assert.equal(saved.length, 1, 'the pending values were written');
  assert.ok(saved[0].some((s) => !isGone(s) && s.value === email(1)), 'including the value learned while saving failed');
  assert.ok(
    p.activity.failures.some((e) => e.outcome === 'blocked' && e.reason === 'value memory could not be saved'),
    'the blocked requests are on the dashboard with a fixed reason',
  );
  assert.equal((await p.handle(post('no values here'))).status, 200);
  assert.equal(saved.length, 1, 'no save needed once written');
});

test('without a store (memory vault) nothing is saved and nothing is blocked', async () => {
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => okJson()) as typeof fetch, log: () => {} });
  assert.equal((await p.handle(post(`mail ${email(2)}`))).status, 200);
});

test('dump: the upstream reply is written before restoring, next to the request', async () => {
  const dir = tempDir('trustbutmask-dump-');
  const sse = (text: string) =>
    [
      { type: 'message_start', message: { id: 'm', content: [] } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_stop' },
    ]
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join('');
  let label = '';
  const p = createProxy({
    upstream: 'https://api.example.test',
    dumpDir: dir,
    log: () => {},
    fetch: (async (_u: string, init: RequestInit) => {
      label = (JSON.parse(String(init.body)).messages[0].content as string).replace('to ', '');
      return new Response(enc.encode(sse(`write ${label}`)), { headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch,
  });
  const restored = await (await p.handle(post(`to ${email(3)}`))).text();
  assert.ok(restored.includes(email(3)), 'the client gets the value back');

  const files = fs.readdirSync(dir).sort();
  assert.equal(files.length, 2, files.join(','));
  assert.ok(files.some((f) => f.endsWith('_v1_messages.json')));
  const reply = fs.readFileSync(join(dir, files.find((f) => f.endsWith('.reply.sse'))!), 'utf8');
  assert.ok(!reply.includes(email(3)), 'the dumped reply holds labels, not values');
  assert.ok(label && reply.includes(label), 'it is the reply as the upstream sent it');
  // Owner-only: the masked conversation still holds whatever detection missed.
  for (const f of files) assert.equal(fs.statSync(join(dir, f)).mode & 0o777, 0o600, f);
  // A folder it makes is owner-only too (one given that exists keeps its own mode).
  const made = join(tempDir('trustbutmask-dump-'), 'new');
  const m = createProxy({ upstream: 'https://api.example.test', dumpDir: made, log: () => {}, fetch: (async () => okJson()) as typeof fetch });
  await (await m.handle(post('hello'))).text();
  assert.equal(fs.statSync(made).mode & 0o777, 0o700);

  // A JSON (non-streaming) reply too.
  const dir2 = tempDir('trustbutmask-dump-');
  const q = createProxy({ upstream: 'https://api.example.test', dumpDir: dir2, log: () => {}, fetch: (async () => okJson()) as typeof fetch });
  await (await q.handle(post('hello'))).text();
  assert.ok(fs.readdirSync(dir2).some((f) => f.endsWith('.reply.json')));
});

test('a dump folder that cannot be written does not stop the request', async () => {
  const file = join(tempDir('trustbutmask-dump-'), 'not-a-dir');
  fs.writeFileSync(file, '');
  const p = createProxy({ upstream: 'https://api.example.test', dumpDir: join(file, 'sub'), log: () => {}, fetch: (async () => okJson()) as typeof fetch });
  assert.equal((await p.handle(post('hello'))).status, 200);
});

test('an error without a code still gives a plain message, and a failed mask with a failed save blocks what follows', async () => {
  let fail = true;
  const p = createProxy({
    upstream: 'https://api.example.test',
    fetch: (async () => okJson()) as typeof fetch,
    log: () => {},
    store: {
      load: () => [],
      save: () => {
        if (fail) throw new Error('something odd');
      },
    },
  });
  const res = await p.handle(post(`mail ${email(4)}`));
  assert.equal(res.status, 400);
  const message = (await res.json()).error.message;
  assert.match(message, /요청을 차단했습니다\. 디스크 공간/);
  assert.ok(!message.includes('something odd'));
  fail = false;
  assert.equal((await p.handle(post('hello'))).status, 200);
});

test('an SSE reply dump that cannot be written does not stop the reply', async () => {
  const file = join(tempDir('trustbutmask-dump-'), 'not-a-dir');
  fs.writeFileSync(file, '');
  const sse = 'event: message_stop\ndata: {"type":"message_stop"}\n\n';
  const p = createProxy({
    upstream: 'https://api.example.test',
    dumpDir: join(file, 'sub'),
    log: () => {},
    fetch: (async () => new Response(enc.encode(sse), { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch,
  });
  const res = await p.handle(post('hello'));
  assert.equal(res.status, 200);
  assert.match(await res.text(), /message_stop/);
});
