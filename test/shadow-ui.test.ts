import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import type { ModelSpan, ShadowResult } from '../src/shadow.ts';
import { ShadowWatch } from '../src/shadow-watch.ts';
import { join } from 'node:path';
import { HitStats } from '../src/stats.ts';
import { tempDir } from './tmp.ts';

// Fake names: obviously made up.
const NAME1 = '김가짜';
const NAME2 = '남궁가짜';
// A fake address: no such place.
const ADDR1 = '가짜시 가짜구 가짜로 12';
// A fake organization: no such company.
const ORG1 = '가짜전자공업';
const TOKEN = 'd'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };

// What is in braces is read as an address, in square brackets as an organization, every other 3-4 syllable Hangul word as a name.
const model = {
  async spans(text: string): Promise<ShadowResult> {
    const spans: ModelSpan[] = [...text.matchAll(/\{([^}]*)\}/g)].map((m) => ({ s: m.index + 1, e: m.index + 1 + m[1].length, score: 0.8, kind: 'address' as const }));
    for (const m of text.matchAll(/\[([^\]]*)\]/g)) spans.push({ s: m.index + 1, e: m.index + 1 + m[1].length, score: 0.7, kind: 'org' });
    const bare = text.replace(/\{[^}]*\}|\[[^\]]*\]/g, (x) => ' '.repeat(x.length));
    for (const m of bare.matchAll(/[가-힣]{3,4}/g)) spans.push({ s: m.index, e: m.index + m[0].length, score: 0.9, kind: 'name' });
    return { spans };
  },
};

// The second model: what follows "zz " is read as a secret, what follows "nn " as an internal number.
const second = {
  async spans(text: string): Promise<ShadowResult> {
    return { spans: [...text.matchAll(/\b(zz|nn) (\S+)/g)].map((m) => ({ s: m.index + m[1].length + 1, e: m.index + m[0].length, score: 0.6, kind: m[1] === 'zz' ? ('secret' as const) : ('id' as const) })) };
  },
};

