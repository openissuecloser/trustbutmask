import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTiming } from '../src/deadline.ts';
import { apiErrorType, connectCode, createProxy, logEntry, stamp } from '../src/proxy.ts';
import { Vault } from '../src/vault.ts';

const enc = new TextEncoder();

function sseResponse(events: object[]): Response {
  const body = events.map((e: any) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(enc.encode(body), { headers: { 'content-type': 'text/event-stream' } });
}

function makeProxy(reply: (body: any) => Response) {
  const sent: { url: string; headers: Headers; body: any }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ url, headers: new Headers(init.headers), body });
    return reply(body);
  }) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {} });
  return { ...p, sent };
}

const post = (path: string, body: unknown) =>
  new Request(`http://127.0.0.1:8787${path}`, {
    method: 'POST',
    headers: { authorization: 'Bearer sk-ant-oat-fake', 'anthropic-beta': 'oauth-2025-04-20', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

test('end to end: masked upstream, restored client, headers and query preserved', async () => {
  const p = makeProxy((body) => {
    const text = body.messages[0].content as string;
    assert.ok(!text.includes('hong@corp.example.com'));
    return sseResponse([
      { type: 'message_start', message: { id: 'm', content: [] } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'Edit', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"new_string":"⟦EMAIL_1⟧"}' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_stop' },
    ]);
  });

  const res = await p.handle(post('/v1/messages?beta=true', { stream: true, messages: [{ role: 'user', content: 'fix hong@corp.example.com' }] }));
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes('{\\"new_string\\":\\"hong@corp.example.com\\"}'));

  assert.equal(p.sent[0].url, 'https://api.example.test/v1/messages?beta=true');
  assert.equal(p.sent[0].headers.get('authorization'), 'Bearer sk-ant-oat-fake');
  assert.equal(p.sent[0].headers.get('anthropic-beta'), 'oauth-2025-04-20');
  assert.equal(p.sent[0].body.messages[0].content, 'fix ⟦EMAIL_1⟧');

  // Next turn: Claude Code sends back the restored tool_use; it must go out exactly as the model wrote it.
  await p.handle(
    post('/v1/messages', {
      messages: [
        { role: 'user', content: 'fix hong@corp.example.com' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Edit', input: { new_string: 'hong@corp.example.com' } }] },
      ],
    }),
  );
  assert.deepEqual(p.sent[1].body.messages[1].content[0].input, { new_string: '⟦EMAIL_1⟧' });
});

test('end to end: thinking blocks pass both ways unchanged and go back byte-identical (signatures)', async () => {
  // Built at run time: a label-shaped literal here would trip label-guard in proxied sessions.
  const labelRe = new RegExp(`${String.fromCodePoint(0x27e6)}EMAIL_\\d+${String.fromCodePoint(0x27e7)}`);
  const email = ['dev', 'corp.example.com'].join('@');
  let label = '';
  const p = makeProxy((body) => {
    label = JSON.stringify(body).match(labelRe)![0];
    return sseResponse([
      { type: 'message_start', message: { id: 'm', role: 'assistant', content: [] } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: `mail is ${label}` } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG+a/1==' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'redacted_thinking', data: `ENC${label}` } },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: `yours: ${label}` } },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_stop' },
    ]);
  });
  const thinking = { type: 'enabled', budget_tokens: 4096 };
  const first = { role: 'user', content: `my mail ${email}` };
  const res = await p.handle(post('/v1/messages', { stream: true, thinking, messages: [first] }));
  const events = (await res.text()).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  assert.deepEqual(p.sent[0].body.thinking, thinking);
  assert.ok(!events.some((e) => e.type === 'error'));
  const deltas = (type: string, key: string) => events.filter((e) => e.delta?.type === type).map((e) => e.delta[key]).join('');
  // Signed Anthropic output: restoring a label inside would break the signature on the next turn.
  assert.equal(deltas('thinking_delta', 'thinking'), `mail is ${label}`);
  assert.equal(deltas('signature_delta', 'signature'), 'SIG+a/1==');
  const redacted = events.find((e) => e.content_block?.type === 'redacted_thinking').content_block;
  assert.equal(redacted.data, `ENC${label}`);
  assert.equal(deltas('text_delta', 'text'), `yours: ${email}`);

  // Next turn: the history goes back with both blocks exactly as received.
  const blocks = [{ type: 'thinking', thinking: `mail is ${label}`, signature: 'SIG+a/1==' }, redacted];
  await p.handle(post('/v1/messages', { thinking, messages: [first, { role: 'assistant', content: [...blocks, { type: 'text', text: `yours: ${email}` }] }, { role: 'user', content: 'ok' }] }));
  const sent = p.sent[1].body.messages[1].content;
  assert.deepEqual(sent.slice(0, 2), blocks);
  assert.equal(sent[2].text, `yours: ${label}`);
  assert.ok(!JSON.stringify(p.sent[1].body).includes(email));
});

test('count_tokens is masked; unknown endpoints and bad JSON are blocked', async () => {
  const p = makeProxy(() => Response.json({ input_tokens: 3 }));
  const ok = await p.handle(post('/v1/messages/count_tokens', { messages: [{ role: 'user', content: '010-1234-5678' }] }));
  assert.equal(ok.status, 200);
  assert.equal(p.sent[0].body.messages[0].content, '⟦PHONE_1⟧');

  const unknown = await p.handle(post('/v1/files', {}));
  assert.equal(unknown.status, 404);
  const bad = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: '{nope' }));
  assert.equal(bad.status, 400);
  assert.equal(p.sent.length, 1, 'nothing else reached upstream');
});

