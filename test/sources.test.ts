import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { stringSources } from '../src/sources.ts';
import { HitStats } from '../src/stats.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

// Labels built from escapes: a literal label here would be masked by a proxy this editor's traffic passes.
const L = (kind: string, n: number) => `\u27e6${kind}_${n}\u27e7`;
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';

const body = () => ({
  model: 'claude-x',
  system: [{ type: 'text', text: 'sys text' }],
  tools: [{ name: 'Read', description: 'tool help' }],
  messages: [
    { role: 'user', content: 'typed text' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'answer text' },
        { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', title: 'fetched text' }] },
        { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'read input', deep: [{ x: 'nested input' }] } },
        { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'bash input' } },
        { type: 'tool_use', id: 'g1', name: 'Grep', input: {} },
        { type: 'tool_use', id: 'w1', name: 'WebFetch', input: {} },
        { type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: {} },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'r1', content: 'read result' },
        { type: 'tool_result', tool_use_id: 'b1', content: [{ type: 'text', text: 'bash result' }] },
        { type: 'tool_result', tool_use_id: 'g1', content: 'grep result' },
        { type: 'tool_result', tool_use_id: 'w1', content: 'web result' },
        { type: 'tool_result', tool_use_id: 'q1', content: 'question answer' },
        { type: 'tool_result', tool_use_id: 'gone', content: 'orphan result' },
        { type: 'text', text: 'reminder text' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
      ],
    },
  ],
});

test('sources: each string by where it sits in the request, a tool result by its tool\'s name', () => {
  const s = stringSources(body());
  const of = (t: string) => s.get(t);
  assert.equal(of('sys text'), 'system');
  assert.equal(of('typed text'), 'user');
  assert.equal(of('reminder text'), 'user');
  assert.equal(of('iVBORw0KGgo='), 'user'); // a pasted image: its data
  assert.equal(of('answer text'), 'out');
  assert.equal(of('fetched text'), 'tool'); // a server tool's result, inside the assistant's message
  assert.equal(of('read input'), 'out');
  assert.equal(of('nested input'), 'out');
  assert.equal(of('bash input'), 'out');
  assert.equal(of('read result'), 'Read');
  assert.equal(of('bash result'), 'Bash');
  assert.equal(of('grep result'), 'Grep');
  assert.equal(of('web result'), 'tool');
  assert.equal(of('orphan result'), 'tool'); // its call not in the request
  assert.equal(of('question answer'), 'other'); // the user's own answer, not a tool's output
  assert.equal(of('tool help'), 'other');
  // Not an object: nothing.
  assert.equal(stringSources('text').size, 0);
  assert.equal(stringSources([1]).size, 0);
});

test('sources: a string in two places keeps the first, system before messages', () => {
  const b = { system: 'same', messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'same' }] }] };
  assert.equal(stringSources(b).get('same'), 'system');
});

test('sources: a deep tool input is walked without recursion', () => {
  let deep: unknown = 'bottom';
  for (let i = 0; i < 50_000; i++) deep = [deep];
  const b = { messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Write', input: { a: deep } }] }] };
  assert.equal(stringSources(b).get('bottom'), 'out');
});

test('mask: hits counted by source, numbers in tool inputs as the model\'s own, and every hit has one', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: ['quillmoss', 'tarnvale'] }) };
  ctx.vault.add('4242424242', 'PHONE', { basis: 'shape' });
  const b = {
    model: 'claude-x',
    system: 'about quillmoss',
    messages: [
      { role: 'user', content: 'quillmoss and tarnvale' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { path: 'tarnvale', n: 4242424242 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'tarnvale tarnvale' }] },
    ],
  };
  const { stats } = maskRequest(b, ctx);
  const q = ctx.vault.labelOf('quillmoss')!;
  const t = ctx.vault.labelOf('tarnvale')!;
  const p = ctx.vault.labelOf('4242424242')!;
  assert.deepEqual({ ...stats.hitSources[q] }, { system: 1, user: 1 });
  assert.deepEqual({ ...stats.hitSources[t] }, { user: 1, out: 1, Read: 2 });
  assert.deepEqual({ ...stats.hitSources[p] }, { out: 1 });
  // The same counts as hits, split.
  for (const [l, n] of Object.entries(stats.hits)) assert.equal(Object.values(stats.hitSources[l]).reduce((a, b) => a + b, 0), n, l);
  // Strings sent before are not counted again, by source either.
  const again = maskRequest(b, ctx).stats;
  assert.deepEqual(again.hits, {});
  assert.deepEqual({ ...again.hitSources }, {});
});

