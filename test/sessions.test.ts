import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Activity, createDashboard } from '../src/dashboard.ts';
import { createProxy } from '../src/proxy.ts';
import { SentFiles } from '../src/sent-files.ts';
import { readSessionInfo, sessionFinder, worktreeOf } from '../src/sessions.ts';
import type { ShadowResult } from '../src/shadow.ts';
import { deriveKey, ShadowFile } from '../src/shadow-store.ts';
import { ShadowWatch } from '../src/shadow-watch.ts';
import { HitStats, SESSIONS_KEPT, SESSIONS_MAX, sessionOf, validSessionList, withSession } from '../src/stats.ts';
import { Vault } from '../src/vault.ts';
import { tempDir } from './tmp.ts';

// Labels built from escapes: a literal label in this file would itself get masked/restored
// by a proxy the editor's own traffic passes through.
const L = (kind: string, n: number) => `\u27e6${kind}_${n}\u27e7`;
const S1 = '11111111-2222-4333-8444-555555555555';
const S2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const TOKEN = 'a'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
const D1 = L('DICT', 1);
const H1 = L('DOMAIN', 1);

test('stats: hits are counted per session too, by a UUID only, and saved', () => {
  const path = join(tempDir(), 'stats.json');
  const s = new HitStats(path);
  s.add({ [D1]: 2 }, [], [], [], S1);
  s.add({ [D1]: 1, [H1]: 1 }, [], [], [], S1.toUpperCase());
  s.add({ [H1]: 3 }, [], [], [], S2);
  s.add({ [H1]: 1 }, [], [], [], 'not-a-session'); // counted in the totals only
  s.add({ [H1]: 1 }); // no header
  s.add({}, [], [], [], S2); // nothing masked: nothing recorded
  assert.deepEqual(s.data.hits, { [D1]: 3, [H1]: 6 });
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(Object.keys(saved.sessions).sort(), [S1, S2]);
  assert.deepEqual(saved.sessions[S1].hits, { [D1]: 3, [H1]: 1 });
  assert.deepEqual(saved.sessions[S2].hits, { [H1]: 3 });
  // Loaded back; a broken entry is dropped, not the file.
  saved.sessions.bad = { first: 'x', last: 'y', hits: {} };
  saved.sessions[S2].hits = 'x';
  saved.sessions[S1].hits[H1] = -1; // a bad count goes, the session stays
  writeFileSync(path, JSON.stringify(saved));
  const loaded = new HitStats(path).data.sessions ?? {};
  assert.deepEqual(Object.keys(loaded), [S1]);
  assert.deepEqual({ ...loaded[S1].hits }, { [D1]: 3 });
});

test('stats: the oldest sessions go past the cap; reset and forgetting follow the totals', () => {
  const s = new HitStats(join(tempDir(), 'stats.json'));
  const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  for (let i = 0; i <= SESSIONS_MAX; i++) {
    s.add({ [D1]: 1 }, [], [], [], id(i));
    s.data.sessions![id(i)].last = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(); // distinct times
  }
  // The cap was passed above with the last one: id(0), the oldest, went then.
  assert.equal(Object.keys(s.data.sessions!).length, SESSIONS_MAX);
  assert.ok(!Object.hasOwn(s.data.sessions!, id(0)));
  s.add({ [H1]: 1 }, [], [], [], id(1));
  // A kind forgotten: its labels leave the sessions too, and a session left with none goes.
  s.setHits({ [H1]: 1 });
  assert.deepEqual(Object.keys(s.data.sessions!), [id(1)]);
  assert.deepEqual({ ...s.data.sessions![id(1)].hits }, { [H1]: 1 });
  s.reset();
  assert.equal(s.data.sessions, undefined);
});

test('proxy: the session header goes to the stats with the hits', async () => {
  const stats = new HitStats(join(tempDir(), 'stats.json'));
  const fakeFetch = (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, stats, dictionary: ['zebracorp'] });
  const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-claude-code-session-id': S1 },
    body: JSON.stringify({ model: 'claude-x', max_tokens: 10, messages: [{ role: 'user', content: 'about zebracorp' }] }),
  }));
  assert.equal(res.status, 200);
  assert.deepEqual({ ...stats.data.sessions?.[S1]?.hits }, { [D1]: 1 });
});