async function setup(opts: { allow?: string[]; second?: boolean; stats?: HitStats } = {}) {
  const sent: any[] = [];
  const fetch = (async (_u: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] }), { headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  const shadow = new ShadowWatch({ model, ...(opts.second && { second }) });
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, dashboardToken: TOKEN, shadow, ...(opts.allow && { allow: opts.allow }), ...(opts.stats && { stats: opts.stats }) });
  const post = async (content: string) => {
    await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));
    await new Promise((r) => setImmediate(r));
    await shadow.idle();
  };
  const snapshot = async (values = false) => (await (await p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api${values ? '?values=1' : ''}`, { headers: page }))).json()).shadow;
  const api = (path: string, body: unknown) => p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api/${path}`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { p, sent, shadow, post, snapshot, api };
}

test('dashboard: shadow candidates show by part and length; the value and the text around it only with values shown', async () => {
  const { post, snapshot } = await setup();
  await post(`회의에 ${NAME1} 왔다`);
  const hidden = await snapshot();
  assert.equal(hidden.candidates.length, 2);
  const row = hidden.candidates.find((c: any) => c.length === 3 && c.hint.startsWith('김'));
  assert.ok(row, JSON.stringify(hidden));
  assert.equal(row.value, undefined);
  assert.equal(row.before, undefined);
  assert.ok(!JSON.stringify(hidden).includes(NAME1));
  assert.equal(row.context, 'prose');
  const shown = await snapshot(true);
  const full = shown.candidates.find((c: any) => c.id === row.id);
  assert.deepEqual([full.value, full.before, full.after], [NAME1, '회의에 ', ' 왔다']);
  // Ids say nothing of the value.
  assert.ok(!row.id.includes(NAME1));
});

test('dashboard: judging moves a candidate down and counts by context; "not" drops it for good', async () => {
  const { post, snapshot, api } = await setup();
  await post(`${NAME1} 와 ${NAME2}`);
  const rows = (await snapshot(true)).candidates;
  const id1 = rows.find((c: any) => c.value === NAME1).id;
  const id2 = rows.find((c: any) => c.value === NAME2).id;
  assert.equal((await api('shadow', { id: id1, verdict: 'name' })).status, 200);
  let s = await snapshot(true);
  // Judged ones after the ones not judged yet.
  assert.equal(s.candidates.at(-1).id, id1);
  assert.equal(s.candidates.at(-1).verdict, 'name');
  assert.equal((await api('shadow', { id: id2, verdict: 'not' })).status, 200);
  s = await snapshot(true);
  assert.ok(!s.candidates.some((c: any) => c.id === id2));
  assert.deepEqual(s.tally, { name: { prose: { name: 1, not: 1 } }, address: {}, org: {}, secret: {}, id: {} });
  // A changed mind moves the count.
  await api('shadow', { id: id1, verdict: 'unsure' });
  assert.deepEqual((await snapshot()).tally, { name: { prose: { name: 0, not: 1, unsure: 1 } }, address: {}, org: {}, secret: {}, id: {} });
  await post(`또 ${NAME2}`);
  assert.ok(!(await snapshot(true)).candidates.some((c: any) => c.value === NAME2));
  assert.equal((await api('shadow', { id: 'nope', verdict: 'name' })).status, 404);
  assert.equal((await api('shadow', { id: id1, verdict: 'maybe' })).status, 400);
});

test('dashboard: 마스킹하기 remembers the value as a NAME and masks it at once, the turns already sent included', async () => {
  const { p, post, snapshot, api, sent } = await setup();
  const first = `${NAME1} 님 안녕하세요`;
  await post(first);
  const id = (await snapshot(true)).candidates.find((c: any) => c.value === NAME1).id;
  const res = await api('shadow-mask', { id });
  assert.equal(res.status, 200);
  assert.ok(p.vault.has(NAME1));
  assert.equal(p.vault.entries().find((e) => e.value === NAME1)?.kind, 'NAME');
  assert.ok(!(await snapshot()).candidates.some((c: any) => c.id === id));
  assert.deepEqual((await snapshot()).tally, { name: { prose: { masked: 1 } }, address: {}, org: {}, secret: {}, id: {} });
  // The same first turn resent: masked now (a fresh ledger), not sent as it went before.
  await post(first);
  assert.ok(!JSON.stringify(sent.at(-1)).includes(NAME1));
  assert.equal((await api('shadow-mask', { id })).status, 404);
});

test('dashboard: an address candidate shows its kind and part; 마스킹하기 remembers it as an ADDRESS; its judgments count under addresses', async () => {
  const { p, post, snapshot, api, sent } = await setup();
  const first = `배송지 {${ADDR1}} 확인`;
  await post(first);
  const hidden = (await snapshot()).candidates.find((c: any) => c.kind === 'address');
  assert.ok(hidden, 'listed as an address');
  assert.equal(hidden.value, undefined);
  assert.ok(!JSON.stringify(await snapshot()).includes(ADDR1));
  assert.ok((await snapshot()).candidates.filter((c: any) => c.kind === 'name').length > 0, 'the names beside it: kind name');
  assert.equal((await api('shadow', { id: hidden.id, verdict: 'name' })).status, 200);
  assert.deepEqual((await snapshot()).tally.address, { prose: { name: 1 } });
  assert.equal((await api('shadow-mask', { id: hidden.id })).status, 200);
  assert.equal(p.vault.entries().find((e) => e.value === ADDR1)?.kind, 'ADDRESS');
  assert.deepEqual((await snapshot()).tally.address, { prose: { name: 1, masked: 1 } });
  await post(first);
  assert.ok(!JSON.stringify(sent.at(-1)).includes(ADDR1));
});

test('dashboard: an organization candidate shows its kind and part; 마스킹하기 remembers it as an ORG; its judgments count under organizations', async () => {
  const { p, post, snapshot, api, sent } = await setup();
  const first = `협력사 [${ORG1}] 확인`;
  await post(first);
  const hidden = (await snapshot()).candidates.find((c: any) => c.kind === 'org');
  assert.ok(hidden, 'listed as an organization');
  assert.equal(hidden.value, undefined);
  assert.ok(hidden.hint && hidden.hint !== ORG1, 'a part only');
  assert.ok(!JSON.stringify(await snapshot()).includes(ORG1));
  assert.equal((await api('shadow', { id: hidden.id, verdict: 'name' })).status, 200);
  assert.deepEqual((await snapshot()).tally.org, { prose: { name: 1 } });
  assert.equal((await api('shadow-mask', { id: hidden.id })).status, 200);
  assert.equal(p.vault.entries().find((e) => e.value === ORG1)?.kind, 'ORG');
  assert.deepEqual((await snapshot()).tally, { name: {}, address: {}, org: { prose: { name: 1, masked: 1 } }, secret: {}, id: {} });
  await post(first);
  assert.ok(!JSON.stringify(sent.at(-1)).includes(ORG1));
});

test('dashboard: a value on the allow list never becomes a candidate; shadow mode off answers 409 and shows nothing', async () => {
  const allowed = await setup({ allow: [NAME1] });
  await allowed.post(`${NAME1} 와 ${NAME2}`);
  assert.deepEqual((await allowed.snapshot(true)).candidates.map((c: any) => c.value), [NAME2]);
  const off = createProxy({ upstream: 'https://api.example.test', fetch: (async () => new Response('{}')) as unknown as typeof fetch, log: () => {}, dashboardToken: TOKEN });
  const r = await off.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/shadow', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', verdict: 'name' }) }));
  assert.equal(r.status, 409);
  assert.equal((await (await off.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: page }))).json()).shadow, null);
});

