// Regression tests for issues found in the second, independent review.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Detector, LABEL_RE, type Kind } from '../src/detect.ts';
import { BlockedError, inspectKey, maskRequest } from '../src/mask.ts';
import { restoreMessage, restoreStream, sinkFor, type RestoreContext } from '../src/restore.ts';
import { Ledger, MAX_REGEX, MAX_VALUE, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';
import { knownPhraseHits } from '../src/mnemonic.ts';

const PW = 'Tr0ub4' + 'dor-x9';
const secrets = (text: string) =>
  new Detector()
    .detect(text)
    .filter((h) => h.kind === 'SECRET')
    .map((h) => h.value);
const ev = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const toolJson = (sse: string) =>
  sse
    .split('\n\n')
    .map((b) => b.split('\n').find((l) => l.startsWith('data:')))
    .filter(Boolean)
    .map((d) => JSON.parse(d!.slice(5)))
    .filter((e) => e.delta?.type === 'input_json_delta')
    .map((e) => e.delta.partial_json)
    .join('');

test('a label ledgered in one conversation does not become restorable in another', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  const grep = { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Grep', input: { pattern: '⟦SECRET_1⟧' } }] };
  // Conversation A: Grep may not receive a SECRET, so the label stays (and is ledgered as-is).
  const a = maskRequest({ messages: [{ role: 'user', content: `DB_PASSWORD=${PW}` }] }, ctx);
  restoreMessage({ content: grep.content }, { vault: ctx.vault, ledger: ctx.ledger, labels: a.labels });

  // Conversation B never contained the secret; an injected model echoes the bare label.
  const b = maskRequest({ messages: [{ role: 'assistant', content: [{ type: 'text', text: '⟦SECRET_1⟧' }] }] }, ctx);
  assert.ok(!b.labels.has('⟦SECRET_1⟧'), 'out-of-scope secret must not become restorable');

  // A's next turn still has it in scope (the value is in its history) and sends the call as written.
  const a2 = maskRequest({ messages: [{ role: 'user', content: `DB_PASSWORD=${PW}` }, grep] }, ctx);
  assert.ok(a2.labels.has('⟦SECRET_1⟧'));
  assert.equal((a2.body as any).messages[1].content[0].input.pattern, '⟦SECRET_1⟧');
});

test('secret assignments are caught in common real-world shapes', () => {
  const shapes = [
    `{"DB_PASSWORD": "${PW}"}`,
    `{ dbPassword: "${PW}" }`,
    `const DB_PASSWORD = "${PW}";`,
    `src/config/.env:3:DB_PASSWORD=${PW}`,
    `+DB_PASSWORD=${PW}`,
    `  - POSTGRES_PASSWORD=${PW}`,
    `"Env": ["DB_PASSWORD=${PW}", "X=1"]`,
    `docker run -e DB_PASSWORD=${PW} app`,
    `{"token": "${PW}"}`,
    `x-api-key: ${PW}`,
    `'password' => '${PW}',`,
    `//registry.example.com/:_authToken=${PW}`,
    `4\tDB_PASSWORD=${PW}`,
    `export API_KEY='${PW}'`,
    '`DB_PASSWORD=' + PW + '`',
    `"DB_PASSWORD=${PW}\\nOTHER=1"`, // escaped newline in source code is not part of the value
  ];
  for (const s of shapes) assert.deepEqual(secrets(s), [PW], s);

  for (const v of ['Tr0ub4dor;x9Q', 'Tr0ub#4dor', 'Xk9#mP2$vLq', 'Testing-Prod-2024', 'Yourself2024x', '%21Pw99xyz']) {
    assert.deepEqual(secrets(`DB_PASSWORD=${v}`), [v], v);
  }
  assert.deepEqual(secrets('password: "Xk9(mP2)vLq7"'), ['Xk9(mP2)vLq7'], 'quoted values are taken whole');
});

test('secret-looking keys with non-secret values are left alone', () => {
  const plain = [
    'max_tokens: 16000000',
    'PWD=/home/dev/projects/app',
    'OLDPWD=/home/dev/projects/old-app',
    '"tokenUrl": "https://oauth2.example.com/token"',
    'password: config.db.password',
    'TOKEN=${GITHUB_TOKEN}',
    'password=<your-password>',
    'api_key: your_api_key_here',
    'secret = generateSecret(32)',
    'password="%(db_password)s"',
    '"secretName": "app-credentials"',
    '"secret_scanning": "enabled_for_new_repositories"',
    "'password' => 'required|string|min:8|confirmed',",
  ];
  for (const s of plain) assert.deepEqual(secrets(s), [], s);
});

test('URL credentials: empty user is caught, weak defaults are never learned', () => {
  const d = new Detector();
  assert.deepEqual(d.detect('redis://:S3cretPw99@10.0.0.5:6379').filter((h) => h.kind !== 'PRIVATE_IP'), [{ kind: 'SECRET', basis: 'keyword', value: 'S3cretPw99' }]);
  assert.deepEqual(d.detect('redis://:S3cretPw99@cache.internal:6379'), [{ kind: 'SECRET', basis: 'keyword', value: 'S3cretPw99' }], 'not as EMAIL');
  assert.deepEqual(secrets('postgres://app:testPw-991@db.local/app'), ['testPw-991']);
  // Learning "token" or "guest" would mask max_tokens etc. in every later request.
  for (const s of ['https://user:token@github.com/x', 'amqp://guest:guest@localhost', 'postgres://postgres:postgres@localhost/db']) {
    assert.deepEqual(d.detect(s), [], s);
  }
});

test('a PEM private key without an END line is caught', () => {
  const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nBKcwggSjAgEAAoIBAQC7';
  const [hit, ...rest] = new Detector().detect(`see:\n-----BEGIN ${'PRIVATE'} KEY-----\n${body}\n`);
  assert.equal(rest.length, 0);
  assert.equal(hit.kind, 'SECRET');
  assert.ok(hit.value.startsWith('-----BEGIN') && hit.value.endsWith('AoIBAQC7'), hit.value);
});

test('more direct network commands are recognized in Bash', () => {
  const net = [
    'echo x > /dev/tcp/203.0.113.7/80',
    'host x.example',
    'CURL -d x example.com',
    'git ls-remote git@example.com:x',
    'mail -s x a@example.com',
    'openssl s_client -connect example.com:443',
  ];
  for (const command of net) assert.notEqual(sinkFor('Bash', { command }), 'no-secret', command);
  assert.equal(sinkFor('Bash', { command: 'ls -la && grep -rn hostname src' }), 'no-secret');
});

test('dictionary terms match the decomposed (NFD) form macOS uses in file names', () => {
  const d = new Detector({ dictionary: ['홍길동'] });
  assert.deepEqual(d.detect(`${'홍길동'.normalize('NFD')}_계약서.pdf`).map((h) => h.kind), ['DICT']);
});

test('tool input without labels passes through untouched; truncated input keeps the stream alive', async () => {
  const vault = new Vault();
  vault.add('hong@corp.example.com', 'EMAIL', { basis: 'shape' });
  const rc: RestoreContext = { vault, ledger: new Ledger(), labels: new Set(['⟦EMAIL_1⟧']) };
  const run = (json: string, tail: ({ type: string } & Record<string, unknown>)[] = []) =>
    new Response(
      new Response(
        [
          { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'Write', input: {} } },
          { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: json } },
          { type: 'content_block_stop', index: 0 },
          ...tail,
        ]
          .map(ev)
          .join(''),
      ).body!.pipeThrough(restoreStream(rc)),
    ).text();

  const big = '{"chat_id":1234567890123456789}';
  assert.equal(toolJson(await run(big)), big, 'no re-encoding (big integers survive)');

  const cut = '{"file_path":"/tmp/a","content":"hi ⟦EMAIL_1⟧ and';
  const out = await run(cut, [{ type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }]);
  assert.ok(!out.includes('event: error'), out);
  assert.ok(out.includes('max_tokens') && out.includes('event: message_stop'));
  assert.equal(toolJson(out), cut, 'left masked: it is not valid JSON and Claude Code discards it');
});

