import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import type { ShadowResult } from '../src/shadow.ts';
import { ShadowWatch, shadowTexts, type ShadowItem } from '../src/shadow-watch.ts';

// Fake names: obviously made up, three or four Hangul syllables.
const NAME1 = '김가짜';
const NAME2 = '남궁가짜';

test('shadowTexts: the strings sent for the first time, with a context from deterministic signals', () => {
  const body = {
    system: [{ type: 'text', text: 'sys text' }],
    messages: [
      { role: 'user', content: 'user string' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'asst text' },
          { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/a.ts' } },
          { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/p/b.json' } },
          { type: 'tool_use', id: 't3', name: 'Read', input: { file_path: '/p/README.md' } },
          { type: 'tool_use', id: 't4', name: 'Bash', input: { command: 'ls' } },
          { type: 'tool_use', id: 't5', name: 'Grep', input: { pattern: 'x' } },
          { type: 'tool_use', id: 't6', name: 'Read', input: { file_path: 'C:\\p.v2\\.env.local' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'code out' },
          { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'data out' }] },
          { type: 'tool_result', tool_use_id: 't3', content: 'doc out' },
          { type: 'tool_result', tool_use_id: 't4', content: 'cmd out' },
          { type: 'tool_result', tool_use_id: 't5', content: 'grep out' },
          { type: 'tool_result', tool_use_id: 't6', content: 'env out' },
          { type: 'tool_result', tool_use_id: 'gone', content: 'orphan out' },
          { type: 'text', text: 'old text' },
        ],
      },
    ],
  };
  const all = new Set(['sys text', 'user string', 'asst text', 'code out', 'data out', 'doc out', 'cmd out', 'grep out', 'env out', 'orphan out', '/p/a.ts', 'ls']);
  assert.deepEqual(shadowTexts(body, all), [
    { text: 'sys text', context: 'prose' },
    { text: 'user string', context: 'prose' },
    { text: 'asst text', context: 'prose' },
    { text: 'code out', context: 'code' },
    { text: 'data out', context: 'data' },
    { text: 'doc out', context: 'doc' },
    { text: 'cmd out', context: 'command' },
    { text: 'grep out', context: 'other' },
    { text: 'env out', context: 'data' },
    { text: 'orphan out', context: 'other' },
  ]);
  // Tool inputs are not read even when new; 'old text' (not in fresh: sent before) was left above.
  assert.deepEqual(shadowTexts(body, new Set(['/p/a.ts', 'ls'])), []);
  assert.deepEqual(shadowTexts(body, new Set()), []);
  assert.deepEqual(shadowTexts(null, all), []);
  assert.deepEqual(shadowTexts({ system: 'sys', messages: 'x' }, new Set(['sys'])), [{ text: 'sys', context: 'prose' }]);
});

/** A model that reports every 3-6 syllable Hangul word, and fails on demand. */
function fakeModel() {
  const seen: string[] = [];
  return {
    seen,
    async names(text: string): Promise<ShadowResult> {
      seen.push(text);
      if (text.includes('!fail')) return { error: 'internal' };
      const names = [];
      for (const m of text.matchAll(/[가-힣]{2,6}/g)) names.push({ s: m.index, e: m.index + m[0].length, score: 0.9 });
      return { names };
    },
  };
}

const items = (...texts: [string, ShadowItem['context']][]) => texts.map(([text, context]) => ({ text, context }));

test('ShadowWatch: 3-4 syllable Hangul names become candidates once, with the sent text around them; allowed ones and other spans do not', async () => {
  const model = fakeModel();
  const w = new ShadowWatch({ model, now: () => 7 });
  w.watch(items([`회의록: ${NAME1} 님과 ${NAME2} 씨, 가나 그리고 가나다라마바`, 'prose'], [`보낸이 ${NAME1}`, 'data'], ['홍보팀의 허락함', 'doc']), (v) => v === '허락함');
  await w.idle();
  assert.deepEqual(
    w.candidates().map((c) => [c.value, c.context]),
    // The model's spans, kept by shape alone: 3-4 syllables (the fake reads every Hangul word).
    // NAME1 seen again in the data string: moved last, its first sighting (prose) kept.
    // 홍보팀의: a particle after three syllables, kept as 홍보팀 (남궁가짜: no particle at its end).
    [['회의록', 'prose'], [NAME2, 'prose'], ['그리고', 'prose'], ['보낸이', 'data'], [NAME1, 'prose'], ['홍보팀', 'doc']],
  );
  const c = w.candidates().find((x) => x.value === NAME1)!;
  assert.deepEqual([c.before, c.after, c.score, c.at], ['회의록: ', ' 님과 남궁가짜 씨, 가나 그리고 가나다라마바', 0.9, 7]);
  assert.equal(w.stats.candidates, 6);
  // NAME1 seen twice (prose and data): counted by context, kept once.
  assert.equal(w.stats.byContext.data, 2);
});

