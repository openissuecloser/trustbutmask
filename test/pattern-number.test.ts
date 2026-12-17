// Regex dictionary/allow entries, and JSON numbers that are known values.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';

const L = (kind: string, n: number) => `⟦${kind}_${n}⟧`;
// Fake RRN with a valid checksum (unhyphenated ones need it), built so scanners skip it.
const RRN = ((b: string) => b + ((11 - ([...b].reduce((a, c, i) => a + Number(c) * [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5][i], 0) % 11)) % 10))('900101123456');

test('regex dictionary entry masks format-only IDs as DICT', () => {
  const d = new Detector({ dictionary: ['Falcon', { pattern: 'CUST-\\d{6}', regex: true }] });
  const hits = d.detect('order CUST-123456 and CUST-654321 for Falcon, not CUST-12').map((h) => `${h.kind}:${h.value}`);
  assert.deepEqual(hits.sort(), ['DICT:CUST-123456', 'DICT:CUST-654321', 'DICT:Falcon']);
});

test('regex dictionary: case-sensitive unless (?i:...), object without regex is a literal', () => {
  const d = new Detector({ dictionary: [{ pattern: 'TKT-\\d+', regex: true }, { pattern: '(?i:emp)#\\d{4}', regex: true }, { pattern: 'a.b' }] });
  const v = (s: string) => d.detect(s).map((h) => h.value);
  assert.deepEqual(v('tkt-1 TKT-2'), ['TKT-2']);
  assert.deepEqual(v('EMP#1234 emp#5678'), ['EMP#1234', 'emp#5678']);
  assert.deepEqual(v('axb a.b'), ['a.b']);
});

test('malformed entries fail at startup instead of matching as literals', () => {
  for (const e of [{ pattern: 'CUST-\\d{6}', regex: 'true' }, { pattern: 'x', regex: 1 }, { pattern: 'x', regx: true }, { regex: true }, null, 5, ['x']]) {
    assert.throws(() => new Detector({ dictionary: [e as any] }), /dictionary 항목이 잘못됐습니다/, JSON.stringify(e));
    assert.throws(() => new Detector({ allow: [e as any] }), /allow 항목이 잘못됐습니다/, JSON.stringify(e));
  }
  assert.throws(() => new Detector({ dictionary: 'Falcon' as any }), /dictionary에는 배열을 써야/);
  assert.doesNotThrow(() => new Detector({ dictionary: [{ pattern: 'Falcon', regex: false }] }));
});

test('an unbalanced allow regex cannot escape the whole-value anchors', () => {
  assert.throws(() => new Detector({ allow: [{ pattern: 'x)|(.*', regex: true }] }), /allow 정규식.*잘못됐습니다/);
  assert.throws(() => new Detector({ allow: [{ pattern: 'x)|(?:.*', regex: true }] }), /allow 정규식.*잘못됐습니다/);
});

test('invalid regex entries fail at startup', () => {
  assert.throws(() => new Detector({ dictionary: [{ pattern: '(', regex: true }] }), /dictionary 정규식.*잘못됐습니다/);
  assert.throws(() => new Detector({ allow: [{ pattern: '[', regex: true }] }), /allow 정규식.*잘못됐습니다/);
  assert.throws(() => new Detector({ dictionary: [{ pattern: '', regex: true }] }), /dictionary 정규식.*잘못됐습니다/);
});

test('regex allow entry exempts only whole-value matches', () => {
  const d = new Detector({ allow: [{ pattern: 'qa\\d+@corp-mail\\.example\\.net', regex: true }, { pattern: 'test', regex: true }] });
  const v = (s: string) => d.detect(s).map((h) => h.value);
  assert.deepEqual(v('mail qa1@corp-mail.example.net or qa2@corp-mail.example.net'), []);
  assert.deepEqual(v('mail boss@corp-mail.example.net'), ['boss@corp-mail.example.net']);
  // "test" must not exempt a value that merely contains it
  assert.deepEqual(v('mail test@corp-mail.example.net'), ['test@corp-mail.example.net']);
});

const setup = () => ({ vault: new Vault(), ledger: new Ledger(), detector: new Detector() });

const toolReq = (text: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  model: 'claude-x',
  max_tokens: 32000,
  ...extra,
  messages: [
    { role: 'user', content: [{ type: 'text', text }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input }] },
  ],
});

test('a number that is a known value is masked as a label string', () => {
  const ctx = setup();
  const r = maskRequest(toolReq(`rrn ${RRN}`, { rrn: Number(RRN), count: 3 }), ctx);
  const b = r.body as any;
  assert.deepEqual(b.messages[1].content[0].input, { rrn: L('RRN', 1), count: 3 });
  assert.ok(r.labels.has(L('RRN', 1)));
  assert.equal(b.max_tokens, 32000);
});

test('a number alone is detected when its whole value matches a rule', () => {
  const ctx = setup();
  const r = maskRequest(toolReq('hi', { rrn: Number(RRN) }), ctx);
  assert.equal((r.body as any).messages[1].content[0].input.rrn, L('RRN', 1));
});

test('numbers containing a known value, top-level numbers and protocol numbers are untouched', () => {
  const ctx = setup();
  ctx.vault.add('32000', 'DICT', { basis: 'shape' });
  ctx.vault.add('1234', 'DICT', { basis: 'shape' });
  const r = maskRequest(toolReq('hi', { n: 912345, budget: 32000 }, { thinking: { type: 'enabled', budget_tokens: 1234 } }), ctx);
  const b = r.body as any;
  assert.equal(b.max_tokens, 32000, 'top level');
  assert.equal(b.thinking.budget_tokens, 1234, 'nested protocol number');
  assert.equal(b.messages[1].content[0].input.n, 912345, 'partial match');
  assert.equal(b.messages[1].content[0].input.budget, L('DICT', 1), 'whole match in tool input');
});

