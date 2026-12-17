// The dashboard's 마스킹하지 않기 (POST /_trustbutmask/api/unmask): the page sends a label, the proxy
// takes out the term or domain that finds its value, or puts the value into allow, and saves.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProxy } from '../src/proxy.ts';
import { configFile, DEFAULT_UPSTREAM } from '../src/settings.ts';
import type { StatsData } from '../src/stats.ts';
import { refusedEntry } from './regex-limit.ts';
import { tempDir } from './tmp.ts';

const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;
const TOKEN = 'b'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN, 'content-type': 'application/json' };
const URL0 = 'http://127.0.0.1:8787';
const sse = (o: object) => new TextEncoder().encode(`event: ${(o as { type: string }).type}\ndata: ${JSON.stringify(o)}\n\n`);

function setup(initial: object = {}, opts: { config?: boolean; reply?: () => Response } = {}) {
  const path = join(tempDir('trustbutmask-unmask-'), 'config.json');
  writeFileSync(path, JSON.stringify(initial));
  const cfg = configFile(path).read().config;
  const sent: string[] = [];
  const saved: unknown[][] = [];
  const data: StatsData = { since: 'x', hits: {} };
  const stats = { add(h: Record<string, number>) { for (const [l, n] of Object.entries(h)) data.hits[l] = (data.hits[l] ?? 0) + n; }, data, reset() { data.hits = {}; }, setHits(h: Record<string, number>) { data.hits = h; } };
  const p = createProxy({
    upstream: DEFAULT_UPSTREAM, dictionary: cfg.dictionary, allow: cfg.allow, domains: cfg.domains,
    fetch: (async (_u: string, init: RequestInit) => {
      sent.push(String(init.body));
      return opts.reply ? opts.reply() : Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] });
    }) as unknown as typeof fetch,
    log: () => {}, dashboardToken: TOKEN, stats, store: { load: () => [], save: (e) => saved.push(e) },
    configFile: opts.config === false ? undefined : configFile(path), port: 8787,
  });
  const say = (content: string, stream = false) =>
    p.handle(new Request(`${URL0}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x', max_tokens: 1, stream, messages: [{ role: 'user', content }] }) }));
  const numbering = async () => ((await (await p.handle(new Request(`${URL0}/_trustbutmask/api`, { headers: page }))).json()) as any).proxy.numbering;
  const version = async () => ((await (await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).json()) as any).version;
  const unmask = async (label: string, extra: object = {}) =>
    p.handle(new Request(`${URL0}/_trustbutmask/api/unmask`, { method: 'POST', headers: page, body: JSON.stringify({ label, numbering: await numbering(), version: await version(), ...extra }) }));
  return { p, path, sent, saved, data, say, unmask, numbering, file: () => JSON.parse(readFileSync(path, 'utf8')) };
}

test('unmask: a detected value goes into allow and is forgotten; the other labels keep their numbers', async () => {
  const t = setup();
  const a = 'alice@' + 'mail.example.org';
  const b = 'bob@' + 'mail.example.org';
  await t.say(`mail ${a} and ${b}`);
  const la = t.p.vault.labelOf(a)!;
  const lb = t.p.vault.labelOf(b)!;
  const res = await t.unmask(la);
  assert.equal(res.status, 200);
  const r = (await res.json()) as any;
  assert.equal(r.allowed, true);
  assert.deepEqual(r.removed, []);
  assert.equal(r.forgotten, 1);
  assert.deepEqual(t.file().allow, [a]);
  assert.equal(t.p.vault.get(la), undefined);
  assert.equal(t.p.vault.labelOf(b), lb, 'not renumbered');
  assert.deepEqual(t.saved.at(-1), [{ kind: 'EMAIL', gone: true }, { value: b, kind: 'EMAIL', basis: 'shape' }], 'its place saved as used');
  assert.deepEqual(Object.keys(t.data.hits), [lb]);
  await t.say(`mail ${a} and ${b}`);
  assert.ok(t.sent.at(-1)!.includes(a), 'sent as written');
  assert.ok(!t.sent.at(-1)!.includes(b));
});

test('unmask: a value a literal term finds takes the term out, its other casings with it, nothing into allow', async () => {
  const t = setup({ dictionary: ['Acme', 'Falcon'] });
  await t.say('Acme and ACME and Falcon');
  const res = await t.unmask(t.p.vault.labelOf('ACME')!);
  assert.equal(res.status, 200);
  const r = (await res.json()) as any;
  assert.deepEqual([r.allowed, r.removed], [false, [{ key: 'dictionary', entry: 'Acme' }]]);
  assert.equal(r.unlisted, 2);
  assert.deepEqual(t.file(), { dictionary: ['Falcon'] });
  assert.equal(t.p.vault.has('Acme'), false);
  await t.say('Acme and ACME and Falcon again');
  const body = t.sent.at(-1)!;
  assert.ok(body.includes('Acme and ACME'), body);
  assert.ok(!body.includes('Falcon'));
});

test('unmask: a value a regex term finds goes into allow, the term and its other values stay', async () => {
  const t = setup({ dictionary: [{ pattern: 'CUST-\\d{6}', regex: true }] });
  await t.say('CUST-123456 and CUST-654321');
  const r = (await (await t.unmask(t.p.vault.labelOf('CUST-123456')!)).json()) as any;
  assert.deepEqual([r.allowed, r.removed], [true, []]);
  assert.deepEqual(t.file(), { dictionary: [{ pattern: 'CUST-\\d{6}', regex: true }], allow: ['CUST-123456'] });
  await t.say('CUST-123456 and CUST-654321 again');
  assert.ok(t.sent.at(-1)!.includes('CUST-123456'));
  assert.ok(!t.sent.at(-1)!.includes('CUST-654321'));
});

test('unmask: a listed domain is taken out', async () => {
  const t = setup({ domains: ['acme.test', 'other.test'] });
  await t.say('see admin.acme.test and other.test');
  const r = (await (await t.unmask(t.p.vault.labelOf('acme.test')!)).json()) as any;
  assert.deepEqual([r.allowed, r.removed], [false, [{ key: 'domains', entry: 'acme.test' }]]);
  assert.deepEqual(t.file(), { domains: ['other.test'] });
  await t.say('see admin.acme.test and other.test again');
  assert.ok(t.sent.at(-1)!.includes('admin.acme.test'));
});

test('unmask: a value split by color codes puts no form with a raw ESC into allow', async () => {
  const t = setup();
  const ESC = String.fromCharCode(0x1b);
  const pw = 'Xk29fj' + 'Q8vLm2';
  await t.say(`password: ${pw}`);
  const colored = `Xk29${ESC}[01;31m${ESC}[KfjQ8vL${ESC}[m${ESC}[Km2`;
  await t.say(`found ${colored} here`);
  const label = t.p.vault.labelOf(colored)!;
  assert.ok(label, 'the written form has a label of its own');
  const res = await t.unmask(label);
  assert.equal(res.status, 200);
  assert.ok(t.file().allow.length > 0);
  assert.ok(t.file().allow.every((x: string) => !x.includes(ESC)), JSON.stringify(t.file().allow.map((x: string) => x.length)));
  assert.equal(t.p.vault.labelOf(colored), undefined, 'forgotten');
  await t.say(`found ${colored} here`);
  assert.equal(t.p.vault.labelOf(colored), undefined, 'not learned again');
});

test('unmask: a kind the page shows only in part goes by label alone', async () => {
  const t = setup();
  const secret = 'Zq8v' + 'Lr2pW9tKeH4m';
  await t.say(`DB_PASSWORD=${secret}`);
  const label = t.p.vault.labelOf(secret);
  assert.ok(label?.includes('SECRET'), label);
  const r = (await (await t.unmask(label!)).json()) as any;
  assert.equal(r.allowed, true);
  assert.deepEqual(t.file().allow, [secret]);
  assert.equal(t.p.vault.has(secret), false);
});

test('unmask: a host under a listed domain goes into allow, and the domain in it stays masked', async () => {
  const t = setup({ domains: ['acme.test'] });
  await t.say('see www.acme.test and build.acme.test');
  const r = (await (await t.unmask(t.p.vault.labelOf('www.acme.test')!)).json()) as any;
  assert.deepEqual([r.allowed, r.removed], [true, []]);
  assert.deepEqual(t.file(), { domains: ['acme.test'], allow: ['www.acme.test'] });
  await t.say('see www.acme.test and build.acme.test again');
  const out = t.sent.at(-1)!;
  assert.ok(out.includes(`www.${t.p.vault.labelOf('acme.test')}`), out);
  assert.ok(!out.includes('acme.test') && !out.includes('build'), out);
});

test('unmask: a domain that is also a term goes into allow too, or the term masks it again', async () => {
  const t = setup({ domains: ['acme.test'], dictionary: ['acme.test'] });
  await t.say('see acme.test');
  const label = t.p.vault.labelOf('acme.test')!;
  assert.ok(label.includes('DOMAIN'), label);
  const r = (await (await t.unmask(label)).json()) as any;
  assert.deepEqual([r.allowed, r.removed], [true, [{ key: 'domains', entry: 'acme.test' }]]);
  await t.say('see acme.test again');
  assert.ok(t.sent.at(-1)!.includes('acme.test'));
});

test('unmask: an escaped value goes into allow as remembered and as decoded', async () => {
  const t = setup();
  const raw = 'Zq8v%41' + 'Lr2pW9tKeH4m';
  const decoded = 'Zq8vA' + 'Lr2pW9tKeH4m';
  await t.say(`DB_PASSWORD=${raw}`);
  const label = t.p.vault.labelOf(raw);
  assert.ok(label, 'the raw form is remembered');
  assert.equal((await t.unmask(label!)).status, 200);
  assert.deepEqual(t.file().allow, [raw, decoded]);
  await t.say(`DB_PASSWORD=${raw} again`);
  assert.ok(t.sent.at(-1)!.includes(raw));
  // The decoded form was remembered beside it: let go too, or it stays masked written plainly.
  assert.equal(t.p.vault.has(decoded), false);
  await t.say(`DB_PASSWORD=${decoded}`);
  assert.ok(t.sent.at(-1)!.includes(`DB_PASSWORD=${decoded}`));
});

test('unmask: two values remembered whole where they overlap are refused until the parts are let go', async () => {
  const t = setup({ dictionary: ['Project Blue', 'Blue Falcon'] });
  await t.say('Project Blue Falcon');
  const whole = t.p.vault.labelOf('Project Blue Falcon');
  assert.ok(whole, 'the overlap is remembered');
  const res = await t.unmask(whole!);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /겹친 값을 먼저/);
  assert.deepEqual(t.file(), { dictionary: ['Project Blue', 'Blue Falcon'] });
  for (const v of ['Project Blue', 'Blue Falcon']) assert.equal((await t.unmask(t.p.vault.labelOf(v)!)).status, 200);
  assert.deepEqual(t.file(), {}, 'both terms out');
  // Nothing finds it now, but memory still masks it: forgotten, no dead allow entry.
  const last = t.p.vault.labelOf('Project Blue Falcon');
  assert.ok(last, 'still remembered after its parts went');
  const r = (await (await t.unmask(last!)).json()) as any;
  assert.deepEqual([r.allowed, r.dropped, r.removed], [false, 1, []]);
  assert.deepEqual(t.file(), {});
  await t.say('Project Blue Falcon again');
  assert.ok(t.sent.at(-1)!.includes('Project Blue Falcon'), t.sent.at(-1));
});

test('unmask: an overlap whose part detection finds anew is refused, though that part was forgotten', async () => {
  const t = setup({ dictionary: ['Build 1'] });
  const ip = ['1', '2', '3', '4'].join('.') + '0';
  await t.say(`Build ${ip}`);
  const whole = t.p.vault.labelOf(`Build ${ip}`);
  assert.ok(whole, 'the overlap is remembered');
  const forgot = await t.p.handle(new Request(`${URL0}/_trustbutmask/api/forget`, { method: 'POST', headers: page, body: JSON.stringify({ kind: t.p.vault.get(t.p.vault.labelOf(ip)!)!.kind }) }));
  assert.equal(forgot.status, 200);
  const res = await t.unmask(whole!);
  assert.equal(res.status, 400);
  assert.deepEqual(t.file(), { dictionary: ['Build 1'] });
});

test('unmask: a value only a lookbehind regex term finds (in context) goes into allow, not just forgotten', async () => {
  const t = setup({ dictionary: [{ pattern: '(?<=CUST-)\\d{6}', regex: true }] });
  await t.say('CUST-123456');
  const label = t.p.vault.labelOf('123456');
  assert.ok(label, 'remembered');
  const r = (await (await t.unmask(label!)).json()) as any;
  assert.deepEqual([r.allowed, r.dropped], [true, 0]);
  assert.deepEqual(t.file().allow, ['123456']);
  await t.say('CUST-123456 again');
  assert.ok(t.sent.at(-1)!.includes('CUST-123456'));
});

test('unmask: a value already in allow as a pattern object is not added twice', async () => {
  const a = 'alice@' + 'mail.example.org';
  const t = setup({ allow: [{ pattern: a }] });
  t.p.vault.add(a, 'EMAIL', { basis: 'shape' }); // remembered before it was allowed, say
  const r = (await (await t.unmask(t.p.vault.labelOf(a)!)).json()) as any;
  assert.deepEqual([r.allowed, r.added], [true, 0]);
  assert.deepEqual(t.file().allow, [{ pattern: a }]);
  assert.equal(t.p.vault.has(a), false);
});

test('unmask: refused without changing anything when the labels, the file or the setup do not fit', async () => {
  const t = setup();
  const a = 'alice@' + 'mail.example.org';
  const b = 'bob@' + 'mail.example.org';
  await t.say(`mail ${a}`);
  const stale = await t.numbering(); // a page left open
  assert.equal((await t.p.handle(new Request(`${URL0}/_trustbutmask/api/forget`, { method: 'POST', headers: page, body: JSON.stringify({ kind: 'EMAIL' }) }))).status, 200);
  await t.say(`mail ${b}`); // number 1 again
  assert.equal(t.p.vault.get(L('EMAIL', 1))?.value, b);
  const res = await t.unmask(L('EMAIL', 1), { numbering: stale });
  assert.equal(res.status, 409);
  assert.match(await res.text(), /^labels were numbered/);
  assert.equal((await t.unmask(L('EMAIL', 1), { numbering: undefined })).status, 409, 'no numbering at all');
  assert.equal((await t.unmask(L('EMAIL', 1), { version: 'old' })).status, 409, 'the file changed since the page read it');
  assert.deepEqual(t.file(), {});
  assert.equal(t.p.vault.get(L('EMAIL', 1))?.value, b, 'kept');

  assert.equal((await t.unmask(L('EMAIL', 9))).status, 404);
  assert.equal((await t.unmask('EMAIL_1')).status, 400);
  t.p.vault.add(L('PHONE', 3), 'LITERAL', { basis: 'shape' });
  assert.equal((await t.unmask(t.p.vault.labelOf(L('PHONE', 3))!)).status, 400, 'label-shaped text stays');
  assert.deepEqual(t.file(), {});

  const none = setup({}, { config: false });
  await none.say(`mail ${a}`);
  const r = await none.p.handle(new Request(`${URL0}/_trustbutmask/api/unmask`, { method: 'POST', headers: page, body: JSON.stringify({ label: L('EMAIL', 1), numbering: await none.numbering(), version: 'x' }) }));
  assert.equal(r.status, 409);
});

test('unmask: a response still streaming restores that label to the value it was masked with', async () => {
  let push!: (chunk: Uint8Array) => void;
  let close!: () => void;
  let first = true;
  const t = setup({}, {
    reply: () => {
      if (!first) return Response.json({ id: 'm2', content: [] });
      first = false;
      return new Response(new ReadableStream({ start(c) { push = (x) => c.enqueue(x); close = () => c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const a = 'alice@' + 'mail.example.org';
  const res = await t.say(`mail ${a}`, true);
  const reading = res.text();
  assert.equal((await t.unmask(L('EMAIL', 1))).status, 200);
  assert.equal(t.p.vault.get(L('EMAIL', 1)), undefined);

  push(sse({ type: 'message_start', message: { id: 'm', content: [] } }));
  push(sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
  push(sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `reply to ${L('EMAIL', 1)}` } }));
  push(sse({ type: 'content_block_stop', index: 0 }));
  push(sse({ type: 'message_stop' }));
  close();
  assert.ok((await reading).includes(`reply to ${a}`));
});

test('forget: a label is no longer accepted, only a kind', async () => {
  const t = setup();
  await t.say('mail alice@' + 'mail.example.org');
  const res = await t.p.handle(new Request(`${URL0}/_trustbutmask/api/forget`, { method: 'POST', headers: page, body: JSON.stringify({ label: L('EMAIL', 1), numbering: await t.numbering() }) }));
  assert.equal(res.status, 400);
  assert.ok(t.p.vault.get(L('EMAIL', 1)));
});

test('unmask: a hand-edited entry too large to run is refused in the page\'s words', async () => {
  const t = setup({ dictionary: ['Acme'] });
  await t.say('Acme here');
  const label = t.p.vault.labelOf('Acme')!;
  // Its place in the file as a whole (the Detectors 마스킹하지 않기 makes are of parts of it), a regex
  // entry and a literal one.
  // How long a regex must be depends on the CPU (regex-limit.ts).
  const dots = refusedEntry('.');
  for (const [dictionary, want] of [
    [['Acme', { pattern: dots, regex: true }], new RegExp(`^not saved: 마스킹할 단어의 2번째 항목\\(${dots.length}자\\)이 너무 커서`)],
    [['Bolt', 'Acme', 'x'.repeat(40001)], /^not saved: 마스킹할 단어의 3번째 항목\(40001자\)이 너무 커서/],
  ] as const) {
    writeFileSync(t.path, JSON.stringify({ dictionary }));
    const res = await t.unmask(label);
    assert.equal(res.status, 400);
    assert.match(await res.text(), want);
  }
});