/** The proxy's error body: Anthropic's error shape with the message. */
const errorMessage = async (res: Response) => (await res.json()).error.message as string;

test('an unexpected error while masking blocks the request (400) and the proxy keeps working', async () => {
  // Nesting deep enough to overflow the stack in walk: JSON.parse takes it, masking does not.
  const p = makeProxy(() => Response.json({ type: 'message', content: [] }));
  const depth = 200_000;
  const deep = `{"messages":[{"role":"user","content":[{"type":"text","text":"x","z":${'['.repeat(depth)}${']'.repeat(depth)}}]}]}`;
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: deep }));
  assert.equal(res.status, 400);
  assert.match(await errorMessage(res), /마스킹하는 중 내부 오류가 나서 요청을 차단했습니다\(RangeError\)\./);
  assert.equal(p.sent.length, 0, 'nothing reached upstream');
  const next = await p.handle(post('/v1/messages', { messages: [{ role: 'user', content: 'hi' }] }));
  assert.equal(next.status, 200);
  assert.equal(p.sent.length, 1);
  // With images/PDFs inspected (the server's default), the file scan before masking meets it first.
  const sent: unknown[] = [];
  const inspecting = createProxy({
    upstream: 'https://api.example.test',
    fetch: (async () => (sent.push(1), Response.json({}))) as typeof fetch,
    log: () => {},
    inspectBinary: 'strip',
    inspector: { inspect: async () => ({ error: 'unavailable' as const }) },
  });
  const blocked = await inspecting.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: deep }));
  assert.equal(blocked.status, 400);
  assert.match(await errorMessage(blocked), /마스킹하는 중 내부 오류가 나서 요청을 차단했습니다/);
  assert.equal(sent.length, 0);
});

test('a string with more separate escapes than can be inspected blocks the whole request (400)', async () => {
  // Alternating, so the escapes do not merge into one record (decode.ts step): one past MAX_CHANGES.
  const { MAX_CHANGES } = await import('../src/decode.ts');
  const p = makeProxy(() => Response.json({ type: 'message', content: [] }));
  // No time limit: on a slow machine detection runs out of time first, and blocks for that reason instead.
  const was = setTiming(null);
  let res: Response;
  try {
    res = await p.handle(post('/v1/messages', { messages: [{ role: 'user', content: 'a&amp;'.repeat(MAX_CHANGES + 1) }] }));
  } finally {
    setTiming(was);
  }
  assert.equal(res.status, 400);
  assert.match(await errorMessage(res), /너무 많습니다\. 다 검사할 수 없어 요청을 차단했습니다/);
  assert.equal(p.sent.length, 0, 'nothing reached upstream');
});

