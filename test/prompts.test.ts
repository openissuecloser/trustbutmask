import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HARNESS, notTyped, typedPrompts } from '../src/prompts.ts';
import { NOTE_START } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import type { Slot } from '../src/vault.ts';

// Request shapes as Claude Code 2.1.358 sends them (src/prompts.ts), with made-up text.
const MAIN_BETA = 'oauth-2025-04-20,interleaved-thinking-2025-05-14,claude-code-20250219,effort-2025-11-24';
const SIDE_BETA = 'oauth-2025-04-20,interleaved-thinking-2025-05-14,effort-2025-11-24';
const billing = (fields: string) => ({ type: 'text', text: `x-anthropic-billing-header: cc_version=2.1.358.ecf; ${fields}` });
const reminder = { type: 'text', text: '<system-reminder>\nSome context the client adds.\n</system-reminder>' };
const turn = (fields: string, messages: unknown[]) => ({
  model: 'claude-test',
  max_tokens: 100,
  system: [billing(fields), { type: 'text', text: 'You are a coding agent.' }],
  tools: [{ name: 'Read', input_schema: { type: 'object' } }],
  messages,
});

test('notTyped: a turn of the main conversation from the CLI or an IDE', () => {
  const body = turn('cc_entrypoint=cli;', [{ role: 'user', content: 'hi' }]);
  assert.equal(notTyped(body, MAIN_BETA), undefined);
  assert.equal(notTyped(turn('cc_entrypoint=claude-vscode;', []), MAIN_BETA), undefined);
});

test('notTyped: side requests, subagents and other clients are not read', () => {
  const body = turn('cc_entrypoint=cli;', [{ role: 'user', content: 'hi' }]);
  // Compaction and the session title: the same system prompt, without the main-loop flag.
  assert.equal(notTyped(body, SIDE_BETA), 'side');
  assert.equal(notTyped(body, null), 'side');
  // The usage check sends neither; a turn without the billing line (CLAUDE_CODE_ATTRIBUTION_HEADER=0)
  // cannot be told from a subagent's.
  assert.equal(notTyped({ messages: [{ role: 'user', content: 'quota' }] }, SIDE_BETA), 'side');
  assert.equal(notTyped({ messages: [{ role: 'user', content: 'hi' }] }, MAIN_BETA), 'unmarked');
  assert.equal(notTyped(turn('cc_entrypoint=cli; cc_is_subagent=true;', []), MAIN_BETA), 'subagent');
  assert.equal(notTyped(turn('cc_entrypoint=local-agent;', []), MAIN_BETA), 'client');
  assert.equal(notTyped(turn('cc_entrypoint=sdk-cli;', []), MAIN_BETA), 'client');
  // A billing line only counts first in the system prompt.
  const later = { ...body, system: [{ type: 'text', text: 'You are a coding agent.' }, billing('cc_entrypoint=cli;')] };
  assert.equal(notTyped(later, MAIN_BETA), 'unmarked');
  assert.equal(notTyped({ ...body, system: 'x-anthropic-billing-header: cc_entrypoint=cli;\nYou are a coding agent.' }, MAIN_BETA), undefined);
});

test('typedPrompts: the typed blocks of the last user message, not what Claude Code wrote', () => {
  const body = turn('cc_entrypoint=cli;', [
    { role: 'user', content: [reminder, { type: 'text', text: 'First question.' }] },
    { role: 'system', content: [{ type: 'text', text: 'UserPromptSubmit hook success: note' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Answer.' }] },
    { role: 'user', content: [reminder, { type: 'text', text: '<command-name>/compact</command-name>' }, { type: 'text', text: '  <bash-input>ls</bash-input>' }, { type: 'text', text: 'Second question.' }] },
    { role: 'system', content: [{ type: 'text', text: '<total_tokens>1 tokens left</total_tokens>' }] },
  ]);
  assert.deepEqual(typedPrompts(body), ['Second question.']);
  for (const p of HARNESS) assert.deepEqual(typedPrompts({ messages: [{ role: 'user', content: `\n ${p} and more` }] }), [], p);
});

test('typedPrompts: a message typed while tools run, a string content, results only', () => {
  const during = { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'file text' }, { type: 'text', text: 'Also check the tests.' }] }] };
  assert.deepEqual(typedPrompts(during), ['Also check the tests.']);
  assert.deepEqual(typedPrompts({ messages: [{ role: 'user', content: 'Plain prompt.' }] }), ['Plain prompt.']);
  assert.deepEqual(typedPrompts({ messages: [{ role: 'user', content: '   ' }] }), []);
  const results = { messages: [{ role: 'user', content: 'Old prompt.' }, { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] }] };
  assert.deepEqual(typedPrompts(results), []);
  assert.deepEqual(typedPrompts({}), []);
  assert.deepEqual(typedPrompts(null), []);
});