test('proxy: the listed failures keep the session, a UUID only, saved and loaded back', async () => {
  const path = join(tempDir(), 'activity.json');
  // Every request fails (the API overloaded, or refused here): only failures are listed.
  const fakeFetch = (async () => Response.json({ type: 'error', error: { type: 'overloaded_error' } }, { status: 529 })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, activityFile: path, dashboardToken: TOKEN });
  const listed = async () => {
    const url = new URL('http://127.0.0.1:8787/_trustbutmask/api');
    return ((await (await p.handle(new Request(url, { headers: page }))).json()) as { proxy: { failures: { session?: string }[] } }).proxy.failures.map((e) => e.session);
  };
  const send = (session: string | undefined, body = JSON.stringify({ model: 'claude-x', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] })) =>
    p.handle(new Request('http://127.0.0.1:8787/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(session && { 'x-claude-code-session-id': session }) },
      body,
    }));
  await send(S1.toUpperCase());
  await send('not-a-session');
  await send(undefined);
  await send(S2, '{not json'); // a refused request names its session too
  await p.handle(new Request('http://127.0.0.1:8787/v1/other', { method: 'POST', headers: { 'x-claude-code-session-id': S2 }, body: '{}' })); // and one not inspected
  assert.deepEqual(await listed(), [S2, S2, undefined, undefined, S1]);
  await new Promise((r) => setTimeout(r, 0)); // the save is queued
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  saved.failures[2].session = 'not-a-session';
  saved.failures[3].session = 7;
  writeFileSync(path, JSON.stringify(saved));
  assert.deepEqual(new Activity(path).failures.map((e) => e.session), [S2, S2, undefined, undefined, S1]);
});

test('sessions: a linked worktree is named by its main checkout and its name; anything else is not', () => {
  const dir = tempDir();
  const wt = join(dir, 'repo', '.claude', 'worktrees', 'fix-a');
  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, '.git'), `gitdir: ${join(dir, 'repo', '.git', 'worktrees', 'fix-a')}\n`);
  assert.deepEqual(worktreeOf(wt), { root: join(dir, 'repo'), worktree: 'fix-a' });
  // The main checkout (.git a folder), a submodule's .git file, no git, a folder gone: none.
  mkdirSync(join(dir, 'repo', '.git'), { recursive: true });
  assert.equal(worktreeOf(join(dir, 'repo')), undefined);
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  writeFileSync(join(sub, '.git'), `gitdir: ${join(dir, 'repo', '.git', 'modules', 'sub')}\n`);
  assert.equal(worktreeOf(sub), undefined);
  assert.equal(worktreeOf(join(dir, 'nothing')), undefined);
  // worktree.useRelativePaths: the path is relative to the worktree, not taken as the root itself.
  const rel = join(dir, 'other', '.claude', 'worktrees', 'fix-b');
  mkdirSync(rel, { recursive: true });
  writeFileSync(join(rel, '.git'), 'gitdir: ../../../.git/worktrees/fix-b\n');
  assert.deepEqual(worktreeOf(rel), { root: join(dir, 'other'), worktree: 'fix-b' });
  // A worktree removed after the task: by where Claude Code puts them, while a folder still there
  // without a .git (not a worktree) and one gone elsewhere stay unnamed.
  assert.deepEqual(worktreeOf(join(dir, 'repo', '.claude', 'worktrees', 'gone')), { root: join(dir, 'repo'), worktree: 'gone' });
  const plain = join(dir, 'repo', '.claude', 'worktrees', 'plain');
  mkdirSync(plain);
  assert.equal(worktreeOf(plain), undefined);
  assert.equal(worktreeOf(join(dir, 'repo', 'worktrees', 'gone')), undefined);
  // Read with the transcript's cwd.
  const t = join(dir, 's.jsonl');
  writeFileSync(t, `${JSON.stringify({ cwd: wt, type: 'user' })}\n`);
  assert.deepEqual(readSessionInfo(t), { cwd: wt, root: join(dir, 'repo'), worktree: 'fix-a' });
});

test('dashboard: the listed failures\' sessions come with folder and title, masked while values hide', async () => {
  const vault = new Vault();
  vault.add('zebracorp', 'DICT', { basis: 'shape' });
  const activity = new Activity();
  activity.record({ path: '/v1/messages', outcome: 'blocked', status: 400, session: S1 });
  activity.record({ path: '/v1/messages', outcome: 'upstream_error', status: 529, session: S2 });
  activity.record({ path: '/v1/messages', outcome: 'ok', status: 200, session: S2.replace(/.$/, '0') }); // not listed: not named
  activity.record({ path: '/v1/messages', outcome: 'blocked', status: 400 });
  const info: Record<string, { cwd: string; title: string }> = { [S1]: { cwd: join(homedir(), 'work', 'zebracorp-app'), title: 'Fix zebracorp login' } };
  // No stats: the sessions list is empty, the listed failures still name theirs.
  const d = createDashboard({ vault, activity, token: TOKEN, sessionInfo: (id) => info[id] });
  const snap = async (q: string) => {
    const url = new URL(`http://127.0.0.1:8787/_trustbutmask/api${q}`);
    return ((await (await d(new Request(url, { headers: page }), url)).json()) as { sessionNames: Record<string, { cwd?: string; title?: string; folder?: string }> }).sessionNames;
  };
  const hidden = await snap('');
  // folder: an opaque key of the real folder, the same however the name hides.
  assert.match(hidden[S1].folder ?? '', /^[0-9a-f]{16}$/);
  assert.deepEqual(hidden, { [S1]: { cwd: `~/work/${D1}-app`, title: `Fix ${D1} login`, folder: hidden[S1].folder }, [S2]: {} });
  assert.deepEqual((await snap('?values=1'))[S1], { cwd: '~/work/zebracorp-app', title: 'Fix zebracorp login', folder: hidden[S1].folder });
});

