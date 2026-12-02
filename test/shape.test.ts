import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import { unknownShapes } from '../src/shape.ts';

test('unknown shapes: new top-level keys and block types, names shaped like enums only', () => {
  const known = {
    model: 'm', max_tokens: 1, stream: true, system: [{ type: 'text', text: 's' }], metadata: { user_id: 'u' },
    tools: [{ name: 'Bash', input_schema: { type: 'object' } }], thinking: { type: 'enabled' }, context_management: { edits: [] },
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'r' }] }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '' }, { type: 'tool_use', id: 't', name: 'X', input: { type: 'Customer Word', kind: 'secret_project' } }] },
      { role: 'user', content: 'plain string' },
    ],
  };
  assert.deepEqual(unknownShapes(known), [], 'a usual request says nothing, and a tool input is never looked into');
  // Claude Code's deferred tools (ToolSearch): tool references in results, additions in a system-role message.
  const deferred = {
    tools: [{ name: 'mcp__x__search', input_schema: { type: 'object' }, defer_loading: true }],
    tool_choice: { type: 'tool', name: 'mcp__x__search' },
    context_management: { edits: [{ type: 'clear_tool_uses_20250919' }] },
    messages: [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'tool_reference', tool_name: 'mcp__x__search' }] }] },
      { role: 'system', content: [{ type: 'tool_addition', tool: { type: 'tool_reference' } }, { type: 'tool_removal' }] },
    ],
  };
  assert.deepEqual(unknownShapes(deferred), []);
  const changed = {
    ...known,
    new_option: 1,
    'Weird Key': 2, // not enum-shaped: could be anything, not reported
    system: [{ type: 'memory_note', text: 's' }],
    messages: [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'audio_clip' }] }, { type: 'Some Text' }] },
      { role: 'user', content: [{ type: 'audio_clip' }] },
    ],
  };
  assert.deepEqual(unknownShapes(changed), ['key:new_option(number)', 'type:memory_note', 'type:audio_clip']);
  // Under a new key a string is masked and a number, boolean or null is sent as it is: either way the form is named.
  assert.deepEqual(unknownShapes({ model: 'm', new_s: 'x', new_a: [], new_n: null, new_o: {} }), ['key:new_s(string)', 'key:new_a(array)', 'key:new_n(null)', 'key:new_o(object)']);
  // A known key in a form it does not take: a scalar where an object goes (system as a string is the API's own form).
  assert.deepEqual(unknownShapes({ model: 'm', system: 's', metadata: 'x', tools: 3, stream: true }), ['key:metadata(string)', 'key:tools(number)']);
  assert.deepEqual(unknownShapes({ model: 5, max_tokens: 'x', metadata: null, container: {}, system: [] }), ['key:model(number)', 'key:max_tokens(string)', 'key:metadata(null)']);
  // A key known in one form only: safeguards as Claude Code sends it (an array) says nothing, another form does.
  assert.deepEqual(unknownShapes({ model: 'm', safeguards: [] }), []);
  assert.deepEqual(unknownShapes({ model: 'm', safeguards: 'x' }), ['key:safeguards(string)']);
  for (const odd of [null, 'x', [], 7]) assert.deepEqual(unknownShapes(odd), []);
});

test('unknown shapes: logged once per run and listed in the diagnostics summary, masking unchanged', async () => {
  const logs: string[] = [];
  const sent: unknown[] = [];
  const token = 's'.repeat(40);
  const p = createProxy({
    upstream: 'https://api.example.test',
    fetch: (async (_u: string, i: RequestInit) => (sent.push(JSON.parse(String(i.body))), Response.json({ type: 'message', content: [] }))) as typeof fetch,
    log: (l: string) => logs.push(l),
    dashboardToken: token,
  });
  const body = { model: 'm', new_option: true, messages: [{ role: 'user', content: [{ type: 'audio_clip', text: 'x' }] }] };
  const send = () => p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify(body) }));
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  const notices = logs.filter((l) => l.startsWith('[notice]'));
  assert.equal(notices.length, 1, 'once per run');
  assert.match(notices[0], /처음 보는 요청 형식: key:new_option\(boolean\), type:audio_clip/);
  assert.equal(sent.length, 2, 'the requests went out');
  const diag = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/diagnostics', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }))).text();
  assert.match(diag, /처음 보는 요청 형식\(이번 실행\): key:new_option\(boolean\), type:audio_clip/);
});
