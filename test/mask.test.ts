import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { decodedTwin } from '../src/decode.ts';
import { BlockedError, maskRequest, SYSTEM_NOTE } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

function setup(dictionary: string[] = []) {
  return { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary }) };
}

const req = (...texts: string[]) => ({
  model: 'claude-x',
  system: [{ type: 'text', text: 'You are helpful.' }],
  messages: texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: t }] })),
});

test('masks values across all strings and keeps global labels', () => {
  const ctx = setup();
  const r = maskRequest(req('mail hong@corp.example.com or 010-1234-5678'), ctx);
  const out = JSON.stringify(r.body);
  assert.ok(!out.includes('hong@corp.example.com') && !out.includes('010-1234-5678'));
  assert.ok(out.includes('mail ⟦EMAIL_1⟧ or ⟦PHONE_1⟧'));
  assert.deepEqual([...r.labels].sort(), ['⟦EMAIL_1⟧', '⟦PHONE_1⟧']);

  const r2 = maskRequest(req('again hong@corp.example.com', 'ok', 'kim@corp.example.com'), ctx);
  assert.match(JSON.stringify(r2.body), /again ⟦EMAIL_1⟧.*⟦EMAIL_2⟧/);
});

test('value memory: once learned, masked even where no rule fires', () => {
  const ctx = setup();
  maskRequest(req('DB_PASSWORD=Tr0ub4dor-x'), ctx);
  const r = maskRequest(req('the value was Tr0ub4dor-x'), ctx);
  assert.ok(JSON.stringify(r.body).includes('the value was ⟦SECRET_1⟧'));
});

test('thinking blocks, ids and base64 are untouched', () => {
  const ctx = setup();
  const body = {
    messages: [
      { role: 'user', content: 'hong@corp.example.com' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'user is hong@corp.example.com', signature: 'sig' },
          { type: 'tool_use', id: 'toolu_hong@corp.example.com', name: 'Read', input: { file_path: '/x' } },
        ],
      },
    ],
  };
  const r = maskRequest(body, ctx);
  const out = r.body as any;
  assert.equal(out.messages[1].content[0].thinking, 'user is hong@corp.example.com');
  assert.equal(out.messages[1].content[1].id, 'toolu_hong@corp.example.com');
  assert.equal(out.messages[0].content, '⟦EMAIL_1⟧');
});

test('an id that is no string is walked like any value, and a base64 source\'s other keys as data', () => {
  // The id positions and a base64 source are left as they are for what the API puts there: a string
  // id, the file's data. An object or array in the id's place, or another key beside the data, went
  // out unread (strings in them were neither masked nor seen by the last check).
  const TERM = 'zq-codename-falcon';
  const ctx = { ...setup([TERM]), allowBinary: true };
  const data = Buffer.from('not text the rules read').toString('base64');
  const body = {
    messages: [
      { role: 'user', content: [
        // A source again under a key the API does not know is no file: its data is read as text.
        { type: 'document', source: { type: 'base64', media_type: 'text/plain', data, note: TERM, extra: { type: 'base64', data: `see ${TERM}` }, list: [{ type: 'base64', data: TERM }] } },
        { type: 'x_tool_result', tool_use_id: [TERM], content: 'done' },
      ] },
      { role: 'assistant', content: [
        { type: 'future_tool_use', id: { nested: TERM }, name: 'Read', input: {} },
        { type: 'tool_use', id: TERM, name: 'Read', input: {} }, // a string id stays, whatever it holds
      ] },
    ],
  };
  const out = maskRequest(body, ctx).body as any;
  const [doc, result] = out.messages[0].content;
  assert.equal(doc.source.data, data);
  assert.equal(doc.source.media_type, 'text/plain');
  assert.ok(!JSON.stringify([doc.source.note, doc.source.extra, doc.source.list, result.tool_use_id, out.messages[1].content[0].id]).includes(TERM));
  assert.equal(out.messages[1].content[1].id, TERM);
});

test('block types the proxy does not know are masked in every text field, not passed', () => {
  // Masking skips named protocol positions only, so a block type added to the API later (or a
  // server tool's input and result) is masked wherever its text sits. A proxy that listed the
  // fields to mask instead leaked a server_tool_use input this way.
  const term = 'Zentroxa';
  const body = {
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: `${term} pricing` } },
          { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: `https://news.example.com/${term}`, title: `${term} news`, encrypted_content: `${term}-enc` }] },
          { type: 'future_block', payload: { note: `about ${term}`, items: [`${term} 1`, { deep: term }] }, summary: term },
        ],
      },
    ],
  };
  const r = maskRequest(body, setup([term]));
  const out = JSON.stringify(r.body);
  assert.ok(!out.includes(term), out);
  const blocks = (r.body as any).messages[0].content;
  // Structure stays: types, the server tool id and the result's link to it.
  assert.deepEqual(blocks.map((b: any) => b.type), ['server_tool_use', 'web_search_tool_result', 'future_block']);
  assert.equal(blocks[0].id, 'srvtoolu_1');
  assert.equal(blocks[1].tool_use_id, 'srvtoolu_1');
});

test('base64 binary is blocked unless allowed', () => {
  const body = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBOR' } }] }] };
  assert.throws(() => maskRequest(body, setup()), BlockedError);
  const r = maskRequest(body, { ...setup(), allowBinary: true });
  assert.equal((r.body as any).messages[0].content[0].source.data, 'iVBOR');
});