test('dashboard: sessions last first, a scope as its own report, folder and title masked while values hide', async () => {
  const vault = new Vault();
  vault.add('zebracorp', 'DICT', { basis: 'shape' });
  vault.add('yakfarm.test', 'DOMAIN', { basis: 'shape' });
  const S3 = '33333333-2222-4333-8444-555555555555';
  const data = {
    since: '2026-01-01T00:00:00.000Z',
    hits: { [D1]: 4, [H1]: 6 },
    sessions: {
      [S1]: { first: '2026-01-01T01:00:00.000Z', last: '2026-01-01T02:00:00.000Z', hits: { [D1]: 3, [H1]: 1 } },
      [S2]: { first: '2026-01-01T03:00:00.000Z', last: '2026-01-01T03:00:00.000Z', hits: { [H1]: 3 } },
      [S3]: { first: '2026-01-01T00:30:00.000Z', last: '2026-01-01T00:40:00.000Z', hits: { [H1]: 1 } },
    },
  };
  const app = join(homedir(), 'work', 'zebracorp-app');
  // S3 ran in a worktree of the same repository: listed under it.
  const info: Record<string, { cwd: string; title: string; root?: string; worktree?: string }> = {
    [S1]: { cwd: app, title: 'Fix zebracorp login' },
    [S3]: { cwd: join(app, '.claude', 'worktrees', 'fix-a'), title: 'Side fix', root: app, worktree: 'fix-a' },
  };
  const d = createDashboard({ vault, activity: new Activity(), token: TOKEN, stats: { data, reset() {} }, sessionInfo: (id) => info[id] });
  type Row = { label: string; value?: string; sessions: number };
  type ScopeReport = { scope: string; since: string; total: number; byKind: { kind: string; count: number }[]; top: Row[] };
  const snap = async (q: string) => {
    const url = new URL(`http://127.0.0.1:8787/_trustbutmask/api${q}`);
    return (await (await d(new Request(url, { headers: page }), url)).json()) as {
      sessions: { id: string; total: number; distinct: number; cwd?: string; title?: string; folder?: string; root?: string; worktree?: string }[];
      report: { top: Row[] };
      scopeReport: ScopeReport | null;
      labelDetail: { label: string; sessions: Record<string, number>; loose: number } | null;
    };
  };
  const hidden = await snap(`?scope=s:${S1}`);
  assert.deepEqual(hidden.sessions.map((s) => [s.id, s.total, s.distinct]), [[S2, 3, 1], [S1, 4, 2], [S3, 1, 1]]);
  assert.equal(hidden.sessions[1].cwd, `~/work/${D1}-app`);
  assert.equal(hidden.sessions[1].title, `Fix ${D1} login`);
  assert.equal(hidden.sessions[0].cwd, undefined); // no transcript found
  assert.equal(hidden.sessions[0].folder, undefined);
  assert.equal(hidden.sessions[2].root, `~/work/${D1}-app`);
  assert.equal(hidden.sessions[2].worktree, 'fix-a');
  assert.equal(hidden.sessions[2].folder, hidden.sessions[1].folder);
  assert.equal(hidden.scopeReport?.total, 4);
  assert.deepEqual(hidden.scopeReport?.byKind, [{ kind: 'DICT', count: 3 }, { kind: 'DOMAIN', count: 1 }]);
  assert.ok(hidden.scopeReport?.top.every((r) => r.value === undefined && r.sessions === 1));
  // The whole report: each value with the sessions it came up in.
  assert.deepEqual(Object.fromEntries(hidden.report.top.map((r) => [r.label, r.sessions])), { [H1]: 3, [D1]: 1 });

  const shown = await snap(`?values=1&scope=s:${S1.toUpperCase()}`);
  assert.equal(shown.sessions[1].cwd, '~/work/zebracorp-app');
  assert.equal(shown.scopeReport?.top.find((r) => r.label === D1)?.value, 'zebracorp');

  // A folder: its sessions summed, the worktree's too; since: its first.
  const folder = await snap(`?scope=f:${hidden.sessions[1].folder}`);
  assert.equal(folder.scopeReport?.total, 5);
  assert.equal(folder.scopeReport?.since, '2026-01-01T00:30:00.000Z');
  assert.deepEqual(Object.fromEntries(folder.scopeReport!.top.map((r) => [r.label, r.sessions])), { [D1]: 1, [H1]: 2 });
  // No folder known (no transcript): S2.
  assert.deepEqual((await snap('?scope=nofolder')).scopeReport?.top.map((r) => [r.label, r.sessions]), [[H1, 1]]);
  // Loose: what no session holds (a request without a session id).
  const loose = await snap('?scope=loose');
  assert.deepEqual(loose.scopeReport?.top.map((r) => [r.label, r.sessions]), [[D1, 0], [H1, 0]]);
  assert.equal(loose.scopeReport?.total, 2);

  // One value: its hits by session and those no session holds.
  assert.deepEqual((await snap(`?detail=${encodeURIComponent(H1)}`)).labelDetail, { label: H1, sessions: { [S1]: 1, [S2]: 3, [S3]: 1 }, loose: 1, src: {}, looseSrc: {} });
  assert.equal((await snap('?detail=__proto__')).labelDetail, null);

  // Unknown or malformed: no scope report, the rest as usual.
  for (const q of ['?scope=s:__proto__', '?scope=s:00000000-0000-4000-8000-000000000000', '?scope=f:0000000000000000', '?scope=f:zz', `?session=${S1}`]) {
    assert.equal((await snap(q)).scopeReport, null, q);
  }
});

