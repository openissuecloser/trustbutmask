import { inLanguage } from './language.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { useLanguageSource } from '../hooks/i18n.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Activity, API, createDashboard, dashboardTokenPath, loadDashboardToken, pageIn, pendingChange, tilde, weakenedSettings } from '../src/dashboard.ts';
import { ConfigError } from '../src/error-text.ts';
import { BlockedError, type FileHit } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import type { Kind } from '../src/detect.ts';
import type { Pattern } from '../src/patterns.ts';
import { buildReport, entryCounts, hintOf, partOf } from '../src/report.ts';
import { SentFiles } from '../src/sent-files.ts';
import type { Settings } from '../src/settings.ts';
import { HitStats, type StatsData } from '../src/stats.ts';
import { Vault } from '../src/vault.ts';
import { SwitchConflict } from '../src/switch.ts';
import { tempDir } from './tmp.ts';
import { writeLauncher } from '../scripts/launcher.mjs';

const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;
const TOKEN = 'a'.repeat(64);

// What both the proxy and the dashboard take: the dashboard reads the data and resets it.
type Stats = NonNullable<Parameters<typeof createProxy>[0]['stats']> & { data: StatsData; reset(): void };
function makeProxy(stats?: Stats, reply: () => Response = () => Response.json({ id: 'm', content: [] }), token: string | null = TOKEN) {
  const fakeFetch = (async () => reply()) as unknown as typeof fetch;
  return createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, stats, dashboardToken: token ?? undefined, domains: ['example.com', 'unused.example'] });
}
const memStats = (data: StatsData): Stats => ({
  add() {},
  data,
  reset() {
    this.data = { since: new Date().toISOString(), hits: {} };
  },
});

const get = (path: string, headers: Record<string, string> = {}) => new Request(`http://127.0.0.1:8787${path}`, { headers });
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
const api = (query = '') => get(`/_trustbutmask/api${query}`, page);
const resetReq = (headers: Record<string, string> = page) => new Request('http://127.0.0.1:8787/_trustbutmask/api/reset', { method: 'POST', headers });

test('dashboard page: <html lang> and its text table follow the language now, known without the token', async () => {
  const p = makeProxy();
  const html = async () => (await p.handle(get('/_trustbutmask/', { 'sec-fetch-site': 'none' }))).text();
  const ko = await html();
  assert.match(ko, /<html lang="ko">/);
  assert.match(ko, /<script src="text-ko\.js" defer><\/script>/);
  assert.doesNotMatch(ko, /src="text-en\.js"/);
  const en = await inLanguage('en', html);
  assert.match(en, /<html lang="en">/);
  assert.match(en, /<script src="text-en\.js" defer><\/script>/);
  assert.doesNotMatch(en, /src="text-ko\.js"|lang="ko"/);
  assert.throws(() => pageIn('<html lang="en">', 'en'), /expected one/, 'a page that no longer has the marks is caught at start');
});

test('dashboard language: POST /api/language writes the language file, and the next page is made in it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-dash-lang-'));
  const p = makeProxy();
  const post = (body: unknown, headers: Record<string, string> = page) =>
    p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/language', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const html = async () => (await p.handle(get('/_trustbutmask/', { 'sec-fetch-site': 'none' }))).text();
  try {
    useLanguageSource({ stateDir: dir, fallback: () => 'ko' });
    assert.equal((await post({ language: 'en' }, { 'sec-fetch-site': 'same-origin' })).status, 403, 'token required');
    assert.equal((await post({ language: 'fr' })).status, 400);
    assert.equal((await p.handle(get('/_trustbutmask/api/language', page))).status, 405);
    const r = await post({ language: 'en' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { language: 'en' });
    assert.equal(readFileSync(join(dir, 'language'), 'utf8'), 'en\n');
    assert.match(await html(), /<html lang="en">/);
    await post({ language: 'ko' });
    assert.match(await html(), /<html lang="ko">/);
    useLanguageSource({ stateDir: null });
    const failed = await post({ language: 'en' });
    assert.equal(failed.status, 500, 'nowhere to write it');
    assert.match(await failed.text(), /^not changed: /);
  } finally {
    useLanguageSource({ stateDir: null, fallback: () => 'ko' });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dashboard page is served with a strict CSP, and /_trustbutmask redirects', async () => {
  const p = makeProxy();
  const res = await p.handle(get('/_trustbutmask/', { 'sec-fetch-site': 'none' }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /text\/html/);
  assert.match(res.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(await res.text(), /TrustButMask/);
  const assets: Record<string, string> = {
    'app.js': 'text/javascript; charset=utf-8',
    'text-ko.js': 'text/javascript; charset=utf-8',
    'text-en.js': 'text/javascript; charset=utf-8',
    'app.css': 'text/css; charset=utf-8',
    'favicon.svg': 'image/svg+xml',
    'alert-bad.svg': 'image/svg+xml',
    'alert-warn.svg': 'image/svg+xml',
    'alert-info.svg': 'image/svg+xml',
    'chevron.svg': 'image/svg+xml',
    'favicon.ico': 'image/x-icon',
    'apple-touch-icon.png': 'image/png',
  };
  for (const [f, type] of Object.entries(assets)) {
    const r = await p.handle(get(`/_trustbutmask/${f}`, { 'sec-fetch-site': 'same-origin' }));
    assert.equal(r.status, 200, f);
    assert.equal(r.headers.get('content-type'), type, f);
  }

  const redirect = await p.handle(get('/_trustbutmask'));
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/_trustbutmask/');
  assert.equal((await p.handle(get('/_trustbutmask/nope'))).status, 404);
  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { method: 'POST', headers: page }))).status, 405);
  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/', { method: 'POST' }))).status, 405);
  const head = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal((await head.text()).length, 0);
});

// Sec-Fetch-Site and Origin stop other websites; a local program can forge them, so the token
// (a 0600 file) is what stops other OS users.
test('dashboard data needs the page origin and the token', async () => {
  const p = makeProxy();
  assert.equal((await p.handle(api())).status, 200);
  assert.equal((await p.handle(get('/_trustbutmask/api', { ...page, origin: 'http://127.0.0.1:8787' }))).status, 200);
  const refused: Record<string, string>[] = [
    { 'sec-fetch-site': 'same-origin' }, // forged headers, no token
    { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': 'b'.repeat(64) },
    { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN.slice(1) },
    { 'x-trustbutmask-token': TOKEN }, // curl-like: no fetch metadata
    { ...page, 'sec-fetch-site': 'cross-site' },
    { ...page, origin: 'https://evil.example' },
    // The Host check allows localhost too, but it is a different origin from the page at 127.0.0.1.
    { ...page, origin: 'http://localhost:8787' },
  ];
  for (const h of refused) {
    assert.equal((await p.handle(get('/_trustbutmask/api', h))).status, 403, JSON.stringify(h));
    assert.equal((await p.handle(resetReq(h))).status, 403, JSON.stringify(h));
  }
  assert.equal((await p.handle(get('/_trustbutmask/', { 'sec-fetch-site': 'cross-site' }))).status, 403);
  // The browser block for the API paths stays.
  assert.equal((await p.handle(get('/v1/models', { 'sec-fetch-site': 'same-origin' }))).status, 403);
});

test('every dashboard API path needs the token, and none falls through to resetting the stats', async () => {
  let resets = 0;
  const stats = memStats({ since: 'x', hits: {} });
  const p = makeProxy({ ...stats, reset: () => void resets++ });
  for (const path of API) {
    for (const method of ['GET', 'POST']) {
      const r = await p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask${path}`, { method, headers: { 'sec-fetch-site': 'same-origin' } }));
      assert.equal(r.status, 403, `${method} ${path} without the token`);
    }
    // forget-all starts the stats over by design
    if (path === '/api/reset' || path === '/api/forget-all') continue;
    // With the token, wrong method or empty body: never a stats reset.
    await p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask${path}`, { method: 'POST', headers: page }));
  }
  assert.equal(resets, 0);
  assert.equal((await p.handle(resetReq())).status, 200);
  assert.equal(resets, 1);
});