test('typedPrompts: a prompt command expands to text the user did not type, a skill too', () => {
  // One of the user's own commands (/hello world): the call, then its file expanded.
  const command = { messages: [{ role: 'user', content: [reminder, { type: 'text', text: '<command-message>hello</command-message>\n<command-name>/hello</command-name>\n<command-args>world</command-args>' }, { type: 'text', text: 'Say hello to the person named in the arguments.' }] }] };
  assert.deepEqual(typedPrompts(command), []);
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
  const withImage = { messages: [{ role: 'user', content: [command.messages[0].content[1], image, command.messages[0].content[2], { type: 'text', text: 'Typed after.' }] }] };
  assert.deepEqual(typedPrompts(withImage), ['Typed after.']);
  // A built-in command: its output, then what was typed next in the same message.
  const compact = { messages: [{ role: 'user', content: [{ type: 'text', text: '<local-command-caveat>Caveat: generated by local commands.</local-command-caveat>' }, { type: 'text', text: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>' }, { type: 'text', text: '<local-command-stdout>Compacted</local-command-stdout>' }, { type: 'text', text: 'Now fix the failing test.' }] }] };
  assert.deepEqual(typedPrompts(compact), ['Now fix the failing test.']);
  // A skill Claude called: its text beside the tool result.
  const skill = { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Launching skill: notes' }, { type: 'text', text: 'Base directory for this skill: /home/someone/.claude/skills/notes\n\nWrite notes as follows.' }] }] };
  assert.deepEqual(typedPrompts(skill), []);
});

test('typedPrompts: TrustButMask notes and Claude Code lines around a message typed mid-turn are left out', () => {
  const note = { type: 'text', text: NOTE_START + 'left out an image here from this message: text in it shows values that must not be sent (SECRET).]' };
  const strip = { messages: [{ role: 'user', content: [reminder, note, { type: 'text', text: 'What is in this picture?' }] }] };
  assert.deepEqual(typedPrompts(strip), ['What is in this picture?']);
  const call = { type: 'text', text: '<command-message>hello</command-message>\n<command-name>/hello</command-name>' };
  const noteThenExpansion = { messages: [{ role: 'user', content: [call, note, { type: 'text', text: 'Expanded command text.' }, { type: 'text', text: 'Typed.' }] }] };
  assert.deepEqual(typedPrompts(noteThenExpansion), ['Typed.']);
  const queued = 'The user sent a new message while you were working:\nAlso run the linter.\n\nThis is how Claude Code surfaces messages the user sends mid-turn — within the running turn. Address the message above as you continue this turn.';
  const midTurn = { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }, { type: 'text', text: queued }] }] };
  assert.deepEqual(typedPrompts(midTurn), ['Also run the linter.']);
  assert.deepEqual(typedPrompts({ messages: [{ role: 'user', content: 'The user sent a new message while you were working:\nNo tail here.' }] }), ['No tail here.']);
});

test('typedPrompts: which texts Claude Code wrote is read in the body as it came, the text in the masked one', () => {
  // As a dictionary term or a found value masks words: in Claude Code's lines and in what was typed.
  const mask = (s: string) => s.replaceAll('Claude Code', 'MASK_1').replaceAll('Caveat', 'MASK_2').replaceAll('Zentrox', 'MASK_3').replaceAll('AAA\nBBB', 'MASK_4');
  const caveat = { type: 'text', text: 'Caveat: The messages below were generated by the user while running local commands.' };
  const queued = 'The user sent a new message while you were working:\nAsk Zentrox too.\nKey:\nAAA\nBBB\n\nThis is how Claude Code surfaces messages the user sends mid-turn — within the running turn.\nAddress it.';
  const given = { messages: [{ role: 'user', content: [caveat, { type: 'text', text: queued }, { type: 'text', text: 'Zentrox plan.' }] }] };
  const sent = { messages: [{ role: 'user', content: given.messages[0].content.map((c) => ({ ...c, text: mask(c.text) })) }] };
  assert.deepEqual(typedPrompts(sent, given), ['Ask MASK_3 too.\nKey:\nMASK_4', 'MASK_3 plan.']);
  // Read in the masked body alone, Claude Code's lines would pass for typed text.
  assert.equal(typedPrompts(sent).length, 3);
  // Not the same texts (one more here): read in the masked body alone.
  const more = { messages: [{ role: 'user', content: [...sent.messages[0].content, { type: 'text', text: 'More.' }] }] };
  assert.deepEqual(typedPrompts(more, given), typedPrompts(more));
  assert.deepEqual(typedPrompts({ messages: [{ role: 'user', content: mask(queued) }] }, { messages: [{ role: 'user', content: queued }] }), ['Ask MASK_3 too.\nKey:\nMASK_4']);
});

test('typedPrompts: hook messages after the prompt are passed over, a prefilled answer has none', () => {
  const hook = { messages: [{ role: 'user', content: 'Question.' }, { role: 'system', content: 'hook output' }] };
  assert.deepEqual(typedPrompts(hook), ['Question.']);
  const prefill = { messages: [{ role: 'user', content: 'Question.' }, { role: 'assistant', content: 'The answer is' }] };
  assert.deepEqual(typedPrompts(prefill), []);
});

function proxyWith(prompts?: { watch(texts: string[], info: { session?: string }): void }, log: (line: string) => void = () => {}) {
  const sent: string[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log, ...(prompts && { prompts }) });
  return { ...p, sent };
}

const req = (body: unknown, beta: string, extra: Record<string, string> = {}, path = '/v1/messages') =>
  new Request(`http://127.0.0.1:8787${path}`, {
    method: 'POST',
    headers: { authorization: 'Bearer sk-ant-oat-fake', 'anthropic-beta': beta, 'content-type': 'application/json', 'x-claude-code-session-id': '0b4c1f6e-7d2a-4e8b-9c3d-5a6f7e8d9c0b', ...extra },
    body: JSON.stringify(body),
  });
const tick = () => new Promise((r) => setImmediate(r));

test('proxy: watching typed prompts leaves the request byte for byte as without it', async () => {
  const body = turn('cc_entrypoint=cli;', [{ role: 'user', content: [reminder, { type: 'text', text: 'Mail jane.doe@mail.example.com about the plan.' }] }]);
  const seen: { texts: string[]; info: { session?: string } }[] = [];
  const on = proxyWith({ watch: (texts, info) => seen.push({ texts, info }) });
  const off = proxyWith();
  assert.equal((await on.handle(req(body, MAIN_BETA))).status, 200);
  assert.equal((await off.handle(req(body, MAIN_BETA))).status, 200);
  await tick();
  assert.equal(on.sent[0], off.sent[0]);
  assert.equal(seen.length, 1);
  // As sent: masked.
  assert.equal(seen[0].texts.length, 1);
  assert.ok(!seen[0].texts[0].includes('jane.doe@mail.example.com'));
  assert.ok(seen[0].texts[0].startsWith('Mail '));
  assert.deepEqual(seen[0].info, { session: '0b4c1f6e-7d2a-4e8b-9c3d-5a6f7e8d9c0b' });
});

test('proxy: a dictionary term in Claude Code\'s lines does not make them typed text', async () => {
  const seen: string[][] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    fetch: (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as typeof fetch,
    log: () => {},
    dictionary: ['Caveat', 'Zentrox'],
    prompts: { watch: (texts) => seen.push(texts) },
  });
  const caveat = { type: 'text', text: 'Caveat: The messages below were generated by the user while running local commands.' };
  const body = turn('cc_entrypoint=cli;', [{ role: 'user', content: [caveat, { type: 'text', text: 'Zentrox plan.' }] }]);
  assert.equal((await p.handle(req(body, MAIN_BETA))).status, 200);
  await tick();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].length, 1);
  assert.ok(seen[0][0].endsWith(' plan.') && !seen[0][0].includes('Zentrox'));
});

