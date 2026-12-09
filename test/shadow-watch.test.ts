import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import type { ModelSpan, ShadowResult } from '../src/shadow.ts';
import { ShadowWatch, shadowTexts, type ShadowItem } from '../src/shadow-watch.ts';

// Fake names: obviously made up, three or four Hangul syllables.
const NAME1 = '김가짜';
const NAME2 = '남궁가짜';
// Fake addresses: no such places.
const ADDR1 = '가짜시 가짜구 가짜로 12';
const ADDR2 = '없는시 없는로 3';
// A fake organization: no such company.
const ORG1 = '가짜전자공업';

test('shadowTexts: the strings sent for the first time, with a context from deterministic signals and their source', () => {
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
    { text: 'sys text', context: 'prose', src: 'system' },
    { text: 'user string', context: 'prose', src: 'user' },
    { text: 'asst text', context: 'prose', src: 'out' },
    { text: 'code out', context: 'code', src: 'Read' },
    { text: 'data out', context: 'data', src: 'Read' },
    { text: 'doc out', context: 'doc', src: 'Read' },
    { text: 'cmd out', context: 'command', src: 'Bash' },
    { text: 'grep out', context: 'other', src: 'Grep' },
    { text: 'env out', context: 'data', src: 'Read' },
    { text: 'orphan out', context: 'other', src: 'tool' },
  ]);
  // Tool inputs are not read even when new; 'old text' (not in fresh: sent before) was left above.
  assert.deepEqual(shadowTexts(body, new Set(['/p/a.ts', 'ls'])), []);
  assert.deepEqual(shadowTexts(body, new Set()), []);
  assert.deepEqual(shadowTexts(null, all), []);
  assert.deepEqual(shadowTexts({ system: 'sys', messages: 'x' }, new Set(['sys'])), [{ text: 'sys', context: 'prose', src: 'system' }]);
});

/** A model that reports what is in braces as an address, in square brackets as an organization and every other 2-6 syllable Hangul word as a name, and fails on demand. */
function fakeModel() {
  const seen: string[] = [];
  return {
    seen,
    async spans(text: string): Promise<ShadowResult> {
      seen.push(text);
      if (text.includes('!fail')) return { error: 'internal' };
      const spans: ModelSpan[] = [];
      for (const m of text.matchAll(/\{([^}]*)\}/g)) spans.push({ s: m.index + 1, e: m.index + 1 + m[1].length, score: 0.8, kind: 'address' });
      for (const m of text.matchAll(/\[([^\]]*)\]/g)) spans.push({ s: m.index + 1, e: m.index + 1 + m[1].length, score: 0.7, kind: 'org' });
      const bare = text.replace(/\{[^}]*\}|\[[^\]]*\]/g, (x) => ' '.repeat(x.length));
      for (const m of bare.matchAll(/[가-힣]{2,6}/g)) spans.push({ s: m.index, e: m.index + m[0].length, score: 0.9, kind: 'name' });
      return { spans };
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

test('ShadowWatch: a particle or calling ending after a 3-syllable name is cut only in the form that goes with its last syllable', async () => {
  const model = fakeModel();
  const w = new ShadowWatch({ model, now: () => 7 });
  // Fake names. 준·국 have a final consonant, 철 the final ㄹ, 짜·지·비 none.
  const cut = ['김가준아', '박가준은', '정가준과', '송가국을', '김가짜야', '이가짜는', '한가짜와', '강가짜를', '조가짜가', '최가짜이', '오가준이', '윤가짜님', '서가짜의', '임가짜로', '신가철로', '문가준만', '백가짜만', '유가짜나', '홍가짜요', '구가준요'];
  // The other form of each: not cut (a name ending so stays whole).
  const whole = ['남궁가지은', '남궁가지', '남궁지은', '남궁서아', '올리비아', '선우가야는', '박가준는', '박가준를', '박가준가', '박가준야', '박가준로', '박가준와', '김가짜을', '김가짜과', '박가준나'];
  // 남궁가지은·선우가야는: five syllables, not a name candidate at all. 가나야: three syllables, as it is.
  w.watch(items([[...cut, ...whole, '가나야'].join(' '), 'prose']));
  await w.idle();
  assert.deepEqual(
    w.candidates().map((c) => c.value),
    [...cut.map((v) => v.slice(0, 3)), ...whole.filter((v) => v.length === 4), '가나야'],
  );
});

