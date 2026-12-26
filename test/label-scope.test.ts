// Regression tests for issues found in self-review.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { BlockedError, egressDiag, maskRequest } from '../src/mask.ts';
import { restoreMessage, restoreStream, type RestoreContext } from '../src/restore.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';
import { tempDir } from './tmp.ts';

const setup = (dictionary: string[] = []) => ({ vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary }) });
const user = (content: unknown) => ({ messages: [{ role: 'user', content }] });

test('egress block is not bypassed on retry via the ledger', () => {
  const ctx = setup();
  // Simulate a masking bug: the vault forgets to mask once.
  const realMask = ctx.vault.mask.bind(ctx.vault);
  let broken = true;
  ctx.vault.mask = (s: string) => (broken ? s : realMask(s));
  const body = user('mail hong@corp.example.com');
  assert.throws(() => maskRequest(body, ctx), BlockedError);
  broken = false;
  const r = maskRequest(body, ctx);
  assert.equal((r.body as any).messages[0].content, 'mail ⟦EMAIL_1⟧');
});

test('egress block: the diagnosis names kinds and places, never the value', () => {
  const ctx = setup(['Zentrox']);
  ctx.vault.mask = (s: string) => s; // the masking bug
  const mail = 'kim.minsu' + '@' + 'corp-mail.example.com';
  const body = {
    messages: [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: `owner ${mail} of Zentrox` }] }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Write', input: { Zentrox: 'x', meta: { type: 'zentrox', n: 1 } } }] },
    ],
  };
  const err = (() => {
    try {
      maskRequest(body, ctx);
    } catch (e) {
      return e as BlockedError;
    }
  })();
  assert.ok(err instanceof BlockedError);
  const diag = err.diag!;
  assert.match(diag, /^strings=\d+; /);
  assert.match(diag, /messages\[\]\.content\[\]\(tool_result\)\.content\[\]\(text\)\.text kinds=DICT,EMAIL len=16-63 at=\d+% before=other after=other/);
  assert.match(diag, /messages\[\]\.content\[\]\(tool_use\)\.input\.\{key\} kinds=DICT len=<16 at=0% before=edge after=edge/);
  for (const part of ['kim', 'corp-mail', 'Zentrox', 'zentrox', 'meta', 'owner']) assert.ok(!diag.includes(part), part);
  assert.ok(!err.userMessage!.includes('strings='), 'not sent back to the client');
});

test('egress diagnosis: a value glued to a label, numbers, and nothing to point at', () => {
  const v = new Vault();
  v.add('Zentrox', 'DICT', { basis: 'shape' });
  const label = v.add('Acme', 'DICT', { basis: 'shape' });
  const out = { messages: [{ role: 'user', content: [{ type: 'text', text: `${label}Zentrox` }] }] };
  assert.match(egressDiag(out, v, [`${label}Zentrox`], []), /\(text\)\.text kinds=DICT len=<16 at=\d+% before=label after=edge$/);
  assert.equal(egressDiag(out, v, [], ['DICT', 'DICT', 'RRN']), 'strings=0 numbers=DICTx2,RRN');
  assert.equal(egressDiag(out, v, ['nothing here'], []), 'strings=0 unlocated');
});

test('egress diagnosis: a type outside the API list is "(?)", even outside tool inputs (schema default)', () => {
  const v = new Vault();
  v.add('Zentrox', 'DICT', { basis: 'shape' });
  const out = {
    tools: [{ name: 'mcp', input_schema: { type: 'object', properties: { p: { type: 'string', default: { type: 'zentrox-plan', v: 'Zentrox' } } } } }],
  };
  const diag = egressDiag(out, v, ['Zentrox'], []);
  assert.match(diag, /tools\[\]\.input_schema\(object\)\.properties\.\*\(string\)\.default\(\?\)\.\* kinds=DICT/);
  assert.ok(!diag.toLowerCase().includes('zentrox'));
});

test('egress diagnosis: an escape next to a value is "other", not a letter or the edge', () => {
  const v = new Vault();
  v.add('Zentrox', 'DICT', { basis: 'shape' });
  const out = { system: 'x' };
  assert.match(egressDiag(out, v, ['line\nZentrox\tend'], []), /before=other after=other$/);
  assert.match(egressDiag(out, v, ['say "Zentrox" now'], []), /before=other after=other$/);
  assert.match(egressDiag(out, v, ['a\\Zentrox'], []), /before=other after=edge$/);
  assert.match(egressDiag(out, v, ['xZentrox'], []), /before=word after=edge$/);
});