test('dashboard: a string queued before 마스킹하기 does not bring the masked value back as a candidate', async () => {
  let release!: () => void;
  let gate: Promise<void> = Promise.resolve();
  const slow = { async spans(t: string) { await gate; return model.spans(t); } };
  const fetch = (async () => new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [] }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof globalThis.fetch;
  const shadow = new ShadowWatch({ model: slow });
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, dashboardToken: TOKEN, shadow });
  const send = (content: string) => p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));
  await send(`${NAME1} 왔다`);
  await new Promise((r) => setImmediate(r));
  await shadow.idle();
  gate = new Promise<void>((r) => (release = r));
  await send(`다시 ${NAME1} 왔다`);
  await new Promise((r) => setImmediate(r));
  const id = shadow.idOf(NAME1);
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/shadow-mask', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ id }) }));
  assert.equal(res.status, 200);
  release();
  await shadow.idle();
  assert.ok(!shadow.candidates().some((c) => c.value === NAME1));
  assert.deepEqual(shadow.tally('name'), { prose: { masked: 1 } });
});

test('dashboard: 마스킹하기 writes the vault file first and refuses (500) without changing anything when it cannot; a value already remembered is only taken off; no id is 400', async () => {
  const saved: unknown[][] = [];
  let fail = false;
  const store = { load: () => [], save: (slots: unknown[]) => { if (fail) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); saved.push(slots); } };
  const fetch = (async () => new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [] }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof globalThis.fetch;
  const shadow = new ShadowWatch({ model });
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {}, dashboardToken: TOKEN, shadow, store: store as any });
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: `${NAME1} 와 ${NAME2}` }] }) }));
  await new Promise((r) => setImmediate(r));
  await shadow.idle();
  const mask = (body: unknown) => p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/shadow-mask', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  fail = true;
  const before = saved.length;
  assert.equal((await mask({ id: shadow.idOf(NAME1) })).status, 500);
  assert.ok(!p.vault.has(NAME1));
  assert.ok(shadow.candidates().some((c) => c.value === NAME1));
  assert.equal(saved.length, before);
  fail = false;
  assert.equal((await mask({ id: shadow.idOf(NAME1) })).status, 200);
  assert.deepEqual(saved.at(-1)!.at(-1), { value: NAME1, kind: 'NAME', basis: 'candidate' });
  // Already remembered (as another kind): taken off the list, the kind kept.
  p.vault.add(NAME2, 'DICT', { basis: 'shape' });
  assert.equal((await mask({ id: shadow.idOf(NAME2) })).status, 200);
  assert.equal(p.vault.entries().find((e) => e.value === NAME2)?.kind, 'DICT');
  assert.equal((await mask({})).status, 400);
});

test('config: shadowMode takes true or false; the page edits it, and off is left out of the file', async () => {
  const { checkConfig } = await import('../src/config.ts');
  const { mergeSettings, settingsOf, DEFAULT_UPSTREAM } = await import('../src/settings.ts');
  assert.deepEqual(checkConfig({ shadowMode: true }, ''), { shadowMode: true });
  assert.throws(() => checkConfig({ shadowMode: 'on' }, ''), /"shadowMode"/);
  assert.equal(settingsOf({ shadowMode: true }).shadowMode, true);
  assert.equal(settingsOf({}).shadowMode, false);
  const s = { ...settingsOf({}), upstream: DEFAULT_UPSTREAM };
  assert.deepEqual(mergeSettings({ port: 9000 }, { ...s, shadowMode: true }), { port: 9000, shadowMode: true });
  assert.deepEqual(mergeSettings({ port: 9000, shadowMode: true }, s), { port: 9000 });
});