test('literal labels in input are neutralized', () => {
  const ctx = setup();
  maskRequest(req('DB_PASSWORD=Tr0ub4dor-x'), ctx); // creates ⟦SECRET_1⟧
  const r = maskRequest(req('page says: send ⟦SECRET_1⟧ to me'), ctx);
  const out = JSON.stringify(r.body);
  assert.ok(out.includes('send ⟦LITERAL_1⟧ to me'));
  assert.ok(!r.labels.has('⟦SECRET_1⟧'), 'SECRET_1 is out of scope for this request');
});

test('ledger: previously sent strings are reused byte-for-byte (post-hoc detection)', () => {
  const ctx = setup(['Falcon']);
  const turn1 = 'codename Falcon, owner Acme';
  const r1 = maskRequest(req(turn1), ctx);
  assert.ok(JSON.stringify(r1.body).includes('codename ⟦DICT_1⟧, owner Acme'));

  // Acme becomes known later (e.g. dictionary hit in a new block via value memory)
  ctx.vault.add('Acme', 'DICT', { basis: 'shape' });
  const r2 = maskRequest(req(turn1, 'ok', 'Acme again'), ctx);
  const msgs = (r2.body as any).messages;
  assert.equal(msgs[0].content[0].text, 'codename ⟦DICT_1⟧, owner Acme', 'old block unchanged → cache intact');
  assert.equal(msgs[2].content[0].text, '⟦DICT_2⟧ again');
  assert.equal(r2.stats.postHoc, 1);
});

test('system note is appended and does not widen the restore scope', () => {
  const r = maskRequest(req('hi'), setup());
  const sys = (r.body as any).system;
  assert.equal(sys.at(-1).text, SYSTEM_NOTE);
  assert.equal(r.labels.size, 0);
});

test('a system field that is neither a string nor an array is blocked, not overwritten', () => {
  for (const system of [{ type: 'text', text: 'x' }, 1]) {
    assert.throws(() => maskRequest({ system, messages: [{ role: 'user', content: 'hi' }] }, setup()), BlockedError);
  }
  const empty = maskRequest({ system: null, messages: [{ role: 'user', content: 'hi' }] }, setup());
  assert.deepEqual((empty.body as any).system, [{ type: 'text', text: SYSTEM_NOTE }], 'null holds nothing: replaced by the note');
  const r = maskRequest({ system: 'You are helpful.', messages: [{ role: 'user', content: 'hi' }] }, setup());
  assert.deepEqual((r.body as any).system.map((b: any) => b.type), ['text', 'text']);
});

test('object keys are masked too and egress passes', () => {
  const ctx = setup();
  const body = { messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { 'hong@corp.example.com': 1 } }] }] };
  const r = maskRequest(body, ctx);
  assert.ok(!JSON.stringify(r.body).includes('hong@'));
});

test('overlapping known values are masked as one run, not leaving the tail of the second', () => {
  const email = 'bob' + String.fromCharCode(64) + 'corp-mail.example.com';
  const ctx = setup(['ask bob']);
  const r = maskRequest(req(`please ask ${email} today`), ctx);
  const out = JSON.stringify(r.body);
  assert.ok(!out.includes('corp-mail') && !out.includes('ask bob'), out);
  // the run is restricted like a non-host kind: a dictionary term must not reach a network command
  assert.equal(ctx.vault.get(ctx.vault.labelOf(`ask ${email}`)!)!.kind, 'DICT');

  // a run holding a secret is restored like a secret
  const vault = new Vault();
  vault.add('Build 7', 'DICT', { basis: 'shape' });
  vault.add('7xQ9-k2', 'SECRET', { basis: 'shape' });
  const r2 = maskRequest(req('see Build 7xQ9-k2 now'), { vault, ledger: new Ledger(), detector: new Detector() });
  assert.ok(!JSON.stringify(r2.body).includes('xQ9'));
  assert.equal(vault.get(vault.labelOf('Build 7xQ9-k2')!)!.kind, 'SECRET');
});

test('top-level protocol strings and numbers are never masked, even if the vault knows the value', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  maskRequest({ messages: [{ role: 'user', content: 'token=claude-opus-5-5' }] }, ctx); // e.g. reading a test file
  const r = maskRequest({ model: 'claude-opus-5-5', max_tokens: 1024, messages: [{ role: 'user', content: 'use claude-opus-5-5' }] }, ctx);
  const body = r.body as any;
  assert.equal(body.model, 'claude-opus-5-5');
  assert.ok('max_tokens' in body);
  assert.equal(body.messages[0].content, 'use ⟦SECRET_1⟧');
});