test('a reply the proxy cannot restore is not passed on: other content types and broken JSON are 502', async () => {
  for (const [reply, want] of [
    [() => new Response('<html>gateway</html>', { headers: { 'content-type': 'text/html' } }), /API 응답 형식이 예상과 다릅니다\(content-type: text\/html\)/],
    [() => new Response(new TextEncoder().encode('plain')), /API 응답 형식이 예상과 다릅니다\(content-type: \)/],
    [() => new Response('{"type":"message","content":[', { headers: { 'content-type': 'application/json' } }), /응답의 자리표시자를 원래 값으로 되돌리지 못했습니다/],
  ] as const) {
    const p = makeProxy(reply);
    const res = await p.handle(post('/v1/messages', { messages: [{ role: 'user', content: 'hi' }] }));
    assert.equal(res.status, 502);
    assert.match(await errorMessage(res), want);
    assert.equal(p.sent.length, 1);
  }
});

test('a string sent unmasked that holds a value learned later is counted once in the diagnostics (late)', async () => {
  const token = 'l'.repeat(40);
  const fakeFetch = (async () => Response.json({ type: 'message', content: [] })) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: token });
  const pw = ['Zq8vR2', 'mX9kLp', '4Tw7Ns'].join('');
  const first = { role: 'user', content: `note ${pw}` }; // alone, not detected: goes out as it is
  const reply = { role: 'assistant', content: 'ok' };
  const learn = { role: 'user', content: `password: ${pw}` }; // now known
  const send = (messages: object[]) => p.handle(post('/v1/messages', { messages }));
  const late = () => p.activity.totals.late;
  await send([first]);
  assert.equal(late(), 0, 'nothing known yet');
  await send([first, reply, learn]);
  assert.equal(late(), 1, 'the first message, resent as it was, holds the value learned now');
  await send([first, reply, learn, reply, { role: 'user', content: 'go on' }]);
  assert.equal(late(), 1, 'resent again: already counted');
  const diag = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/diagnostics', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }))).text();
  assert.match(diag, /앞서 마스킹되지 않은 채 나간 글\(나중에 알게 된 값이 든 것, 기록 합계\): 1/);
  assert.ok(!diag.includes(pw));
  // count_tokens shares the send record but does not take the count from the message row.
  const tokens = await p.handle(post('/v1/messages/count_tokens', { messages: [first, reply, learn] }));
  assert.equal(tokens.status, 200);
  assert.equal(late(), 1);
  // Forgotten, the value goes out unmasked again with a new send record: a new first time.
  const forget = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/forget', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'SECRET' }) }));
  assert.equal(forget.status, 200);
  await send([first]);
  await send([first, reply, learn]);
  assert.equal(late(), 2);
});

test('upstream errors pass through untouched', async () => {
  const p = makeProxy(() => Response.json({ type: 'error', error: { type: 'overloaded_error' } }, { status: 529 }));
  const res = await p.handle(post('/v1/messages', { messages: [] }));
  assert.equal(res.status, 529);
});

test('label guard hook blocks leftover labels', () => {
  const hook = fileURLToPath(new URL('../hooks/label-guard.mjs', import.meta.url));
  const run = (input: object) => spawnSync(process.execPath, [hook], { input: JSON.stringify(input), encoding: 'utf8' });
  const blocked = run({ tool_name: 'Bash', tool_input: { command: 'curl -d ⟦SECRET_1⟧ x' } });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /placeholder SECRET_1 /);
  assert.doesNotMatch(blocked.stderr, /⟦/);
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 0);
});

test('browser requests are refused before anything is learned or forwarded', async () => {
  const p = makeProxy(() => Response.json({ input_tokens: 1 }));
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'token=claude-opus-5-5' }] });
  const browsers: Record<string, string>[] = [{ origin: 'https://evil.example', 'content-type': 'text/plain' }, { 'sec-fetch-site': 'cross-site' }];
  for (const headers of browsers) {
    const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers, body }));
    assert.equal(res.status, 403);
  }
  const get = await p.handle(new Request('http://127.0.0.1:8787/v1/models', { headers: { 'sec-fetch-site': 'cross-site' } }));
  assert.equal(get.status, 403);
  assert.equal(p.sent.length, 0);
  assert.equal(p.vault.size, 0, 'vault not poisoned');
});

