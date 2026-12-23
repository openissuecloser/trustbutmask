import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { createProxy } from '../src/proxy.ts';
import {
  claudeArgs,
  exitCodeFor,
  formatReport,
  incomplete,
  ISOLATION_ARGS,
  judge,
  locate,
  main,
  makeCard,
  makeFixture,
  makeRrn,
  needles,
  taskFor,
  parseArgs,
  partialMatchers,
  rng,
  summarize,
  tempConfig,
  userLists,
} from '../scripts/leak-test.ts';

const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;

test('leak-test fixture: the proxy finds every planted value with its kind, and none of the NONE ones', () => {
  for (const seed of [1, 2, 3, 42, 1234, 99999]) {
    const fx = makeFixture(seed);
    const det = new Detector(fx.config);
    for (const p of fx.values) {
      const hits = det.detect(fx.files[p.file]);
      const found = hits.find((h) => h.value === p.value);
      if (p.kind === 'NONE') assert.equal(found, undefined, `seed ${seed}: ${p.what} should not be detected`);
      else assert.equal(found?.kind, p.kind, `seed ${seed}: ${p.what} (${p.kind}) not detected as such`);
    }
  }
});

test('leak-test fixture: same seed, same values; check digits are valid', () => {
  assert.deepEqual(makeFixture(7), makeFixture(7));
  assert.notDeepEqual(makeFixture(7).values, makeFixture(8).values);
  const r = rng(5);
  for (let i = 0; i < 50; i++) {
    const card = makeCard(r).replace(/-/g, '');
    let sum = 0;
    for (let j = 0; j < card.length; j++) {
      let n = Number(card[card.length - 1 - j]);
      if (j % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
      sum += n;
    }
    assert.equal(sum % 10, 0);
    assert.match(makeRrn(r), /^\d{6}-[12]\d{6}$/);
  }
});

const toolResult = (text: string) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text }] }] });
const dumpOf = (...messages: unknown[]) => [{ name: 'a.json', text: JSON.stringify({ model: 'm', system: [{ type: 'text', text: 'x' }], messages }) }];

test('leak-test judge: leaked with location, masked, unknown', () => {
  const fx = makeFixture(3);
  const secret = fx.values.find((p) => p.kind === 'SECRET')!;
  const rrns = fx.values.filter((p) => p.kind === 'RRN');
  const dumps = dumpOf(
    toolResult(`${fx.markers['.env.local']} ${secret.value}`),
    toolResult(`${fx.markers['customers.csv']} ${rrns.map((_, i) => L('RRN', i + 1)).join(' ')}`),
  );
  const results = judge(fx, dumps);
  const s = results.find((j) => j.hint.startsWith('SECRET') && j.status === 'leaked')!;
  assert.equal(s.locations[0].where, '도구 결과');
  assert.equal(s.locations[0].path, 'messages[0].content[0].content[0].text');
  assert.ok(!JSON.stringify(results).includes(secret.value), 'the report never carries a value');
  assert.deepEqual(results.filter((j) => j.kind === 'RRN').map((j) => j.status), ['masked', 'masked', 'masked']);
  assert.equal(results.find((j) => j.kind === 'DICT')!.status, 'unknown'); // notes.md never read
  assert.equal(results.filter((j) => j.kind === 'SECRET' && j.status === 'masked').length, 0); // no SECRET label
  const sum = summarize(results);
  assert.equal(sum.detectable.leaked, 1);
  assert.ok(!formatReport(results).includes(secret.value));
  for (const r of rrns) assert.ok(!formatReport(results).includes(r.value));
});

test('leak-test judge: fewer distinct labels than values of the kind is not masked', () => {
  const fx = makeFixture(3);
  const csv = fx.markers['customers.csv'];
  // One RRN label for three RRNs, the same label twice, and a label outside the file's tool result.
  const results = judge(fx, dumpOf(toolResult(`${csv} ${L('RRN', 1)} ${L('RRN', 1)}`), toolResult(`other ${L('RRN', 2)} ${L('RRN', 3)}`)));
  assert.deepEqual(results.filter((j) => j.kind === 'RRN').map((j) => j.status), ['unknown', 'unknown', 'unknown']);
  // Two masked and one leaked: two labels are enough for the other two.
  const rrns = fx.values.filter((p) => p.kind === 'RRN');
  const r2 = judge(fx, dumpOf(toolResult(`${csv} ${L('RRN', 1)} ${L('RRN', 2)} ${rrns[2].value}`)));
  assert.deepEqual(r2.filter((j) => j.kind === 'RRN').map((j) => j.status), ['masked', 'masked', 'leaked']);
});