test('ShadowWatch: an address span of one line with Hangul and a space or digit becomes an address candidate; a lone place name, a span over a placeholder or a line break does not', async () => {
  const model = fakeModel();
  const w = new ShadowWatch({ model, now: () => 7 });
  const L = String.fromCodePoint(0x27e6);
  const R = String.fromCodePoint(0x27e7);
  w.watch(items(
    [`배송지 {${ADDR1}} 입니다`, 'prose'],
    ['{가짜로12길} 근처', 'prose'], // a digit, no space: kept
    ['{가짜구} 에서', 'prose'], // a lone place name: not an address candidate
    [`{가짜시 ${L}ADDRESS_1${R}} 로`, 'prose'], // over what the rules masked
    ['{가짜시\n가짜구 1} 줄', 'data'],
    [`{가짜시 ${'가'.repeat(60)}} 김`, 'doc'], // longer than 60
    [`{${ADDR2}}`, 'doc'],
  ), (v) => v === ADDR2);
  await w.idle();
  const got = w.candidates().filter((c) => c.kind === 'address').map((c) => c.value);
  assert.deepEqual(got, [ADDR1, '가짜로12길']);
  const c = w.candidates().find((x) => x.value === ADDR1)!;
  assert.deepEqual([c.kind, c.before, c.after, c.score], ['address', '배송지 {', '} 입니다', 0.8]);
  // Names keep no kind (a person's name when absent, as in files from before addresses).
  assert.ok(w.candidates().filter((x) => x.kind !== 'address').every((x) => !('kind' in x)));
});

test('ShadowWatch: an organization span of one line, 3 to 40 characters with a letter, becomes an organization candidate; two characters, digits alone, a placeholder or a line break do not', async () => {
  const model = fakeModel();
  const w = new ShadowWatch({ model, now: () => 7 });
  const L = String.fromCodePoint(0x27e6);
  const R = String.fromCodePoint(0x27e7);
  w.watch(items(
    [`협력사 [${ORG1}] 와 회의`, 'prose'],
    ['협력사 [Fakeco Ltd] 와 회의', 'doc'], // Latin letters: kept
    ['협력사 [가짜] 와 회의', 'prose'], // two characters: remembered, it would spread
    ['협력사 [1234] 와 회의', 'prose'], // no letter
    [`협력사 [가짜 ${L}DICT_1${R}] 와 회의`, 'prose'], // over what the rules masked
    ['협력사 [가짜\n상사] 와 회의', 'data'],
    [`협력사 [${'가'.repeat(41)}] 와 회의`, 'doc'], // longer than 40
  ));
  await w.idle();
  const got = w.candidates().filter((c) => c.kind === 'org').map((c) => c.value);
  assert.deepEqual(got, [ORG1, 'Fakeco Ltd']);
  const c = w.candidates().find((x) => x.value === ORG1)!;
  assert.deepEqual([c.kind, c.before, c.after, c.score], ['org', '협력사 [', '] 와 회의', 0.7]);
  // Counted apart from names and addresses, and rejected for good as they are.
  assert.ok(w.judge(ORG1, 'not'));
  assert.deepEqual([w.tally('org'), w.tally('name'), w.tally('address')], [{ prose: { not: 1 } }, {}, {}]);
  w.watch(items([`다시 [${ORG1}] 와 회의`, 'prose']));
  await w.idle();
  assert.ok(!w.candidates().some((x) => x.value === ORG1));
});

test('ShadowWatch: judgments of names and of addresses are counted apart', async () => {
  const w = new ShadowWatch({ model: fakeModel() });
  w.watch(items([`${NAME1} 님 {${ADDR1}}`, 'prose']));
  await w.idle();
  assert.ok(w.judge(NAME1, 'name'));
  assert.ok(w.judge(ADDR1, 'not'));
  assert.deepEqual(w.tally('name'), { prose: { name: 1 } });
  assert.deepEqual(w.tally('address'), { prose: { not: 1 } });
  // Rejected for good, as a name would be.
  w.watch(items([`다시 {${ADDR1}} 로`, 'prose']));
  await w.idle();
  assert.ok(!w.candidates().some((c) => c.value === ADDR1));
});

