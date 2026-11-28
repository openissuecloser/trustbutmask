// The reply's prompt cache use on the recent request (restore.ts CacheUse): diagnostics only, the
// reply goes out the same.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';

const enc = new TextEncoder();
const sse = (events: object[]) => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');

const usage = { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90, output_tokens: 1 };

function reply(streaming: boolean, u: object | undefined, endUsage?: object): Response {
  if (!streaming) return Response.json({ content: [{ type: 'text', text: 'ok' }], ...(u && { usage: u }) });
  return new Response(
    enc.encode(
      sse([
        { type: 'message_start', message: { id: 'm', content: [], ...(u && { usage: u }) } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: endUsage ?? { output_tokens: 1 } },
        { type: 'message_stop' },
      ]),
    ),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

async function send(res: () => Response) {
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => res()) as typeof fetch, log: () => {} });
  const out = await p.handle(new Request('http://localhost:8787/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }) }));
  return { body: await out.text(), event: p.activity.recent[0] };
}

test('proxy: the reply cache use goes on the recent request, for both response forms', async () => {
  for (const streaming of [false, true]) {
    const { body, event } = await send(() => reply(streaming, usage));
    assert.deepEqual(event.cache, { input: 10, read: 900, write: 90 });
    // The usage itself passes through unchanged.
    assert.ok(body.includes('"cache_read_input_tokens":900'));
  }
});

test('proxy: message_delta totals replace message_start counts; output-only deltas keep them', async () => {
  const end = { input_tokens: 12, cache_read_input_tokens: 950, cache_creation_input_tokens: 0, output_tokens: 5 };
  assert.deepEqual((await send(() => reply(true, usage, end))).event.cache, { input: 12, read: 950, write: 0 });
  assert.deepEqual((await send(() => reply(true, usage))).event.cache, { input: 10, read: 900, write: 90 });
});

test('proxy: a reply without usage, or with malformed counts, records nothing', async () => {
  for (const streaming of [false, true]) {
    assert.equal((await send(() => reply(streaming, undefined))).event.cache, undefined);
    assert.equal((await send(() => reply(streaming, { input_tokens: 'x' }))).event.cache, undefined);
    // Missing cache fields count as zero (a model or request without caching).
    assert.deepEqual((await send(() => reply(streaming, { input_tokens: 7 }))).event.cache, { input: 7, read: 0, write: 0 });
  }
});

test('proxy: null or missing cache counts in a message_delta keep message_start counts', async () => {
  const end = { input_tokens: 10, cache_read_input_tokens: null, output_tokens: 5 };
  assert.deepEqual((await send(() => reply(true, usage, end))).event.cache, { input: 10, read: 900, write: 90 });
});

test('proxy: message_start and message_delta reach the client unchanged', async () => {
  const end = { input_tokens: 12, cache_read_input_tokens: 950, cache_creation_input_tokens: 0, output_tokens: 5 };
  const { body } = await send(() => reply(true, usage, end));
  const events = body.split('\n\n').filter(Boolean).map((b) => JSON.parse(b.split('\n').find((l) => l.startsWith('data: '))!.slice(6)));
  assert.deepEqual(events.find((e) => e.type === 'message_start'), { type: 'message_start', message: { id: 'm', content: [], usage } });
  assert.deepEqual(events.find((e) => e.type === 'message_delta'), { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: end });
});