test('refusals anyone can cause: the path is cut short and the log lines are capped by the minute', async (t) => {
  // A web page can send these as fast as it likes, each with 16KB of path, and nothing rotates the service log.
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const logs: string[] = [];
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => Response.json({})) as typeof fetch, log: (m: string) => logs.push(m) });
  const long = `/v1/${'a'.repeat(9000)}`;
  const browser = () => p.handle(new Request(`http://127.0.0.1:8787${long}`, { headers: { origin: `https://${'b'.repeat(9000)}.example` } }));
  const local = () => p.handle(new Request(`http://127.0.0.1:8787${long}`, { method: 'POST', body: '{}' }));
  for (let i = 0; i < 50; i++) assert.equal((await browser()).status, 403);
  assert.equal(logs.length, 20, 'twenty lines in the minute');
  assert.ok(logs.every((l) => l.length < 500 && l.includes('…')), 'neither the path nor the origin whole');
  // Another kind of refusal has its own count: a page's flood does not hide a local client's line.
  const res = await local();
  assert.equal(res.status, 404);
  assert.ok((await res.text()).length < 500, 'the answer has the path cut short too');
  assert.equal(logs.length, 21);
  assert.ok(logs[20].includes('받지 않는 요청') && logs[20].length < 500);
  assert.ok(p.activity.failures.every((f) => f.path.length < 200), 'the activity list has no whole path either');
  // The next minute: the number left out, then lines again.
  t.mock.timers.tick(60_000);
  await browser();
  assert.equal(logs.length, 23);
  assert.match(logs[21], /거부한 요청 30건은 적지 않았습니다/);
  assert.ok(logs[22].includes('브라우저에서 온 요청'));
});