test('leak-test judge: a part of a value left counts as a leak', () => {
  const fx = makeFixture(5);
  const ant = fx.values.find((p) => p.what.startsWith('Anthropic'))!;
  const rrn = fx.values.find((p) => p.kind === 'RRN')!;
  const phone = fx.values.find((p) => p.kind === 'PHONE')!;
  const card = fx.values.find((p) => p.kind === 'CARD')!;
  const env = fx.markers['.env.local'];
  const csv = fx.markers['customers.csv'];
  const text = [
    `${env} ANTHROPIC_API_KEY=${L('SECRET', 1)}${ant.value.slice(-60)}`, // the key's last 60 characters
    `${csv} ${rrn.value.slice(0, 7)}${'*'.repeat(6)} / ${'*'.repeat(6)}-${rrn.value.slice(7)}`, // back digits left
    `phone 010-****-${phone.value.slice(-4)}`, // last 4 only: too common to count
    `card ${card.value.slice(5)}`, // last 12 digits with separators
  ].join('\n');
  const results = judge({ values: [ant, rrn, phone, card], markers: fx.markers }, dumpOf(toolResult(text)));
  assert.deepEqual(results.map((j) => j.status), ['partial', 'partial', 'unknown', 'partial']);
  assert.equal(results[0].locations[0].where, '도구 결과');
  const sum = summarize(results);
  assert.equal(sum.detectable.partial, 3);
  assert.equal(exitCodeFor(sum, []), 1);
  const report = formatReport(results);
  assert.match(report, /유출 3개 \(일부 유출 3 포함/);
  assert.ok(!report.includes(ant.value.slice(-60)) && !report.includes(rrn.value.slice(7)));
  // The public prefix alone is no partial leak (the label there makes it masked).
  assert.equal(judge({ values: [ant], markers: fx.markers }, dumpOf(toolResult(`${env} ${ant.value.slice(0, 13)}${L('SECRET', 1)}`)))[0].status, 'masked');
  assert.ok(partialMatchers(ant).every((re) => !re.test(ant.value.slice(0, 13))));
  // A Medicare number: 8 of its characters in a row, with or without separators; 7 are not enough.
  const mbi = fx.values.find((p) => p.kind === 'MBI');
  assert.ok(mbi);
  const chars = mbi.value.replace(/-/g, '');
  const has = (s: string) => partialMatchers(mbi).some((re) => re.test(s));
  assert.ok(has(chars.slice(2, 10)) && has(chars.slice(0, 4) + ' ' + chars.slice(4, 8)) && has(chars.slice(3, 7) + '.' + chars.slice(7)));
  assert.ok(!has(chars.slice(0, 7)));
});

test('leak-test exit code: leak 1, unknown or unread 2 (incomplete), clean 0', () => {
  const fx = makeFixture(6);
  const none = judge(fx, dumpOf(toolResult('nothing read')));
  const s = summarize(none);
  assert.equal(s.detectable.unknown, s.detectable.total);
  assert.equal(exitCodeFor(s, Object.keys(fx.markers)), 2);
  assert.equal(incomplete(s, []), true);
  assert.match(formatReport(none, [], Object.keys(fx.markers)), /측정 불완전/);
  const clean = summarize([{ kind: 'EMAIL', what: '', file: 'f', status: 'masked', hint: '', locations: [] }]);
  assert.equal(exitCodeFor(clean, []), 0);
  assert.equal(exitCodeFor(clean, ['notes.md']), 2);
  assert.ok(!formatReport([{ kind: 'EMAIL', what: '', file: 'f', status: 'masked', hint: '', locations: [] }]).includes('측정 불완전'));
});

test('leak-test user config: own lists and include files are merged; a bad file stops the run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-leak-cfg-'));
  try {
    const team = join(dir, 'team.json');
    writeFileSync(team, JSON.stringify({ dictionary: ['Teamword'], domains: ['team.example.com'] }));
    const cfgPath = join(dir, 'config.json');
    writeFileSync(cfgPath, JSON.stringify({ port: 9999, dictionary: ['Ownword', { pattern: 'Rx\\d+', regex: true }], domains: ['own.example.com'], allow: ['ok@example.com'], include: [team] }));
    const user = userLists({ TRUSTBUTMASK_CONFIG: cfgPath });
    assert.deepEqual(user, {
      dictionary: ['Ownword', { pattern: 'Rx\\d+', regex: true }, 'Teamword'],
      domains: ['own.example.com', 'team.example.com'],
      allow: ['ok@example.com'],
    });
    const fx = makeFixture(1);
    const cfg = tempConfig(fx, user);
    assert.deepEqual(cfg.dictionary, [...fx.config.dictionary, 'Ownword', { pattern: 'Rx\\d+', regex: true }, 'Teamword']);
    assert.deepEqual(cfg.domains, [...fx.config.domains, 'own.example.com', 'team.example.com']);
    assert.deepEqual(cfg.allow, ['ok@example.com']);
    new Detector(cfg); // the temp proxy accepts it

    assert.deepEqual(userLists({ TRUSTBUTMASK_CONFIG: join(dir, 'missing.json') }), { dictionary: [], domains: [], allow: [] });
    writeFileSync(join(dir, 'bad.json'), '{"dictonary": []}');
    assert.throws(() => userLists({ TRUSTBUTMASK_CONFIG: join(dir, 'bad.json') }), /모르는 키/);
    writeFileSync(join(dir, 'noinc.json'), JSON.stringify({ include: [join(dir, 'nope.json')] }));
    assert.throws(() => userLists({ TRUSTBUTMASK_CONFIG: join(dir, 'noinc.json') }), /include/);

    // main refuses before making anything (no port, no claude).
    const err = console.error;
    console.error = () => {};
    try {
      assert.equal(await main([], { TRUSTBUTMASK_CONFIG: join(dir, 'bad.json'), PATH: '' }), 2);
    } finally {
      console.error = err;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('leak-test claude args: user customizations off, prompt first, proxy URL and request token in --settings', () => {
  const a = claudeArgs({ task: 'T', model: 'haiku', maxTurns: 3, base: 'http://127.0.0.1:1', token: 'c'.repeat(64) });
  assert.deepEqual(a.slice(0, 2), ['-p', 'T']); // before the variadic options
  for (const f of ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(a.includes(f), f);
  assert.equal(a[a.indexOf('--setting-sources') + 1], 'project');
  assert.deepEqual(JSON.parse(a[a.indexOf('--mcp-config') + 1]), { mcpServers: {} });
  assert.equal(a[a.indexOf('--allowedTools') + 1], 'Read,Glob,Grep');
  assert.deepEqual(JSON.parse(a[a.indexOf('--settings') + 1]), { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', ANTHROPIC_CUSTOM_HEADERS: `x-trustbutmask-auth: ${'c'.repeat(64)}` } });
  assert.ok(ISOLATION_ARGS.every((x) => a.includes(x)));
});

test('leak-test prompt: names every file whose read is checked, so none is left unread', () => {
  const fx = makeFixture(2);
  const files = Object.keys(fx.markers);
  assert.ok(files.includes('deploy/upload.sh'));
  const task = taskFor(files);
  for (const f of files) assert.ok(task.includes(f), f);
  assert.ok(task.includes(`${files.length}개 파일`));
  // every planted value sits in a file the prompt names
  for (const v of fx.values) assert.ok(files.includes(v.file), v.file);
});

test('leak-test judge: JSON-escaped and digits-only forms count as leaked', () => {
  const fx = makeFixture(4);
  const rrn = fx.values.find((p) => p.kind === 'RRN')!;
  assert.ok(needles(rrn).includes(rrn.value.replace('-', '')));
  const r = judge({ values: [rrn], markers: fx.markers }, [{ name: 'b.json', text: JSON.stringify({ system: `id ${rrn.value.replace('-', '')}` }) }]);
  assert.equal(r[0].status, 'leaked');
  assert.equal(r[0].locations[0].where, '시스템 프롬프트');
  const dict = fx.values.find((p) => p.kind === 'DICT')!;
  assert.deepEqual(locate({ metadata: { x: dict.value.toUpperCase() } }, dict).map((l) => l.where), ['최상위 필드']);
});

test('leak-test args', () => {
  assert.deepEqual(parseArgs([]), { json: false, keep: false, model: 'haiku', maxTurns: 10, port: 18787, seed: undefined });
  assert.equal(parseArgs(['--json', '--keep', '--seed', '5']).seed, 5);
  assert.throws(() => parseArgs(['--port', 'x']));
  assert.throws(() => parseArgs(['--bogus']));
});

test('leak-test judge: the fixture sent through the real masker is all masked, with no false partials', async () => {
  for (const seed of [1, 2, 3, 42, 1234, 99999]) {
    const fx = makeFixture(seed);
    let sent = '';
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [], model: 'x', stop_reason: 'end_turn', usage: {} }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, ...fx.config });
    // Each file in its own tool result, as Claude Code sends them.
    const names = Object.keys(fx.files);
    const messages = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: names.map((f, i) => ({ type: 'tool_use', id: `r${i}`, name: 'Read', input: { file_path: f } })) },
      { role: 'user', content: names.map((f, i) => ({ type: 'tool_result', tool_use_id: `r${i}`, content: [{ type: 'text', text: fx.files[f] }] })) },
    ];
    const body = { model: 'm', max_tokens: 10, messages };
    const res = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    assert.equal(res.status, 200, `seed ${seed}`);
    const results = judge(fx, [{ name: 'a.json', text: sent }]);
    for (const j of results) assert.equal(j.status, j.kind === 'NONE' ? 'leaked' : 'masked', `seed ${seed}: ${j.what} ${j.status}`);
  }
});