test('mask: a file left out has the source of where it was, here the tool result it came in', () => {
  const data = Buffer.from('fake image bytes').toString('base64');
  const ctx = {
    vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: ['quillmoss'] }), allowBinary: true,
    inspect: { mode: 'strip' as const, fail: 'block' as const, results: new Map([[`image/png\u0000${data}`, { text: 'quillmoss' }]]) },
  };
  const b = {
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'shot.png' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }] }] },
    ],
  };
  const { stats } = maskRequest(b, ctx as never);
  assert.equal(stats.binary.length, 1);
  assert.equal(stats.binary[0].inspected?.withheld, true);
  assert.equal(stats.binary[0].src, 'Read');
  // A file that goes out is not kept, so its source is not looked up.
  const sent = maskRequest(b, { ...ctx, ledger: new Ledger(), inspect: undefined } as never).stats;
  assert.equal(sent.binary.length, 1);
  assert.equal(sent.binary[0].inspected, undefined);
  assert.equal(sent.binary[0].src, undefined);
});

test('stats: sources kept by label and by session, read back, and dropped when malformed', () => {
  const path = join(tempDir('tbm-src-'), 'stats.json');
  const a = L('DICT', 1);
  const b = L('DICT', 2);
  const st = new HitStats(path);
  st.add({ [a]: 3 }, [], [], [], S1, { [a]: { user: 2, Read: 1 } });
  st.add({ [a]: 1, [b]: 1 }, [], [], [], S2, { [a]: { Read: 1 }, [b]: { out: 1 } });
  st.add({ [b]: 2 }, [], [], [], undefined, { [b]: { Bash: 2 } });
  assert.deepEqual(JSON.parse(JSON.stringify(st.data.hitSources)), { [a]: { user: 2, Read: 2 }, [b]: { out: 1, Bash: 2 } });
  assert.deepEqual(JSON.parse(JSON.stringify(st.data.sessions![S1].src)), { [a]: { user: 2, Read: 1 } });
  assert.deepEqual(JSON.parse(JSON.stringify(st.data.sessions![S2].src)), { [a]: { Read: 1 }, [b]: { out: 1 } });
  // A restart reads them back.
  assert.deepEqual(JSON.parse(JSON.stringify(new HitStats(path).data)), JSON.parse(JSON.stringify(st.data)));
  // An earlier version's file (no sources) loads with none; a malformed source, count or entry is dropped.
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  raw.hitSources = { [a]: { user: 2, nowhere: 5, Read: -1 }, [b]: 'x', c: { Bash: 1.5 } };
  raw.sessions[S1].src = [];
  writeFileSync(path, JSON.stringify(raw));
  const back = new HitStats(path).data;
  assert.deepEqual(JSON.parse(JSON.stringify(back.hitSources)), { [a]: { user: 2 } });
  assert.equal(back.sessions![S1].src, undefined);
  assert.equal(Object.getPrototypeOf(back.hitSources), null);
  delete raw.hitSources;
  writeFileSync(path, JSON.stringify(raw));
  assert.equal(new HitStats(path).data.hitSources, undefined);
});

test('stats: forgetting keeps only the sources of the labels still counted; a reset drops them', () => {
  const path = join(tempDir('tbm-src-'), 'stats.json');
  const a = L('DICT', 1);
  const b = L('EMAIL', 1);
  const st = new HitStats(path);
  st.add({ [a]: 1, [b]: 1 }, [], [], [], S1, { [a]: { user: 1 }, [b]: { Read: 1 } });
  st.setHits({ [a]: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(st.data.hitSources)), { [a]: { user: 1 } });
  assert.deepEqual(JSON.parse(JSON.stringify(st.data.sessions![S1].src)), { [a]: { user: 1 } });
  st.setHits({});
  assert.equal(st.data.hitSources, undefined);
  st.add({ [a]: 1 }, [], [], [], S1, { [a]: { user: 1 } });
  st.reset();
  assert.equal(st.data.hitSources, undefined);
  assert.equal(st.data.sessions, undefined);
});