test('expect is never forwarded; cookies are not for a request a browser made, and stay for a client that sets one', async () => {
  // fetch refuses to send expect (curl adds it to a body over 1KB): the request got 502.
  const p = makeProxy(() => new Response('{}', { headers: { 'content-type': 'application/json', 'set-cookie': 'lb=1; Path=/', 'request-id': 'req_1' } }));
  const req = post('/v1/messages/count_tokens', { messages: [{ role: 'user', content: 'hello' }] });
  req.headers.set('expect', '100-continue');
  req.headers.set('cookie', 'gateway=1');
  const res = await p.handle(req);
  assert.equal(res.status, 200);
  assert.equal(p.sent[0].headers.get('expect'), null);
  assert.equal(p.sent[0].headers.get('authorization'), 'Bearer sk-ant-oat-fake', 'the rest goes on');
  // A client's own Cookie header (a gateway that wants one) and the cookie it is answered with go through.
  assert.equal(p.sent[0].headers.get('cookie'), 'gateway=1');
  assert.equal(res.headers.get('set-cookie'), 'lb=1; Path=/');
  assert.equal(res.headers.get('request-id'), 'req_1');
  const plain = await p.handle(new Request('http://127.0.0.1:8787/v1/models', { headers: { cookie: 'gateway=1' } }));
  assert.equal(p.sent[1].headers.get('cookie'), 'gateway=1');
  assert.equal(plain.headers.get('set-cookie'), 'lb=1; Path=/');
  // An address typed into a browser: its cookies for 127.0.0.1 are every local server's, and a cookie
  // set in answer would be sent to all of them.
  const typed = await p.handle(new Request('http://127.0.0.1:8787/v1/models', { headers: { cookie: 'session=local-dev', 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' } }));
  assert.equal(typed.status, 200);
  assert.equal(p.sent[2].headers.get('cookie'), null);
  assert.equal(typed.headers.get('set-cookie'), null);
  assert.equal(typed.headers.get('request-id'), 'req_1');
});

test('refusals that do not depend on the body are answered without reading it; the rest are left to handle', async () => {
  // server.ts asks answerUnread before reading the body: a page posting 64MB bodies was held in memory to be told 403.
  const p = makeProxy(() => Response.json({ input_tokens: 1 }));
  let pulled = 0;
  const unread = (path: string, headers: Record<string, string> = {}, method = 'POST') =>
    new Request(`http://127.0.0.1:8787${path}`, {
      method,
      headers,
      body: new ReadableStream({ pull: () => void pulled++ }, { highWaterMark: 0 }), // pulled only when read
      duplex: 'half',
    } as RequestInit);
  const status = async (r: Response | Promise<Response> | undefined) => (r === undefined ? undefined : (await r).status);
  const site = { 'sec-fetch-site': 'same-origin' };
  for (const [req, want] of [
    [unread('/v1/messages', { origin: 'https://evil.example' }), 403],
    [unread('/v1/messages', { 'sec-fetch-site': 'cross-site' }), 403],
    [unread('/v1/complete'), 404],
    [unread('/v1/messages', {}, 'PUT'), 404],
    [unread('/_trustbutmask/health'), 405],
    [unread('/favicon.ico'), 404],
    [unread('/_trustbutmask/api/config', { ...site, origin: 'https://evil.example' }), 403],
    [unread('/_trustbutmask'), 308],
    // The body is needed: an inspected path, a dashboard request from its own page.
    [unread('/v1/messages'), undefined],
    [unread('/v1/messages/count_tokens'), undefined],
    [unread('/_trustbutmask/api/config', { ...site, origin: 'http://127.0.0.1:8787' }), undefined],
    [unread('/_trustbutmask/api/forget', site), undefined],
  ] as const) {
    assert.equal(await status(p.answerUnread(req)), want, `${req.method} ${req.url}`);
  }
  assert.equal(pulled, 0, 'no body read');
  // GET and HEAD are forwarded by handle, not answered here.
  assert.equal(p.answerUnread(new Request('http://127.0.0.1:8787/v1/models')), undefined);
  assert.equal(p.sent.length, 0);
});

test('a blocked image request tells the user and the log in Korean, and records the English reason the dashboard maps', async () => {
  const logs: string[] = [];
  const fakeFetch = (async () => new Response('{}')) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: (m: string) => logs.push(m) });
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBOR' } };
  const res = await p.handle(post('/v1/messages', { model: 'm', messages: [{ role: 'user', content: [image] }] }));
  assert.equal(res.status, 400);
  const msg = (await res.json()).error.message;
  assert.match(msg, /^\[TrustButMask\] 이미지·PDF/);
  assert.match(msg, /npm run dashboard/);
  assert.match(p.activity.failures[0].reason ?? '', /^request contains a base64 image\/PDF/, 'the listed failure keeps the English reason the dashboard maps');
  assert.ok(logs.some((l) => l.includes('[block] /v1/messages: 이미지·PDF')), 'the log has the Korean message');
});

test('an egress block logs where and what kind, with no value, and sends none of it back', async (t) => {
  const logs: string[] = [];
  const sent: unknown[] = [];
  const fakeFetch = (async (_u: string, init: RequestInit) => (sent.push(init.body), new Response('{}'))) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: (m: string) => logs.push(m), dictionary: ['Zentrox'] });
  t.mock.method(Vault.prototype, 'mask', (s: string) => s); // the masking bug
  const res = await p.handle(post('/v1/messages', { model: 'm', messages: [{ role: 'user', content: 'plan for Zentrox' }] }));
  assert.equal(res.status, 400);
  assert.equal(sent.length, 0);
  const msg = (await res.json()).error.message;
  assert.ok(!msg.includes('strings=') && !msg.includes('kinds='), 'the diagnosis stays in the log');
  const line = logs.find((l) => l.startsWith('[block] /v1/messages:'))!;
  assert.match(line, /\[diag: strings=1; messages\[\]\.content kinds=DICT len=16-63 at=56% before=other after=edge\]$/);
  assert.ok(!line.includes('Zentrox'));
  assert.match(p.activity.failures[0].reason ?? '', /^egress check found an unmasked known value/);
  assert.ok(p.activity.failures[0].diag && line.endsWith(` [diag: ${p.activity.failures[0].diag}]`), 'the listed failure keeps the same diagnosis, for the summary');
});

test('a system field of the wrong shape is a 400 with a Korean message and the reason the dashboard maps', async () => {
  const logs: string[] = [];
  const fakeFetch = (async () => new Response('{}')) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: (m: string) => logs.push(m) });
  const res = await p.handle(post('/v1/messages', { model: 'm', system: { text: 'x' }, messages: [{ role: 'user', content: 'hi' }] }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error.message, /^\[TrustButMask\] 요청의 system/);
  assert.equal(p.activity.failures[0].reason, 'request system field is neither a string nor an array.');
  const app = fs.readFileSync(fileURLToPath(new URL('../src/dashboard/app.js', import.meta.url)), 'utf8');
  assert.ok(app.includes("['request system field is neither'"), 'dashboard REASONS has the prefix');
  assert.ok(logs.some((l) => l.includes('요청의 system이')));
});