test('dashboard: each value with its hits by source in the scope, unknown left out', async () => {
  const vault = new Vault();
  vault.add('zebracorp', 'DICT', { basis: 'shape' });
  vault.add('yakfarm.test', 'DOMAIN', { basis: 'shape' });
  // D1: 7 hits, 2 counted before sources were (unknown); S1 holds 3 of them, the rest no session.
  // H1: counted before sources were, all unknown.
  const data = {
    since: '2026-01-01T00:00:00.000Z',
    hits: { [D1]: 7, [H1]: 2 },
    hitSources: { [D1]: { user: 2, Read: 3 } },
    sessions: {
      [S1]: { first: '2026-01-01T01:00:00.000Z', last: '2026-01-01T02:00:00.000Z', hits: { [D1]: 3, [H1]: 1 }, src: { [D1]: { user: 1, Read: 1 } } },
      [S2]: { first: '2026-01-01T03:00:00.000Z', last: '2026-01-01T03:00:00.000Z', hits: { [D1]: 1, [H1]: 1 } },
    },
  };
  const d = createDashboard({ vault, activity: new Activity(), token: TOKEN, stats: { data, reset() {} } });
  type Row = { label: string; src?: Record<string, number> };
  const snap = async (q: string) => {
    const url = new URL(`http://127.0.0.1:8787/_trustbutmask/api${q}`);
    return (await (await d(new Request(url, { headers: page }), url)).json()) as {
      report: { top: Row[] };
      scopeReport: { top: Row[] } | null;
      labelDetail: { src: Record<string, Record<string, number>>; looseSrc: Record<string, number> } | null;
    };
  };
  const srcOf = (rows: Row[] | undefined) => Object.fromEntries((rows ?? []).map((r) => [r.label, r.src]));
  const all = await snap(`?scope=s:${S1}`);
  assert.deepEqual(srcOf(all.report.top), { [D1]: { user: 2, Read: 3 }, [H1]: undefined });
  assert.deepEqual(srcOf(all.scopeReport?.top), { [D1]: { user: 1, Read: 1 }, [H1]: undefined });
  assert.deepEqual(srcOf((await snap(`?scope=s:${S2}`)).scopeReport?.top), { [D1]: undefined, [H1]: undefined });
  // No session: what the sessions' sources leave of the whole's.
  assert.deepEqual(srcOf((await snap('?scope=loose')).scopeReport?.top), { [D1]: { user: 1, Read: 2 } });
  // One value: by session and those no session holds; one before sources were has none.
  assert.deepEqual((await snap(`?detail=${encodeURIComponent(D1)}`)).labelDetail, { label: D1, sessions: { [S1]: 3, [S2]: 1 }, loose: 3, src: { [S1]: { user: 1, Read: 1 } }, looseSrc: { user: 1, Read: 2 } });
  assert.deepEqual((await snap(`?detail=${encodeURIComponent(H1)}`)).labelDetail, { label: H1, sessions: { [S1]: 1, [S2]: 1 }, loose: 0, src: {}, looseSrc: {} });
});