test('egress diagnosis: one scan however many strings and known values (the proxy must not stall)', () => {
  // Known values and strings grow together: a regex per string was values × strings.
  const build = (n: number) => {
    const v = new Vault();
    for (let i = 0; i < n; i++) v.add(`zq${i}x${'k'.repeat(i % 7)}`, 'DICT', { basis: 'shape' });
    const checked = Array.from({ length: n * 7 }, (_, i) => `plain line ${i} with nothing in it`);
    checked.push('tail zq42x then');
    return { v, checked };
  };
  const { v, checked } = build(3000);
  assert.match(egressDiag({ system: 'x' }, v, checked, []), /^strings=1; /);
  assertLinear((n) => {
    const { v, checked } = build(n);
    return () => egressDiag({ system: 'x' }, v, checked, []);
  }, 3000);
});

test('out-of-scope labels in model output do not enter the scope next turn', () => {
  const ctx = setup();
  maskRequest(user('a hong@corp.example.com'), ctx); // EMAIL_1
  maskRequest(user('b kim@corp.example.com'), ctx); // EMAIL_2 (another conversation)
  const r1 = maskRequest(user('fix hong@corp.example.com'), ctx);
  assert.deepEqual([...r1.labels], ['⟦EMAIL_1⟧']);

  // Model guesses EMAIL_2 next to a legit label.
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r1.labels };
  const msg = restoreMessage({ content: [{ type: 'text', text: '⟦EMAIL_1⟧ ⟦EMAIL_2⟧' }] }, rc);
  const shown = (msg.content![0] as any).text;
  assert.equal(shown, 'hong@corp.example.com ⟦EMAIL_2⟧');

  const r2 = maskRequest(
    { messages: [{ role: 'user', content: 'fix hong@corp.example.com' }, { role: 'assistant', content: [{ type: 'text', text: shown }] }] },
    ctx,
  );
  assert.ok(!r2.labels.has('⟦EMAIL_2⟧'), 'guessed label must stay out of scope');
});

test('in-scope labels left unrestored by policy are sent back as the model wrote them', () => {
  const ctx = setup();
  const r1 = maskRequest(user('DB_PASSWORD=Tr0ub4dor-x9'), ctx);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r1.labels };
  const msg = restoreMessage({ content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'echo ⟦SECRET_1⟧' } }] }, rc);
  const r2 = maskRequest({ messages: [{ role: 'assistant', content: msg.content }] }, ctx);
  assert.equal((r2.body as any).messages[0].content[0].input.command, 'echo ⟦SECRET_1⟧', 'not rewritten to a LITERAL');
});

test('labels inside thinking blocks do not widen the scope', () => {
  const ctx = setup();
  maskRequest(user('kim@corp.example.com'), ctx); // EMAIL_1
  const r = maskRequest({ messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: 'maybe ⟦EMAIL_1⟧', signature: 's' }] }] }, ctx);
  assert.equal(r.labels.size, 0);
});

test('mailto: addresses are detected', () => {
  const d = new Detector();
  assert.deepEqual(d.detect('<a href="mailto:hong@corp.example.com">'), [{ kind: 'EMAIL', basis: 'shape', value: 'hong@corp.example.com' }]);
  assert.deepEqual(d.detect('email:hong@corp.example.com'), [{ kind: 'EMAIL', basis: 'shape', value: 'hong@corp.example.com' }]);
});