test('the client hanging up aborts the upstream fetch and is recorded as cancelled, not an API error', async () => {
  let seen: AbortSignal | undefined;
  const fakeFetch = ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      seen = init.signal ?? undefined;
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {} });
  const hangUp = new AbortController();
  const req = new Request('http://127.0.0.1:8787/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }),
    signal: hangUp.signal,
  });
  const pending = p.handle(req);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(seen, 'the fetch got a signal');
  hangUp.abort();
  const res = await pending;
  assert.equal(res.status, 499);
  // Counted, not listed: Esc is the user's own doing.
  assert.deepEqual([p.activity.requests, p.activity.upstreamErrors, p.activity.failures.length], [1, 0, 0]);
});

test('an API error is logged with its status and error type, never its message; the client still gets the body', async () => {
  const logs: string[] = [];
  const body = JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'mail alice@' + 'mail.example.org' } });
  const replies = [new Response(body, { status: 529, headers: { 'content-type': 'application/json' } }), new Response('<html>bad gateway</html>', { status: 502 })];
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => replies.shift()!) as unknown as typeof fetch, log: (l) => logs.push(l) });
  const send = () => p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) }));
  const res = await send();
  assert.equal(res.status, 529);
  assert.equal(await res.text(), body);
  assert.equal((await send()).status, 502);
  await new Promise((r) => setTimeout(r, 0));
  const lines = logs.filter((l) => l.includes('API 오류'));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\[\d+\] API 오류: HTTP 529 \(overloaded_error\)$/);
  assert.match(lines[1], /^\[\d+\] API 오류: HTTP 502$/);
  assert.ok(!logs.some((l) => l.includes('alice')));
  assert.equal(p.activity.upstreamErrors, 2);
  // an enum only: a message-like or odd type is left out
  assert.equal(apiErrorType(JSON.stringify({ error: { type: 'Rate limited for alice' } })), undefined);
  assert.equal(apiErrorType('not json'), undefined);
});

test('GET passthrough: an unreachable upstream is a 502, not a thrown error', async () => {
  const logs: string[] = [];
  const cause = Object.assign(new Error('getaddrinfo ENOTFOUND api.example.test'), { code: 'ENOTFOUND' });
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => { throw new TypeError('fetch failed', { cause }); }) as typeof fetch, log: (l) => logs.push(l) });
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/models?secret=1'));
  assert.equal(res.status, 502);
  assert.match((await res.json()).error.message, /\(ENOTFOUND\)/);
  assert.deepEqual(logs, ['[warn] GET 전달: API 서버에 연결하지 못했습니다(ENOTFOUND)'], 'the code, not the host or the path');
});

test('GET passthrough: Claude Code hanging up is a 499 and not logged as an unreachable upstream', async () => {
  const logs: string[] = [];
  const hangUp = new AbortController();
  const fakeFetch = (async () => { hangUp.abort(); throw new DOMException('aborted', 'AbortError'); }) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: (l) => logs.push(l) });
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/models', { signal: hangUp.signal }));
  assert.equal(res.status, 499);
  assert.deepEqual(logs, []);
});

test('connectCode: the system error code from the cause chain, never a message', () => {
  const dns = Object.assign(new Error('getaddrinfo ENOTFOUND api.example.test'), { code: 'ENOTFOUND', hostname: 'api.example.test' });
  assert.equal(connectCode(new TypeError('fetch failed', { cause: dns })), 'ENOTFOUND');
  const both = new AggregateError([Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })], 'x');
  assert.equal(connectCode(new TypeError('fetch failed', { cause: both })), 'ECONNREFUSED', 'the first of an AggregateError');
  assert.equal(connectCode(new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })), 'UND_ERR_CONNECT_TIMEOUT');
  assert.equal(connectCode(new TypeError('fetch failed')), undefined);
  assert.equal(connectCode(new TypeError('fetch failed', { cause: { code: 'host api.example.test' } })), undefined, 'not a code name: left out');
  assert.equal(connectCode('fetch failed'), undefined);
});