test('ShadowWatch: a string is read once, one with no Hangul run is not read, failures are counted', async () => {
  const model = fakeModel();
  const w = new ShadowWatch({ model });
  w.watch(items([`${NAME1} 왔다`, 'prose'], ['plain ascii only', 'code'], ['가나', 'prose'], ['!fail 가나다', 'prose']));
  w.watch(items([`${NAME1} 왔다`, 'prose']));
  await w.idle();
  assert.deepEqual(model.seen, [`${NAME1} 왔다`, '!fail 가나다']);
  // Left before the queue: only the two with a Hangul run were queued.
  assert.equal(w.stats.queued, 2);
  assert.equal(w.stats.gated, 2);
  assert.equal(w.stats.read, 1);
  assert.deepEqual(w.stats.failed, { internal: 1 });
});

test('ShadowWatch: a full queue drops the oldest strings and counts them; a throwing model or allows loses one string, not the queue', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const model = fakeModel();
  const slow = { async names(t: string) { await gate; return model.names(t); } };
  const w = new ShadowWatch({ model: slow, maxQueued: 30 });
  w.watch(items([`첫째글 ${NAME1}`, 'prose']));
  // The first is being read; these queue up past 30 characters, the oldest dropped.
  w.watch(items([`둘째글 하나둘셋 ${'x'.repeat(10)}`, 'prose'], [`셋째글 하나둘셋 ${'y'.repeat(10)}`, 'prose'], [`넷째글 ${NAME2}`, 'prose']));
  release();
  await w.idle();
  assert.equal(w.stats.dropped, 1);
  assert.ok(w.stats.droppedChars > 0);
  assert.ok(!model.seen.some((t) => t.startsWith('둘째글')));
  // Dropped unread: taken again when it comes again.
  w.watch(items([`둘째글 하나둘셋 ${'x'.repeat(10)}`, 'prose']));
  await w.idle();
  assert.ok(model.seen.some((t) => t.startsWith('둘째글')));
  const thrower = new ShadowWatch({ model: { names: async () => { throw new Error('boom'); } } });
  thrower.watch(items([`${NAME1} 와`, 'prose']));
  await thrower.idle();
  assert.deepEqual(thrower.stats.failed, { internal: 1 });
  const w2 = new ShadowWatch({ model: fakeModel() });
  w2.watch(items([`${NAME1} 와 ${NAME2}`, 'prose']), (v) => { if (v === NAME1) throw new Error('mid-save'); return false; });
  await w2.idle();
  assert.deepEqual(w2.candidates().map((c) => c.value), [NAME2]);
});