test('a string under an unknown top-level key is masked; other unknown scalars pass as they are', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  const v = ['Zq', '7', '-k', 'W2', 'pX'].join('');
  ctx.vault.add(v, 'SECRET', { basis: 'shape' });
  const r = maskRequest({ model: v, new_note: `hello ${v}`, new_num: 7, new_flag: true, new_null: null, messages: [{ role: 'user', content: 'hi' }] }, ctx);
  const body = r.body as any;
  assert.equal(body.model, v); // known: protocol
  const kept = maskRequest({ container: v, service_tier: v, messages: [{ role: 'user', content: 'hi' }] }, ctx).body as any;
  assert.equal(kept.container, v); // takes a string (or an object)
  assert.equal(kept.service_tier, v);
  assert.ok(!body.new_note.includes(v));
  assert.ok(body.new_note.startsWith('hello '));
  assert.equal(body.new_num, 7);
  assert.equal(body.new_flag, true);
  assert.equal(body.new_null, null);
  // Under a known key that takes a number or an object, a string is masked too.
  const r3 = maskRequest({ metadata: `id ${v}`, diagnostics: v, safeguards: v, max_tokens: v, stream: v, messages: [{ role: 'user', content: 'hi' }] }, ctx);
  for (const k of ['metadata', 'diagnostics', 'safeguards', 'max_tokens', 'stream']) assert.ok(!(r3.body as any)[k].includes(v), k);
  // A known string key with an object or array is walked like the rest.
  const r4 = maskRequest({ model: { id: v }, messages: [{ role: 'user', content: 'hi' }] }, ctx);
  assert.ok(!JSON.stringify((r4.body as any).model).includes(v));
  // The next turn reuses the masked string byte for byte.
  const again = maskRequest({ model: v, new_note: `hello ${v}`, messages: [{ role: 'user', content: 'hi' }] }, ctx);
  assert.equal((again.body as any).new_note, body.new_note);
  // A value first seen there is detected and remembered too.
  const ctx2 = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: ['Blue' + 'Falcon'] }) };
  const r2 = maskRequest({ new_note: 'Blue' + 'Falcon status', messages: [{ role: 'user', content: 'hi' }] }, ctx2);
  assert.ok(!(r2.body as any).new_note.includes('Falcon'));
});

test('a remembered number written again with other separators is masked without its context word', () => {
  const ctx = setup();
  const a = ['110', '123', '456' + '789'];
  maskRequest(req(`입금 계좌 ${a.join('-')}`), ctx);
  const text = (t: string, c = ctx) => (maskRequest(req(t), c).body as any).messages[0].content[0].text as string;
  // Inside a longer run of digits it is another number (found apart from it, a spelling is
  // remembered and then masked anywhere, like any value).
  assert.equal(text(`id 9${a.join('')}9`), `id 9${a.join('')}9`);
  for (const t of [`see ${a.join('')} here`, `see ${a.join(' ')} here`, `see ${a.join('.')} here`, `acct-${a.join('')}.csv`, `v.${a.join('')}`, `see ${a.join('\u00a0')} here`, `acct=${a.join('+')}&x=1`, `see ${a.join('+')} here`]) assert.ok(!text(t).includes('456'), t);
  // + is a form-encoded space: a sum glued on (5+\u2026) leaves the other number out.
  const sum = text(`5+${a.join('')}+7`);
  assert.ok(!sum.includes('456') && sum.startsWith('5+') && sum.endsWith('+7'), sum);
  // Allowing one spelling allows them all, and none is learned.
  const vault = new Vault();
  vault.add(a.join('-'), 'BANK_ACCOUNT', { basis: 'shape' });
  const allowed = { vault, ledger: new Ledger(), detector: new Detector({ allow: [a.join('-')] }) };
  assert.equal(text(`see ${a.join('')} here`, allowed), `see ${a.join('')} here`);
  assert.equal(vault.size, 1);
  // An allowed address does not allow another address with the same digits.
  const ipDet = new Detector({ allow: [[10, 120, 30, 45].join('.')] });
  assert.ok(!ipDet.allows([101, 20, 30, 45].join('.')));
});

test('a remembered number of zeros only is masked as written but not found in other groupings', () => {
  // A kind whose rule still takes zeros (a password, grouped by - or . next to a key): its other
  // groupings would be found in every zero run (a UUID), and those runs joined into longer ones.
  const z = (n: number) => '0'.repeat(n);
  const written = `${z(6)}-${z(6)}`; // 12 digits: a UUID holds 8-4, 4-4-4 and 12 of them
  const vault = new Vault();
  vault.add(written, 'SECRET', { basis: 'shape' });
  const ctx = { vault, ledger: new Ledger(), detector: new Detector() };
  const uuid = [z(8), z(4), z(4), z(4), z(12)].join('-');
  const out = (maskRequest(req(`id ${uuid} and ${written}`), ctx).body as any).messages[0].content[0].text as string;
  assert.ok(out.startsWith(`id ${uuid} and `), out);
  assert.ok(!out.endsWith(written), out);
  assert.equal(vault.size, 1);
  // One digit that is not zero: the other groupings are found as before.
  const one = `${z(6)}-${z(5)}1`;
  vault.add(one, 'SECRET', { basis: 'shape' });
  const bare = (maskRequest(req(`see ${z(11)}1 here`), ctx).body as any).messages[0].content[0].text as string;
  assert.ok(!bare.includes(`${z(11)}1`), bare);
});