test('without a token the dashboard API refuses everything', async () => {
  const p = makeProxy(undefined, undefined, null);
  assert.equal((await p.handle(api())).status, 403);
  assert.equal((await p.handle(get('/_trustbutmask/api', { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': '' }))).status, 403);
  assert.equal((await p.handle(get('/_trustbutmask/', { 'sec-fetch-site': 'none' }))).status, 200);
});

test('activity records forwarded and blocked requests without values', async () => {
  const p = makeProxy();
  const post = (path: string, body: string) =>
    p.handle(new Request(`http://127.0.0.1:8787${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }));
  await post('/v1/messages', JSON.stringify({ messages: [{ role: 'user', content: 'mail alice@' + 'mail.example.org' }] }));
  await post('/v1/messages', 'not json');
  await post('/v1/files', '{}');

  const data = await (await p.handle(api('?values=1'))).json();
  assert.equal(data.proxy.requests, 3);
  assert.equal(data.proxy.blocked, 2);
  assert.equal(data.proxy.persistent, false);
  assert.equal(data.report, null);
  // Only the failures are listed: the forwarded request is counted alone.
  const [files, bad, ...rest] = data.proxy.failures;
  assert.equal(rest.length, 0);
  assert.equal(bad.status, 400);
  assert.equal(files.status, 404);
  assert.ok(!JSON.stringify(data).includes('alice'));
});

test('the browser favicon request is answered quietly, not logged as a block or forwarded', async () => {
  let forwarded = 0;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => (forwarded++, new Response('x'))) as unknown as typeof fetch, log: () => {}, dashboardToken: TOKEN });
  for (const site of ['same-origin', 'cross-site']) assert.equal((await p.handle(get('/favicon.ico', { 'sec-fetch-site': site }))).status, 404);
  assert.equal((await p.handle(get('/favicon.ico'))).status, 404);
  assert.equal(forwarded, 0);
  const data = await (await p.handle(api())).json();
  assert.equal(data.proxy.requests, 0);
  assert.equal(data.proxy.blocked, 0);
});

test('activity: a streamed reply that fails to restore counts once as a restore error', async () => {
  const sse = (ev: object) => `event: ${(ev as { type: string }).type}\ndata: ${JSON.stringify(ev)}\n\n`;
  // A text block whose text is not a string makes restoring throw mid-stream.
  const bad = (index: number) => sse({ type: 'content_block_start', index, content_block: { type: 'text', text: 1 } });
  const body = sse({ type: 'message_start', message: { id: 'm', content: [] } }) + bad(0) + bad(1);
  const p = makeProxy(undefined, () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hi' }] }) }));
  assert.equal(res.status, 200); // headers went out before the reply could be checked
  const text = await res.text();
  assert.match(text, /event: error/);
  assert.match(text, /응답의 자리표시자를 원래 값으로 되돌리지 못했습니다/);

  const data = await (await p.handle(api())).json();
  assert.equal(data.proxy.failures[0].outcome, 'restore_error');
  assert.equal(data.proxy.failures[0].status, 200);
  assert.equal(data.proxy.restoreErrors, 1);
  assert.equal(data.proxy.upstreamErrors, 0);
});

test('activity: websites cannot write paths into it; restore failures are not shown as forwarded', async () => {
  const p = makeProxy(undefined, () => new Response('{broken', { headers: { 'content-type': 'application/json' } }));
  await p.handle(get('/fake-notice-from-a-website', { 'sec-fetch-site': 'cross-site' }));
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) }));
  assert.equal(res.status, 502);

  const data = await (await p.handle(api())).json();
  const [restore, browser] = data.proxy.failures;
  assert.equal(browser.path, '');
  assert.ok(!JSON.stringify(data).includes('fake-notice'));
  assert.equal(restore.outcome, 'restore_error');
  assert.equal(restore.status, 502);
  assert.equal(data.proxy.restoreErrors, 1);
  assert.equal(data.proxy.upstreamErrors, 0);
});

test('values by length and a part, whole only with ?values=1, config entries never named in the snapshot', async () => {
  const data: StatsData = { since: '2026-11-01T00:00:00.000Z', hits: {} };
  const p = makeProxy(memStats(data));
  p.vault.add('alice@example.com', 'EMAIL', { basis: 'shape' });
  p.vault.add('sk-fake-secret-value', 'SECRET', { basis: 'shape' });
  data.hits[L('EMAIL', 1)] = 3;
  data.hits[L('SECRET', 1)] = 5;
  data.hits[L('DICT', 9)] = 1; // not in the vault

  const hidden = await (await p.handle(api())).json();
  assert.equal(hidden.report.total, 9);
  assert.deepEqual(hidden.report.byKind.map((k: { kind: string }) => k.kind), ['SECRET', 'EMAIL', 'DICT']);
  // The overview's 마스킹한 값 card: distinct values masked, by kind (two emails seen 3 and 1 times are 2).
  data.hits[L('EMAIL', 2)] = 1;
  const again = (await (await p.handle(api())).json()).report;
  assert.equal(again.distinct, 4);
  assert.deepEqual(again.valuesByKind, [{ kind: 'EMAIL', count: 2 }, { kind: 'SECRET', count: 1 }, { kind: 'DICT', count: 1 }]);
  delete data.hits[L('EMAIL', 2)];
  for (const v of ['alice', 'sk-fake', 'unused.example']) assert.ok(!JSON.stringify(hidden).includes(v), v);
  assert.ok(hidden.report.top.every((r: object) => !('value' in r)));
  const part = Object.fromEntries(hidden.report.top.map((r: { label: string }) => [r.label, r]));
  // The start of the email, its shape kept; the secret's tail (hintOf); nothing of a value not remembered.
  assert.deepEqual([part[L('EMAIL', 1)].hint, part[L('EMAIL', 1)].length], ['al•••@ex•••••.com', 'alice@example.com'.length]);
  assert.deepEqual([part[L('SECRET', 1)].hint, part[L('SECRET', 1)].length], ['sk-' + '•'.repeat(14) + 'lue', 'sk-fake-secret-value'.length]);
  // sessions: in how many sessions it came up (none here: no session header), for the page's order.
  assert.deepEqual(part[L('DICT', 9)], { label: L('DICT', 9), kind: 'DICT', count: 1, missing: true, sessions: 0 });
  // Unused config entries are dictionary terms and domains: counted, not named. example.com hit inside the email.
  assert.deepEqual(hidden.report.unused, [{ key: 'domains' }]);

  const shown = await (await p.handle(api('?values=1'))).json();
  const byLabel = Object.fromEntries(shown.report.top.map((r: { label: string }) => [r.label, r]));
  assert.equal(byLabel[L('EMAIL', 1)].value, 'alice@example.com');
  // Whole for every kind, a secret too; the part still comes, for when values are hidden again.
  assert.equal(byLabel[L('SECRET', 1)].value, 'sk-fake-secret-value');
  assert.equal(byLabel[L('SECRET', 1)].hint, 'sk-' + '•'.repeat(14) + 'lue');
  assert.equal(byLabel[L('DICT', 9)].missing, true);
  // Named on the settings card only (GET api/config), never in the snapshot.
  assert.deepEqual(shown.report.unused, [{ key: 'domains' }]);
  assert.ok(!JSON.stringify(shown).includes('unused.example'));

  assert.equal((await (await p.handle(api('?top=1'))).json()).report.top.length, 1);
  assert.equal((await (await p.handle(api('?top=x'))).json()).report.top.length, 3);
});

test('reset from the dashboard starts the stats and the request records over from one time and keeps the vault', async () => {
  const dir = tempDir('trustbutmask-dash-');
  const file = join(dir, 'stats.json');
  const stats = new HitStats(file);
  stats.add({ [L('EMAIL', 1)]: 4 });
  const p = makeProxy(stats);
  p.vault.add('alice@example.com', 'EMAIL', { basis: 'shape' });
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: 'nope' }));

  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/reset', { headers: page }))).status, 405);
  const res = await p.handle(resetReq());
  assert.equal(res.status, 200);
  const data = await (await p.handle(api())).json();
  assert.equal(data.report.total, 0);
  assert.deepEqual([data.proxy.requests, data.proxy.blocked, data.proxy.failures.length], [0, 0, 0]);
  // One start for both, so the overview never counts from two times.
  assert.equal(data.proxy.activitySince, stats.data.since);
  assert.equal((await res.json()).since, stats.data.since);
  assert.equal(data.proxy.vaultSize, 1);
  // The share of the match regex the card warns about (no value: a size only).
  assert.equal(data.proxy.vaultRoom.max, 1_000_000);
  assert.ok(data.proxy.vaultRoom.used > 0 && data.proxy.vaultRoom.used < 100);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).hits, {});
  // Later hits count from zero.
  stats.add({ [L('EMAIL', 1)]: 1 });
  assert.equal((await (await p.handle(api())).json()).report.total, 1);

  // Memory-only vault: no stats, the request records only.
  const mem = makeProxy();
  await mem.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: 'nope' }));
  assert.equal((await mem.handle(resetReq())).status, 200);
  assert.equal((await (await mem.handle(api())).json()).proxy.requests, 0);

  // The stats fail to save: neither is reset.
  const failing = makeProxy({ ...memStats({ since: stats.data.since, hits: {} }), reset: () => { throw new Error('disk full'); } });
  await failing.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: 'nope' }));
  assert.equal((await failing.handle(resetReq())).status, 500);
  assert.equal((await (await failing.handle(api())).json()).proxy.requests, 1);
});

test('dashboard token: made once with mode 0600, then reused; a bad file is replaced', () => {
  const dir = tempDir('trustbutmask-token-');
  const path = join(dir, 'state', 'dashboard.token');
  const t = loadDashboardToken(path);
  assert.match(t, /^[0-9a-f]{64}$/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(loadDashboardToken(path), t);

  writeFileSync(path, 'short', { mode: 0o644 });
  const t2 = loadDashboardToken(path);
  assert.notEqual(t2, t);
  assert.match(t2, /^[0-9a-f]{64}$/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('buildReport: unused config entries', () => {
  const vault = new Vault();
  vault.add('acme', 'DICT', { basis: 'shape' });
  vault.add('bob@corp.example', 'EMAIL', { basis: 'shape' });
  const stats: StatsData = { since: 'x', hits: { [L('DICT', 1)]: 2, [L('EMAIL', 1)]: 1 } };
  const opts = { dictionary: ['acme', 'never', { pattern: 'zz+', regex: true }], domains: ['corp.example', 'other.example'], top: 10 };
  assert.deepEqual(buildReport(stats, vault, { ...opts, withValues: true }).unused, [
    { key: 'dictionary', entry: 'never' },
    { key: 'dictionary', entry: '/zz+/' },
    { key: 'domains', entry: 'other.example' },
  ]);
  assert.deepEqual(buildReport(stats, vault, { ...opts, withValues: false }).unused, [{ key: 'dictionary' }, { key: 'dictionary' }, { key: 'domains' }]);
});

/** entryCounts over values added with their hit counts. */
function counts(values: [string, Kind, number][], dictionary: Pattern[], domains: string[] = []) {
  const vault = new Vault();
  const hits: Record<string, number> = {};
  for (const [value, kind, n] of values) hits[vault.add(value, kind, { basis: 'shape' })] = n;
  return Object.fromEntries(entryCounts(hits, vault, dictionary, domains).map((c) => [c.entry, c.count]));
}

test('entryCounts: a label counts once for a domain however many of its forms match', () => {
  // Plain, in an email (of a subdomain too), defanged in an email: the dot spellings also take a plain dot.
  const got = counts(
    [['corp.example', 'DOMAIN', 3], ['bob@corp.example', 'EMAIL', 2], ['ann@mail.corp.example', 'EMAIL', 5], ['bob[at]corp[.]example', 'EMAIL', 1], ['corp_example', 'DOMAIN', 4]],
    [],
    ['corp.example', 'other.example'],
  );
  assert.deepEqual(got, { 'corp.example': 15, 'other.example': 0 });
  // An email of another domain ending in the same letters is not one.
  assert.deepEqual(counts([['bob@xcorp.example', 'EMAIL', 2]], [], ['corp.example']), { 'corp.example': 0 });
  // Any case; a hyphenated domain (tried on its pattern) the same, but not one it ends another in.
  assert.deepEqual(
    counts([['BOB@CORP.EXAMPLE', 'EMAIL', 2], ['ann@my-corp.example', 'EMAIL', 3], ['cy@notmy-corp.example', 'EMAIL', 7]], [], ['corp.example', 'my-corp.example']),
    { 'corp.example': 2, 'my-corp.example': 3 },
  );
  // A host that only ends in it after a letter of another script is another host.
  assert.deepEqual(counts([['bob@회사corp.example', 'EMAIL', 2], ['bob@mail-corp.example', 'EMAIL', 4]], [], ['corp.example']), { 'corp.example': 0 });
  // Under an internationalized domain, as written or in its xn-- form; a hyphen for one of its dots.
  const idn = '회사.example.com';
  const puny = new URL(`http://${idn}`).hostname;
  assert.deepEqual(
    counts([[`bob@sub.${idn}`, 'EMAIL', 2], [`ann@${puny}`, 'EMAIL', 3], ['cy@corp-co.example', 'EMAIL', 5]], [], [idn, 'corp.co.example']),
    { [idn]: 5, 'corp.co.example': 5 },
  );
});

test('entryCounts: a host under a listed domain (masked whole) counts for it', () => {
  assert.deepEqual(
    counts([['admin.corp.example', 'DOMAIN', 2], ['a.b[.]corp[.]example', 'DOMAIN', 3], ['x.my-corp.example', 'DOMAIN', 4], ['xcorp.example', 'DOMAIN', 5]], [], ['corp.example', 'my-corp.example']),
    { 'corp.example': 5, 'my-corp.example': 4 },
  );
});

test('entryCounts: a Greek final sigma matches its capital, as detection folds them', () => {
  assert.deepEqual(counts([['ΕΤΑΙΡΕΙΣ.EXAMPLE', 'DOMAIN', 2], ['info@ΕΤΑΙΡΕΙΣ.EXAMPLE', 'EMAIL', 3]], [], ['εταιρεις.example']), { 'εταιρεις.example': 5 });
  // So do the letters only case folding joins (long s, curly beta).
  assert.deepEqual(counts([['bob@ſales.example', 'EMAIL', 2], ['ſales.example', 'DOMAIN', 1], ['bob@ϐeta.example', 'EMAIL', 4]], [], ['sales.example', 'βeta.example']), { 'sales.example': 3, 'βeta.example': 4 });
});

test('entryCounts: a term sums its case forms, code spellings and encoded forms, once each', () => {
  const got = counts(
    [['Acme', 'DICT', 2], ['ACME', 'DICT', 1], ['acme', 'DICT', 4], ['Zentrox Labs', 'DICT', 1], ['zentrox_labs', 'DICT', 2], ['zentrox%5Flabs', 'DICT', 1], ['STRASSE', 'DICT', 5]],
    ['acme', 'Zentrox Labs', 'Straße'],
  );
  assert.deepEqual(got, { acme: 7, 'Zentrox Labs': 4, 'Straße': 5 });
});

test('entryCounts: a term first remembered as another kind still counts', () => {
  assert.deepEqual(counts([['acmedev', 'USERNAME', 3]], ['acmedev']), { acmedev: 3 });
});

test('entryCounts: a regex entry gets what no literal term explains; what it cannot judge has no count', () => {
  const got = counts(
    [['acme', 'DICT', 2], ['acmex', 'DICT', 1], ['ID42', 'DICT', 6], ['4242', 'DICT', 3]],
    [
      'acme',
      { pattern: 'ac\\w+', regex: true },
      // Looking outside the value, at the start or inside a group: what it masked does not show.
      { pattern: '(?<=ID)\\d+', regex: true },
      { pattern: '(?i:(?<=id:)\\d+)', regex: true },
      // Inside the value only: judged.
      { pattern: '(?!x)[A-Z]{2}\\d+', regex: true },
      'a',
    ],
  );
  assert.deepEqual(got, { acme: 2, '/ac\\w+/': 1, '/(?<=ID)\\d+/': undefined, '/(?i:(?<=id:)\\d+)/': undefined, '/(?!x)[A-Z]{2}\\d+/': 6, a: undefined });
});

test('entryCounts: a regex entry whose values a literal term took first has no count, not zero', () => {
  // It came up: "아직 안 나옴" (maybe misspelled) would be wrong.
  assert.deepEqual(counts([['zentrox_labs', 'DICT', 2]], ['Zentrox Labs', { pattern: 'zentrox[_-]labs', regex: true }, { pattern: 'nope\\d+', regex: true }]), {
    'Zentrox Labs': 2,
    '/zentrox[_-]labs/': undefined,
    '/nope\\d+/': 0,
  });
});

test('entryCounts: a regex entry does not count what a built-in rule or a domain made', () => {
  // Only the kind matters here: a stand-in for a value a built-in rule found.
  const got = counts([['fake-phone-value', 'PHONE', 9], ['corp.example', 'DOMAIN', 2], ['CUST-123456', 'DICT', 1]], [{ pattern: '[\\w.-]+', regex: true }]);
  assert.deepEqual(got, { '/[\\w.-]+/': 1 });
  // Only what another rule took: it came up, so no count rather than "아직 안 나옴".
  assert.deepEqual(counts([['fake-phone-value', 'PHONE', 9]], [{ pattern: 'fake-\\w+-value', regex: true }]), { '/fake-\\w+-value/': undefined });
});

test('entryCounts: a label no longer in the vault (forgotten) counts for nothing', () => {
  const vault = new Vault();
  const label = vault.add('acme', 'DICT', { basis: 'shape' });
  assert.deepEqual(entryCounts({ [label]: 3, [L('DICT', 9)]: 5 }, vault, ['acme'], []), [{ key: 'dictionary', entry: 'acme', count: 3 }]);
});

test('label guard hook refuses the dashboard token and reads of its file', () => {
  const dir = tempDir('trustbutmask-hook-');
  const vaultFile = join(dir, 'vault.bin');
  const token = loadDashboardToken(dashboardTokenPath(vaultFile));
  const hook = fileURLToPath(new URL('../hooks/label-guard.mjs', import.meta.url));
  const run = (tool_name: string, tool_input: object) =>
    spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name, tool_input }), encoding: 'utf8', env: { ...process.env, TRUSTBUTMASK_VAULT_FILE: vaultFile } }).status;
  const file = dashboardTokenPath(vaultFile);

  assert.equal(run('Bash', { command: `curl -H 'x-trustbutmask-token: ${token}' http://127.0.0.1:8787/_trustbutmask/api?values=1` }), 2);
  assert.equal(run('WebFetch', { url: `http://127.0.0.1:8787/_trustbutmask/#token=${token}` }), 2);
  assert.equal(run('Bash', { command: `cat ${file}` }), 2);
  assert.equal(run('Read', { file_path: file }), 2);
  assert.equal(run('mcp__workspace__bash', { command: `cat ${file}` }), 2); // Claude desktop Cowork's shell
  // Editing code or docs that mention the file name stays allowed.
  assert.equal(run('Edit', { file_path: 'docs/operations.md', new_string: 'see the token file next to the vault' }), 0);
  assert.equal(run('Bash', { command: 'npm test' }), 0);
  // The message names the command to open it: the npm form until the trustbutmask command is installed.
  const said = () => spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: file } }), encoding: 'utf8', env: { ...process.env, HOME: dir, TRUSTBUTMASK_VAULT_FILE: vaultFile } }).stderr;
  assert.match(said(), /ask them to run `npm run dashboard -- --open` in the TrustButMask folder themselves/);
  writeLauncher({ home: dir, node: process.execPath, repo: '/opt/trustbutmask' });
  assert.match(said(), /ask them to run `(trustbutmask|\S+\/\.local\/bin\/trustbutmask) dashboard --open` themselves/);
});