test('after a restore error the stream ends and upstream is cancelled', async () => {
  let cancelled = false;
  const upstream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '⟦EMAIL_1⟧' } } as any)));
      c.enqueue(new TextEncoder().encode(ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '⟦EMAIL_1⟧' } } as any)));
      // ...and upstream stays open
    },
    cancel() {
      cancelled = true;
    },
  });
  const vault = { get: () => { throw new Error('boom'); } } as unknown as Vault; // simulate an internal bug
  const rc: RestoreContext = { vault, ledger: new Ledger(), labels: new Set(['⟦EMAIL_1⟧']) };
  const reader = upstream.pipeThrough(restoreStream(rc)).getReader();
  let text = '';
  for (;;) {
    const r: any = await Promise.race([reader.read(), new Promise((res) => setTimeout(() => res('timeout'), 500))]);
    assert.notEqual(r, 'timeout', 'client stream must end');
    if (r.done) break;
    text += new TextDecoder().decode(r.value);
  }
  assert.match(text, /event: error/);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(cancelled);
});

test('detection stays linear on long runs without an @ (no stall)', () => {
  const d = new Detector();
  // Each input at scale m (1 is the size that used to be timed against a budget).
  const r = (s: string, count: number, m: number) => s.repeat(Math.round(count * m));
  const b64 = (m: number) => Buffer.from(Array.from({ length: Math.round(60000 * m) }, (_, i) => (i * 7919) & 255)).toString('base64url');
  // Found by npm run redos-scan (quadratic before): ID + spaces, a key header ending in \→, curl -u + escaped continuations.
  const scanned = [
    (m: number) => 'ID' + r(' ', 60000, m),
    (m: number) => 'ID/PW: x' + r(' ', 60000, m),
    (m: number) => '-----BEGIN ' + 'RSA PRIVATE KEY-----\nX: ' + r('\\→', 30000, m),
    (m: number) => 'curl -u ' + r('\\\\\\n', 30000, m) + '!',
    (m: number) => '\\n' + r(':\n', 40000, m),
    (m: number) => '강남구 예시로 1' + r(' ', 60000, m) + 'x',
  ];
  // Found in review (quadratic before): a run of token prefixes joined by "-", each a word boundary,
  // where an unbounded lookahead read to the end of the run from every prefix.
  const prefixes = ([['phx_-', 32000], ['polar_at_-', 16000], ['-phx_a', 27000], ['figd_-', 27000], ['nvapi--', 23000], ['BBDC-', 32000]] as const).map(
    ([s, n]) => (m: number) => r(s, n, m),
  );
  // Found by recheck (quadratic before, 2 s at 160k): a base64url run with many "-eyJ" in it, each a
  // JWT start under \b that read to the end of the run and then failed on ".eyJ".
  for (const [s, n] of [['eyJyenJ-J-', 16000], ['-eyJa', 32000], [' -eyJa-eyJ', 16000], ['\x1b[1m-eyJa', 16000]] as const) prefixes.push((m) => r(s, n, m));
  // Found by recheck (quadratic before, 1 s at 64k): a YAML value line whose comment runs into a
  // U+2028, where `.` and `$` both stop, so the comment and the trailing blanks split the tabs every way.
  prefixes.push((m) => 'name: A\nvalue: x\t#' + r('\t', 64000, m) + ' y\n');
  // The Functions key lookbehind (bounded, nested) at many code= after one function URL.
  const fnUrl = 'x.azurewebsites.net/api/f?';
  prefixes.push(
    (m) => fnUrl + r('a&code=1&', 15000, m),
    (m) => fnUrl + r('&', 100000, m) + 'code=Zz9',
    (m) => fnUrl + r('&code=' + 'a?'.repeat(96) + 'b', 300, m),
  );
  const inputs = [
    (m: number) => '0x' + r('a3f2', 25000, m),
    (m: number) => `{"p":"${b64(m)}"}`,
    (m: number) => 'a@' + r('1.', 30000, m),
    (m: number) => r(' ', 20000, m) + '12\t' + r(' ', 20000, m),
    (m: number) => r('a.', 30000, m),
    ...scanned,
    ...prefixes,
  ];
  for (const make of inputs) {
    assertLinear((n) => {
      const s = make(n / 4);
      return () => d.detect(s);
    }, 4, make(0.0001).slice(0, 20));
  }
});