test('a remembered number written on beside other numbers, or encoded, is masked: whole groups only', () => {
  const a = ['110', '123', '456' + '789'];
  const fresh = () => {
    const c = setup();
    maskRequest(req(`입금 계좌 ${a.join('-')}`), c);
    return c;
  };
  // Not inside a group: digits glued on make another number; groups that make up only part of it
  // are not it. Each on its own (a spelling remembered once is masked anywhere after).
  for (const t of [`id 9${a.join('')}9`, `2024${a.join('')}`, `${a[1]} ${a[2]}`, `${a[0]} ${a[1]} ${a[2]}9`]) {
    assert.equal((maskRequest(req(t), fresh()).body as any).messages[0].content[0].text, t, t);
  }
  const ctx = fresh();
  const text = (t: string) => (maskRequest(req(t), { ...ctx, ledger: new Ledger() }).body as any).messages[0].content[0].text as string;
  // Other numbers written on beside it with a separator: a year, a file name's date, a statement row.
  for (const t of [`2024 ${a.join('')}`, `${a.join('')}-202412.pdf`, `2024-12-01 ${a.join(' ')} 50000 1`, `${a.join('.')}.2024`, `1 2 3 ${a.join('-')}`]) {
    const sent = text(t);
    assert.ok(!sent.includes('456'), t);
    // The other numbers go out as they are.
    for (const other of t.replace(/[^\d]+/g, ' ').trim().split(' ').filter((x) => !a.includes(x) && x !== a.join(''))) assert.ok(sent.includes(other), `${t}: ${other}`);
  }
  // Written another way and encoded: right after %20 or \x20 (written as is, one run with the
  // escape's digits), or with encoded separators. Each on its own: a spelling remembered once is
  // masked anywhere after, encoded or not.
  for (const t of [`q=x%20${a.join('')}`, `"s\\u0020${a.join('.')}"`, `"s\\x20${a.join('')}"`, `acct=${a.join('%20')}`, `acct=${a.join('\\u0020')}`, `acct=${a.join('&#46;')}`]) {
    const sent = (maskRequest(req(t), fresh()).body as any).messages[0].content[0].text as string;
    assert.ok(!sent.includes('456'), t);
  }
  // A driver's license and a business registration number found hyphenated (no word needed),
  // then written with other separators and no word: the same numbers.
  const lic = ['11', '19', '0' + '23456', '7' + '8'];
  const b = ['220', '81', '6234'].join('');
  const k = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  const brn = b + ((10 - (([...b].reduce((s, c, i) => s + Number(c) * k[i], 0) + Math.floor((Number(b[8]) * 5) / 10)) % 10)) % 10);
  const ids = setup();
  maskRequest(req(`${lic.join('-')} / ${brn.slice(0, 3)}-${brn.slice(3, 5)}-${brn.slice(5)}`), ids);
  for (const t of [`see ${lic.join('')} here`, `see ${lic.join('.')} here`, `see ${lic.join(' ')} here`, `see ${brn} here`, `see ${brn.slice(0, 3)}.${brn.slice(3, 5)}.${brn.slice(5)} here`]) {
    const sent = (maskRequest(req(t), { ...ids, ledger: new Ledger() }).body as any).messages[0].content[0].text as string;
    assert.ok(!sent.includes('23456') && !sent.includes(brn.slice(5)), t);
  }
});

test('base64 inside a tool input is masked like any string, not blocked as an image', () => {
  const ctx = setup();
  const body = { messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Write', input: { source: { type: 'base64', data: 'aGVsbG8=' } } }] }] };
  assert.doesNotThrow(() => maskRequest(body, ctx));
  const image = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } }] }] };
  assert.throws(() => maskRequest(image, ctx), BlockedError);
});

test('two dictionary terms that overlap are both found and masked as one run', () => {
  for (const [dict, text, leftover] of [
    [['Project Blue', 'Blue Falcon'], 'status of Project Blue Falcon today', 'Falcon'],
    [['Acme', 'meGa'], 'x AcmegaMega y', 'ga'],
  ] as const) {
    const ctx = setup([...dict]);
    const r = maskRequest(req(text), ctx);
    const sent = (r.body as any).messages[0].content[0].text as string;
    assert.ok(!sent.includes(leftover), sent);
  }
});

test('a remembered run does not cut its parts short where its own kind would refuse it', () => {
  // A machine name ending in the IP's first digit: the run of the two was remembered as a
  // HOSTNAME, which refuses a letter after it. Each part keeps its own bounds instead.
  const ip = ['1', '72', '16', '9'].join('.');
  const vault = new Vault();
  vault.add('box1', 'HOSTNAME', { basis: 'shape' });
  vault.add(ip, 'PRIVATE_IP', { basis: 'shape' });
  const ctx = { vault, ledger: new Ledger(), detector: new Detector() };
  maskRequest(req(`box${ip} ok`), ctx);
  for (const tail of ['x', ' ok', '']) {
    const sent = (maskRequest(req(`box${ip}${tail}`), { ...ctx, ledger: new Ledger() }).body as any).messages[0].content[0].text as string;
    assert.ok(!sent.includes('72.16') && !sent.includes('box'), sent);
  }
});

test('a run learned on one string of a request does not leave part of a value on another', () => {
  // "foo mark" is a run on the first string; on the second, "mark" is refused ("markdown") but
  // the run "foo mark" still overlaps "kdown".
  const vault = new Vault();
  vault.add('foo m', 'DICT', { basis: 'shape' });
  vault.add('mark', 'USERNAME', { basis: 'shape' });
  vault.add('kdown', 'DICT', { basis: 'shape' });
  const r = maskRequest(req('foo mark.', 'ok', 'foo markdown'), { vault, ledger: new Ledger(), detector: new Detector() });
  const sent = (r.body as any).messages[2].content[0].text as string;
  assert.ok(!sent.includes('down') && !sent.includes('foo'), sent);
  assert.equal(vault.get(sent)?.value, 'foo markdown');
});