// --- forgetting a kind from the dashboard ---

const enc = new TextEncoder();
const sse = (e: object) => enc.encode(`event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`);
const forgetReq = (kind: unknown, headers: Record<string, string> = page) =>
  new Request('http://127.0.0.1:8787/_trustbutmask/api/forget', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ kind }) });

function forgetProxy(opts: { save?: (e: unknown[]) => void; reply?: (body: any) => Response } = {}) {
  const sent: any[] = [];
  const saved: unknown[][] = [];
  const data: StatsData = { since: 'x', hits: {} };
  const stats = { add(h: Record<string, number>) { for (const [l, n] of Object.entries(h)) data.hits[l] = (data.hits[l] ?? 0) + n; }, data, reset() { data.hits = {}; }, setHits(h: Record<string, number>) { data.hits = h; } };
  const p = createProxy({
    upstream: 'https://api.example.test',
    log: () => {},
    dashboardToken: TOKEN,
    stats,
    store: { load: () => [], save: opts.save ?? ((e) => saved.push(e)) },
    fetch: (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      return (opts.reply ?? (() => Response.json({ id: 'm', content: [] })))(body);
    }) as unknown as typeof fetch,
  });
  const post = (content: string) =>
    p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ stream: true, messages: [{ role: 'user', content }] }) }));
  return { p, sent, saved, data, post };
}

test('forget: drops one kind, keeps the other labels, its stats and the ledger start over', async () => {
  const { p, sent, saved, data, post } = forgetProxy();
  const a = 'alice@' + 'mail.example.org';
  await post(`mail ${a} from 10.9.8.7`);
  const email = L('EMAIL', 1);
  const ip = L('PRIVATE_IP', 1);
  assert.equal(p.vault.get(email)?.value, a);
  assert.ok(data.hits[email] && data.hits[ip]);

  const kinds = (await (await p.handle(api())).json()).proxy.vaultKinds;
  assert.deepEqual(kinds.map((k: { kind: string }) => k.kind).sort(), ['EMAIL', 'PRIVATE_IP']);

  const res = await p.handle(forgetReq('EMAIL'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { removed: 1 });
  assert.equal(p.vault.get(email), undefined);
  assert.equal(p.vault.get(ip)?.value, '10.9.8.7');
  assert.deepEqual(Object.keys(data.hits), [ip]);
  assert.deepEqual(saved.at(-1), [{ value: '10.9.8.7', kind: 'PRIVATE_IP', basis: 'shape' }]);

  // The same conversation again: with a fresh ledger it is masked anew, so the email is learned again.
  await post(`mail ${a} from 10.9.8.7`);
  assert.equal(p.vault.get(email)?.value, a);
  assert.ok(sent.at(-1).messages[0].content.includes(email));

  assert.deepEqual(await (await p.handle(forgetReq('WALLET'))).json(), { removed: 0 });
  assert.equal((await p.handle(forgetReq('email'))).status, 400);
  assert.equal((await p.handle(forgetReq(42))).status, 400);
  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/forget', { method: 'POST', headers: page, body: 'nope' }))).status, 400);
  assert.equal((await p.handle(forgetReq('EMAIL', { 'sec-fetch-site': 'same-origin' }))).status, 403);
  assert.equal(p.vault.get(email)?.value, a);
});

test('forget: if the vault file cannot be saved, nothing changes', async () => {
  const { p, data, post } = forgetProxy({ save: () => {} });
  await post('mail bob@' + 'mail.example.org');
  // Fail only the forget's save.
  const failing = forgetProxy({ save: (e) => { if (e.length === 0) throw new Error('disk full'); } });
  await failing.post('mail bob@' + 'mail.example.org');
  const res = await failing.p.handle(forgetReq('EMAIL'));
  assert.equal(res.status, 500);
  assert.equal(failing.p.vault.get(L('EMAIL', 1))?.value, 'bob@' + 'mail.example.org');
  assert.ok(failing.data.hits[L('EMAIL', 1)]);
  assert.ok(p && data);
});

test('forget: a response still streaming restores to the value it was masked with', async () => {
  let push!: (chunk: Uint8Array) => void;
  let close!: () => void;
  let first = true;
  const { p, post } = forgetProxy({
    reply: () => {
      if (!first) return Response.json({ id: 'm2', content: [] });
      first = false;
      return new Response(new ReadableStream({ start(c) { push = (x) => c.enqueue(x); close = () => c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const a = 'alice@' + 'mail.example.org';
  const b = 'bob@' + 'other.example.org';
  const res = await post(`mail ${a}`);
  const reading = res.text();

  // While that response streams: forget EMAIL, then a new request learns b, which gets EMAIL_1 again.
  assert.equal((await p.handle(forgetReq('EMAIL'))).status, 200);
  await post(`mail ${b}`);
  assert.equal(p.vault.get(L('EMAIL', 1))?.value, b);

  push(sse({ type: 'message_start', message: { id: 'm', content: [] } }));
  push(sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
  push(sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `reply to ${L('EMAIL', 1)}` } }));
  push(sse({ type: 'content_block_stop', index: 0 }));
  push(sse({ type: 'message_stop' }));
  close();
  const text = await reading;
  assert.ok(text.includes(`reply to ${a}`), text);
  assert.ok(!text.includes(b));
});

// --- forgetting everything, resetting the records ---

const postApi = (path: string, headers: Record<string, string> = page) => new Request(`http://127.0.0.1:8787/_trustbutmask/api/${path}`, { method: 'POST', headers });

test('forget all: every value goes, the stats start over, the ledger too', async () => {
  const { p, sent, saved, data, post } = forgetProxy();
  const a = 'alice@' + 'mail.example.org';
  const b = 'bob@' + 'other.example.org';
  await post(`mail ${a} and ${b}`);
  assert.equal(p.vault.size, 2);
  assert.ok(Object.keys(data.hits).length);

  assert.equal((await p.handle(postApi('forget-all', { 'sec-fetch-site': 'same-origin' }))).status, 403);
  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/forget-all', { headers: page }))).status, 405);
  const res = await p.handle(postApi('forget-all'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { removed: 2 });
  assert.equal(p.vault.size, 0);
  assert.deepEqual(saved.at(-1), []);
  assert.deepEqual(data.hits, {});

  // The same conversation again: masked anew with a fresh ledger, numbered from 1.
  await post(`mail ${b}`);
  assert.equal(p.vault.get(L('EMAIL', 1))?.value, b);
  assert.ok(sent.at(-1).messages[0].content.includes(L('EMAIL', 1)));
  assert.deepEqual(await (await p.handle(postApi('forget-all'))).json(), { removed: 1 });
  assert.deepEqual(await (await p.handle(postApi('forget-all'))).json(), { removed: 0 });
});

test('forget all: with nothing remembered, the stats still start over', async () => {
  const { p, data } = forgetProxy();
  data.hits = { [L('EMAIL', 3)]: 4 }; // left from values forgotten some other way
  assert.equal(p.vault.size, 0);
  assert.deepEqual(await (await p.handle(postApi('forget-all'))).json(), { removed: 0 });
  assert.deepEqual(data.hits, {});
});

test('forget all: if the vault file cannot be saved, nothing changes', async () => {
  const failing = forgetProxy({ save: (e) => { if (e.length === 0) throw new Error('disk full'); } });
  await failing.post('mail bob@' + 'mail.example.org');
  assert.equal((await failing.p.handle(postApi('forget-all'))).status, 500);
  assert.equal(failing.p.vault.get(L('EMAIL', 1))?.value, 'bob@' + 'mail.example.org');
  assert.ok(failing.data.hits[L('EMAIL', 1)]);
});

test('reset: counts and failures start over; a late restore failure does not touch them', async () => {
  const p = makeProxy();
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: '{"messages":[]}' }));
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: 'nope' }));
  let d = (await (await p.handle(api())).json()).proxy;
  assert.equal(d.requests, 2);
  assert.equal(d.blocked, 1);

  assert.equal((await p.handle(postApi('reset', { 'sec-fetch-site': 'same-origin' }))).status, 403);
  assert.equal((await p.handle(postApi('reset'))).status, 200);
  d = (await (await p.handle(api())).json()).proxy;
  assert.deepEqual([d.requests, d.blocked, d.upstreamErrors, d.restoreErrors, d.failures.length], [0, 0, 0, 0, 0]);
  assert.ok(typeof d.activitySince === 'string' && d.activitySince >= d.started);

  const a = new Activity();
  const ev = a.record({ path: '/v1/messages', outcome: 'upstream_error', status: 500 });
  a.clear();
  a.restoreFailed(ev, 502, 'response restore failed');
  assert.deepEqual([a.requests, a.upstreamErrors, a.restoreErrors, a.failures.length], [0, 0, 0, 0]);
});

const tick = () => new Promise((r) => setTimeout(r, 0));

test('the list keeps the newest 100 failures; other requests are counted, not listed', async () => {
  const path = join(tempDir('trustbutmask-activity-'), 'activity.json');
  const a = new Activity(path);
  const bad = a.record({ path: '/v1/messages', outcome: 'upstream_error', status: 529 });
  const waited = a.record({ path: '/v1/messages', outcome: 'cancelled', status: 499, reason: 'client disconnected during inspection' });
  a.record({ path: '/v1/messages', outcome: 'cancelled', status: 499, reason: 'client disconnected' }); // the user's own Esc
  for (let i = 0; i < 100; i++) a.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  // the cancel while waiting for inspection is listed: it has a line to act on
  assert.deepEqual(a.failures.map((e) => e.id), [waited.id, bad.id]);
  assert.equal(a.requests, 103);
  await tick();
  assert.deepEqual(new Activity(path).failures.map((e) => e.id), [waited.id, bad.id]);

  // past 100 failures the oldest goes; the count still has it
  const b = new Activity();
  const first = b.record({ path: '/v1/messages', outcome: 'blocked', status: 400 });
  for (let i = 0; i < 100; i++) b.record({ path: '/v1/messages', outcome: 'blocked', status: 400 });
  assert.equal(b.failures.length, 100);
  assert.ok(!b.failures.includes(first));
  assert.equal(b.blocked, 101);

  // a long reply failing to restore after a newer failure came in: listed in its place by id
  const c = new Activity();
  const long = c.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  const later = c.record({ path: '/v1/messages', outcome: 'blocked', status: 400 });
  c.restoreFailed(long, 200, 'response restore failed');
  assert.deepEqual(c.failures, [later, long]);
  assert.equal(c.restoreErrors, 1);
});

test('diagnostic totals add up, survive a restart and start over with a clear', async () => {
  const path = join(tempDir('trustbutmask-activity-'), 'activity.json');
  const a = new Activity(path);
  a.noteSent(2, [{ removed: ['location'] }, { removed: ['location', 'text'], unclean: 'unknown-format' }]);
  const ev = a.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  a.noteReply(ev, { withheld: 1, variant: 0 });
  a.noteReply(ev, { withheld: 1, invented: 2 });
  const want = { late: 2, unresolved: { withheld: 2, invented: 2 }, cleanup: { removed: ['location', 'text'], unclean: { 'unknown-format': 1 } } };
  assert.deepEqual(a.totals, want);
  await tick();
  assert.deepEqual(new Activity(path).totals, want);
  a.clear();
  a.noteReply(ev, { invented: 1 }); // a reply to a request from before the clear
  assert.deepEqual(a.totals, { late: 0, unresolved: {}, cleanup: { removed: [], unclean: {} } });
});

test('failures and their counts survive a restart; their files do not', async () => {
  const path = join(tempDir('trustbutmask-activity-'), 'activity.json');
  const a = new Activity(path);
  const ev = a.record({ path: '/v1/messages', outcome: 'blocked', status: 400, reason: 'x' });
  ev.files = [{ id: 7, type: 'image/png', bytes: 10, held: 'blocked' }]; // set right after record, as proxy.ts does
  a.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  await tick();
  assert.equal(statSync(path).mode & 0o777, 0o600);

  const b = new Activity(path);
  assert.deepEqual([b.requests, b.blocked, b.since], [2, 1, a.since]);
  assert.notEqual(b.started, undefined);
  assert.deepEqual(b.failures.map((e) => e.id), [1]);
  // the bytes stayed in memory, and file ids start over each run: id 0 is never handed out
  assert.deepEqual(b.failures[0].files, [{ id: 0, type: 'image/png', bytes: 10, held: 'blocked' }]);
  assert.equal(b.record({ path: '/v1/messages', outcome: 'ok', status: 200 }).id, 3); // ids go on

  b.clear();
  await tick();
  const c = new Activity(path);
  assert.deepEqual([c.requests, c.failures.length, c.since], [0, 0, b.since]);
  assert.equal(c.record({ path: '/v1/messages', outcome: 'ok', status: 200 }).id, 4);
});

test('every failure is counted by reason, past the list kept; a late restore failure moves its count', async () => {
  const path = join(tempDir('trustbutmask-activity-'), 'activity.json');
  const a = new Activity(path);
  for (let i = 0; i < 120; i++) a.record({ path: '/v1/messages', outcome: 'blocked', status: 400, reason: 'too many separate escapes to inspect' });
  a.record({ path: '/v1/messages', outcome: 'upstream_error', status: 529 });
  const late = a.record({ path: '/v1/messages', outcome: 'upstream_error', status: 500 });
  a.record({ path: '/v1/messages', outcome: 'ok', status: 200 }); // not a failure: not counted
  a.restoreFailed(late, 502, 'response restore failed');
  assert.equal(a.failures.length, 100);
  assert.deepEqual({ ...a.reasons }, {
    'blocked\t400\ttoo many separate escapes to inspect': 120,
    'upstream_error\t529\t': 1,
    'restore_error\t502\tresponse restore failed': 1,
  });
  await tick();
  assert.deepEqual({ ...new Activity(path).reasons }, { ...a.reasons });
  a.clear();
  assert.deepEqual({ ...a.reasons }, {});

  // A file from before reasons were counted: what its list holds.
  writeFileSync(path, JSON.stringify({ since: a.since, failures: [{ id: 1, time: a.since, path: '/v1/messages', outcome: 'blocked', status: 400, reason: 'x' }] }));
  assert.deepEqual({ ...new Activity(path).reasons }, { 'blocked\t400\tx': 1 });
  // A key of another shape, or a count that is not one, is dropped.
  writeFileSync(path, JSON.stringify({ since: a.since, reasons: { 'blocked\t400\tx': 2, odd: 3, 'blocked\t400\ty': -1 } }));
  assert.deepEqual({ ...new Activity(path).reasons }, { 'blocked\t400\tx': 2 });
});

test('a broken or odd activity file starts the list over, and a failed save never throws', async () => {
  const dir = tempDir('trustbutmask-activity-');
  const path = join(dir, 'activity.json');
  const warned: string[] = [];
  writeFileSync(path, '{not json');
  const a = new Activity(path, (m) => warned.push(m));
  assert.deepEqual([a.requests, a.failures.length, warned.length], [0, 0, 1]);

  // `recent`: a file from before only failures were kept, holding other requests and their fields too
  const t = '2026-01-01T00:00:00.000Z';
  const bad = { time: t, path: '/p', outcome: 'blocked', status: 400 };
  writeFileSync(path, JSON.stringify({ since: 'nope', requests: -3, blocked: 'x', seq: 2 ** 60, recent: [
    { id: 1 }, 5, { ...bad, id: 2, outcome: 'evil' }, { ...bad, id: 4, time: 'not a time' }, { ...bad, id: 0 }, { ...bad, id: -1 }, { ...bad, id: 2 ** 50 },
    { ...bad, id: 6, outcome: 'ok', status: 200 }, { ...bad, id: 5, outcome: 'cancelled', status: 499, reason: 'client disconnected' },
    { id: 3, time: t, path: 'x'.repeat(500), outcome: 'blocked', status: 400, found: { EMAIL: 1 }, files: [{ type: 'image/png', bytes: 1 }], extra: 'dropped' }, { ...bad, id: 3 },
  ], totals: { late: -1, unresolved: { variant: 2, other: 'x' }, cleanup: 5 } }));
  const b = new Activity(path);
  assert.deepEqual([b.requests, b.blocked, b.since], [0, 0, b.started]);
  assert.deepEqual(b.failures, [{ id: 3, time: t, path: 'x'.repeat(120), outcome: 'blocked', status: 400 }]);
  assert.deepEqual(b.totals, { late: 0, unresolved: { variant: 2 }, cleanup: { removed: [], unclean: {} } });
  assert.equal(b.record({ path: '/v1/messages', outcome: 'ok', status: 200 }).id, 4); // a huge saved seq is not taken

  const c = new Activity(join(dir, 'missing', 'sub', 'activity.json'));
  assert.equal(c.failures.length, 0);
  const blocked = new Activity(join(path, 'under-a-file.json'), (m) => warned.push(m)); // a file where the folder should be
  blocked.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  blocked.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  await tick();
  blocked.record({ path: '/v1/messages', outcome: 'ok', status: 200 });
  await tick();
  assert.equal(warned.length, 2); // once until a save succeeds
});

test('the proxy adds the labels a response left to the saved totals, when the response ends', async () => {
  const path = join(tempDir('trustbutmask-activity-'), 'activity.json');
  const reply = () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: `see ${L('EMAIL', 9)}` }] });
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => reply()) as unknown as typeof fetch, log: () => {}, activityFile: path });
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) }));
  await tick();
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.requests, 1);
  assert.deepEqual(saved.failures, []);
  assert.deepEqual(saved.totals.unresolved, { invented: 1 });
});