test('proxy: no typed prompts from side requests, subagents, count_tokens', async () => {
  const seen: { texts: string[]; info: { session?: string } }[] = [];
  const p = proxyWith({ watch: (texts, info) => seen.push({ texts, info }) });
  const prompt = [{ role: 'user', content: 'Plan the release.' }];
  await p.handle(req(turn('cc_entrypoint=cli;', prompt), SIDE_BETA));
  await p.handle(req(turn('cc_entrypoint=cli; cc_is_subagent=true;', prompt), MAIN_BETA));
  await p.handle(req(turn('cc_entrypoint=cli;', prompt), MAIN_BETA, {}, '/v1/messages/count_tokens'));
  await tick();
  assert.equal(seen.length, 0);
  await p.handle(req(turn('cc_entrypoint=cli;', prompt), MAIN_BETA));
  await tick();
  assert.deepEqual(seen, [{ texts: ['Plan the release.'], info: { session: '0b4c1f6e-7d2a-4e8b-9c3d-5a6f7e8d9c0b' } }]);
});

test('proxy: a watcher that throws does not fail the request', async () => {
  const logs: string[] = [];
  const p = proxyWith({ watch: () => { throw new Error('boom Hello.'); } }, (line) => logs.push(line));
  const r = await p.handle(req(turn('cc_entrypoint=cli;', [{ role: 'user', content: 'Hello.' }]), MAIN_BETA));
  assert.equal(r.status, 200);
  await tick();
  const line = logs.find((l) => l.startsWith('[prompts]'));
  assert.ok(line, 'the failure is logged');
  assert.ok(!line.includes('Hello.'), 'the error message (which may carry the prompt) is not logged');
});

test('proxy: a request blocked because the value memory could not be saved is not watched', async () => {
  const seen: string[][] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    fetch: (async () => Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] })) as typeof fetch,
    log: () => {},
    store: { load: () => [], save: (_s: Slot[]) => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } },
    prompts: { watch: (texts) => seen.push(texts) },
  });
  // A fake address built at runtime (not a real one).
  const email = 'sam' + '@' + 'corp-mail.example.com';
  const r = await p.handle(req(turn('cc_entrypoint=cli;', [{ role: 'user', content: `Mail ${email} today.` }]), MAIN_BETA));
  assert.equal(r.status, 400);
  await tick();
  assert.deepEqual(seen, []);
});