test('an unreachable upstream on POST records the error code, not the host, and says a single one retries', async () => {
  const logs: string[] = [];
  const cause = Object.assign(new Error('getaddrinfo ENOTFOUND api.example.test'), { code: 'ENOTFOUND' });
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => { throw new TypeError('fetch failed', { cause }); }) as typeof fetch, log: (l) => logs.push(l) });
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }),
  }));
  assert.equal(res.status, 502);
  const message = (await res.json()).error.message as string;
  assert.match(message, /fetch failed \(ENOTFOUND\)/);
  assert.match(message, /Claude Code가 다시 보냅니다/);
  assert.match(message, /관리 탭의 API 주소/);
  assert.equal(p.activity.failures[0].reason, 'upstream unreachable (ENOTFOUND)');
  assert.ok(logs.some((l) => l.includes('API 서버에 연결하지 못했습니다(ENOTFOUND)')), 'the log keeps the cause');
  assert.ok(!logs.some((l) => l.includes('api.example.test')) && !p.activity.failures[0].reason?.includes('api.example.test'));
});

test('tool names holding a dictionary term go out in the API name charset and come back', async () => {
  const NAME = /^[a-zA-Z0-9_-]{1,128}$/;
  const tool = 'mcp__claude_ai_Acmecorp__find_user';
  let sentName = '';
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    sentName = body.tools[0].name;
    assert.match(sentName, NAME);
    assert.ok(!sentName.includes('Acmecorp'));
    assert.match(body.tool_choice.name, NAME);
    assert.match(body.messages[1].content[0].name, NAME);
    assert.equal(body.tools[1].name, 'Read');
    return Response.json({ content: [{ type: 'tool_use', id: 't2', name: sentName, input: {} }, { type: 'text', text: 'ok' }] });
  }) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dictionary: ['Acmecorp'] });
  const res = await p.handle(
    post('/v1/messages', {
      tools: [{ name: tool, input_schema: { type: 'object' } }, { name: 'Read', input_schema: { type: 'object' } }],
      tool_choice: { type: 'tool', name: tool },
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: tool, input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'none' }] },
      ],
    }),
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).content[0].name, tool);
});

test('log lines start with the local time as Y-m-d H:i:s', () => {
  assert.equal(stamp(new Date(2026, 0, 5, 3, 4, 9)), '2026-01-05 03:04:09');
});

test('a log entry: the time on its first line, the lines after it indented under the text', () => {
  const d = new Date(2026, 0, 5, 3, 4, 9);
  assert.equal(logEntry('[warn] one line', d), '2026-01-05 03:04:09 [warn] one line');
  assert.equal(logEntry('[warn] first\nstep: npm run x', d), `2026-01-05 03:04:09 [warn] first\n${' '.repeat(22)}step: npm run x`);
});

test('the request line joins the new kinds without spaces, and the response carries its number', async () => {
  const logs: string[] = [];
  const p = createProxy({ upstream: 'https://api.example.test', dictionary: ['Bluefinch'], domains: ['corp.example'], fetch: (async () => Response.json({ content: [] })) as typeof fetch, log: (l) => logs.push(l) });
  const res = await p.handle(post('/v1/messages', { messages: [{ role: 'user', content: 'Bluefinch runs on build.corp.example' }] }));
  assert.equal(res.status, 200);
  assert.match(logs[0], /^\[1\] \/v1\/messages new=(DICT\+1,DOMAIN\+1|DOMAIN\+1,DICT\+1) leaves=/);
  // server.ts names the request by this number on its own lines about it (a stream cut off).
  assert.equal(p.requestId(res), 1);
  // Not forwarded through the masking path: no number.
  assert.equal(p.requestId(await p.handle(new Request('http://127.0.0.1:8787/v1/models'))), undefined);
});

test('errorText: an unexpected error shows its name only, a system error its message', async () => {
  const { errorText } = await import('../src/error-text.ts');
  // V8 quotes a regex it cannot run in full: a pattern built from remembered values.
  const secret = 'Zx' + '9'.repeat(40_000);
  let thrown: unknown;
  try {
    new RegExp(`${secret}|abc`, 'g').exec(`a ${secret}`); // an alternation, as the vault builds
  } catch (e) {
    thrown = e;
  }
  assert.ok(String((thrown as Error).message).includes(secret.slice(0, 50)), 'the message holds the pattern');
  assert.equal(errorText(thrown), 'SyntaxError');
  assert.equal(errorText(new Error('token sk-ant-fake leaked')), 'Error');
  const sys = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
  assert.equal(errorText(sys), sys.message);
  assert.equal(errorText('boom'), 'string');
});