for (const [name, req] of [['one kind', () => forgetReq('EMAIL')], ['every value', () => postApi('forget-all')]] as const) {
  test(`forget ${name} while the upstream has not answered yet: the reply restores the value it was masked with`, async () => {
    let answer!: (r: Response) => void;
    let first = true;
    const { p, post } = forgetProxy({
      reply: () => {
        if (!first) return Response.json({ id: 'm2', content: [] });
        first = false;
        return new Promise<Response>((r) => (answer = r)) as unknown as Response;
      },
    });
    const a = 'alice@' + 'mail.example.org';
    const b = 'bob@' + 'other.example.org';
    const pending = post(`mail ${a}`);
    await new Promise((r) => setTimeout(r, 0));

    assert.equal((await p.handle(req())).status, 200);
    await post(`mail ${b}`);
    assert.equal(p.vault.get(L('EMAIL', 1))?.value, b);

    answer(Response.json({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: `reply to ${L('EMAIL', 1)}` }] }));
    const text = JSON.stringify(await (await pending).json());
    assert.ok(text.includes(`reply to ${a}`), text);
    assert.ok(!text.includes(b));
  });
}

test('images and PDFs that went are not kept; the cleanup of those goes in the totals', async () => {
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, allowBinary: true });
  // JPEG: SOI, a comment (metadata), a scan, EOI
  const seg = (m: number, d: Buffer) => Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 0xff]), d]);
  const body = Buffer.concat([seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([0x12, 0x34, 0xff, 0xd9])]);
  const dirty = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xfe, Buffer.from('a comment')), body]);
  const content = [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: dirty.toString('base64') } }, { type: 'image', source: { type: 'base64', media_type: 'image/gif', data: Buffer.from('GIF89a').toString('base64') } }];
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));
  const d = (await (await p.handle(api())).json()).proxy;
  assert.deepEqual([d.keptFiles, d.heldFiles, d.failures], [[], [], []]);
  assert.deepEqual(p.activity.totals.cleanup, { removed: ['text'], unclean: { malformed: 1 } });
  assert.equal((await p.handle(get('/_trustbutmask/api/file?id=1', page))).status, 404);
});

const HELD = { outcome: 'shown' as const, found: { EMAIL: 1 }, hits: [] as FileHit[] };

test('files kept from going: served with a safe type behind the token, emptied with the stats', async () => {
  const files = new SentFiles();
  const png = Buffer.from('fake png bytes').toString('base64');
  const svg = Buffer.from('<svg onload="alert(1)"/>').toString('base64');
  assert.equal(files.add({ type: 'image/png', data: png, key: 'p' }, { ...HELD, found: { ...HELD.found } }), 1);
  assert.equal(files.add({ type: 'other', data: svg, key: 's' }, { ...HELD, found: { ...HELD.found } }), 2);
  const stats = memStats({ since: new Date().toISOString(), hits: {} });
  const d = createDashboard({ vault: new Vault(), activity: new Activity(), token: TOKEN, stats, sentFiles: files });
  const call = (req: Request) => d(req, new URL(req.url));
  const file = (id: number, headers: Record<string, string> = page) => call(get(`/_trustbutmask/api/file?id=${id}`, headers));
  let res = await file(1);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), 'fake png bytes');
  res = await file(2); // a type the API does not accept is never served as itself
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.equal(res.headers.get('content-disposition'), 'attachment');
  assert.equal((await file(1, { 'sec-fetch-site': 'same-origin' })).status, 403);
  assert.equal((await file(1, { 'x-trustbutmask-token': TOKEN })).status, 403);
  assert.equal((await file(9)).status, 404);
  assert.deepEqual((await (await call(api())).json()).proxy.keptFiles, [1, 2]);

  assert.equal((await call(postApi('reset'))).status, 200);
  assert.equal((await file(1)).status, 404);
  assert.deepEqual((await (await call(api())).json()).proxy.keptFiles, []);
});

test('forget-all lets the files left out go too, with the values read from them and the cleaned copies', async () => {
  const files = new SentFiles();
  files.add({ type: 'image/png', data: Buffer.from('fake png bytes').toString('base64'), key: 'p' }, { ...HELD, found: { ...HELD.found }, hits: [{ kind: 'EMAIL', value: 'a@' + 'mail.example.org' }] });
  let fail = true;
  const forgetAll = () => {
    if (fail) throw new Error('disk full');
    return { removed: 0 };
  };
  let cleared = 0;
  const cleanCache = { clear: () => void cleared++ };
  const d = createDashboard({ vault: new Vault(), activity: new Activity(), token: TOKEN, sentFiles: files, cleanCache, forgetAll });
  const call = (req: Request) => d(req, new URL(req.url));
  const value = 'a@' + 'mail.example.org';
  assert.equal((await call(get('/_trustbutmask/api/file?id=1', page))).status, 200);
  assert.deepEqual((await (await call(api('?values=1'))).json()).proxy.heldFiles[0].hits.map((h: { value: string }) => h.value), [value]);
  // Nothing forgotten (the vault file could not be saved): the files stay as well.
  assert.equal((await call(postApi('forget-all'))).status, 500);
  assert.equal((await (await call(api())).json()).proxy.heldFiles.length, 1);
  assert.equal(cleared, 0);
  fail = false;
  assert.equal((await call(postApi('forget-all'))).status, 200);
  assert.deepEqual((await (await call(api('?values=1'))).json()).proxy.heldFiles, []);
  assert.equal((await call(get('/_trustbutmask/api/file?id=1', page))).status, 404);
  assert.equal(cleared, 1); // the cleaned copies too: those of files left out show the values
});