test('proxy: a request\'s hits reach the stats file by source, for its session too', async () => {
  const { createProxy } = await import('../src/proxy.ts');
  const path = join(tempDir('tbm-src-'), 'stats.json');
  const stats = new HitStats(path);
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, stats, dictionary: ['quillmoss'] });
  const b = { model: 'claude-x', max_tokens: 1, messages: [{ role: 'user', content: 'quillmoss here' }] };
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-claude-code-session-id': S1 }, body: JSON.stringify(b) }));
  assert.equal(res.status, 200);
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  const l = Object.keys(saved.hits)[0];
  assert.deepEqual(saved.hitSources, { [l]: { user: 1 } });
  assert.deepEqual(saved.sessions[S1].src, { [l]: { user: 1 } });
});

test('sent files: a held file keeps every source it was held from, in the order first seen', async () => {
  const { SentFiles } = await import('../src/sent-files.ts');
  const files = new SentFiles();
  const f = { type: 'image/png', data: Buffer.from('fake').toString('base64'), key: 'k1' };
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [], src: 'Read' });
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [], src: 'user' });
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [], src: 'Read' });
  files.add({ ...f, key: 'k2' }, { outcome: 'unread', found: {}, failed: 'timeout', hits: [] });
  const held = files.held();
  assert.deepEqual(held.map((h) => [h.held.times, h.held.sources]), [[1, undefined], [3, ['Read', 'user']]]);
  assert.ok(!('src' in held[1].held)); // the request's own source goes into the list, not kept apart
});

test('sources by session: added under the session, cut to the sessions kept, and read back for those only', async () => {
  const { withSessionSource, validSessionSources } = await import('../src/sources.ts');
  const { SESSIONS_KEPT, withSession } = await import('../src/stats.ts');
  let sessions = withSession(undefined, S1);
  let map = withSessionSource(undefined, sessions, S1, 'Read');
  sessions = withSession(sessions, S2);
  map = withSessionSource(map, sessions, S2, 'user');
  map = withSessionSource(map, sessions, S1, 'user');
  map = withSessionSource(map, sessions, S1, 'Read');
  assert.deepEqual(map, { [S1]: ['Read', 'user'], [S2]: ['user'] });
  // No source (a request before sources): the map as it was. A session pushed out of the list goes with it.
  assert.deepEqual(withSessionSource(map, sessions, S2, undefined), map);
  const many = Array.from({ length: SESSIONS_KEPT }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);
  let list = sessions;
  for (const id of many) list = withSession(list, id);
  assert.equal(withSessionSource(map, list, many[0], 'Bash')?.[S1], undefined);
  // Loaded: the sessions listed only, unknown sources dropped alone, anything else none.
  assert.deepEqual(validSessionSources({ [S1]: ['Read', 'nowhere'], [S2]: ['nowhere'], other: ['user'] }, [S1, S2]), { [S1]: ['Read'] });
  for (const bad of [null, [], 'x', { [S1]: 'Read' }]) assert.equal(validSessionSources(bad, [S1]), undefined);
});

test('sent files: a held file keeps its sources by session too', async () => {
  const { SentFiles } = await import('../src/sent-files.ts');
  const files = new SentFiles();
  const f = { type: 'image/png', data: Buffer.from('fake').toString('base64'), key: 'k1' };
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [], src: 'Read' }, false, S1);
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [], src: 'user' }, false, S2);
  files.add(f, { outcome: 'shown', found: { EMAIL: 1 }, hits: [], src: 'Bash' }); // no session: the whole list only
  const [h] = files.held();
  assert.deepEqual([h.held.sources, h.held.sessionSources], [['Read', 'user', 'Bash'], { [S1]: ['Read'], [S2]: ['user'] }]);
});