test('dashboard: hiding a session folder and title never remembers anything, and hides what the rules find', async () => {
  const vault = new Vault();
  vault.add('zebra corp', 'DICT', { basis: 'shape' });
  vault.add('corp tower', 'DICT', { basis: 'shape' });
  const data = { since: '2026-01-01T00:00:00.000Z', hits: { [D1]: 1 }, sessions: { [S1]: { first: '2026-01-01T01:00:00.000Z', last: '2026-01-01T01:00:00.000Z', hits: { [D1]: 1 } } } };
  // Two values overlapping make a run mask() would remember as a new value; a title given with
  // /rename may hold what was never sent, found by the rules only.
  const info = { cwd: '/work/zebra corp tower/app', title: 'call acct-77 about zebra corp' };
  const d = createDashboard({
    vault, activity: new Activity(), token: TOKEN, stats: { data, reset() {} }, sessionInfo: () => info,
    // Like a rule that needs its context (a key name, an email's domain): it finds the value only
    // while the remembered term beside it is still there, so it has to see the text before any label.
    detect: (t) => (t.includes('acct-77 about zebra corp') ? ['acct-77'] : []),
  });
  const url = new URL('http://127.0.0.1:8787/_trustbutmask/api');
  const before = vault.slots().length;
  const got = (await (await d(new Request(url, { headers: page }), url)).json()) as { sessions: { cwd: string; title: string }[] };
  assert.equal(vault.slots().length, before);
  assert.equal(got.sessions[0].cwd, '/work/•••/app');
  assert.equal(got.sessions[0].title, `call ••• about ${D1}`);
});

test('Vault.hide: the rules see the text before any label, and overlapping places hide whole', () => {
  const vault = new Vault();
  const dom = vault.add('corp.example.com', 'DOMAIN', { basis: 'shape' });
  const dict = vault.add('zebracorp', 'DICT', { basis: 'shape' });
  const before = vault.slots().length;
  // An address at a remembered domain, never sent: found in the text as it is, hidden whole (its
  // local part would show if the domain were labelled first and the rules looked after).
  assert.equal(vault.hide('mail bob.smith@corp.example.com now', ['bob.smith@corp.example.com']), 'mail ••• now');
  // Found and known at one place: the label. Known alone: the label.
  assert.equal(vault.hide('see corp.example.com', ['corp.example.com']), `see ${dom}`);
  assert.equal(vault.hide('zebracorp and corp.example.com'), `${dict} and ${dom}`);
  // Found inside a known value (a listed domain inside a remembered email, a word inside a term): the label.
  assert.equal(vault.hide('zebracorp!', ['corp']), `${dict}!`);
  // A found value overlapping a known one without holding it: no piece of either shows.
  assert.equal(vault.hide('zebracorp-hr.example.net', ['corp-hr.example.net']), '•••');
  // Found twice, and nothing known: every place.
  assert.equal(new Vault().hide('a k-1 b k-1', ['k-1']), 'a ••• b •••');
  assert.equal(vault.slots().length, before);
});

test('sessions: folder and title from the transcript, a title the user gave first', () => {
  const dir = tempDir();
  const folder = join(dir, 'projects', '-work-app');
  mkdirSync(folder, { recursive: true });
  const line = (o: object) => JSON.stringify(o) + '\n';
  const path = join(folder, `${S1}.jsonl`);
  writeFileSync(path, line({ type: 'user', cwd: '/work/app "x"', sessionId: S1 }) + line({ type: 'ai-title', aiTitle: 'First', sessionId: S1 }));
  assert.deepEqual(readSessionInfo(path), { cwd: '/work/app "x"', title: 'First' });
  // A long transcript: the newest title is read from its end; a custom title wins.
  writeFileSync(path, line({ type: 'user', cwd: '/work/app' }) + line({ type: 'ai-title', aiTitle: 'Old' }) + line({ pad: 'x'.repeat(400_000) }) + line({ type: 'ai-title', aiTitle: 'New' }));
  assert.deepEqual(readSessionInfo(path), { cwd: '/work/app', title: 'New' });
  // A first line longer than the head read: cwd from the tail.
  writeFileSync(path, line({ type: 'user', message: 'y'.repeat(100_000) }) + line({ type: 'user', cwd: '/work/late' }));
  assert.equal(readSessionInfo(path)?.cwd, '/work/late');
  writeFileSync(path, line({ type: 'user', cwd: '/work/app' }) + line({ type: 'custom-title', customTitle: 'Mine' }) + line({ type: 'ai-title', aiTitle: 'Generated' }));
  assert.equal(readSessionInfo(path)?.title, 'Mine');

  let t = 0;
  const find = sessionFinder(() => [dir, join(dir, 'missing')], () => t);
  assert.equal(find(S1)?.title, 'Mine');
  assert.equal(find(S2), undefined);
  // A session started since: found once the index is old enough to be made again.
  writeFileSync(join(folder, `${S2}.jsonl`), line({ cwd: '/work/two' }));
  assert.equal(find(S2), undefined);
  t += 60_000;
  assert.equal(find(S2)?.cwd, '/work/two');
  // The transcript grew: read again.
  writeFileSync(path, line({ cwd: '/work/app' }) + line({ type: 'custom-title', customTitle: 'Renamed' }));
  assert.equal(find(S1)?.title, 'Renamed');
});