test('sent files: the oldest bytes go first past the size limit, their records staying; one alone over it keeps a record only', () => {
  const f = new SentFiles(10);
  const b64 = (n: number, c = 'x') => Buffer.from(c.repeat(n)).toString('base64');
  const held = () => ({ ...HELD, found: {} });
  assert.equal(f.add({ type: 'image/png', data: b64(4, 'a'), key: 'a' }, held()), 1);
  assert.equal(f.add({ type: 'image/png', data: b64(4, 'b'), key: 'b' }, held()), 2);
  assert.equal(f.add({ type: 'image/png', data: b64(4, 'a'), key: 'a' }, held()), 1); // same file, same id
  assert.equal(f.add({ type: 'image/png', data: b64(5, 'c'), key: 'c' }, held()), 3);
  assert.deepEqual(f.ids(), [1, 3]); // 2's bytes were the oldest once 1 was held again
  assert.equal(f.total, 9);
  assert.equal(f.get(2), undefined);
  assert.deepEqual(f.held().map((x) => x.id).sort(), [1, 2, 3]); // its record stays
  assert.equal(f.add({ type: 'image/png', data: b64(11), key: 'd' }, held()), 4); // a record, no bytes
  assert.deepEqual(f.ids(), [1, 3]);
  assert.equal(f.held().find((x) => x.id === 4)?.bytes, 11);
  // Its bytes back when it is held again, the oldest others' going (1 now).
  assert.equal(f.add({ type: 'image/png', data: b64(4, 'b'), key: 'b' }, held()), 2);
  assert.deepEqual(f.ids(), [3, 2]);
  assert.equal(f.get(2)?.data.toString(), 'bbbb');
  // Images/PDFs turned off: the bytes go, the records stay.
  f.dropData();
  assert.deepEqual([f.ids(), f.total, f.held().length], [[], 0, 4]);
});

test('sent files: one that went is not kept; one held before is marked sent, one held only until read is dropped', () => {
  const f = new SentFiles(100);
  const b64 = (c: string) => Buffer.from(c.repeat(4)).toString('base64');
  assert.equal(f.add({ type: 'image/png', data: b64('a'), key: 'a' }), undefined);
  assert.deepEqual([f.ids(), f.total], [[], 0]);
  assert.equal(f.add({ type: 'image/png', data: b64('b'), key: 'b' }, { ...HELD, found: {} }), 1);
  assert.equal(f.add({ type: 'image/png', data: b64('b'), key: 'b' }), 1);
  assert.equal(f.held()[0].sent, true);
  assert.equal(f.add({ type: 'image/png', data: b64('c'), key: 'c' }, { outcome: 'unread', found: {}, hits: [], pending: true }), 2);
  assert.equal(f.add({ type: 'image/png', data: b64('c'), key: 'c' }), undefined);
  assert.deepEqual([f.ids(), f.total], [[1], 4]);
  // held now, sent by an earlier request
  assert.equal(f.add({ type: 'image/png', data: b64('d'), key: 'd' }, { ...HELD, found: {} }, true), 3);
  assert.equal(f.held().find((x) => x.id === 3)?.sent, true);
});

test('sent files: the same bytes under another type are another file; holding again refreshes age', () => {
  const f = new SentFiles(10);
  const b64 = (c: string) => Buffer.from(c.repeat(4)).toString('base64');
  const held = () => ({ ...HELD, found: {} });
  assert.equal(f.add({ type: 'image/png', data: b64('a'), key: 'a' }, held()), 1);
  assert.equal(f.add({ type: 'application/pdf', data: b64('a'), key: 'a' }, held()), 2);
  assert.equal(f.add({ type: 'image/png', data: b64('a'), key: 'a' }, held()), 1); // now the newest
  assert.equal(f.add({ type: 'image/png', data: b64('b'), key: 'b' }, held()), 3); // drops 2, the oldest
  assert.deepEqual([f.ids(), f.total], [[1, 3], 8]);
});

/** A hint's ends: the shown start (and up to 3 more characters), the covered dots (cut in the middle when long), the shown end. */
const ends = (hint: string, start: string, end: string) => {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(hint, new RegExp(`^${esc(start)}[^•…]{0,3}•+(?:…•+)?${esc(end)}$`), hint);
  // About 40 characters, more only to keep a long format marker whole.
  assert.ok([...hint].length <= Math.max(40, [...start].length + [...end].length + 5), hint);
};

test('hintOf: a card shows its end, an RRN its start, a secret its format marker and tail', () => {
  assert.equal(hintOf('900101-1234567', 'RRN'), '9001••-•••••••');
  assert.equal(hintOf('4111 1111 1111 1234', 'CARD'), '•••• •••• •••• 1234');
  assert.equal(hintOf('123', 'CARD'), '•••');
  // Secrets cover the rest with dots, cut in the middle when long; a value without a format shows its tail only.
  ends(hintOf('hunter22', 'SECRET'), '', '22');
  assert.equal(hintOf('abc', 'SECRET'), '•••');
  // A passphrase dots its spaces too: the dots and the length beside them must not give its word count.
  assert.equal([...hintOf('correct horse ' + 'battery staple', 'SECRET')].length, 'correct horse battery staple'.length);
  ends(hintOf('ghp_' + 'Xy7k'.repeat(8) + 'a1b2', 'SECRET'), 'ghp_', 'a1b2');
  ends(hintOf('sk-ant-api03-' + 'Ty3m'.repeat(5) + 'zq9W', 'SECRET'), 'sk-ant-api03-', 'zq9W');
  ends(hintOf('sk-or' + '-v1-' + '3fa9c1e7'.repeat(8), 'SECRET'), 'sk-or-v1-', 'c1e7');
  ends(hintOf('re' + '_Ab3dE6fG_' + 'hJ2kLm4nPq5rSt6uVw7xYz8a', 'SECRET'), 're_', 'Yz8a');
  ends(hintOf('phx' + '_3' + 'Qw8eRt5y'.repeat(5) + 'Zx', 'SECRET'), 'phx_', '5yZx');
  ends(hintOf('AQ.' + 'Ab8RN6' + 'kP3x_Lm9'.repeat(5) + 'Vb2n', 'SECRET'), 'AQ.Ab8RN6', 'Vb2n');
  ends(hintOf('ncp_iam_' + 'BPAMKR4' + 'Qw8eRt5yUi9oP', 'SECRET'), 'ncp_iam_', 'i9oP');
  // A format whose fixed part is not at the start (Terraform) shows its tail only.
  ends(hintOf('ab12cd34ef56gh' + '.atlasv1.' + 'Zq8w-Xe7r'.repeat(7) + 'Tt4u', 'SECRET'), '', 't4u');
  // A doc example (filler body) is no key format: no marker shown.
  ends(hintOf('ghp_' + 'x'.repeat(32) + 'a1b2', 'SECRET'), '', '1b2');
  // PEM: the header, then the end of the body (not the footer or padding, the same in every key).
  const pem = (nl: string) => ['-----BEGIN RSA PRIVATE KEY-----', 'A'.repeat(60), 'B'.repeat(40) + 'tail==', '-----END RSA PRIVATE KEY-----'].join(nl);
  for (const nl of ['\n', '\\n']) ends(hintOf(pem(nl), 'SECRET'), '-----BEGIN RSA PRIVATE KEY-----', 'tail');
  ends(hintOf(pem('\\r\\n'), 'SECRET'), '-----BEGIN RSA PRIVATE KEY-----', 'tail');
  // As Read shows a file: the match starts at the header, so the line numbers are on the lines after it.
  const lines = pem('\n').split('\n');
  const read = lines.map((l, i) => (i ? `${String(i + 12).padStart(6)}→${l}` : l)).join('\n');
  ends(hintOf(read, 'SECRET'), '-----BEGIN RSA PRIVATE KEY-----', 'tail');
  ends(hintOf(lines.slice(0, -1).join('\n'), 'SECRET'), '-----BEGIN RSA PRIVATE KEY-----', 'tail');
  // PGP, SSH2, PuTTY: their own header, then the end of the body.
  const body = ['A'.repeat(60), 'B'.repeat(40) + 'tail=='];
  const pgp = ['-----BEGIN PGP PRIVATE KEY BLOCK-----', 'Version: GnuPG v2', '', ...body, '-----END PGP PRIVATE KEY BLOCK-----'].join('\n');
  ends(hintOf(pgp, 'SECRET'), '-----BEGIN PGP PRIVATE KEY BLOCK-----', 'tail');
  const ssh2 = ['---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----', ...body, '---- END SSH2 ENCRYPTED PRIVATE KEY ----'].join('\n');
  ends(hintOf(ssh2, 'SECRET'), '---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----', 'tail');
  const ppk = ['PuTTY-User-Key-File-3: ssh-ed25519', 'Encryption: none', 'Public-Lines: 1', 'C'.repeat(60), 'Private-Lines: 2', ...body].join('\n');
  ends(hintOf(ppk, 'SECRET'), 'PuTTY-User-Key-File-3:', 'tail');
  // As base64 (a Kubernetes tls.key): the base64 of the header, then the tail.
  const b64 = Buffer.from(['-----BEGIN RSA PRIVATE KEY-----', 'A'.repeat(60), 'B'.repeat(40), '-----END RSA PRIVATE KEY-----', ''].join('\n')).toString('base64');
  assert.ok(hintOf(b64, 'SECRET').startsWith('LS0tLS1CRUdJTi•'));
  // A password that only starts like a key format keeps its start covered.
  ends(hintOf('eyJ' + 'pass' + 'word12', 'SECRET'), '', 'd12');
  ends(hintOf('npm' + '_hunter2', 'SECRET'), '', 'r2');
  assert.equal(hintOf('', 'CARD'), '');
});

