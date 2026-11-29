// Regression tests for issues found in the second, independent review.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { restoreMessage, restoreStream, sinkFor, type RestoreContext } from '../src/restore.ts';
import { Ledger, Vault } from '../src/vault.ts';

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
  assert.deepEqual(d.detect('redis://:S3cretPw99@10.0.0.5:6379').filter((h) => h.kind !== 'PRIVATE_IP'), [{ kind: 'SECRET', value: 'S3cretPw99' }]);
  assert.deepEqual(d.detect('redis://:S3cretPw99@cache.internal:6379'), [{ kind: 'SECRET', value: 'S3cretPw99' }], 'not as EMAIL');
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
  vault.add('hong@corp.example.com', 'EMAIL');
  const rc: RestoreContext = { vault, ledger: new Ledger(), labels: new Set(['⟦EMAIL_1⟧']) };
  const run = (json: string, tail: object[] = []) =>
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
  const b64 = Buffer.from(Array.from({ length: 60000 }, (_, i) => (i * 7919) & 255)).toString('base64url');
  // Found by npm run redos-scan (quadratic before): ID + spaces, a key header ending in \→, curl -u + escaped continuations.
  const scanned = ['ID' + ' '.repeat(60000), 'ID/PW: x' + ' '.repeat(60000), '-----BEGIN ' + 'RSA PRIVATE KEY-----\nX: ' + '\\→'.repeat(30000), 'curl -u ' + '\\\\\\n'.repeat(30000) + '!', '\\n' + ':\n'.repeat(40000), '강남구 예시로 1' + ' '.repeat(60000) + 'x'];
  // Found in review (quadratic before): a run of token prefixes joined by "-", each a word boundary,
  // where an unbounded lookahead read to the end of the run from every prefix.
  const prefixes = ['phx_-'.repeat(32000), 'polar_at_-'.repeat(16000), '-phx_a'.repeat(27000), 'figd_-'.repeat(27000), 'nvapi--'.repeat(23000), 'BBDC-'.repeat(32000)];
  // Found by recheck (quadratic before, 2 s at 160k): a base64url run with many "-eyJ" in it, each a
  // JWT start under \b that read to the end of the run and then failed on ".eyJ".
  prefixes.push('eyJyenJ-J-'.repeat(16000), '-eyJa'.repeat(32000), ' -eyJa-eyJ'.repeat(16000), '\x1b[1m-eyJa'.repeat(16000));
  // Found by recheck (quadratic before, 1 s at 64k): a YAML value line whose comment runs into a
  // U+2028, where `.` and `$` both stop, so the comment and the trailing blanks split the tabs every way.
  prefixes.push('name: A\nvalue: x\t#' + '\t'.repeat(64000) + ' y\n');
  // The Functions key lookbehind (bounded, nested) at many code= after one function URL.
  const fnUrl = 'x.azurewebsites.net/api/f?';
  prefixes.push(fnUrl + 'a&code=1&'.repeat(15000), fnUrl + '&'.repeat(100000) + 'code=Zz9', fnUrl + ('&code=' + 'a?'.repeat(96) + 'b').repeat(300));
  for (const s of ['0x' + 'a3f2'.repeat(25000), `{"p":"${b64}"}`, 'a@' + '1.'.repeat(30000), ' '.repeat(20000) + '12\t' + ' '.repeat(20000), 'a.'.repeat(30000), ...scanned, ...prefixes]) {
    const t = performance.now();
    d.detect(s);
    assert.ok(performance.now() - t < 300, `${(performance.now() - t).toFixed(0)}ms on ${s.slice(0, 20)}…`);
  }
});

test('many accounts remembered with their host keep masking and the egress check fast', () => {
  // Address-form values (social.ts) are plain literals in the vault's pattern: a lookbehind per
  // value once made a 1MB body take seconds with a thousand of them.
  const v = new Vault();
  const hosts = ['x.com', 't.me', 'instagram.com'];
  for (let i = 0; i < 1000; i++) v.add(`${hosts[i % 3]}/tbm_acct_${i}`, 'HANDLE');
  const text = 'plain words and code, no accounts here. '.repeat(25_000);
  const t = performance.now();
  v.mask(text);
  v.leaks(JSON.stringify({ t: text }));
  const ms = performance.now() - t;
  assert.ok(ms < 500, `${ms.toFixed(0)}ms`);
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
  ctx.vault.add(acct, 'AWS_ACCOUNT');
  ctx.vault.add('nfoobar', 'DICT');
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