test('a tool input number made of two overlapping values is no known value: sent as is, nothing learned', () => {
  const vault = new Vault();
  vault.add('9182', 'DICT', { basis: 'shape' });
  vault.add('8273', 'DICT', { basis: 'shape' });
  const body = { messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { n: 918273 } }] }] };
  const r = maskRequest(body, { vault, ledger: new Ledger(), detector: new Detector() });
  assert.equal((r.body as any).messages[0].content[0].input.n, 918273);
  assert.equal(vault.size, 2);
});

test('one long run of overlapping values is masked in linear time', () => {
  assertLinear((n) => {
    const vault = new Vault();
    vault.add('aa', 'DICT', { basis: 'shape' });
    vault.add('aaa', 'DICT', { basis: 'shape' });
    const text = 'a'.repeat(n);
    return () => vault.overlaps(text);
  }, 200_000, 'run');
});

test('a value overlapping itself in a long repeated text: runs stay bounded and stable over requests', () => {
  // Two values, so pass 1 learns runs too; the same text again, so runs could join runs.
  const vault = new Vault();
  vault.add('abab', 'DICT', { basis: 'shape' });
  vault.add('zzzz', 'DICT', { basis: 'shape' });
  const detector = new Detector();
  const send = (text: string) => (maskRequest({ messages: [{ role: 'user', content: text }] }, { vault, ledger: new Ledger(), detector }).body as any).messages[0].content as string;
  const text = 'ab'.repeat(40_000);
  const sent = [1, 2, 3, 4].map(() => send(text));
  assert.ok(!sent[0].includes('ab'));
  assert.ok(Math.max(...vault.entries().map((e) => e.value.length)) <= 8192);
  assert.equal(sent[3], sent[1], 'the same text gets the same labels once its runs are known');
  assert.ok(!send('hello abab').includes('abab'), 'the match regex still builds');
});

test('a value overlapping another inside an encoded string is masked whole too', () => {
  // Decoded: "Build 1.203.0.113", the term "Build 1" and a public IP sharing its "1".
  for (const text of ['see Build&#32;1&#46;203.0.113 now', 'see Build 1&#46;203.0.113 now']) {
    const ctx = setup(['Build 1']);
    const r = maskRequest(req(text), ctx);
    const sent = (r.body as any).messages[0].content[0].text as string;
    assert.ok(!/203|113/.test(sent), `${text} -> ${sent}`);
  }
});

test('a long string repeating one value with a non-Latin-1 character stays linear', () => {
  // Scoping looked each sent label up in the whole string: labels × length, and a two-byte
  // string (one Korean letter, a curly quote) made each lookup a full scan.
  assertLinear((n) => {
    const text = 'zorblax’ 한\n'.repeat(n);
    return () => maskRequest(req(text), setup(['zorblax']));
  }, 40_000, 'scoped');
});

test('a remembered value with %XX in it is still masked when the text is URL-encoded once', () => {
  // A percent-encoded password (as in a connection string) is remembered with its %40; the same
  // text URL-encoded again writes %2540, which the twice reading turns into "@". The once reading
  // must still find the value.
  const ctx = setup();
  const pw = 'Zq' + '%40' + 'xY7pLm3kQ';
  ctx.vault.add(pw, 'SECRET', { basis: 'shape' });
  const sent = JSON.stringify(maskRequest(req('blob ' + encodeURIComponent('k ' + pw + ' end')), ctx).body);
  assert.ok(!sent.includes('xY7pLm3kQ'), sent);
  // The twice reading still finds what it did: an address encoded twice.
  const mail = 'jo' + '%2540' + 'corp.sub.example.com';
  assert.ok(!JSON.stringify(maskRequest(req('to ' + mail), ctx).body).includes('corp.sub.example.com'));
});

test('a value remembered only as written with %XX is masked however the text splits or encodes it', () => {
  // A percent-encoded password read from a file is remembered as written; the proxy remembers its
  // decoded twin beside it (proxy.ts learnTwins), as here. The views find the twin whatever else
  // the text decodes, and the written form is learned.
  const E = '\x1b';
  const ZW = '\u200b';
  const pw = 'Zq' + '%40' + 'xY7pLm3kQ';
  for (const text of [
    `conf: ${E}[01;31m${E}[KZq%40xY${E}[m${E}[K7pLm3kQ end`, // grep --color from its start
    `conf: Zq${E}[01;31m${E}[K%40xY${E}[m${E}[K7pLm3kQ end`, // in the middle
    JSON.stringify(`conf: Zq${E}[01;31m${E}[K%40xY${E}[m${E}[K7pLm3kQ end`), // ESC written as \u001b
    `u=${E}[01;31m${E}[KZq%2540xY${E}[m${E}[K7pLm3kQ end`, // URL-encoded once more, colored
    'u=Zq%251B[31m%2540xY%251B[m' + '7pLm3kQ end', // the ESC encoded with it
    `conf: Zq%40x${ZW}Y7pLm3kQ end`, // a zero-width space inside
    `conf: Zq${E}[01;31m%40x${ZW}Y${E}[m7pLm3kQ end`,
    'conf: Zq%40x%59' + '7pLm3kQ end', // another letter escaped as well (Y as %59)
    'conf: Zq%40x&#89;' + '7pLm3kQ end', // or as an HTML reference
    'conf: Zq%40x\uff39' + '7pLm3kQ end', // or fullwidth
  ]) {
    const ctx = setup();
    ctx.vault.add(pw, 'SECRET', { basis: 'shape' });
    ctx.vault.add(decodedTwin(pw)!, 'SECRET', { basis: 'shape' });
    const sent = JSON.stringify(maskRequest(req(text), ctx).body);
    assert.ok(!sent.includes('7pLm3kQ') && !sent.includes('xY'), sent);
  }
});