test('partOf: names by both ends, an email and a domain by their start and TLD, numbers by their end, addresses by their last group, long values cut', () => {
  assert.equal(partOf('kim' + '@corp.example.com', 'EMAIL'), 'k••@co••.•••••••.com');
  assert.equal(partOf('alice' + '@corp.example.com', 'EMAIL'), 'al•••@co••.•••••••.com');
  assert.equal(partOf('kim' + '@mail.example.com', 'EMAIL'), 'k••@ma••.•••••••.com', 'a public mail domain as any other');
  // A TLD longer than 6 letters, or one not all letters (punycode), is covered too.
  // An Indian UPI ID: the name's head and the handle whole (a payment app's public name).
  assert.equal(partOf('rajkumar' + '91@okicici', 'UPI'), 'ra••••••••@okicici');
  assert.equal(partOf('ab' + '@ybl', 'UPI'), '••@ybl');
  assert.equal(partOf('rajkumar' + '91@OKICICI', 'UPI'), 'ra••••••••@OKICICI');
  // A handle off the list (found next to a UPI word, possibly a host's name): its first two only.
  assert.equal(partOf('admin' + '@buildhost', 'UPI'), 'ad•••@bu•••••••');
  assert.equal(partOf('build.example.company', 'DOMAIN'), 'bu•••.•••••••.•••••••');
  assert.equal(partOf('corp.xn--' + '3e0b707e', 'DOMAIN'), 'co••.••--••••••••');
  // Seoul numbers written with the country code or brackets: the area code only in front.
  assert.equal(partOf('+82-2-' + '1234-5678', 'PHONE'), '+82-2-••••-5678');
  assert.equal(partOf('(02) ' + '1234-5678', 'PHONE'), '(02) ••••-5678');
  // A form remembered encoded shows no more than the value written plainly.
  // A form remembered encoded (URL, HTML, \\u, quoted-printable): its length only, whatever its kind.
  for (const [v, kind] of [['ac' + '%6De', 'DICT'], ['ac' + '=6De', 'DICT'], ['a' + '&#99;me', 'DICT'], ['ab' + '%63.example.com', 'DOMAIN'],
    ['al' + 'ice@%5B10.0.0.' + '1%5D', 'EMAIL'], ['ab' + '%2Ecd.example.com', 'DOMAIN'], ['110%2D' + '123%2D456789', 'BANK_ACCOUNT'], ['\\u0070' + 'ass', 'SECRET']]) {
    assert.equal(partOf(v, kind), '', v);
  }
  // Whatever decode.ts reads: a terminal color code (grep --color), an entity without its `;`, an
  // invisible character. A plain `&` stays a plain value.
  for (const v of ['pa' + '\x1b[mss', 'ac' + '&#109e', 'ac' + '\u200bme']) assert.equal(partOf(v, 'DICT'), '', JSON.stringify(v));
  // Read one character for one (fullwidth, a dash between digits): the plain form's part, in the
  // form's own characters, so its row is told by it and apart from the plain one.
  const wide = (s: string) => s.replace(/[!-~]/g, (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0));
  assert.equal(partOf(wide('010-' + '1234-5678'), 'PHONE'), wide('010-') + '••••' + wide('-5678'));
  assert.equal(partOf('010–' + '1234–5678', 'PHONE'), '010–••••–5678', 'an en dash between digits');
  assert.equal(partOf(wide('1234-5678-' + '9012-3456'), 'CARD'), `••••${wide('-')}••••${wide('-')}••••${wide('-3456')}`);
  assert.equal(partOf('ab' + '．cd.example.com', 'DICT'), 'ab．c•.•••••••.•om');
  // Cut in the middle as the plain one, mapped by its ends.
  const long = wide('supersecret' + 'passwordvaluethatisverylongindeedyes');
  assert.equal(partOf(long, 'DICT'), `${wide('super')}${'•'.repeat(14)}…${'•'.repeat(15)}${wide('edyes')}`);
  // Fullwidth with an escape or a color code beside it, or folded into one (`%６Ｄ`): its count is not
  // the value's, length only.
  for (const v of [wide('ab') + '%63d', wide('pa') + '\x1b[mss', 'ac%' + wide('6D') + 'e', 'ac=' + wide('6D') + 'e']) {
    assert.equal(partOf(v, 'DICT'), '', JSON.stringify(v));
  }
  // A dash not between digits is not read: the value as written.
  assert.equal(partOf('Ze–' + 'ntrox', 'DICT'), 'Ze•••••x');
  assert.equal(partOf('1–' + wide('2') + '34', 'DICT'), '1–•••');
  // A secret shows what its plain form shows: dots alone when that is all.
  assert.equal(partOf(wide('pass1'), 'SECRET'), partOf('pass1', 'SECRET'));
  // A value with a `…` of its own: the cut is still found and the row keeps its own characters.
  const dotted = 'ab…' + 'cdefghijklmnopqrstuvwxyz0123456789abcdefghi' + wide('Z');
  assert.equal(partOf(dotted, 'DICT'), partOf(dotted.slice(0, -1) + 'Z', 'DICT').slice(0, -1) + wide('Z'));
  // A `…` of its own at the cut and another in the tail: two places fit, the plain row as it is.
  const twice = 'abcdefghijklmnopqrs…' + 'uvwxyz012345678' + 'JKBCDEFGHIJK…MN';
  const twiceWide = wide('a') + twice.slice(1, 35) + wide('J') + twice.slice(36);
  assert.equal(partOf(twiceWide, 'DICT'), partOf(twice, 'DICT'));
  // An IP's groups a dot each: not laid over the value, shown as the plain row.
  assert.equal(partOf(wide('10.0.12.') + '15', 'PRIVATE_IP'), partOf('10.0.12.' + '15', 'PRIVATE_IP'));
  assert.equal(partOf('AT&T Corp', 'DICT'), 'AT•• •••p');
  // A quoted-printable soft line break would count its `=` and show one more character: length only.
  assert.equal(partOf('ac' + '=\nme', 'DICT'), '');
  assert.equal(partOf('pass' + '=\nwd', 'SECRET'), '');
  // A key block padded with `=` is no quoted-printable soft line break: its header and tail show.
  for (const nl of ['\n', '\r\n']) {
    const key = ['-----BEGIN ' + 'RSA PRIVATE KEY-----', 'A'.repeat(60), 'B'.repeat(40) + 'tail==', '-----END ' + 'RSA PRIVATE KEY-----'].join(nl);
    assert.match(partOf(key, 'SECRET'), /^-----BEGIN RSA PRIVATE KEY-----•.*tail$/);
  }
  assert.equal(partOf('al' + 'ice@10.0.0.' + '1', 'EMAIL'), 'al•••@•', 'an IP email domain: one dot');
  assert.equal(partOf('corp.example.co.kr', 'DOMAIN'), 'co••.•••••••.••.kr');
  // An IP by its first and last groups; its first stays covered unless two groups between do.
  assert.equal(partOf('10.0.0.' + '5', 'PRIVATE_IP'), '10.•.•.5');
  assert.equal(partOf('203.0.113.' + '7', 'PUBLIC_IP'), '203.•.•.7');
  assert.equal(partOf('fe80::' + '1', 'PRIVATE_IP'), '•::1');
  assert.equal(partOf('fe80::' + '1:2', 'PRIVATE_IP'), '•::•:2');
  assert.equal(partOf('20' + '01:' + 'db8::' + '1:2', 'PUBLIC_IP'), '2001:•::•:2');
  assert.equal(partOf(':' + ':ff' + 'ff:' + '10.0.0.' + '5', 'PRIVATE_IP'), '::•:•.•.•.5');
  assert.equal(partOf('1:2:' + '3::', 'PUBLIC_IP'), '1:•:•::');
  assert.equal(partOf(':' + ':1:2:' + '3', 'PUBLIC_IP'), '::•:•:3', 'an empty first group shows nothing');
  assert.equal(partOf('10-0-' + '0-5', 'PRIVATE_IP'), '10-•-•-5');
  assert.equal(partOf('10.0.0.' + '5', 'IP'), '10.•.•.5', 'the legacy kind too');
  assert.equal(partOf('00:1a:2b:' + '3c:4d:5e', 'MAC'), '•:•:•:•:•:5e');
  assert.equal(partOf('010-' + '2345-6789', 'PHONE'), '010-••••-6789');
  assert.equal(partOf('02-' + '123-4567', 'PHONE'), '02-•••-4567');
  assert.equal(partOf('Zentrox Labs', 'DICT'), 'Ze••••• ••bs');
  assert.equal(partOf('x'.repeat(100), 'DICT'), 'x'.repeat(5) + '•'.repeat(14) + '…' + '•'.repeat(15) + 'x'.repeat(5));
  assert.equal(partOf('0' + '1'.repeat(99), 'PHONE'), '011' + '•'.repeat(16) + '…' + '•'.repeat(16) + '1111');
  // Other countries' numbers by their last four only: their area code names where one lives.
  assert.equal(partOf('(415) 555-' + '2671', 'PHONE'), '(•••) •••-2671');
  assert.equal(partOf('415-555-' + '2671', 'PHONE'), '•••-•••-2671');
  assert.equal(partOf('+1 415 555 ' + '2671', 'PHONE'), '+• ••• ••• 2671');
  assert.equal(partOf('+44 20 7946 ' + '0958', 'PHONE'), '+•• •• •••• 0958');
  assert.equal(partOf('822-555-' + '2671', 'PHONE'), '•••-•••-2671', 'a US area code 822 is not Seoul');
  assert.equal(partOf('+82-10-' + '2345-6789', 'PHONE'), '+82-1•-••••-6789');
  assert.equal(partOf('1'.repeat(100), 'PHONE'), '•'.repeat(19) + '…' + '•'.repeat(16) + '1111');
  // A password by both ends, up to 3 each: one end alone is often a common 2024 or !!.
  assert.equal(partOf('hunter' + '2pw', 'SECRET'), 'hu•••••pw');
  assert.equal(partOf('900101-' + '1234567', 'RRN'), '9001••-•••••••', 'birth year and month only');
  // An IPv4 address as one integer is the whole address; an address literal as an email domain shows no digit counts.
  assert.equal(partOf('32322' + '35777', 'PRIVATE_IP'), '');
  assert.equal(partOf('al' + 'ice@[' + '10.0.0.' + '1]', 'EMAIL'), 'al•••@•');
  // A short value: a third rounded down; a short password stays covered, encoded too.
  assert.equal(partOf('abcd', 'DICT'), 'a•••');
  assert.equal(partOf('p' + 'ass', 'SECRET'), '••••');
  assert.equal(partOf('02-' + '1234-5678', 'PHONE'), '02-••••-5678', "Seoul's exchange stays covered");
  // A key: its format marker and exactly two characters after it.
  assert.match(partOf('ghp_' + 'Xy7k'.repeat(8) + 'a1b2', 'SECRET'), /^ghp_Xy•+a1b2$/);
  // A passphrase shows no spaces; 40 characters stay whole, 41 are cut.
  assert.ok(!partOf('correct horse ' + 'battery staple', 'SECRET').includes(' '));
  assert.equal([...partOf('y'.repeat(40), 'DICT')].length, 40);
  assert.ok(partOf('y'.repeat(40), 'DICT').indexOf('…') < 0 && partOf('y'.repeat(41), 'DICT').includes('…'));
  assert.equal(partOf('kim' + '%40corp.example.com', 'EMAIL'), '', 'an email without its @: nothing');
  assert.equal(partOf('4111 1111 1111 1234', 'CARD'), hintOf('4111 1111 1111 1234', 'CARD'));
  assert.equal(partOf('', 'EMAIL'), '');
});

test('dashboard: an unexpected error in preview, forget, learn, the settings or 마스킹하지 않기 replies with its name only; refusals keep their words', async () => {
  // As V8 words a regex it cannot run: the whole pattern, the remembered values.
  const secret = 'remem' + 'bered-' + 'value';
  const boom = () => {
    throw new SyntaxError(`Invalid regular expression: /${secret}|x/: Regular expression too large`);
  };
  const make = (extra: object) => createDashboard({ vault: new Vault(), activity: new Activity(), token: TOKEN, ...extra });
  const post = (path: string, body: unknown) => {
    const url = new URL(`http://127.0.0.1:8787/_trustbutmask/api/${path}`);
    return [new Request(url, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) }), url] as const;
  };
  const d = make({ preview: boom, forget: boom, forgetAll: boom, learnNow: boom });
  for (const [path, body, want] of [
    ['preview', { text: 'hi' }, 'cannot preview: SyntaxError'],
    ['forget', { kind: 'EMAIL' }, 'nothing forgotten: SyntaxError'],
    ['forget-all', {}, 'nothing forgotten: SyntaxError'],
    ['learn', {}, 'nothing learned: SyntaxError'],
  ] as const) {
    const text = await (await d(...post(path, body))).text();
    assert.equal(text, want, path);
  }
  // A refusal is in fixed words that say why: kept.
  const refused = make({ preview: () => { throw new BlockedError('a value to mask is too long (over 30000 characters as JSON)'); } });
  assert.equal(await (await refused(...post('preview', { text: 'hi' }))).text(), 'cannot preview: a value to mask is too long (over 30000 characters as JSON)');
  const logged = make({ learnNow: () => { throw new Error('see the proxy log'); } });
  assert.equal(await (await logged(...post('learn', {}))).text(), 'nothing learned: see the proxy log');
  // Reading or saving the settings and 마스킹하지 않기 (they build regexes from remembered values): a
  // refusal of the settings in its own words (400), anything else by name (500).
  const settingsBoom = { view: boom, save: boom, unmask: boom };
  const cfg = make({ config: settingsBoom, numbering: () => 'n' });
  const label = L('EMAIL', 1);
  const get = new URL('http://127.0.0.1:8787/_trustbutmask/api/config');
  for (const [res, want] of [
    [await cfg(new Request(get, { headers: page }), get), 'cannot read the config: SyntaxError'],
    [await cfg(...post('config', { version: 'v', settings: {} })), 'not saved: SyntaxError'],
    [await cfg(...post('unmask', { label, numbering: 'n', version: 'v' })), 'not saved: SyntaxError'],
  ] as const) {
    assert.equal(res.status, 500, want);
    assert.equal(await res.text(), want);
  }
  const no = () => {
    throw new ConfigError('마스킹할 단어의 2번째 항목이 너무 큽니다.');
  };
  const cfgRefused = make({ config: { view: no, save: no, unmask: no }, numbering: () => 'n' });
  for (const res of [await cfgRefused(...post('config', { version: 'v', settings: {} })), await cfgRefused(...post('unmask', { label, numbering: 'n', version: 'v' }))]) {
    assert.equal(res.status, 400);
    assert.equal(await res.text(), 'not saved: 마스킹할 단어의 2번째 항목이 너무 큽니다.');
  }
  // A file that cannot be written says so (a system error keeps its message).
  const disk = make({ config: { view: boom, save: () => { throw Object.assign(new Error('EACCES: permission denied, open \'/cfg.json\''), { code: 'EACCES', syscall: 'open' }); }, unmask: boom } });
  const full = await disk(...post('config', { version: 'v', settings: {} }));
  assert.equal(full.status, 500);
  assert.match(await full.text(), /^not saved: EACCES/);
});