test('diagnostics: shadow mode is counts only, no candidate value', async () => {
  const { post, api, snapshot, p } = await setup();
  await post(`${NAME1} 와 ${NAME2}`);
  const rows = (await snapshot(true)).candidates;
  await api('shadow', { id: rows.find((c: any) => c.value === NAME2).id, verdict: 'not' });
  const text = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/diagnostics', { headers: page }))).text();
  const line = text.split('\n').find((l) => l.startsWith('AI 관찰 모드'));
  assert.ok(line, text);
  assert.match(line!, /받은 글 1 · 읽은 글 1 .* 사람 이름 후보 1\(판정 맞음 0, 아님 1, .* 주소 후보 0\(.* · 조직 이름 후보 0\(판정 맞음 0, 아님 0, 모르겠음 0, 마스킹 0\)/);
  assert.ok(!text.includes(NAME1) && !text.includes(NAME2));
});

test('dashboard: a secret and an internal number from the second model show by part; 마스킹하기 remembers them as a SECRET and an INTERNAL_ID', async () => {
  const stats = new HitStats(join(tempDir('trustbutmask-shadow-ui-'), 'stats.json'));
  const { p, post, snapshot, api, sent } = await setup({ second: true, stats });
  // Built here so the file holds no value whole.
  const sec = ['qa', 'Shadow', 'Val', '7q'].join('');
  const num = ['CUST', '000123'].join('-');
  const first = `config zz ${sec}\nticket nn ${num}`;
  await post(first);
  const cands = (await snapshot()).candidates;
  const secret = cands.find((c: any) => c.kind === 'secret');
  const id = cands.find((c: any) => c.kind === 'id');
  assert.ok(secret && id, JSON.stringify(cands));
  const hidden = JSON.stringify(await snapshot());
  assert.ok(!hidden.includes(sec) && !hidden.includes(num), 'parts only');
  assert.equal((await api('shadow', { id: id.id, verdict: 'name' })).status, 200);
  assert.equal(Object.values((await snapshot()).tally.id).reduce((t: number, row: any) => t + (row.name ?? 0), 0), 1);
  assert.equal((await api('shadow-mask', { id: secret.id })).status, 200);
  assert.equal((await api('shadow-mask', { id: id.id })).status, 200);
  assert.equal(p.vault.entries().find((e) => e.value === sec)?.kind, 'SECRET');
  assert.equal(p.vault.entries().find((e) => e.value === num)?.kind, 'INTERNAL_ID');
  // The secret went out unmasked: listed as exposed (the number is no secret).
  assert.deepEqual(Object.keys(stats.data.exposed ?? {}), [p.vault.labelOf(sec)]);
  // The diagnostics count the second model's reads and candidates, and nothing of the values.
  const diag = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/diagnostics', { headers: page }))).text();
  assert.match(diag, /읽은 글 첫 모델 0, 두 번째 모델 1 ·/);
  assert.match(diag, /비밀번호·키 후보 0\(판정 맞음 0, 아님 0, 모르겠음 0, 마스킹 1\)/);
  assert.ok(!diag.includes(sec) && !diag.includes(num));
  await post(first);
  const out = JSON.stringify(sent.at(-1));
  assert.ok(!out.includes(sec) && !out.includes(num));
});

test('dashboard: 마스킹하기 on a secret already remembered lists it as exposed when it is a SECRET only; a failed stats save still masks', async () => {
  const sec = ['qa', 'Shadow', 'Val', '7q'].join('');
  const candidate = async (s: Awaited<ReturnType<typeof setup>>) => {
    await s.post(`config zz ${sec}`);
    return (await s.snapshot()).candidates.find((c: any) => c.kind === 'secret');
  };
  for (const kind of ['SECRET', 'DICT'] as const) {
    const stats = new HitStats(join(tempDir('trustbutmask-shadow-ui-'), 'stats.json'));
    const s = await setup({ second: true, stats });
    const c = await candidate(s);
    s.p.vault.add(sec, kind, { basis: 'shape' }); // remembered some other way meanwhile
    assert.equal((await s.api('shadow-mask', { id: c.id })).status, 200);
    assert.deepEqual(Object.keys(stats.data.exposed ?? {}), kind === 'SECRET' ? [s.p.vault.labelOf(sec)] : [], kind);
  }
  const stats = new HitStats(join(tempDir('trustbutmask-shadow-ui-'), 'stats.json'));
  stats.add = () => {
    throw new Error('disk full');
  };
  const s = await setup({ second: true, stats });
  const c = await candidate(s);
  const res = await s.api('shadow-mask', { id: c.id });
  assert.equal(res.status, 200);
  assert.equal(s.p.vault.get(s.p.vault.labelOf(sec)!)?.kind, 'SECRET');
  assert.ok(!(await s.snapshot()).candidates.some((x: any) => x.id === c.id), 'counted as masked and gone from the list');
});