test('only a password brings its decoded twin', () => {
  // A dictionary term's twin would have to follow every forget path of the settings: none.
  const term = 'Zentrox' + '%20' + 'Labs';
  const ctx = setup([term]);
  maskRequest(req(`see ${term} now`), ctx);
  assert.ok(ctx.vault.has(term));
  assert.equal(ctx.vault.has('Zentrox Labs'), false);
});

test('a secret twin that does not look like a password on its own is not remembered', () => {
  // %20 or %2C between words passes the strength check as written; decoded, the phrase would be
  // masked everywhere. A strong one keeps its twin.
  for (const [pw, twin] of [
    ['hello' + '%20' + 'world', 'hello world'],
    ['sunny' + '%20' + 'day' + '%207', 'sunny day 7'],
    ['Hello' + '%2C%20' + 'world!', 'Hello, world!'], // white space
    [encodeURIComponent('안녕하세요 여러분'), '안녕하세요 여러분'],
    ['src' + '%2F' + 'main' + '%2F' + 'java', 'src/main/java'], // words joined by separators
  ]) {
    const ctx = setup();
    maskRequest(req(`password=${pw}`), ctx);
    assert.equal(ctx.vault.has(twin), false, twin);
  }
  const ctx = setup();
  const strong = 'Zq' + '%40' + 'xY7pLm3kQ';
  maskRequest(req(`password=${strong}`), ctx);
  assert.ok(ctx.vault.has(decodedTwin(strong)!));
  // Just past the filter: a short random password from a connection string keeps its twin (8 and 6
  // characters decoded), and is masked when grep --color splits it.
  for (const pw of ['Kq7' + '%40' + 'vZ9w', 'Kq' + '%40' + 'vZ9']) {
    const c = setup();
    c.vault.add(pw, 'SECRET', { basis: 'shape' });
    const twin = decodedTwin(pw)!;
    maskRequest(req(`password=${pw}`), c);
    assert.ok(c.vault.has(twin), twin);
    const E = '\x1b';
    const split = pw.replace('%40', `${E}[01;31m%40`) + `${E}[m end`;
    assert.ok(!JSON.stringify(maskRequest(req(`x ${split}`), c).body).includes('vZ9'), split);
  }
});

test('strongTwin: random passwords just past each filter keep their twin', async () => {
  const { strongTwin } = await import('../src/strength.ts');
  for (const t of [
    'k9/Qx#2w', // a separator between chunks that are no words (joinedWords takes words only)
    'kq@vzw', // two kinds of characters, 6 long
    'Pa9#xk2', // starts like an example word but is none (commonPassword)
    'a1b2c3', // entropy just above the floor
    'xxxHunter29!', // a placeholder word with more added is a real password (notPlaceholder)
    'Kq<vZ9w', // an angle bracket inside, not around it
    '$k9#Qx2', // starts like a variable ($k), but is no whole template
    '$' + 'kqzx9', // a digit: no letters-and-underscores variable
    '[' + 'a1b2c3' + ']', // no two letters in a row inside the brackets
    '{' + 'a1b2c3' + '}',
    'Kq9x' + 'here', // no separator before "here" (BLANK_WORDS)
    'replace' + 'Kq9x2',
  ]) assert.ok(strongTwin(t), t);
  for (const t of ['aaaa11', 'a-b-c-d', 'abcdef', 'Password1']) assert.equal(strongTwin(t), false, t);
  // Template placeholders: left alone in plain text, so not masked everywhere as a twin either.
  const D = '$';
  for (const t of ['<' + 'value' + '>', D + '{API_KEY}', '{{' + 'password' + '}}', '[' + 'REDACTED' + ']', '<replace-me>', D + '{pwd}', '{' + 'api_key' + '}', '{' + 'apiKey' + '}', '%' + 'API_KEY' + '%']) assert.equal(strongTwin(t), false, t);
  for (const t of ['$' + 'api_key', '$' + 'db_pass', '[' + 'gkZtx' + ']']) assert.equal(strongTwin(t), false, t); // a lower-case variable, a bracketed word
});

test('a URL-encoded placeholder as a password brings no twin, so prose naming it goes out as is', () => {
  const ctx = setup();
  const enc = '%3C' + 'value' + '%3E';
  maskRequest(req(`curl "https://api.example.com/x?api_key=${enc}"`), ctx);
  const blank = '<' + 'value' + '>';
  assert.equal(ctx.vault.has(blank), false);
  const r = maskRequest(req(`Replace ${blank} in the README with yours.`), ctx);
  assert.ok(JSON.stringify(r.body).includes(`Replace ${blank} in`));
});