test('weakenedSettings: only what masks less than a fresh install, by name and count', () => {
  const base = { dictionary: 2, domains: 1, allow: 0, include: 0, allowBinary: true, binaryCleanFail: 'send' as const, inspectBinary: 'strip' as const, inspectFail: 'block' as const, learnCredentials: false, learnProjects: false, customUpstream: false };
  // The defaults, binaryCleanFail send among them, and stronger settings say nothing.
  assert.deepEqual(weakenedSettings(base), []);
  assert.deepEqual(weakenedSettings({ ...base, binaryCleanFail: 'block', inspectBinary: 'block' }), []);
  assert.deepEqual(weakenedSettings({ ...base, allowBinary: false, inspectBinary: 'off', inspectFail: 'send' }), []);
  assert.deepEqual(weakenedSettings(undefined), []);
  assert.deepEqual(weakenedSettings({ ...base, allow: 3 }), [{ key: 'allow', count: 3 }]);
  assert.deepEqual(weakenedSettings({ ...base, inspectBinary: 'off' }), [{ key: 'inspectBinary' }]);
  assert.deepEqual(weakenedSettings({ ...base, inspectBinary: undefined }), [{ key: 'inspectBinary' }]);
  // Unread files sent matters only while files are read: off already says they go unread.
  assert.deepEqual(weakenedSettings({ ...base, inspectFail: 'send' }), [{ key: 'inspectFail' }]);
  assert.deepEqual(weakenedSettings({ ...base, inspectBinary: 'off', inspectFail: 'send', allow: 1 }), [{ key: 'allow', count: 1 }, { key: 'inspectBinary' }]);
  // Images redacted rather than left out: values OCR misses go with them. Nothing when files are refused.
  assert.deepEqual(weakenedSettings({ ...base, inspectBinary: 'redact' }), [{ key: 'redact' }]);
  assert.deepEqual(weakenedSettings({ ...base, inspectBinary: 'redact', inspectFail: 'send' }), [{ key: 'redact' }, { key: 'inspectFail' }]);
  assert.deepEqual(weakenedSettings({ ...base, inspectBinary: 'redact', allowBinary: false }), []);
});

test('pendingChange: which settings a hand edit changes, by name, and whether it masks less', () => {
  const run: Settings = { dictionary: ['Word', { pattern: 'a+', regex: true }], domains: ['Corp.example'], allow: ['ok'], allowBinary: false, binaryCleanFail: 'send', learnCredentials: false, learnProjects: false, shadowMode: false, skipKinds: [], inspectBinary: 'strip', inspectPdf: 'strip', upstream: 'https://api.anthropic.com' };
  const team = [{ dictionary: [], domains: [], allow: ['shared'] }];
  const same = (f: Partial<typeof run>, t: typeof team | undefined = team) => pendingChange(run, team, { ...run, ...f }, t);
  // Order, duplicates, a domain's case and a trailing slash are not changes.
  assert.equal(same({}), null);
  assert.equal(same({ dictionary: [{ pattern: 'a+', regex: true }, 'Word', 'Word'], domains: ['corp.example'], upstream: 'https://api.anthropic.com/' }), null);
  // Masking more, or the same: listed, not weaker.
  assert.deepEqual(same({ dictionary: [...run.dictionary, 'More'] }), { changed: ['dictionary'], weaker: false });
  assert.deepEqual(same({ allow: [] }), { changed: ['allow'], weaker: false });
  assert.deepEqual(same({ learnProjects: true, binaryCleanFail: 'block' }), { changed: ['binaryCleanFail', 'learnProjects'], weaker: false });
  // The upstream is not applied by 파일 내용 적용 (a restart takes it): named apart, with the file's value.
  assert.deepEqual(pendingChange({ ...run, upstream: 'https://proxy.example.test' }, team, run, team), { changed: [], weaker: false, upstream: 'https://api.anthropic.com' });
  // A regex entry is not the same entry as the text.
  assert.deepEqual(same({ dictionary: ['Word', 'a+'] }), { changed: ['dictionary'], weaker: true });
  // Masking less.
  assert.deepEqual(same({ allow: ['ok', 'new'] }), { changed: ['allow'], weaker: true });
  assert.deepEqual(same({ allow: ['other'] }), { changed: ['allow'], weaker: true });
  assert.deepEqual(same({ domains: [] }), { changed: ['domains'], weaker: true });
  assert.deepEqual(same({ allowBinary: true }), { changed: ['allowBinary'], weaker: true });
  // Covering instead of leaving out masks less only while files go (proxy.ts pendingFile drops modes that take a restart).
  assert.deepEqual(same({ inspectBinary: 'redact' }), { changed: ['inspectBinary'], weaker: false });
  assert.deepEqual(same({ allowBinary: true, inspectBinary: 'redact' }), { changed: ['allowBinary', 'inspectBinary'], weaker: true });
  assert.deepEqual(pendingChange({ ...run, allowBinary: true, inspectBinary: 'redact' }, team, { ...run, allowBinary: true }, team), { changed: ['inspectBinary'], weaker: false });
  assert.deepEqual(same({ upstream: 'https://proxy.example.test' }), { changed: [], weaker: false, upstream: 'https://proxy.example.test' });
  assert.deepEqual(same({ upstream: 'https://proxy.example.test', allow: [] }), { changed: ['allow'], weaker: false, upstream: 'https://proxy.example.test' });
  assert.deepEqual(pendingChange({ ...run, allowBinary: true, binaryCleanFail: 'block' }, team, { ...run, allowBinary: true }, team), { changed: ['binaryCleanFail'], weaker: true });
  // Moved from one's own to a shared file: the same values go unmasked.
  assert.deepEqual(same({ allow: [] }, [{ dictionary: [], domains: [], allow: ['shared', 'ok'] }]), { changed: ['allow', 'team'], weaker: false });
  assert.deepEqual(same({}, [{ dictionary: [], domains: [], allow: ['shared', 'more'] }]), { changed: ['team'], weaker: true });
  // A shared file that cannot be read is the 설정 tab's to say, weighed as running: its entries are not gone.
  const team2 = [{ dictionary: ['SharedWord'], domains: [], allow: [] }];
  assert.equal(pendingChange(run, team2, run, undefined), null);
  assert.deepEqual(pendingChange(run, team2, { ...run, allow: ['ok', 'new'] }, undefined), { changed: ['allow'], weaker: true });
  assert.deepEqual(pendingChange(run, team2, { ...run, learnProjects: true }, undefined), { changed: ['learnProjects'], weaker: false });
  // Metadata sent while files stay off goes nowhere.
  assert.deepEqual(pendingChange({ ...run, binaryCleanFail: 'block' }, team, run, team), { changed: ['binaryCleanFail'], weaker: false });
});

test('the snapshot says a hand edit waits to be applied, by name only, and drops it once applied', async () => {
  const { configFile } = await import('../src/settings.ts');
  const dir = tempDir('tbm-pend-');
  const path = join(dir, 'config.json');
  const teamPath = join(dir, 'team.json');
  writeFileSync(teamPath, JSON.stringify({ allow: ['shared-ok'] }));
  const up = 'https://api.example.test';
  writeFileSync(path, JSON.stringify({ upstream: up, allow: ['ok-one'], include: [teamPath] }));
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const team = [{ path: teamPath, dictionary: [], domains: [], allow: ['shared-ok'] }];
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 9608, allow: ['ok-one'], team });
  const pend = async () => (await (await p.handle(api('?values=1'))).json()).pendingFile;
  assert.equal(await pend(), null);
  writeFileSync(path, JSON.stringify({ upstream: up, allow: ['ok-one', 'hand-added'], include: [teamPath] }));
  assert.deepEqual(await pend(), { changed: ['allow'], weaker: true });
  // Names only, values shown or not.
  assert.doesNotMatch(JSON.stringify(await pend()), /hand-added|ok-one/);
  writeFileSync(teamPath, JSON.stringify({ allow: ['shared-ok', 'shared-new'] }));
  assert.deepEqual(await pend(), { changed: ['allow', 'team'], weaker: true });
  // The page polls without values: the same names.
  assert.deepEqual((await (await p.handle(api())).json()).pendingFile, { changed: ['allow', 'team'], weaker: true });
  writeFileSync(teamPath, '{');
  assert.deepEqual(await pend(), { changed: ['allow'], weaker: true });
  writeFileSync(teamPath, JSON.stringify({ allow: ['shared-ok'] }));
  // A config file that cannot be read is the 설정 tab's to say.
  writeFileSync(path, '{');
  assert.equal(await pend(), null);
  // Applied from the page: nothing waits.
  writeFileSync(path, JSON.stringify({ upstream: up, allow: ['ok-one', 'hand-added'], include: [teamPath] }));
  const v = await (await p.handle(get('/_trustbutmask/api/config', page))).json();
  const saved = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: v.settings }) }));
  assert.equal(saved.status, 200);
  assert.equal(await pend(), null);
  // Without a config file there is nothing to compare.
  assert.equal((await (await makeProxy().handle(api())).json()).pendingFile, null);
});

test('pendingFile reads allowBinary left out of the file as the proxy does: on while files are inspected', async () => {
  const { configFile } = await import('../src/settings.ts');
  const path = join(tempDir('tbm-pend-bin-'), 'config.json');
  const up = 'https://api.example.test';
  writeFileSync(path, JSON.stringify({ upstream: up }));
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: up, fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 9608, inspectBinary: 'strip' });
  assert.equal((await (await p.handle(api())).json()).pendingFile, null);
});

test('the 관리 tab reads the port and the config path from every refresh, the port the next start takes as pending', async () => {
  const { configFile, DEFAULT_UPSTREAM } = await import('../src/settings.ts');
  const { homedir } = await import('node:os');
  const dir = tempDir('tbm-port-');
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ port: 8787 }));
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const make = (portFromEnv?: boolean) => createProxy({ upstream: DEFAULT_UPSTREAM, fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, portFromEnv });
  const snap = async (p: ReturnType<typeof make>) => (await p.handle(api())).json();
  const p = make();
  // Without values too: the settings tab's api/config (terms to mask) is not needed for it.
  assert.deepEqual((await snap(p)).connection, { port: 8787, portFromEnv: false, configPath: tilde(path), uninstall: null });
  assert.equal((await snap(p)).pendingFile, null);
  writeFileSync(path, JSON.stringify({ port: 9000 }));
  assert.deepEqual((await snap(p)).pendingFile, { changed: [], weaker: false, port: 9000 });
  // Left out of the file: the next start takes 9608.
  writeFileSync(path, JSON.stringify({}));
  assert.deepEqual((await snap(p)).pendingFile, { changed: [], weaker: false, port: 9608 });
  // With another hand edit: both in one.
  writeFileSync(path, JSON.stringify({ port: 9000, dictionary: ['Hand Added'] }));
  assert.deepEqual((await snap(p)).pendingFile, { changed: ['dictionary'], weaker: false, port: 9000 });
  // Set by TRUSTBUTMASK_PORT: the file's port is not used, at the next start either.
  writeFileSync(path, JSON.stringify({ port: 9000 }));
  const env = make(true);
  assert.equal((await snap(env)).connection.portFromEnv, true);
  assert.equal((await snap(env)).pendingFile, null);
  // A config under the home folder is shown from ~ (the login name is in the path).
  const home = createProxy({ upstream: DEFAULT_UPSTREAM, fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: { ...configFile(path), path: join(homedir(), '.config', 'tbm-test', 'config.json') }, port: 9000 });
  assert.equal((await snap(home)).connection.configPath, '~/.config/tbm-test/config.json');
  // Shown on the 관리 tab only: the settings tab's api/config does not carry it.
  const settingsRes = await home.handle(get('/_trustbutmask/api/config', page));
  assert.equal(settingsRes.status, 200);
  const settingsBody = await settingsRes.json();
  assert.equal(typeof settingsBody.version, 'string');
  assert.equal('path' in settingsBody, false);
  // No port known (tests, a proxy made without one): nothing pending for it.
  const none = createProxy({ upstream: DEFAULT_UPSTREAM, fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path) });
  assert.equal((await snap(none)).pendingFile, null);
  assert.equal((await snap(none)).connection.port, null);
  // The commands that remove it, as server.ts made them (src/purge.ts uninstallCommands).
  const cmds = { uninstall: 'node ~/x/scripts/install.mjs uninstall', purge: 'node ~/x/scripts/install.mjs uninstall --purge' };
  const withCmds = createProxy({ upstream: DEFAULT_UPSTREAM, fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), uninstallCommands: () => cmds });
  assert.deepEqual((await snap(withCmds)).connection.uninstall, cmds);
  // The page names npm scripts unless the server turned the trustbutmask form on (src/cli-hint.ts).
  assert.equal((await snap(withCmds)).cli, false);
});