/**
 * A second model as for secrets and internal numbers: the word after "zz " is read as a secret and
 * after "nn " as a number, each short of its last character (the model often reads part of one).
 */
function fakeSecond(problem?: string) {
  const seen: string[] = [];
  return {
    seen,
    setupProblem: problem,
    async spans(text: string): Promise<ShadowResult> {
      seen.push(text);
      const spans: ModelSpan[] = [];
      for (const m of text.matchAll(/\b(zz|nn) (\S+)/g)) {
        const s = m.index + m[1].length + 1;
        spans.push({ s, e: s + m[2].length - 1, score: 0.6, kind: m[1] === 'zz' ? 'secret' : 'id' });
      }
      return { spans };
    },
  };
}

test('ShadowWatch: a second model reads every string, the first only those with a Hangul run; its secrets and numbers are widened to their token and kept by shape', async () => {
  const first = fakeModel();
  const second = fakeSecond();
  const w = new ShadowWatch({ model: first, second });
  // Built here so the file holds no value whole.
  const sec = ['qa', 'Shadow', 'Val', '7q'].join('');
  const num = ['CUST', '000123'].join('-');
  const eight = ['ab', 'cd', 'ef', '12'].join(''); // 8 characters: the shortest secret kept
  const seven = eight.slice(1);
  const five = ['12', '-34'].join(''); // 5 characters, 4 digits: the shortest number kept
  const marks = ['ab', '@cd', '#ef', '12'].join(''); // a URL's marks inside what the model read: kept
  const L = String.fromCodePoint(0x27e6);
  const R = String.fromCodePoint(0x27e7);
  w.watch(items(
    [`url=x zz ${sec}\nnn ${num}`, 'data'], // no Hangul: the second model only
    [`${NAME1} 님 zz ${sec}x9이다`, 'prose'], // both; the secret stops before the Hangul
    [`zz ${eight} nn ${five} zz ${marks}`, 'code'],
    [`zz ${seven} nn 123x nn 42`, 'code'], // 7 characters, fewer than 4 digits: left out
    ['zz ${DB_VALUE_1} zz <your-value-1>', 'code'], // template blanks (and $ { } < > stop the token)
    [`zz ${L}X_1${R}abcdefgh nn 9${L}Y_1${R}1234`, 'code'], // over what the rules masked
    [`password: zz ${L}SECRET_3${R}. card nn ${L}ACCT_1234${R}.`, 'command'], // a placeholder's inside is no value
  ));
  await w.idle();
  assert.deepEqual(first.seen, [`${NAME1} 님 zz ${sec}x9이다`]);
  assert.equal(second.seen.length, 7);
  assert.equal(w.stats.gated, 0);
  assert.deepEqual([w.stats.read, w.stats.readSecond, w.stats.queued], [1, 7, 7]);
  const got = new Set(w.candidates().map((c) => `${c.kind ?? 'name'}:${c.value}`));
  assert.deepEqual(got, new Set([`secret:${sec}`, `id:${num}`, `name:${NAME1}`, `secret:${sec}x9`, `secret:${eight}`, `id:${five}`, `secret:${marks}`]));
  const c = w.candidates().find((x) => x.value === num)!;
  assert.deepEqual([c.kind, c.context, c.before.endsWith('nn '), c.after], ['id', 'data', true, '']);
  // Judged and counted under their own kind.
  assert.ok(w.judge(sec, 'not'));
  assert.deepEqual([w.tally('secret'), w.tally('id'), w.tally('name')], [{ data: { not: 1 } }, {}, {}]);
});