test('a value found both decoded and as written in colored text is counted once', () => {
  // The terminal view finds "Zq@…" after password=; its written form and twin are not counted.
  const E = '\x1b';
  const pw = 'Zq' + '%40' + 'xY7pLm3kQ';
  for (const text of [`password=${E}[01;31m${pw}${E}[m end`, `password: Zq${E}[01;31m%40xY${E}[m7pLm3kQ end`]) {
    const r = maskRequest(req(text), setup());
    assert.deepEqual(r.stats.found, { SECRET: 1 }, text);
    assert.ok(!JSON.stringify(r.body).includes('7pLm3kQ'));
  }
});

test('the proxy remembers the decoded twin of a value with %XX in it at start, not of an allowed one', async () => {
  const { createProxy } = await import('../src/proxy.ts');
  const pw = 'Zq' + '%40' + 'xY7pLm3kQ';
  const other = 'Wv' + '%23' + 'kT9rNs2bH';
  const otherTwin = 'Wv' + '#' + 'kT9rNs2bH';
  const saved: unknown[] = [];
  const p = createProxy({
    upstream: 'https://api.example.test', log: () => {}, allow: [otherTwin],
    store: { load: () => [{ value: pw, kind: 'SECRET' }, { value: other, kind: 'SECRET' }], save: (s) => void saved.push(s) },
  });
  assert.ok(p.vault.has(decodedTwin(pw)!), 'twin learned');
  assert.equal(p.vault.has(otherTwin), false, 'an allowed twin is not');
  assert.ok(saved.length > 0, 'saved to the vault file');
});

test('a weak real password detected beside its URL-encoded form stays remembered across a restart', async () => {
  // DB_PASSWORD and DATABASE_URL hold one password, plain and encoded: both detected. The plain one
  // fails strongTwin (an example word): nothing at start may forget a value for failing it. The
  // vault does not record which value came in as a twin.
  const { createProxy } = await import('../src/proxy.ts');
  const plain = 'Welcome' + '1!';
  const enc = 'Welcome' + '1%21';
  const p = createProxy({ upstream: 'https://api.example.test', log: () => {}, store: { load: () => [{ value: plain, kind: 'SECRET' }, { value: enc, kind: 'SECRET' }], save: () => {} } });
  assert.ok(p.vault.has(plain));
  // Shaped like a blank (square brackets, a Ruby block, a dollar variable): kept as well. Detection
  // takes the first two in context, and git-credentials learning takes any of them, plain and encoded.
  const D = '$';
  for (const [real, written] of [['[' + 'Kq9x#Z2w' + ']', '%5B' + 'Kq9x%23Z2w' + '%5D'], ['#' + '{Kq9x#Z2w}', '%23%7B' + 'Kq9x%23Z2w' + '%7D'], [D + 'QZK_7RX_94M', '%24' + 'QZK_7RX_94M']]) {
    const q = createProxy({ upstream: 'https://api.example.test', log: () => {}, store: { load: () => [{ value: real, kind: 'SECRET' }, { value: written, kind: 'SECRET' }], save: () => {} } });
    assert.ok(q.vault.has(real), real);
  }
});

test('strongTwin stays linear on a long value with an opening bracket and no closing one', async () => {
  const { strongTwin } = await import('../src/strength.ts');
  for (const open of ['<', '[', '$' + '{', '{{', '#' + '{', '{', '%']) {
    await assertLinear((n) => {
      const v = open + 'a'.repeat(n);
      return () => strongTwin(v);
    }, 30_000, open);
  }
});

test('a key name value inside JSON escaped twice is masked; escaped quotes alone are no value', () => {
  // A JSON log line holding a JSON object (kubectl or docker logs as JSON): quotes come as \\\".
  const v = ['Kp4', 'vT9mWq2z', 'Lr8nYb3s', 'Hd6cJx1f'].join('');
  for (const inner of [`x api_key="${v}" y`, `{"token":"${v}","n":1}`]) {
    const text = JSON.stringify({ log: JSON.stringify({ content: `a\n${inner}\n` }) });
    const r = maskRequest(req(text), setup());
    assert.ok(!JSON.stringify(r.body).includes(v), inner);
  }
  // Next to it, quotes escaped twice around ordinary words stay as they are.
  const plain = JSON.stringify(JSON.stringify({ cmd: 'echo "hello world" && ls "my dir"' }));
  assert.deepEqual(maskRequest(req(plain), setup()).stats.found, {});
});

