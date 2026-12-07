// The reply's usage (token and prompt cache counts) passes through restoring unchanged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';

const enc = new TextEncoder();
const sse = (events: object[]) => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');

const usage = { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90, output_tokens: 1 };

function reply(u: object, endUsage: object): Response {
  return new Response(
    enc.encode(
      sse([
        { type: 'message_start', message: { id: 'm', content: [], usage: u } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: endUsage },
        { type: 'message_stop' },
      ]),
    ),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

async function send(res: () => Response) {
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => res()) as typeof fetch, log: () => {} });
  const out = await p.handle(new Request('http://localhost:8787/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }) }));
  return { body: await out.text() };
}

test('proxy: message_start and message_delta reach the client unchanged', async () => {
  const end = { input_tokens: 12, cache_read_input_tokens: 950, cache_creation_input_tokens: 0, output_tokens: 5 };
  const { body } = await send(() => reply(usage, end));
  const events = body.split('\n\n').filter(Boolean).map((b) => JSON.parse(b.split('\n').find((l) => l.startsWith('data: '))!.slice(6)));
  assert.deepEqual(events.find((e) => e.type === 'message_start'), { type: 'message_start', message: { id: 'm', content: [], usage } });
  assert.deepEqual(events.find((e) => e.type === 'message_delta'), { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: end });
});