const post = (path: string, body: unknown) =>
  new Request(`http://127.0.0.1:8787${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function proxyWith(shadow?: { watch(items: ShadowItem[], allows?: (v: string) => boolean): void }) {
  const sent: string[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] }), { headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { p: createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, allow: [NAME2], ...(shadow && { shadow }) }), sent };
}

test('proxy: with shadow mode the request goes out byte for byte as without; the watcher gets the strings sent for the first time, after', async () => {
  const calls: { items: ShadowItem[]; allows?: (v: string) => boolean }[] = [];
  const shadow = { watch: (items: ShadowItem[], allows?: (v: string) => boolean) => void calls.push({ items, allows }) };
  const a = proxyWith();
  const b = proxyWith(shadow);
  const email = ['kim', 'mail.example.com'].join('@');
  const turn1 = { messages: [{ role: 'user', content: `${NAME1} 님 메일은 ${email} 입니다` }] };
  const turn2 = { messages: [...turn1.messages, { role: 'assistant', content: 'ok' }, { role: 'user', content: `다음은 ${NAME2}` }] };
  for (const body of [turn1, turn2]) {
    await a.p.handle(post('/v1/messages', body));
    await b.p.handle(post('/v1/messages', body));
  }
  await b.p.handle(post('/v1/messages/count_tokens', { messages: [{ role: 'user', content: '세지 않는 글' }] }));
  assert.deepEqual(b.sent.slice(0, 2), a.sent);
  await new Promise((r) => setImmediate(r));
  // Turn 1: the user string (masked as sent). Turn 2: only what was new. count_tokens too.
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].items.map((i) => i.text), ['세지 않는 글']);
  assert.equal(calls[0].items.length, 1);
  assert.ok(calls[0].items[0].text.startsWith(`${NAME1} 님 메일은 `) && !calls[0].items[0].text.includes('mail.example.com'));
  assert.deepEqual(calls[1].items.map((i) => i.text), ['ok', `다음은 ${NAME2}`]);
  // The request's own allows: the allow list in force.
  assert.equal(calls[1].allows?.(NAME2), true);
  assert.equal(calls[1].allows?.(NAME1), false);
});

test('proxy: with a real ShadowWatch whose model never answers, replies come and bodies go out as without shadow mode', async () => {
  const hang = { names: () => new Promise<ShadowResult>(() => {}) };
  const a = proxyWith();
  const b = proxyWith(new ShadowWatch({ model: hang }));
  for (const content of [`${NAME1} 님`, `다음 ${NAME2}`, 'plain']) {
    const body = { messages: [{ role: 'user', content }] };
    const ra = await a.p.handle(post('/v1/messages', body));
    const rb = await b.p.handle(post('/v1/messages', body));
    assert.equal(rb.status, ra.status);
    assert.equal(await rb.text(), await ra.text());
  }
  assert.deepEqual(b.sent, a.sent);
});

test('proxy: a watcher that throws fails no request', async () => {
  const lines: string[] = [];
  const fetch = (async () => new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [] }), { headers: { 'content-type': 'application/json' } })) as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: (l) => lines.push(l), shadow: { watch: () => { throw new Error('a text 김가짜'); } } });
  const res = await p.handle(post('/v1/messages', { messages: [{ role: 'user', content: 'hello there' }] }));
  assert.equal(res.status, 200);
  await new Promise((r) => setImmediate(r));
  assert.ok(lines.some((l) => l.startsWith('[shadow]')));
  assert.ok(lines.every((l) => !l.includes(NAME1)));
});

test('ShadowWatch: ASCII output and strings too long to read take no room in the queue', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const model = fakeModel();
  const w = new ShadowWatch({ model: { async names(t: string) { await gate; return model.names(t); } }, maxQueued: 40 });
  w.watch(items([`첫째글 ${NAME1}`, 'prose']));
  w.watch(items([`둘째글 ${NAME2}`, 'prose'], ['x'.repeat(5000), 'command'], [`가나다 ${'y'.repeat(200_001)}`, 'command']));
  release();
  await w.idle();
  assert.equal(w.stats.dropped, 0);
  assert.equal(w.stats.gated, 1);
  assert.equal(w.stats.tooLong, 1);
  assert.deepEqual(w.candidates().map((c) => c.value).sort(), [NAME1, NAME2, '둘째글', '첫째글'].sort());
});

test('ShadowWatch: a value seen again is the newest, not the one pushed out; a model answering nothing is a failure, not a crash', async () => {
  const w = new ShadowWatch({ model: fakeModel(), maxCandidates: 2 });
  w.watch(items([`${NAME1} 가`, 'prose']));
  await w.idle();
  w.watch(items([`${NAME2} 와`, 'prose']));
  await w.idle();
  w.watch(items([`다시 ${NAME1} 왔다`, 'prose']));
  await w.idle();
  w.watch(items(['새사람 등장', 'prose']));
  await w.idle();
  // NAME1 refreshed by the third string: NAME2 is the oldest and goes.
  assert.deepEqual(w.candidates().map((c) => c.value), [NAME1, '새사람']);
  const odd = new ShadowWatch({ model: { names: async () => undefined as unknown as ShadowResult } });
  odd.watch(items([`${NAME1} 와`, 'prose']));
  await odd.idle();
  assert.deepEqual(odd.stats.failed, { internal: 1 });
});

test('proxy: a send that fails hands its strings over too, so the retry (which resends them as old) does not lose them', async () => {
  const calls: ShadowItem[][] = [];
  let fail = true;
  const fetch = (async () => {
    if (fail) throw new Error('offline');
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [] }), { headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, shadow: { watch: (i) => void calls.push(i) } });
  const body = { messages: [{ role: 'user', content: `${NAME1} 님 안녕하세요` }] };
  assert.equal((await p.handle(post('/v1/messages', body))).status, 502);
  fail = false;
  assert.equal((await p.handle(post('/v1/messages', body))).status, 200);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.map((c) => c.map((i) => i.text)), [[`${NAME1} 님 안녕하세요`]]);
});