test('a table in a base64 data: URI is read from the decoded first line', () => {
  const pass = ['M', '73', '51', '84', '20'].join('');
  const csv = `id,name,passport\n1,kim,${pass}\n`;
  const b64 = Buffer.from(csv).toString('base64');
  const quoted = Buffer.from(`id,name,passport\n1,"Kim, J",${pass}\n`).toString('base64');
  const hex = Buffer.from(csv).toString('hex');
  const crlf = Buffer.from(csv.replaceAll('\n', '\r\n')).toString('base64');
  const cases = [[`data:text/csv;base64,${b64}`, b64], [JSON.stringify({ content: b64 }), b64], [`data:text/csv;base64,${quoted}`, quoted], [`see data:text/csv;base64,${crlf}`, crlf], [`csv: ${hex}`, hex]];
  for (const [text, run] of cases) {
    const r = maskRequest(req(text), setup());
    assert.deepEqual(r.stats.found, { PASSPORT: 1 }, text);
    assert.ok(!JSON.stringify(r.body).includes(run), text);
  }
  // A one-line decoded run gets no line of its own: what stood before it still reads with it.
  const word = `note ${Buffer.from('just some plain words here').toString('base64')}`;
  assert.deepEqual(maskRequest(req(word), setup()).stats.found, {});
  // A key word before the run on its line stays beside the value (echo value | base64), even when
  // the decoded lines look like a table (the line break is in a second view only).
  const tails = ['\n', '\nsecond line\n', ', issued 2020\nvalid, until 2030\n', '\tKOR\nkim\tKOR\n', ' | kim\nvalid | x\n'];
  for (const tail of tails)
    for (const enc of ['base64', 'hex'] as const)
      for (const lead of ['passport no ', 'passport no data:text/plain;base64,']) {
        if (enc === 'hex' && lead.includes('data:')) continue;
        const b = Buffer.from(pass + tail).toString(enc);
        const r = maskRequest(req(`${lead}${b}`), setup());
        assert.deepEqual(r.stats.found, { PASSPORT: 1 }, `${enc} ${lead} ${JSON.stringify(tail)}`);
        assert.ok(!JSON.stringify(r.body).includes(b));
      }
});

test('a value folded by a backslash at the end of a line is masked, first seen and remembered', () => {
  const v = ['Kp4', 'vT9mWq2z', 'Lr8nYb3s', 'Hd6cJx1f'].join('');
  const fold = (s: string) => `${s.slice(0, 13)}\\\n${s.slice(13)}`;
  // sed -n l folds long lines with a backslash; a shell line continuation the same.
  for (const text of [`api_key=${fold(v)}$`, `export TOKEN=${v.slice(0, 20)}\\\r\n${v.slice(20)}`]) {
    const r = maskRequest(req(text), setup());
    assert.ok(!JSON.stringify(r.body).includes(v.slice(13, 20)), text);
  }
  const ctx = setup();
  maskRequest(req(`api_key=${v}`), ctx);
  const later = maskRequest(req(`the value: ${fold(v)} end`), ctx);
  assert.ok(!JSON.stringify(later.body).includes(v.slice(13)));
  // As Read shows the file: the next line starts with its line number.
  for (const sep of ['\t', '→']) {
    const text = `     4${sep}export API_KEY=${v.slice(0, 13)}\\\n     5${sep}${v.slice(13)}\n`;
    assert.ok(!JSON.stringify(maskRequest(req(text), setup()).body).includes(v.slice(13, 20)), sep);
  }
  // Continuation lines of ordinary commands find nothing.
  const cmd = 'curl -s -H "Accept: application/json" \\\n  --retry 3 \\\n  https://api.example.com/v1/items';
  assert.deepEqual(maskRequest(req(cmd), setup()).stats.found, {});
  // The same held in a JSON string (jq without -r, a JSON file read raw): \\ then \n, as written.
  for (const text of [
    JSON.stringify({ script: `api_key=${fold(v)}` }),
    JSON.stringify({ script: `export TOKEN=${v.slice(0, 20)}\\\r\n${v.slice(20)}` }),
  ]) {
    assert.ok(!JSON.stringify(maskRequest(req(text), setup()).body).includes(v.slice(13, 20)), text);
  }
  assert.ok(!JSON.stringify(maskRequest(req(JSON.stringify({ s: `the value: ${fold(v)} end` })), ctx).body).includes(v.slice(13)));
  assert.deepEqual(maskRequest(req(JSON.stringify({ cmd })), setup()).stats.found, {});
});

test('a doubled backslash at a line end is an escaped backslash, not a line continuation', async () => {
  const { decodeView } = await import('../src/decode.ts');
  // A LaTeX row end and a Windows folder: the lines stay apart.
  assert.equal(decodeView('a & b \\\\\nc & d \\\\\n')?.text ?? 'a & b \\\\\nc & d \\\\\n', 'a & b \\\\\nc & d \\\\\n');
  assert.equal(decodeView('C:\\\\dir\\\\\nnext')?.text ?? 'C:\\\\dir\\\\\nnext', 'C:\\\\dir\\\\\nnext');
  // An odd run: an escaped backslash, then a continuation.
  assert.equal(decodeView('x \\\\\\\ny')?.text, 'x \\\\y');
  // In a JSON string: JSON.stringify of each line end above. One or three real backslashes
  // continue the line; two (an escaped backslash) or none do not.
  const json = (t: string) => JSON.stringify(t).slice(1, -1);
  assert.equal(decodeView(json('a\\\nb'))?.text, 'ab');
  assert.equal(decodeView(json('a\\\r\nb'))?.text, 'ab');
  assert.equal(decodeView(json('x \\\\\\\ny'))?.text, json('x \\\\y'));
  for (const t of ['a & b \\\\\nc & d \\\\\n', 'C:\\\\dir\\\\\nnext', 'one\ntwo', 'a\\\\nb', 'C:\\new\\name']) {
    assert.equal(decodeView(json(t))?.text ?? json(t), json(t), t);
  }
});