test('an "id" field inside tool input is still masked', () => {
  const ctx = setup();
  const body = { messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__crm__get', input: { id: 'hong@corp.example.com' } }] }] };
  const out = (maskRequest(body, ctx).body as any).messages[0].content[0];
  assert.equal(out.id, 'toolu_1');
  assert.equal(out.input.id, '⟦EMAIL_1⟧');
});

test('tool names masked by the dictionary go out as -KIND_N- and are restored in tool_use', async () => {
  const ctx = setup(['acme']);
  const r = maskRequest({ tools: [{ name: 'mcp__acme__search' }], messages: [{ role: 'user', content: 'hi' }] }, ctx);
  const sent = (r.body as any).tools[0].name as string;
  assert.match(sent, /^mcp__-DICT_\d+-__search$/); // the API's ^[a-zA-Z0-9_-]{1,128}$
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  const label = String.fromCodePoint(0x27e6) + sent.slice(6, -9) + String.fromCodePoint(0x27e7);

  for (const name of [sent, `mcp__${label}__search`]) {
    const msg = restoreMessage({ content: [{ type: 'tool_use', id: 't', name, input: {} }] }, rc);
    assert.equal((msg.content![0] as any).name, 'mcp__acme__search');
  }
  // Only labels sent in this request: the same shape otherwise is a real name.
  const other = restoreMessage({ content: [{ type: 'tool_use', id: 't', name: 'x-DICT_99-y', input: {} }] }, rc);
  assert.equal((other.content![0] as any).name, 'x-DICT_99-y');

  const sse =
    `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: sent, input: {} } })}\n\n` +
    `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`;
  const out = await new Response(new Response(sse).body!.pipeThrough(restoreStream(rc))).text();
  assert.ok(out.includes('"name":"mcp__acme__search"'));
});

test('vault survives a restart with the same labels (encrypted file)', async () => {
  const { mkdtempSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { randomBytes } = await import('node:crypto');
  const { VaultFile } = await import('../src/store.ts');
  const { createProxy } = await import('../src/proxy.ts');

  const path = join(tempDir('trustbutmask-'), 'vault.bin');
  const key = randomBytes(32);
  const sent: any[] = [];
  const fetch = (async (_u: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ input_tokens: 1 });
  }) as typeof globalThis.fetch;
  const call = (p: ReturnType<typeof createProxy>, content: string) =>
    p.handle(new Request('http://127.0.0.1/v1/messages/count_tokens', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));

  await call(createProxy({ upstream: 'https://x.test', fetch, log: () => {}, store: new VaultFile(path, key) }), 'DB_PASSWORD=Canary-Pw-7731xq kim@corp.example.com');
  assert.ok(!readFileSync(path).includes('Canary-Pw-7731xq'), 'file is encrypted');

  // After restart the value appears with no context (e.g. from a memory file).
  await call(createProxy({ upstream: 'https://x.test', fetch, log: () => {}, store: new VaultFile(path, key) }), 'note: `Canary-Pw-7731xq` was used');
  assert.equal(sent[1].messages[0].content, 'note: `⟦SECRET_1⟧` was used');
  assert.throws(() => new VaultFile(path, randomBytes(32)).load(), 'wrong key fails');
});

test('every place that names a tool gets the same API-safe form', () => {
  const ctx = setup(['acme']);
  const tool = 'mcp__acme__search';
  const r = maskRequest(
    {
      tools: [{ name: tool, input_schema: { type: 'object' }, defer_loading: true }],
      tool_choice: { type: 'tool', name: tool },
      context_management: { edits: [{ type: 'clear_tool_uses_20250919', exclude_tools: [tool] }] },
      messages: [
        { role: 'user', content: 'find acme' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'ToolSearch', input: { query: 'acme', name: tool } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'tool_reference', tool_name: tool }] }] },
        { role: 'system', content: [{ type: 'tool_addition', tool: { type: 'tool_reference', name: tool }, tool_definition: { definition: { name: tool, input_schema: {} } } }] },
      ],
    },
    ctx,
  );
  const b = r.body as any;
  const sent = b.tools[0].name as string;
  assert.match(sent, /^mcp__-DICT_\d+-__search$/);
  const names = [
    b.tool_choice.name,
    b.context_management.edits[0].exclude_tools[0],
    b.messages[2].content[0].content[0].tool_name,
    b.messages[3].content[0].tool.name,
    b.messages[3].content[0].tool_definition.definition.name,
  ];
  assert.deepEqual(names, names.map(() => sent));
  // Tool input and plain text keep the label as it is.
  const label = String.fromCodePoint(0x27e6) + sent.slice(6, -9) + String.fromCodePoint(0x27e7);
  assert.equal(b.messages[1].content[0].input.name, `mcp__${label}__search`);
  assert.equal(b.messages[0].content, `find ${label}`);
});