test('ShadowWatch: each model has a queue and a budget of candidates of its own, takes only its own kinds, and a failing second model leaves the first reading', async () => {
  // A burst of ASCII strings fills the second model's queue, not the first's.
  const first = fakeModel();
  const second = fakeSecond();
  const w = new ShadowWatch({ model: first, second, maxQueued: 60 });
  const ascii = Array.from({ length: 5 }, (_, i) => [`zz ${['ascii', 'Value', String(i).repeat(4)].join('')} padding text`, 'code'] as [string, ShadowItem['context']]);
  w.watch(items([`${NAME1} 님이 왔다`, 'prose'], ...ascii));
  await w.idle();
  assert.deepEqual(first.seen, [`${NAME1} 님이 왔다`]);
  assert.ok(w.stats.dropped > 0 && second.seen.length < 6, `dropped ${w.stats.dropped}, read ${second.seen.length}`);
  assert.ok(w.candidates().some((c) => c.value === NAME1));

  // Secrets found in code do not push out a name not yet judged: each model keeps its own newest.
  const capped = new ShadowWatch({ model: fakeModel(), second: fakeSecond(), maxCandidates: 1 });
  capped.watch(items([`${NAME1} 왔다`, 'prose'], [`zz ${['one', 'Secret', 'Value'].join('')} x`, 'code'], [`zz ${['two', 'Secret', 'Value'].join('')} x`, 'code']));
  await capped.idle();
  assert.deepEqual(capped.candidates().map((c) => `${c.kind ?? 'name'}:${c.value}`).sort(), [`name:${NAME1}`, `secret:${['two', 'Secret', 'Value'].join('')}`]);

  // A second model failing leaves the first's reading as it was.
  const broken = new ShadowWatch({ model: fakeModel(), second: { spans: async () => ({ error: 'internal' as const }) } });
  broken.watch(items([`${NAME1} 왔다 zz ${['some', 'Secret', 'Val'].join('')} x`, 'prose']));
  await broken.idle();
  assert.deepEqual([broken.stats.read, broken.stats.readSecond, broken.stats.failed], [1, 0, { internal: 1 }]);
  assert.deepEqual(broken.candidates().map((c) => c.value), [NAME1]);

  // A model's spans of the other model's kinds are not taken; a span of stop marks only (a space)
  // takes nothing, not the token beside it.
  const token = ['beside', 'Token', '42'].join('');
  const odd = { spans: async (text: string) => ({ spans: [{ s: 0, e: 3, score: 0.9, kind: 'name' as const }, { s: text.indexOf(' '), e: text.indexOf(' ') + 1, score: 0.9, kind: 'secret' as const }] }) };
  const mixed = new ShadowWatch({ model: { spans: async () => ({ spans: [] }) }, second: odd });
  mixed.watch(items([`${NAME1} ${token}`, 'prose']));
  await mixed.idle();
  assert.deepEqual(mixed.candidates(), []);
});

test('ShadowWatch: without a second model a string with no Hangul run is left unread; the problem shown is the first model\'s, else the second\'s', async () => {
  assert.equal(new ShadowWatch({ model: fakeModel(), second: fakeSecond('models-missing') }).problem(), 'models-missing');
  assert.equal(new ShadowWatch({ model: { ...fakeModel(), setupProblem: 'unavailable' }, second: fakeSecond('models-missing') }).problem(), 'unavailable');
  const w = new ShadowWatch({ model: fakeModel() });
  w.watch(items(['zz plainAsciiValue9', 'code']));
  await w.idle();
  assert.deepEqual([w.stats.gated, w.stats.queued], [1, 0]);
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
  const slow = { async spans(t: string) { await gate; return model.spans(t); } };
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
  const thrower = new ShadowWatch({ model: { spans: async () => { throw new Error('boom'); } } });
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
  const hang = { spans: () => new Promise<ShadowResult>(() => {}) };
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
  const w = new ShadowWatch({ model: { async spans(t: string) { await gate; return model.spans(t); } }, maxQueued: 40 });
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
  const odd = new ShadowWatch({ model: { spans: async () => undefined as unknown as ShadowResult } });
  odd.watch(items([`${NAME1} 와`, 'prose']));
  await odd.idle();
  assert.deepEqual(odd.stats.failed, { internal: 1 });
});

test('proxy: a send that fails hands its strings over too, so the retry (which resends them as old) does not lose them', async () => {
  const calls: (readonly ShadowItem[])[] = [];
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