test('the snapshot lists weakened settings, shared files counted with the own, never an entry', async () => {
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const team = [{ path: '/team.json', dictionary: [], domains: [], allow: ['shared-ok-value'] }];
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, allow: ['own-ok-value'], team, allowBinary: true, inspectBinary: 'strip', inspectFail: 'send' });
  const data = await (await p.handle(api('?values=1'))).json();
  assert.deepEqual(data.weakened.items, [{ key: 'allow', count: 2 }, { key: 'inspectFail' }]);
  assert.match(data.weakened.digest, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(data.weakened), /ok-value/);
  // A proxy with the defaults says nothing.
  assert.equal((await (await makeProxy().handle(api())).json()).weakened, null);
});

test('the snapshot says whether files go uninspected now, even with the weakened warning closed', async () => {
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const dir = tempDir('tbm-sends-');
  const make = (allowBinary: boolean) => createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, activityFile: join(dir, `a-${allowBinary}.json`), allowBinary, inspectBinary: 'off' });
  const sends = make(true);
  const first = await (await sends.handle(api())).json();
  assert.equal(first.sendsUnchecked, true);
  const ack = new Request('http://127.0.0.1:8787/_trustbutmask/api/ack-weakened', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ digest: first.weakened.digest }) });
  assert.equal((await sends.handle(ack)).status, 200);
  const closed = await (await sends.handle(api())).json();
  assert.equal(closed.weakened, null);
  assert.equal(closed.sendsUnchecked, true);
  assert.equal((await (await make(false).handle(api())).json()).sendsUnchecked, false);
});

test('weakened settings warning: closed for what it showed, back on any change but the page\'s own saves', async () => {
  const { configFile } = await import('../src/settings.ts');
  const dir = tempDir('tbm-weak-');
  const path = join(dir, 'config.json');
  const activityFile = join(dir, 'activity.json');
  const teamPath = join(dir, 'team.json');
  writeFileSync(teamPath, JSON.stringify({}));
  writeFileSync(path, JSON.stringify({ allow: ['ok-one'], include: [teamPath] }));
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  // A start reads the file as server.ts does: what a restart after a hand edit sees.
  const start = () => {
    const c = JSON.parse(readFileSync(path, 'utf8'));
    const team = [{ path: teamPath, dictionary: [], domains: [], allow: JSON.parse(readFileSync(teamPath, 'utf8')).allow ?? [] }];
    return createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, activityFile, allow: c.allow, team });
  };
  const post = (p: ReturnType<typeof start>, sub: string, body: unknown) =>
    p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api/${sub}`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const weak = async (p: ReturnType<typeof start>) => (await (await p.handle(api())).json()).weakened;
  const save = async (p: ReturnType<typeof start>, change: (s: any) => any) => {
    const v = await (await p.handle(get('/_trustbutmask/api/config', page))).json();
    assert.equal((await post(p, 'config', { version: v.version, settings: change(v.settings) })).status, 200);
  };
  const settle = () => new Promise((r) => setImmediate(r)); // Activity saves in a microtask

  let p = start();
  const shown = await weak(p);
  assert.deepEqual(shown.items, [{ key: 'allow', count: 1 }]);
  // A digest other than the one shown does not close it (the settings changed since the page read them).
  assert.equal((await post(p, 'ack-weakened', { digest: 'f'.repeat(64) })).status, 409);
  assert.equal((await post(p, 'ack-weakened', {})).status, 400);
  assert.equal((await post(p, 'ack-weakened', { digest: shown.digest })).status, 200);
  assert.equal(await weak(p), null);
  await settle();
  // Kept across a restart, and the file holds the digest, not the entry.
  p = start();
  assert.equal(await weak(p), null);
  assert.doesNotMatch(readFileSync(activityFile, 'utf8'), /ok-one/);

  // A save from the page keeps a closed warning closed, even with another allow entry.
  await save(p, (s) => ({ ...s, allow: [...s.allow, 'ok-two'] }));
  assert.equal(await weak(p), null);
  await settle();

  // A hand edit applied by a restart shows again, even one swapping an entry for another (same count).
  writeFileSync(path, JSON.stringify({ allow: ['ok-one', 'ok-other'], include: [teamPath] }));
  p = start();
  assert.deepEqual((await weak(p))?.items, [{ key: 'allow', count: 2 }]);
  // Not closed by an unrelated save from the page either: it was not closed before it.
  await save(p, (s) => ({ ...s, dictionary: ['Falcon'] }));
  assert.deepEqual((await weak(p))?.items, [{ key: 'allow', count: 2 }]);
  assert.equal((await post(p, 'ack-weakened', { digest: (await weak(p)).digest })).status, 200);

  // The shared file's allow entries, re-read by a save, are not the user's own change: shown again.
  writeFileSync(teamPath, JSON.stringify({ allow: ['shared-ok'] }));
  await save(p, (s) => ({ ...s, dictionary: ['Falcon', 'Osprey'] }));
  assert.deepEqual((await weak(p))?.items, [{ key: 'allow', count: 3 }]);

  // Nothing weakened before a save that adds the first entry: nothing to warn about the user's own change.
  writeFileSync(path, JSON.stringify({ include: [teamPath] }));
  writeFileSync(teamPath, JSON.stringify({}));
  p = start();
  assert.equal(await weak(p), null);
  await save(p, (s) => ({ ...s, allow: ['ok-new'] }));
  assert.equal(await weak(p), null);
});

test('weakened settings warning: a save turning files on does not carry the close over an inspectFail from the file', async () => {
  const { configFile } = await import('../src/settings.ts');
  const dir = tempDir('tbm-weak-');
  const path = join(dir, 'config.json');
  const activityFile = join(dir, 'activity.json');
  // Put there behind the user's back while files were refused: nothing weakened, nothing shown.
  writeFileSync(path, JSON.stringify({ allowBinary: false, inspectFail: 'send' }));
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, activityFile, allowBinary: false, inspectBinary: 'strip', inspectFail: 'send', inspector: { inspect: async () => ({ text: '' }), ready: true } });
  const req = (sub: string, body?: unknown) => new Request(`http://127.0.0.1:8787/_trustbutmask/api${sub}`, body === undefined ? { headers: page } : { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const weak = async () => (await (await p.handle(req(''))).json()).weakened;
  assert.equal(await weak(), null);
  const v = await (await p.handle(req('/config'))).json();
  assert.equal((await p.handle(req('/config', { version: v.version, settings: { ...v.settings, allowBinary: true } }))).status, 200);
  assert.deepEqual((await weak())?.items, [{ key: 'inspectFail' }]);

  // Closed, it stays closed through a reset of the records; a malformed saved digest is dropped on load.
  assert.equal((await p.handle(req('/ack-weakened', { digest: (await weak()).digest }))).status, 200);
  assert.equal((await p.handle(req('/reset', {}))).status, 200);
  assert.equal(await weak(), null);
  await new Promise((r) => setImmediate(r));
  assert.match(JSON.parse(readFileSync(activityFile, 'utf8')).weakAck, /^[0-9a-f]{64}$/);
  writeFileSync(activityFile, JSON.stringify({ weakAck: 'not-a-digest' }));
  assert.equal(new Activity(activityFile).weakAck, undefined);
});

test('weakened settings warning: files turned on by hand with inspection off, applied by a save, are the user\'s confirmed change, not shown', async () => {
  const { configFile } = await import('../src/settings.ts');
  const dir = tempDir('tbm-weak-');
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ inspectBinary: 'off' }));
  const fakeFetch = (async () => Response.json({ id: 'm', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787, activityFile: join(dir, 'activity.json'), allowBinary: false, inspectBinary: 'off' });
  const req = (sub: string, body?: unknown) => new Request(`http://127.0.0.1:8787/_trustbutmask/api${sub}`, body === undefined ? { headers: page } : { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // The page cannot turn them on with inspection off (proxy.ts refuseUnusable); the page asks about a
  // hand edit that does before any save applies it (app.js handEditsOk).
  writeFileSync(path, JSON.stringify({ inspectBinary: 'off', allowBinary: true }));
  const v = await (await p.handle(req('/config'))).json();
  assert.equal((await p.handle(req('/config', { version: v.version, settings: { ...v.settings, dictionary: ['Falcon'] } }))).status, 200);
  assert.equal((await (await p.handle(req(''))).json()).weakened, null);
  // The setting itself is weakened: a valid closed digest is what keeps it away, and loads again.
  const saved = JSON.parse(readFileSync(join(dir, 'activity.json'), 'utf8')).weakAck;
  assert.match(saved, /^[0-9a-f]{64}$/);
  assert.equal(new Activity(join(dir, 'activity.json')).weakAck, saved);
});

// `npm run dashboard` in a made-up home (no service there) with a port nothing listens on.
function dashboardCli(args: string[], withToken: boolean) {
  const home = tempDir();
  const vaultFile = join(home, 'state', 'vault.bin');
  if (withToken) {
    mkdirSync(join(home, 'state'));
    writeFileSync(dashboardTokenPath(vaultFile), 'made-up-token\n');
  }
  const script = fileURLToPath(new URL('../scripts/dashboard.ts', import.meta.url));
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), TRUSTBUTMASK_VAULT_FILE: vaultFile, TRUSTBUTMASK_PORT: '9', TRUSTBUTMASK_CONFIG: join(home, 'none.json') };
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env, timeout: 20_000 });
}

test('npm run dashboard: an unknown option stops with what to type instead', () => {
  const r = dashboardCli(['--opne'], true);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^✗ 모르는 옵션입니다: --opne\n/);
  assert.match(r.stderr, /\n {4}npm run dashboard -- --open\n/);
});

test('npm run dashboard: no token names its file under ~ and the start command on its own line', () => {
  const r = dashboardCli([], false);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^✗ 대시보드 토큰이 없습니다\(~\/state\//);
  assert.match(r.stderr, /\n {4}npm start\n/);
});

test('npm run dashboard: a proxy that does not answer is a warning with the next step; stdout is the address alone', () => {
  const r = dashboardCli([], true);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'http://127.0.0.1:9/_trustbutmask/#token=made-up-token\n');
  assert.match(r.stderr, /^! 9 포트에서 대시보드가 응답하지 않습니다\./);
  assert.match(r.stderr, /\n {4}npm start\n/);
});

test('dashboard switch: state in the snapshot, POST /api/switch flips it, a write that fails is a 500', async () => {
  let state: 'on' | 'off' = 'on';
  let fail = false;
  let conflict = false;
  const status = () => ({ state, since: state === 'off' ? '2026-01-01T00:00:00.000Z' : undefined, profiles: [{ settings: '/h/.claude/settings.json', state }, { settings: '/h/other/settings.json', state: 'other' as const }] });
  const onOff = {
    status,
    set(on: boolean) {
      if (conflict) throw new SwitchConflict('/h/.claude/settings.json');
      if (fail) throw Object.assign(new Error('EACCES: permission denied, open /h/.claude/settings.json'), { code: 'EACCES' });
      state = on ? 'on' : 'off';
      return status();
    },
  };
  const p = createProxy({ upstream: 'https://api.example.test', fetch: (async () => Response.json({})) as unknown as typeof fetch, log: () => {}, dashboardToken: TOKEN, onOff });
  const post = (body: unknown, headers: Record<string, string> = page) =>
    p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/switch', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  assert.deepEqual((await (await p.handle(api())).json()).onOff, { state: 'on', since: null, installed: 2, skipped: [{ settings: '/h/other/settings.json', state: 'other' }] });
  assert.equal((await post({ on: false }, { 'sec-fetch-site': 'same-origin' })).status, 403, 'token required');
  assert.equal((await post({ on: 'no' })).status, 400);
  assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/switch', { headers: page }))).status, 405);
  const off = await post({ on: false });
  assert.equal(off.status, 200);
  assert.equal((await off.json()).state, 'off');
  assert.equal((await (await p.handle(api())).json()).onOff.since, '2026-01-01T00:00:00.000Z');
  fail = true;
  const r = await post({ on: true });
  assert.equal(r.status, 500);
  assert.match(await r.text(), /not switched/);
  conflict = true;
  const busy = await post({ on: true });
  assert.equal(busy.status, 503, 'worth a retry: not the 409 the page reads as "cannot switch here"');
  assert.match(await busy.text(), /kept changing/);
  // Without one (tests, an embedding): no switch on the page, and the API says so.
  const bare = makeProxy();
  assert.equal((await (await bare.handle(api())).json()).onOff, null);
  assert.equal((await bare.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/switch', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: '{"on":true}' }))).status, 409);
});