test('ledger: a number sent unchanged stays unchanged after its value is learned (cache)', () => {
  const ctx = setup();
  const first = toolReq('hi', { id: 777001 });
  const r1 = maskRequest(first, ctx);
  assert.equal((r1.body as any).messages[1].content[0].input.id, 777001);
  ctx.vault.add('777001', 'DICT', { basis: 'shape' });
  const r2 = maskRequest(first, ctx);
  assert.equal((r2.body as any).messages[1].content[0].input.id, 777001);
  assert.equal(r2.stats.postHoc, 1);
});

test('protocol numbers outside tool inputs are never masked (schemas, citations, thinking)', () => {
  const ctx = setup();
  ctx.vault.add('60000', 'DICT', { basis: 'shape' });
  ctx.vault.add('31999', 'DICT', { basis: 'shape' });
  ctx.vault.add('12345', 'DICT', { basis: 'shape' });
  const body = {
    model: 'claude-x',
    max_tokens: 1000,
    thinking: { type: 'enabled', budget_tokens: 31999 },
    tools: [{ name: 'T', description: 'd', input_schema: { type: 'object', properties: { n: { type: 'integer', maximum: 60000 } } } }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok', citations: [{ type: 'char_location', start_char_index: 12345, end_char_index: 60000 }] }] },
    ],
  };
  const b = maskRequest(body, ctx).body as any;
  assert.equal(b.thinking.budget_tokens, 31999);
  assert.equal(b.tools[0].input_schema.properties.n.maximum, 60000);
  const cited = body.messages[1].content[0];
  assert.ok('citations' in cited);
  assert.deepEqual(b.messages[1].content[0].citations[0], cited.citations[0]);
});

test('a negative known number is masked with its sign', () => {
  const ctx = setup();
  const r = maskRequest(toolReq(`rrn ${RRN}`, { a: -Number(RRN), b: Number(RRN) * 10 }), ctx);
  const input = (r.body as any).messages[1].content[0].input;
  assert.equal(input.a, '-' + L('RRN', 1));
  assert.equal(input.b, Number(RRN) * 10, 'extra digits: a different number, left as is');
});

test('ledger: a number sent as-is in one tool call is masked in another call once known', () => {
  const ctx = setup();
  maskRequest(toolReq('hi', { acct: 777002 }), ctx);
  ctx.vault.add('777002', 'DICT', { basis: 'shape' });
  const other = toolReq('hi', { other: 777002 });
  (other.messages[1].content[0] as any).id = 'toolu_2';
  assert.equal((maskRequest(other, ctx).body as any).messages[1].content[0].input.other, L('DICT', 1));
  // the original call is resent unchanged (cache)
  assert.equal((maskRequest(toolReq('hi', { acct: 777002 }), ctx).body as any).messages[1].content[0].input.acct, 777002);
});

test('id-less tool_use calls do not share number ledger entries', () => {
  const ctx = setup();
  const noId = (input: Record<string, unknown>) => {
    const r = toolReq('hi', input);
    delete (r.messages[1].content[0] as any).id;
    return r;
  };
  maskRequest(noId({ a: 777003 }), ctx);
  ctx.vault.add('777003', 'DICT', { basis: 'shape' });
  assert.equal((maskRequest(noId({ b: 777003 }), ctx).body as any).messages[1].content[0].input.b, L('DICT', 1));
});

test('number and string ledger keys cannot collide', () => {
  const ctx = setup();
  // a text leaf shaped like an old-style number key, sent as-is before the number is known
  maskRequest(toolReq('\u0000num:toolu_1\u0000777004', {}), ctx);
  ctx.vault.add('777004', 'DICT', { basis: 'shape' });
  assert.equal((maskRequest(toolReq('hi', { n: 777004 }), ctx).body as any).messages[1].content[0].input.n, L('DICT', 1));
});

test('server tool inputs keep their numbers (API-validated); strings are still masked', () => {
  const ctx = setup();
  ctx.vault.add('777005', 'DICT', { basis: 'shape' });
  const body = {
    model: 'claude-x',
    max_tokens: 100,
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'x 777005', n: 777005 } }] },
    ],
  };
  const input = (maskRequest(body, ctx).body as any).messages[1].content[0].input;
  assert.equal(input.n, 777005);
  assert.equal(input.query, `x ${L('DICT', 1)}`);
});

test('allow regexes may use lookarounds inside the value', () => {
  const d = new Detector({ allow: [{ pattern: '(?!qa-admin)qa[\\w-]+@corp-mail\\.example\\.net', regex: true }] });
  const v = (s: string) => d.detect(s).map((h) => h.value);
  assert.deepEqual(v('mail qa-bot@corp-mail.example.net'), []);
  assert.deepEqual(v('mail qa-admin@corp-mail.example.net'), ['qa-admin@corp-mail.example.net']);
  assert.doesNotThrow(() => new Detector({ dictionary: [{ pattern: '(?<=ID:)\\d+', regex: true }] }));
});

test('unknown future *tool_use types get their numbers masked like client tools', () => {
  const ctx = setup();
  ctx.vault.add('777006', 'DICT', { basis: 'shape' });
  const r = toolReq('hi', { n: 777006 });
  (r.messages[1].content[0] as any).type = 'future_tool_use';
  assert.equal((maskRequest(r, ctx).body as any).messages[1].content[0].input.n, L('DICT', 1));
});