test('sessions: a Cowork session is named from the app\'s file, a chosen folder or else the app\'s folder', () => {
  const dir = tempDir();
  const root = join(dir, 'local-agent-mode-sessions');
  const org = join(root, 'acct', 'org');
  mkdirSync(join(org, 'short1'), { recursive: true });
  mkdirSync(join(root, 'plugin-cache', 'acct'), { recursive: true }); // the app's other folders hold no session files
  const S3 = '33333333-4444-4555-8666-777777777777';
  // The app's file holds more (an account email, the system prompt): only the id, title and folder are used.
  const email = ['someone', 'mail.example.com'].join('@');
  const file = (name: string, o: object) => writeFileSync(join(org, name), JSON.stringify({ sessionId: name, cwd: join(org, 'short1'), systemPrompt: 'x'.repeat(40_000), emailAddress: email, ...o }));
  file('local_a.json', { cliSessionId: S1, title: ' Email check ', userSelectedFolders: [] });
  file('local_b.json', { cliSessionId: S2.toUpperCase(), title: 'In a folder', userSelectedFolders: ['', '/work/chosen', '/work/other'] });
  file('local_c.json', { cliSessionId: 'not-a-uuid', title: 'Ignored' });
  writeFileSync(join(org, 'local_d.json'), '{ broken');
  writeFileSync(join(org, 'cowork_settings.json'), JSON.stringify({ cliSessionId: S3, title: 'Not a session file' }));

  let t = 0;
  const find = sessionFinder(() => [join(dir, 'missing')], () => t, () => [root, join(dir, 'gone')]);
  assert.deepEqual(find(S1), { cwd: root, title: 'Email check' });
  assert.deepEqual(find(S2), { cwd: '/work/chosen', title: 'In a folder' });
  assert.equal(find(S3), undefined);
  assert.equal(find('not-a-uuid'), undefined);

  // The app titles a session after it starts: read again once the file changed.
  t += 60_000;
  file('local_a.json', { cliSessionId: S1, title: 'Email information check', userSelectedFolders: ['/work/picked'] });
  assert.deepEqual(find(S1), { cwd: '/work/picked', title: 'Email information check' });
  // A session started since is found (the index is old enough by now); one removed is not found any more.
  file('local_e.json', { cliSessionId: S3 });
  assert.deepEqual(find(S3), { cwd: root });
  rmSync(join(org, 'local_b.json'));
  t += 60_000;
  assert.equal(find(S2), undefined);
  // A file far larger than a session file is not read, nor one that is not a regular file.
  writeFileSync(join(org, 'local_f.json'), JSON.stringify({ cliSessionId: S2, pad: 'x'.repeat(5 * 1024 * 1024) }));
  mkdirSync(join(org, 'local_g.json'));
  // A FIFO would never end a read (nothing writes to it): without the regular-file check this test hangs.
  if (process.platform !== 'win32') execFileSync('mkfifo', [join(org, 'local_i.json')]);
  t += 60_000;
  assert.equal(find(S2), undefined);

  // A file unchanged (same size and time) is not parsed again for its id: the index keeps the old one.
  // (Whole seconds: a Date put back loses the fraction of a millisecond the stamp holds.)
  const pathE = join(org, 'local_e.json');
  utimesSync(pathE, 1_700_000_000, 1_700_000_000);
  t += 60_000;
  assert.equal(find(S2), undefined); // indexes again with that time
  writeFileSync(pathE, readFileSync(pathE, 'utf8').replace(S3, S2));
  utimesSync(pathE, 1_700_000_000, 1_700_000_000);
  t += 60_000;
  assert.equal(find(S2), undefined);

  // A chosen folder that is a git worktree is put under its repository.
  const repo = join(dir, 'repo');
  const wt = join(repo, '.claude', 'worktrees', 'task');
  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'task')}\n`);
  file('local_h.json', { cliSessionId: '44444444-5555-4666-8777-888888888888', title: 'Worktree', userSelectedFolders: [wt] });
  t += 60_000;
  assert.deepEqual(find('44444444-5555-4666-8777-888888888888'), { cwd: wt, root: repo, worktree: 'task', title: 'Worktree' });

  // A Claude Code transcript under a config folder comes first.
  mkdirSync(join(dir, 'projects', '-work-app'), { recursive: true });
  writeFileSync(join(dir, 'projects', '-work-app', `${S3}.jsonl`), JSON.stringify({ cwd: '/work/app' }) + '\n');
  const both = sessionFinder(() => [dir], () => 0, () => [root]);
  assert.deepEqual(both(S3), { cwd: '/work/app' });
});

test('withSession: the latest last, once each, up to the cap; validSessionList keeps UUIDs only', () => {
  assert.equal(withSession(undefined, undefined), undefined);
  assert.deepEqual(withSession([S1, S2], S1), [S2, S1]);
  const many = Array.from({ length: SESSIONS_KEPT + 3 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const kept = many.reduce<string[] | undefined>((acc, id) => withSession(acc, id), undefined)!;
  assert.deepEqual(kept, many.slice(-SESSIONS_KEPT));
  assert.equal(sessionOf('not-a-session'), undefined);
  assert.equal(sessionOf(S1.toUpperCase()), S1);
  assert.deepEqual(validSessionList([S1, 'x', 3, null, S2]), [S1, S2]);
  assert.equal(validSessionList(['x']), undefined);
  assert.equal(validSessionList('nope'), undefined);
});

// A fake name: obviously made up, three Hangul syllables.
const NAME1 = '김가짜';
const nameModel = {
  async spans(text: string): Promise<ShadowResult> {
    return { spans: [...text.matchAll(/[가-힣]{3}/g)].map((m) => ({ s: m.index, e: m.index + 3, score: 0.9, kind: 'name' as const })) };
  },
};

test('shadow candidates keep the sessions that showed them, through the file; the proxy passes the header', async () => {
  const w = new ShadowWatch({ model: nameModel });
  w.watch([{ text: `${NAME1} 왔다`, context: 'prose' }], undefined, S1.toUpperCase());
  await w.idle();
  w.watch([{ text: `다시 ${NAME1}`, context: 'prose' }], undefined, S2);
  await w.idle();
  w.watch([{ text: `또 ${NAME1}`, context: 'prose' }], undefined, 'not-a-session');
  w.watch([{ text: `그리고 ${NAME1}`, context: 'prose' }], undefined, S1);
  await w.idle();
  assert.deepEqual(w.candidates().find((c) => c.value === NAME1)?.sessions, [S2, S1]);
  const quiet = new ShadowWatch({ model: nameModel });
  quiet.watch([{ text: `${NAME1} 왔다`, context: 'prose' }]);
  await quiet.idle();
  assert.equal('sessions' in quiet.candidates()[0], false);

  const file = new ShadowFile(join(tempDir(), 'shadow.bin'), deriveKey(randomBytes(32), 'shadow-file'));
  const base = { value: NAME1, context: 'prose' as const, score: 0.9, before: '', after: '', at: 1, last: 1, seen: 1 };
  file.save({ candidates: [{ ...base, sessions: [S1, 'x'] }, { ...base, value: '나가짜', sessions: ['x'] }], rejected: [] });
  assert.deepEqual(file.load().candidates.map((c) => c.sessions), [[S1], undefined]);

  const seen: (string | undefined)[] = [];
  const fakeFetch = (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, shadow: { watch: (_i, _a, s) => void seen.push(s) } });
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-claude-code-session-id': S1 },
    body: JSON.stringify({ model: 'claude-x', max_tokens: 10, messages: [{ role: 'user', content: `${NAME1} 님` }] }),
  }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, [S1]);
});

test('held files keep the sessions they were kept from; the dashboard passes them and the candidates\' on', async () => {
  const files = new SentFiles();
  const held = { outcome: 'shown' as const, found: { DICT: 1 }, hits: [] };
  const f = { type: 'image/png', data: Buffer.from('png').toString('base64'), key: 'k1' };
  const id = files.add(f, { ...held, src: 'Read' }, false, S1)!;
  files.add(f, held, false, S2);
  files.add(f, held, false, S1);
  files.add(f); // sent since: what was held stays
  const other = files.add({ ...f, key: 'k2' }, held)!;
  assert.deepEqual(files.held().find((x) => x.id === id)?.held.sessions, [S2, S1]);
  assert.equal(files.held().find((x) => x.id === other)?.held.sessions, undefined);

  const w = new ShadowWatch({ model: nameModel });
  w.watch([{ text: `${NAME1} 왔다`, context: 'prose', src: 'user' }], undefined, S2);
  await w.idle();
  const S3 = '33333333-2222-4333-8444-555555555555';
  const path = join(tempDir(), 'stats.json');
  const stats = new HitStats(path);
  stats.add({ [D1]: 1 }, [], [], [], S1);
  // A file left out with nothing masked: S2 on the list with no hits; a file only sent does not count.
  stats.add({}, [], [], [{ key: 'k1', outcome: 'shown' }], S2);
  stats.add({}, [], [], [{ key: 'k1', outcome: 'shown' }], S2); // counted once; the session's time moves
  stats.add({}, [], [], [{ key: 'k3', outcome: 'sent' }], '44444444-2222-4333-8444-555555555555');
  // A candidate with nothing masked: the watch tells its session (server.ts wires stats.touch).
  const touched: string[] = [];
  const w2 = new ShadowWatch({ model: nameModel, onSession: (sid) => (touched.push(sid), stats.touch(sid)) });
  w2.watch([{ text: `또 ${NAME1} 님`, context: 'prose' }], undefined, S3);
  w2.watch([{ text: 'ascii only', context: 'prose' }], undefined, S1);
  w2.watch([{ text: `다시 ${NAME1}`, context: 'prose' }], undefined, S3);
  await w2.idle();
  assert.deepEqual(touched, [S3]); // once for the burst, not once per string
  // 모두 잊기 while a later string is read: a session read before it is not told (it would come back).
  let release = () => {};
  let calls = 0;
  const told: string[] = [];
  const w3 = new ShadowWatch({
    model: { spans: async (t: string) => (++calls === 2 && (await new Promise<void>((r) => (release = r))), nameModel.spans(t)) },
    onSession: (sid) => void told.push(sid),
  });
  w3.watch([{ text: `${NAME1} 왔다`, context: 'prose' }], undefined, S1);
  w3.watch([{ text: `다시 ${NAME1}`, context: 'prose' }], undefined, S2);
  while (calls < 2) await new Promise((r) => setImmediate(r));
  w3.forgetAll();
  release();
  await w3.idle();
  assert.deepEqual(told, []);
  // Kept through a restart and through forgetting.
  const again = new HitStats(path);
  assert.deepEqual(Object.keys(again.data.sessions ?? {}).sort(), [S1, S3, S2]);
  again.setHits({});
  assert.deepEqual(Object.keys(again.data.sessions ?? {}).sort(), [S3, S2]);

  const d = createDashboard({ vault: new Vault(), activity: new Activity(), token: TOKEN, stats, sentFiles: files, shadow: { watch: w, mask: () => ({ masked: false }) } });
  const snap = async (q = '') => {
    const url = new URL(`http://127.0.0.1:8787/_trustbutmask/api${q}`);
    return (await (await d(new Request(url, { headers: page }), url)).json()) as {
      proxy: { heldFiles: { id: number; sessions?: string[]; sessionSources?: object }[] };
      shadow: { candidates: { sessions?: string[]; sessionSources?: object }[] };
      sessions: { id: string; total: number }[];
      scopeReport: { scope: string; total: number; byKind: unknown[] } | null;
      sessionNames: Record<string, object>;
    };
  };
  const s = await snap();
  assert.deepEqual(s.proxy.heldFiles.map((x) => [x.id, x.sessions]), [[other, undefined], [id, [S2, S1]]]);
  assert.deepEqual(s.shadow.candidates.map((c) => c.sessions), [[S2]]);
  // Their sources by session too: the source chips of a scoped page.
  assert.deepEqual(s.proxy.heldFiles.map((x) => x.sessionSources), [undefined, { [S1]: ['Read'] }]);
  assert.deepEqual(s.shadow.candidates.map((c) => c.sessionSources), [{ [S2]: ['user'] }]);
  // Sessions with nothing masked still show, with no hits, so their files and candidates can be chosen.
  assert.deepEqual(s.sessions.map((x) => [x.id, x.total]).sort(), [[S1, 1], [S3, 0], [S2, 0]]);
  const r = (await snap(`?scope=s:${S3}`)).scopeReport;
  assert.deepEqual([r?.scope, r?.total, r?.byKind], [`s:${S3}`, 0, []]);
  // The held files' and candidates' sessions are named for the page too.
  assert.deepEqual(Object.keys(s.sessionNames).sort(), [S1, S2].sort());
});