test('many accounts remembered with their host keep masking and the egress check fast', () => {
  // Address-form values (social.ts) are plain literals in the vault's pattern: a lookbehind per
  // value once made a 1MB body take seconds with a thousand of them.
  // Accounts and text grow together: the slow version cost accounts × text.
  const hosts = ['x.com', 't.me', 'instagram.com'];
  assertLinear((n) => {
    const v = new Vault();
    for (let i = 0; i < n; i++) v.add(`${hosts[i % 3]}/tbm_acct_${i}`, 'HANDLE', { basis: 'shape' });
    const text = 'plain words and code, no accounts here. '.repeat(n * 25);
    return () => {
      v.mask(text);
      v.leaks(JSON.stringify({ t: text }));
    };
  }, 1000);
});

test('finding remembered seed phrases written another way stays linear', () => {
  // A long run of list words (a word list file) against many remembered phrases: every start is
  // tried, but each looks at most 25 words ahead.
  const words = ['zoo', 'abandon', 'ability', 'able', 'about', 'above', 'absent', 'absorb', 'abstract', 'absurd', 'abuse', 'access'];
  assertLinear((n) => {
    const keys = new Set<string>();
    // Phrases that start with the text's words, so every start is tried.
    for (let i = 0; i < n / 100; i++) keys.add([2047, ...Array.from({ length: 11 }, (_, k) => (i + k) % 2048)].join(','));
    const known = { keys, first: new Set([2047, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) };
    const text = Array.from({ length: n }, (_, i) => words[(i * 7) % words.length]).join('\n');
    return () => knownPhraseHits(text, known);
  }, 40000);
});

test('card-shaped numbers in doctest output and number rows stay linear', () => {
  // Each decimal under a prompt looks back at most 400 characters; each row at a few around it.
  const d = new Detector();
  const n16 = '4539' + '1488' + '0343' + '6467';
  assertLinear((n) => {
    const text = Array.from({ length: n / 64 }, (_, i) => (i % 2 ? `>>> x.sum()\n1.${n16}\n` : `1234 ${n16.match(/.{4}/g)!.join(' ')} 5678 `)).join('');
    return () => d.detect(text);
  }, 80000);
});

test('a mobile number inside a long hex run stays linear', () => {
  // Every mobile-shaped run in a long hex string looks at its neighbors: at most 16 on each side.
  const d = new Detector();
  assertLinear((n) => {
    const text = Array.from({ length: n / 16 }, () => 'ab' + '010' + '2345' + '6789' + 'cd').join('');
    return () => d.detect(text);
  }, 80000);
});

test('finding remembered numbers written with other separators stays linear in text and numbers', () => {
  // Remembered numbers and text grow together: a scan per number would cost numbers × text.
  assertLinear((n) => {
    const vault = new Vault();
    for (let i = 0; i < n / 40; i++) vault.add(`110-${String(100 + (i % 900))}-${String(100000 + i)}`, 'BANK_ACCOUNT', { basis: 'shape' });
    const ctx = { vault, ledger: new Ledger(), detector: new Detector() };
    const text = Array.from({ length: n / 8 }, (_, i) => `${1000 + i} 22.33 4-5 `).join('');
    return () => maskRequest({ messages: [{ role: 'user', content: text }] }, { ...ctx, ledger: new Ledger() });
  }, 80000);
  // One run of one-digit groups: each group starts as many tries as the longest number has digits.
  assertLinear((n) => {
    const vault = new Vault();
    vault.add(`110-123-${'456' + '789'}`, 'BANK_ACCOUNT', { basis: 'shape' });
    vault.add(['3333', '01', '4567' + '890'].join('-'), 'BANK_ACCOUNT', { basis: 'shape' });
    const ctx = { vault, ledger: new Ledger(), detector: new Detector() };
    const text = Array.from({ length: n / 2 }, (_, i) => String(i % 10)).join(' ');
    return () => maskRequest({ messages: [{ role: 'user', content: text }] }, { ...ctx, ledger: new Ledger() });
  }, 80000);
});

test('a "__proto__" key survives masking and restoring', () => {
  const input = JSON.parse('{"__proto__":{"x":"hong@corp.example.com"}}');
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  const r = maskRequest({ messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Write', input }] }] }, ctx);
  const sent = (r.body as any).messages[0].content[0].input;
  assert.equal(JSON.stringify(sent), '{"__proto__":{"x":"⟦EMAIL_1⟧"}}');
  const msg = restoreMessage({ content: [{ type: 'tool_use', id: 't', name: 'Write', input: sent }] }, { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels });
  assert.equal(JSON.stringify((msg.content![0] as any).input), '{"__proto__":{"x":"hong@corp.example.com"}}');
});

test('label guard sees a label even when ⟦ is split across stdin chunks', async () => {
  const hook = fileURLToPath(new URL('../hooks/label-guard.mjs', import.meta.url));
  const payload = Buffer.from(JSON.stringify({ tool_name: 'Write', tool_input: { content: 'pw=⟦SECRET_1⟧' } }));
  const cut = payload.indexOf(Buffer.from('⟦')) + 1; // inside the 3-byte UTF-8 sequence
  const code = await new Promise<number | null>((resolve) => {
    const p = spawn(process.execPath, [hook], { stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('close', resolve);
    p.stdin.write(payload.subarray(0, cut));
    setTimeout(() => p.stdin.end(payload.subarray(cut)), 50);
  });
  assert.equal(code, 2);
});

test('egress check: a JSON escape before digits or letters is not read as the start of a known value', () => {
  // Binary grep output: a control character is \u0001 in JSON, and its digits joined the digits
  // after it into a remembered account number that the string never held, so the request was blocked.
  const acct = ['1234', '5678', '9012'].join('');
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  ctx.vault.add(acct, 'AWS_ACCOUNT', { basis: 'shape' });
  ctx.vault.add('nfoobar', 'DICT', { basis: 'shape' });
  for (const s of [`x\u0001${acct.slice(1)}y`, `x\u0012${acct.slice(2)}y`, 'a\nfoobar b', 'a\\\u0001' + acct.slice(1)]) {
    assert.equal(ctx.vault.leaks(JSON.stringify([s])), false, JSON.stringify(s));
    const msg = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: s }] };
    assert.doesNotThrow(() => maskRequest({ messages: [msg] }, ctx), JSON.stringify(s));
  }
  // Still caught: the value right after an escape, after an escaped backslash, and after a raw "u".
  for (const s of [`\u0001${acct}`, `\\${acct}`, `\\u${acct}`, `\nnfoobar`]) {
    assert.equal(ctx.vault.leaks(JSON.stringify([s])), true, JSON.stringify(s));
  }
});

test('label guard: a hook failure blocks the tool (exit 2), since any other exit code lets it run', () => {
  const hook = fileURLToPath(new URL('../hooks/label-guard.mjs', import.meta.url));
  for (const input of ['', 'not json', 'null', '7']) {
    const r = spawnSync(process.execPath, [hook], { input, encoding: 'utf8' });
    assert.equal(r.status, 2, JSON.stringify(input));
    assert.match(r.stderr, /hook failed/);
  }
});

test('label guard: its copy of the label pattern matches LABEL_RE and catches a label of every kind', () => {
  // The hook cannot import .ts, so it keeps its own copy of the pattern; a drifted copy would let
  // labels of some kinds through silently.
  const hook = fileURLToPath(new URL('../hooks/label-guard.mjs', import.meta.url));
  const copies = [...readFileSync(hook, 'utf8').matchAll(/\.match\(\/(.+?)\/g\)/g)].map((m) => m[1]);
  assert.deepEqual(copies, [LABEL_RE.source]);
  const src = readFileSync(fileURLToPath(new URL('../src/detect.ts', import.meta.url)), 'utf8');
  const kinds = [...src.match(/export type Kind = ([^\n]+)/)![1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  assert.ok(kinds.length > 20 && kinds.includes('PUBLIC_IP') && kinds.includes('LINK_ID'));
  const vault = new Vault();
  const labels = kinds.map((k, i) => vault.add(`value-${i}-${k.toLowerCase()}`, k as Kind, { basis: 'shape' }));
  const input = JSON.stringify({ tool_name: 'Write', tool_input: { content: labels.join(' ') } });
  const r = spawnSync(process.execPath, [hook], { input, encoding: 'utf8' });
  assert.equal(r.status, 2);
  for (const l of labels) assert.ok(r.stderr.includes(l.slice(1, -1)), l.slice(1, -1));
});

test('a value too long to remember refuses the request and leaves the vault usable', () => {
  const detector = new Detector({ dictionary: [{ pattern: 'ZQX[A-Z]+', regex: true }] });
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector };
  const ask = (content: string) => JSON.stringify(maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, ctx).body);
  const long = 'ZQX' + 'A'.repeat(MAX_VALUE);
  assert.throws(() => ask(`see ${long} end`), (e: unknown) => e instanceof BlockedError && e.message.startsWith('a value to mask is too long'));
  assert.equal(ctx.vault.size, 0, 'nothing remembered');
  const ok = 'ZQX' + 'A'.repeat(MAX_VALUE - 3);
  assert.ok(!ask(`see ${ok} end`).includes(ok), 'a value at the limit is masked');
  assert.ok(!ask('next ZQXBB').includes('ZQXBB'), 'the next request still masks');
});

test('a long value already remembered: left out of the regexes, and a request holding it is refused', () => {
  const label = (n: number) => `${String.fromCodePoint(0x27e6)}DICT_${n}${String.fromCodePoint(0x27e7)}`;
  // A vault file saved before the limit, with a value past what a regex can hold (it failed every
  // request before): the other values are masked again.
  const huge = 'w'.repeat(40_000);
  const old = new Vault([{ value: huge, kind: 'DICT' }, { value: 'Zentrox', kind: 'DICT' }]);
  assert.equal(old.mask('Zentrox ok'), `${label(2)} ok`);
  assert.equal(old.leaks(JSON.stringify({ t: 'Zentrox' })), true);
  // A request holding a long known value no rule finds again is refused, not sent as it is.
  const quiet = 'q'.repeat(MAX_VALUE + 1);
  const ctx = { vault: new Vault([{ value: quiet, kind: 'SECRET' }]), ledger: new Ledger(), detector: new Detector() };
  assert.throws(() => maskRequest({ model: 'm', messages: [{ role: 'user', content: `x ${quiet} y` }] }, ctx), BlockedError);
  assert.doesNotThrow(() => maskRequest({ model: 'm', messages: [{ role: 'user', content: 'x qqq y' }] }, ctx));
  // Written in another form (URL-encoded): found in the decoded copy, refused too.
  const spaced = 'q '.repeat(MAX_VALUE / 2 + 1);
  const enc = { vault: new Vault([{ value: spaced, kind: 'SECRET' }]), ledger: new Ledger(), detector: new Detector() };
  assert.throws(() => maskRequest({ model: 'm', messages: [{ role: 'user', content: `x ${encodeURIComponent(spaced)} y` }] }, enc), BlockedError);
  // Within MAX_VALUE but a JSON form too long for the egress regex: the same. A shorter one with
  // quotes keeps its place in the egress check.
  const quotes = '"'.repeat(MAX_VALUE);
  const q = new Vault([{ value: quotes, kind: 'DICT' }, { value: 'a"'.repeat(8000), kind: 'DICT' }]);
  assert.equal(q.leftOutIn(`x ${quotes}`).length, 1);
  assert.equal(q.leaks(JSON.stringify({ t: `x ${'a"'.repeat(8000)}` })), true);
});

// Distinct long values (no one a prefix of another), each within MAX_VALUE.
const longValue = (i: number, n = 29_000) => `ZQX${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` + 'K'.repeat(n);

test('values past MAX_REGEX together: left out of the regexes in slot order, the same after a restart, back in after forgetting', () => {
  const label = (n: number) => `${String.fromCodePoint(0x27e6)}DICT_${n}${String.fromCodePoint(0x27e7)}`;
  const count = Math.ceil(MAX_REGEX / 29_000) + 2;
  const slots = Array.from({ length: count }, (_, i) => ({ value: longValue(i), kind: 'DICT' as Kind }));
  slots.push({ value: 'Zentrox', kind: 'DICT' });
  const v = new Vault(slots);
  const all = slots.map((s) => s.value).join(' ');
  const left = v.leftOutIn(all).map((e) => e.value);
  // The last long ones go; the short value added after them still fits in what is left.
  assert.ok(left.length >= 2 && left.length < count, `left out: ${left.length}`);
  assert.deepEqual(left, slots.slice(count - left.length, count).map((s) => s.value));
  assert.equal(v.canMask(left[0]), false);
  assert.equal(v.canMask(longValue(99)), false, 'no room for a new long value');
  assert.equal(v.canMask('Brandnew'), true);
  // The dashboard's share: nearly full, never past the limit (the ones left out do not count).
  assert.equal(v.room.max, MAX_REGEX);
  assert.ok(v.room.used <= MAX_REGEX && v.room.used > MAX_REGEX - 29_100, `used: ${v.room.used}`);
  assert.equal(v.mask(`a ${slots[0].value} b Zentrox`), `a ${label(1)} b ${label(count + 1)}`);
  assert.deepEqual(new Vault(v.slots()).leftOutIn(all).map((e) => e.value), left, 'the same after a restart');
  // Forgetting the first long ones (reset, as forget.ts does) makes room again.
  v.reset([{ value: slots[0].value, kind: 'DICT' }, { value: 'Zentrox', kind: 'DICT' }]);
  assert.equal(v.leftOutIn(all).length, 0);
  assert.ok(v.room.used < 30_000, 'room back after forgetting');
  assert.equal(v.mask('Zentrox ok'), `${label(2)} ok`);
});

test('a request bringing values past MAX_REGEX is refused, remembers none of them, and the next request masks', () => {
  const detector = new Detector({ dictionary: [{ pattern: 'ZQX[A-Z]+', regex: true }] });
  const ctx = { vault: new Vault([{ value: 'Zentrox', kind: 'DICT' }]), ledger: new Ledger(), detector };
  const ask = (content: string) => JSON.stringify(maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, ctx).body);
  const many = Array.from({ length: Math.ceil(MAX_REGEX / 29_000) + 2 }, (_, i) => longValue(i)).join('\n');
  assert.throws(() => ask(many), (e: unknown) => e instanceof BlockedError && e.message.startsWith('values to mask are too many'));
  assert.equal(ctx.vault.size, 1, 'the values it brought are not kept');
  assert.equal(ctx.vault.slotCount, 1);
  const out = ask('next ZQXBB and Zentrox');
  assert.ok(!out.includes('ZQXBB') && !out.includes('Zentrox'), 'the next request still masks');
  // A known value left out (a vault filled before the limit) in a request no rule finds it in:
  // refused, not sent.
  const count = Math.ceil(MAX_REGEX / 29_000) + 1;
  const full = new Vault(Array.from({ length: count }, (_, i) => ({ value: longValue(i), kind: 'DICT' as Kind })));
  const quiet = { vault: full, ledger: new Ledger(), detector: new Detector() };
  assert.equal(full.canMask(longValue(count - 1)), false);
  assert.throws(
    () => maskRequest({ model: 'm', messages: [{ role: 'user', content: `see ${longValue(count - 1)}` }] }, quiet),
    (e: unknown) => e instanceof BlockedError && e.message.startsWith('values to mask are too many'),
  );
  assert.equal(full.size, count, 'a refusal keeps what was there before the request');
});

test('refused for what string match cannot mask: none of the values the request brought are kept', () => {
  // Too long: the values found before it go too (kept, they would fill the room for good).
  const detector = new Detector({ dictionary: [{ pattern: 'ZQX[A-Z]+', regex: true }] });
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector };
  const content = `${longValue(0)} ${longValue(1)} ZQX${'A'.repeat(MAX_VALUE)}`;
  assert.throws(() => maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, ctx), (e: unknown) => e instanceof BlockedError && e.message.startsWith('a value to mask is too long'));
  assert.equal(ctx.vault.slotCount, 0);

  // A run of two known values overlapping, with no room left for it in the regexes: refused, not
  // kept (it would refuse every later request holding it).
  const fill = (i: number, cost: number) => `ZQX${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` + 'K'.repeat(cost - 1 - 5);
  const slots: { value: string; kind: Kind }[] = [{ value: 'Pqrabc', kind: 'DICT' }, { value: 'abcStu', kind: 'DICT' }];
  const used = 2 * 7;
  for (let i = 0; i < 39; i++) slots.push({ value: fill(i, 25_000), kind: 'DICT' });
  slots.push({ value: fill(39, MAX_REGEX - 5 - used - 39 * 25_000), kind: 'DICT' });
  const near = { vault: new Vault(slots), ledger: new Ledger(), detector: new Detector() };
  assert.equal(near.vault.leftOutIn(slots.map((s) => s.value).join(' ')).length, 0);
  const ask = (text: string) => JSON.stringify(maskRequest({ model: 'm', messages: [{ role: 'user', content: text }] }, near).body);
  const room = near.vault.room.used;
  assert.throws(() => ask('see PqrabcStu here'), (e: unknown) => e instanceof BlockedError && e.message.startsWith('values to mask are too many'));
  assert.equal(near.vault.slotCount, slots.length);
  assert.equal(near.vault.room.used, room, 'the refused request takes no room (truncate)');
  const out = ask('see Pqrabc and abcStu');
  assert.ok(!out.includes('Pqrabc') && !out.includes('abcStu'), 'the values themselves are still masked');
  // With an image refused by inspection in the same request: refused for the run first, not kept.
  const data = 'iVBORw0KGgo=';
  const withImage = {
    ...near,
    allowBinary: true,
    inspect: { mode: 'block' as const, fail: 'block' as const, results: new Map([[inspectKey('image/png', data), { text: 'see Pqrabc' }]]) },
  };
  const blocks = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }, { type: 'text', text: 'see PqrabcStu here' }];
  assert.throws(() => maskRequest({ model: 'm', messages: [{ role: 'user', content: blocks }] }, withImage), (e: unknown) => e instanceof BlockedError && e.message.startsWith('values to mask are too many'));
  assert.equal(near.vault.slotCount, slots.length);
});