test('a -KIND_N- not sent in this request does not swallow the next one', () => {
  const ctx = setup(['acme']);
  const r = maskRequest({ tools: [{ name: 'get-V_2acme' }], messages: [{ role: 'user', content: 'hi' }] }, ctx);
  const sent = (r.body as any).tools[0].name as string;
  assert.match(sent, /^get-V_2-DICT_\d+-$/);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  const msg = restoreMessage({ content: [{ type: 'tool_use', id: 't', name: sent, input: {} }] }, rc);
  assert.equal((msg.content![0] as any).name, 'get-V_2acme');
});

// Labels assembled here: label-shaped text in a tool input is stopped by the label-guard hook.
const label = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;

test('a value beside the text of its own label is in scope, on the first turn and when sent again', () => {
  // A note, a log or a transcript that quotes a label next to the value it stands for. The quoted
  // text goes as a LITERAL and the value as the label; the label counted as "text the client
  // sent" and stayed out of scope, so the reply's label came back unrestored.
  const ctx = setup();
  const mail = 'kim.minsu' + '@' + 'corp-mail.example.com';
  const body = user(`contact ${mail} (shown to the model as ${label('EMAIL', 1)})`);
  for (const turn of ['first', 'again from the ledger']) {
    const r = maskRequest(body, ctx);
    assert.equal((r.body as any).messages[0].content, `contact ${label('EMAIL', 1)} (shown to the model as ${label('LITERAL', 1)})`, turn);
    assert.deepEqual([...r.labels].sort(), [label('EMAIL', 1), label('LITERAL', 1)], turn);
    const msg = restoreMessage({ content: [{ type: 'text', text: `mail ${label('EMAIL', 1)}` }] }, { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels });
    assert.equal((msg.content![0] as any).text, `mail ${mail}`, turn);
  }
  // The model repeating the client's string whole, as it was sent: the reply restores to that
  // string, and recording it must not turn the string into text the model made up.
  const sent = `contact ${label('EMAIL', 1)} (shown to the model as ${label('LITERAL', 1)})`;
  const echo = restoreMessage({ content: [{ type: 'text', text: sent }] }, { vault: ctx.vault, ledger: ctx.ledger, labels: maskRequest(body, ctx).labels });
  assert.equal((echo.content![0] as any).text, (body as any).messages[0].content);
  assert.deepEqual([...maskRequest(body, ctx).labels].sort(), [label('EMAIL', 1), label('LITERAL', 1)], 'after the model repeated it');
  // The text of a label alone stands for no value: not in scope.
  const other = setup();
  maskRequest(user(`x ${mail}`), other); // EMAIL_1, in another conversation
  const quoted = maskRequest(user(`the log says ${label('EMAIL', 1)}`), other);
  assert.deepEqual([...quoted.labels], [label('LITERAL', 1)]);
});

test('a label the model wrote out and the client sends back stays out of scope, with its LITERAL beside it too', () => {
  // Text the model wrote (the ledger's record) is sent back as written. A label left unrestored in
  // it is only text there, even next to the LITERAL of that same text: the looser rule above is
  // for what this proxy masked itself, or a string from one conversation would put the label into
  // the scope of another that never held the value.
  const ctx = setup();
  const secret = 'Zq7mT2x' + 'Lp9vRk4wHn8c';
  const first = maskRequest(user(`DB_PASSWORD=${secret} (the model sees ${label('SECRET', 1)})`), ctx);
  assert.deepEqual([...first.labels].sort(), [label('LITERAL', 1), label('SECRET', 1)]);
  // Bash: the secret's label is not restored, the LITERAL is (to the text of that label).
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: first.labels };
  const reply = restoreMessage({ content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: `echo ${label('SECRET', 1)} ${label('LITERAL', 1)}` } }] }, rc);
  const command = (reply.content![0] as any).input.command;
  assert.equal(command, `echo ${label('SECRET', 1)} ${label('SECRET', 1)}`);
  // Another conversation holding that same command and not the value.
  const later = maskRequest({ messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'u', name: 'Bash', input: { command } }] }] }, ctx);
  assert.equal((later.body as any).messages[0].content[0].input.command, `echo ${label('SECRET', 1)} ${label('LITERAL', 1)}`, 'sent back as the model wrote it');
  assert.ok(!later.labels.has(label('SECRET', 1)));
});