test('at start, numbers of zeros only (an old rule gap) are forgotten one by one, numbers kept', async () => {
  const z = (n: number) => '0'.repeat(n);
  const brn = ['1', z(8), '9'].join(''); // fake, its check digit valid
  const acct = '1' + z(11);
  const bank = `${z(3)}-${z(3)}-${z(5)}2`;
  const slots = [
    { value: `${z(3)}-${z(2)}-${z(5)}`, kind: 'BRN' as const },
    { value: brn, kind: 'BRN' as const },
    { value: z(13), kind: 'BRN' as const },
    { value: `${z(8)}-${z(4)}`, kind: 'BRN' as const },
    { value: `${z(3)}.${z(2)} ${z(5)}`, kind: 'BRN' as const },
    { value: 'Bluefinch', kind: 'DICT' as const },
    // Written forms learned from a decoded view (mask.ts learnWrittenForms): URL-encoded, full-width.
    { value: `${z(3)}%2D${z(2)}%2D${z(5)}`, kind: 'BRN' as const },
    { value: '\uff10'.repeat(10), kind: 'BRN' as const },
    { value: `${z(3)}\u2013${z(2)}\u2013${z(5)}`, kind: 'BRN' as const },
    // 12 zeros in an ARN (LocalStack), and a form spread from it; a real account stays.
    { value: z(12), kind: 'AWS_ACCOUNT' as const },
    { value: `${z(4)}-${z(4)}-${z(4)}`, kind: 'AWS_ACCOUNT' as const },
    { value: acct, kind: 'AWS_ACCOUNT' as const },
    // Zeros by 계좌 or bank_account, and the whole zero UUID joined from its forms (vault.ts learnRuns).
    { value: z(14), kind: 'BANK_ACCOUNT' as const },
    { value: bank, kind: 'BANK_ACCOUNT' as const },
    { value: [z(8), z(4), z(4), z(4), z(12)].join('-'), kind: 'BANK_ACCOUNT' as const },
    // Zeros by 건강보험, and a form spread from them.
    { value: z(11), kind: 'HEALTH_INS' as const },
    { value: `${z(3)}-${z(4)}-${z(4)}`, kind: 'HEALTH_INS' as const },
  ];
  const saved: unknown[][] = [];
  const logs: string[] = [];
  const sent: string[] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    store: { load: () => slots, save: (s) => void saved.push(s) },
    fetch: (async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).messages[0].content);
      return Response.json({ content: [] });
    }) as typeof fetch,
    log: (l) => logs.push(l),
  });
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0], [
    { kind: 'BRN', gone: true },
    slots[1],
    { kind: 'BRN', gone: true },
    { kind: 'BRN', gone: true },
    { kind: 'BRN', gone: true },
    slots[5],
    { kind: 'BRN', gone: true },
    { kind: 'BRN', gone: true },
    { kind: 'BRN', gone: true },
    { kind: 'AWS_ACCOUNT', gone: true },
    { kind: 'AWS_ACCOUNT', gone: true },
    slots[11],
    { kind: 'BANK_ACCOUNT', gone: true },
    slots[13],
    { kind: 'BANK_ACCOUNT', gone: true },
    { kind: 'HEALTH_INS', gone: true },
    { kind: 'HEALTH_INS', gone: true },
  ]);
  assert.ok(logs.some((l) => l.includes('[forget] 0만 있는 번호: 값 13개')), logs.join('\n'));
  // A UUID's zero run goes as is; the number kept its label.
  const uuid = [z(8), z(4), z(4), z(4), z(12)].join('-');
  await p.handle(post('/v1/messages', { messages: [{ role: 'user', content: `id ${uuid} biz ${brn} Bluefinch ${acct} 계좌 ${bank}` }] }));
  const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;
  assert.equal(sent[0], `id ${uuid} biz ${L('BRN', 2)} ${L('DICT', 1)} ${L('AWS_ACCOUNT', 3)} 계좌 ${L('BANK_ACCOUNT', 2)}`);
  // Nothing to forget: zeros of a kind left out of ZERO_KINDS stay (a password may be zeros; a
  // passport's zeros start with a letter and spread no zero run).
  const again: unknown[] = [];
  const kept = [slots[1], slots[11], { value: z(12), kind: 'SECRET' as const }, { value: `M${z(8)}`, kind: 'PASSPORT' as const }];
  createProxy({ upstream: 'https://api.example.test', store: { load: () => kept, save: (s) => void again.push(s) }, log: () => {} });
  assert.equal(again.length, 0);
});
