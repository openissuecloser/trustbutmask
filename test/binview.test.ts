// Values written as base64, hex or a hex dump (binview.ts): found in the decoded view, masked in
// their encoded form, with nothing of them left readable.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { binaryViews } from '../src/binview.ts';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { type Entry, isGone, Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

const d = new Detector();
const context = () => ({ detector: d, vault: new Vault(), ledger: new Ledger() });
type Ctx = ReturnType<typeof context>;
const send = (ctx: Ctx, content: string) => (maskRequest({ messages: [{ role: 'user', content }] }, ctx).body as any).messages[0].content as string;

// Fake values assembled at runtime so scanners and the proxy running this session don't learn them.
const TOKEN = 'ghp_' + 'A1b2C3d4E5f6G7h8' + 'I9j0K1l2M3n4O5p6Q7r8';
const MAIL = 'kim.cs' + '@' + 'corp.example.com';
const ENV = `APP_ENV=prod\nGITHUB_TOKEN=${TOKEN}\nSUPPORT=${MAIL}\n`;
const b64 = (s: string) => Buffer.from(s).toString('base64');
const hex = (s: string) => Buffer.from(s).toString('hex');

function xxd(s: string): string {
  const buf = Buffer.from(s);
  const lines: string[] = [];
  for (let o = 0; o < buf.length; o += 16) {
    const chunk = buf.subarray(o, o + 16);
    const groups: string[] = [];
    for (let i = 0; i < chunk.length; i += 2) groups.push(chunk.subarray(i, i + 2).toString('hex'));
    const text = [...chunk].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${o.toString(16).padStart(8, '0')}: ${groups.join(' ').padEnd(39)}  ${text}`);
  }
  return lines.join('\n');
}
function hexdumpC(s: string): string {
  const buf = Buffer.from(s);
  const lines: string[] = [];
  for (let o = 0; o < buf.length; o += 16) {
    const bytes = [...buf.subarray(o, o + 16)].map((b) => b.toString(16).padStart(2, '0'));
    const left = bytes.slice(0, 8).join(' ');
    const right = bytes.slice(8).join(' ');
    const text = [...buf.subarray(o, o + 16)].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${o.toString(16).padStart(8, '0')}  ${(left + '  ' + right).padEnd(49)} |${text}|`);
  }
  return lines.join('\n');
}

/** Everything readable from the sent text: as written, each base64 or hex run decoded at every offset, and a dump's text column. */
function readable(out: string): string {
  const parts = [out];
  for (const m of out.matchAll(/[A-Za-z0-9+/]{8,}={0,2}/g)) for (let k = 0; k < 4; k++) parts.push(Buffer.from(m[0].slice(k), 'base64').toString('latin1'));
  for (const m of out.matchAll(/[0-9a-f]{8,}/g)) for (let k = 0; k < 2; k++) parts.push(Buffer.from(m[0].slice(k), 'hex').toString('latin1'));
  for (const line of out.split('\n')) parts.push(line.replace(/^.*? {2}/, '').replace(/\|/g, ''));
  return parts.join('\n');
}
/** 8-character pieces of the values that can still be read from the sent text. */
const leaks = (out: string, ...values: string[]) => {
  const r = readable(out);
  return values.flatMap((v) => Array.from({ length: v.length - 7 }, (_, i) => v.slice(i, i + 8))).filter((p) => r.includes(p));
};

test('base64 of a file: one line, wrapped, URL-safe, in a YAML Secret', () => {
  const one = b64(ENV);
  const cases = [
    `$ base64 .env\n${one}\n`,
    `$ base64 -w76 .env\n${one.match(/.{1,76}/g)!.join('\n')}\n`,
    `$ openssl base64 -in .env\n${one.match(/.{1,64}/g)!.join('\n')}\n`,
    `apiVersion: v1\nkind: Secret\ndata:\n  config: ${one}\n`,
    `token=${Buffer.from(ENV).toString('base64url')}`,
    `     1→data:\n     2→  env: |\n` + one.match(/.{1,64}/g)!.map((l, i) => `${String(i + 3).padStart(6)}→    ${l}`).join('\n'), // Read's line numbers
    JSON.stringify({ output: `$ base64 .env\n${one}\n` }), // inside a JSON string
  ];
  for (const s of cases) assert.deepEqual(leaks(send(context(), s), TOKEN, MAIL), [], s.slice(0, 40));
});

test('hex of a file, lower and upper case', () => {
  for (const s of [hex(ENV), hex(ENV).toUpperCase()]) assert.deepEqual(leaks(send(context(), `$ xxd -p .env\n${s}\n`), TOKEN, MAIL), [], s.slice(0, 12));
});

test('hex dumps: the hex and the text column are both masked', () => {
  for (const [name, dump] of [
    ['xxd', xxd(ENV)],
    ['hexdump -C', hexdumpC(ENV)],
    ['xxd, Read line numbers', xxd(ENV).split('\n').map((l, i) => `${String(i + 1).padStart(6)}→${l}`).join('\n')],
  ]) {
    const out = send(context(), `$ dump .env\n${dump}\n`);
    assert.deepEqual(leaks(out, TOKEN, MAIL), [], name);
    assert.ok(out.includes('APP_ENV='), `${name}: lines without a value stay readable`);
  }
});

test('a file that starts with a byte order mark: the same units are masked as without it', () => {
  // Notepad and PowerShell 5 write UTF-8 with a BOM. The decoder used to drop it, which put every
  // span three bytes early: the last bytes of a value stayed in the sent text.
  const BOM = String.fromCodePoint(0xfeff);
  for (const env of [ENV, `GITHUB_TOKEN=${TOKEN}\nAPP_ENV=prod\n`]) {
    // Three bytes are four base64 characters or six hex digits, so the rest lines up with the plain file's.
    assert.equal(send(context(), b64(BOM + env)), b64(BOM) + send(context(), b64(env)), 'base64');
    assert.equal(send(context(), hex(BOM + env)), hex(BOM) + send(context(), hex(env)), 'hex');
    // A dump: no line that holds a byte of the value is left.
    const dump = xxd(BOM + env);
    const out = send(context(), `$ xxd .env\n${dump}\n`);
    const at = Buffer.from(BOM + env).indexOf(TOKEN);
    const lines = dump.split('\n');
    for (let line = Math.floor(at / 16); line <= Math.floor((at + TOKEN.length - 1) / 16); line++) assert.ok(!out.includes(lines[line]), `xxd line ${line}`);
  }
});

test('a remembered value written as base64 later, at any offset', () => {
  const ctx = context();
  send(ctx, `GITHUB_TOKEN=${TOKEN}`);
  for (const prefix of ['', 'x', 'xy', 'key: ']) {
    const out = send(ctx, `later ${b64(prefix + TOKEN + ' end')}`);
    assert.deepEqual(leaks(out, TOKEN), [], JSON.stringify(prefix));
  }
});

test('base64 inside a URL path', () => {
  for (const s of [`https://files.test/u/${b64(MAIL)}/`, `https://files.test/${b64(MAIL)}`, `see files.test/${b64(MAIL)} now`])
    assert.deepEqual(leaks(send(context(), s), MAIL), [], s);
});

test('runs that do not decode to text are left as they are', () => {
  const sha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const integrity = 'sha512-' + Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 37 + 11) % 256)).toString('base64');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  for (const s of [sha256, integrity, png, 'getUserByIdAsync', 'ConfigurationManagerFactory', '0123456789abcdef0123456789abcdef'])
    assert.deepEqual(binaryViews(s, { left: 1 << 20 }, () => false), [], s.slice(0, 30));
});

test('a run a rule took whole is not decoded again', () => {
  const basic = 'Authorization: Basic ' + b64('deploy:' + 'Zq7' + 'xK2pL9mW');
  const out = send(context(), basic);
  assert.equal(out.match(/⟦SECRET_\d+⟧/g)?.length, 1, 'one label for the credential');
});

test('the decoded view maps each value back to whole encoding units', () => {
  const s = `x ${b64('id=' + MAIL)} y`;
  const v = binaryViews(s, { left: 1 << 20 }, () => false)[0];
  assert.ok(v.text.includes(MAIL));
  assert.equal(v.oStart[0], 2, 'starts at the run');
  assert.equal(v.oEnd[v.changes - 1], s.length - 2, 'ends at the run, padding included');
});

test('a run decoding to a table mid-line gets a second view with a line break before it', () => {
  const csv = 'id,name,note\n1,kim,hello\n';
  const s = `see data:text/csv;base64,${b64(csv)} end`;
  const views = binaryViews(s, { left: 1 << 20 }, () => false);
  assert.equal(views.length, 2);
  assert.ok(views[0].text.includes(`base64,${csv}`), 'the first view decodes in place');
  assert.ok(views[1].text.includes(`base64,\n${csv}`), 'the second has the break');
  // The break stands for the run's first unit: both views map back to the same original span.
  for (const v of views) assert.deepEqual([v.oStart[0], v.oEnd[v.changes - 1]], [s.indexOf('base64,') + 7, s.length - 4]);
  assert.equal(views[1].dEnd[0] - views[1].dStart[0], views[0].dEnd[0] - views[0].dStart[0] + 1);
  // Not at a line start, nor for text that is no table (one line, or a ; table table.ts does not read).
  for (const t of [`see\n${b64(csv)}`, `note ${b64('just some plain words here')}`, `x ${b64('id;name\n1;kim\n')}`])
    assert.equal(binaryViews(t, { left: 1 << 20 }, () => false).length, 1, t);
});

test('the budget caps what one request decodes', () => {
  const budget = { left: 10 };
  assert.deepEqual(binaryViews(b64(ENV), budget, () => false), []);
  assert.equal(budget.left, 10, 'nothing spent on a run that did not fit');
});

test('an IP or address written as hex or base64 is masked inside the run', () => {
  const ip = ['10', String(20 + 7), String(30 + 4), String(40 + 9)].join('.');
  for (const [name, text] of [
    ['hex', `$ xxd -p cfg\n${hex(`host=${ip}\nport=5432\n`)}\n`],
    ['base64', `cfg: ${b64(`접속 ${ip} 포트`)}`],
  ]) {
    const out = send(context(), text);
    assert.deepEqual(leaks(out, ip), [], name);
  }
  // A value remembered first, then written as hex.
  const ctx = context();
  send(ctx, `server ${ip}`);
  assert.deepEqual(leaks(send(ctx, `later ${hex('to ' + ip + ' now')}`), ip), [], 'remembered, then hex');
});

test('encoded forms are kept as SECRET: restored least, never as another kind', () => {
  const ctx = context();
  send(ctx, `$ xxd .env\n${xxd(ENV)}\n`);
  const forms = [...ctx.vault.slots()].filter((e): e is Entry => !isGone(e) && /^[0-9a-f]{8}: /.test(e.value));
  assert.ok(forms.length > 0);
  for (const e of forms) assert.equal(e.kind, 'SECRET');
});

test('a dump of a big key is remembered line by line, so the request goes through', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(Array.from({ length: 4800 }, (_, i) => (i * 131 + 7) % 256)).toString('base64').match(/.{1,64}/g)!.join('\n') + '\n-----END PRIVATE KEY-----\n';
  const ctx = context();
  const out = send(ctx, `$ hexdump -C key.pem\n${hexdumpC(pem)}\n`);
  assert.ok(!out.includes('BEGIN PRIVATE'), 'the key is masked');
  const dumpForms = [...ctx.vault.slots()].filter((e): e is Entry => !isGone(e) && /^[0-9a-f]{8} {2}/.test(e.value));
  assert.ok(dumpForms.length > 1, 'several dump forms');
  assert.ok(Math.max(...dumpForms.map((e) => e.value.length)) <= 4200, 'no single huge dump form');
});

test('a dump in a JSON string, and text before its first line', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(Array.from({ length: 4800 }, (_, i) => (i * 131 + 7) % 256)).toString('base64').match(/.{1,64}/g)!.join('\n') + '\n-----END PRIVATE KEY-----\n';
  // An MCP or script result as JSON text: the dump's line breaks are escaped \n characters.
  const json = JSON.stringify({ stdout: hexdumpC(pem) });
  const out = send(context(), `result: ${json}`);
  assert.ok(!out.includes('2d 2d 2d 2d 2d 42 45 47'), 'the key header bytes are masked');
  assert.ok(!out.includes('BEGIN PRIVATE'));
  // Other text on the dump's first line.
  const prefixed = send(context(), `out: ${xxd(ENV)}\n`);
  assert.deepEqual(leaks(prefixed, TOKEN, MAIL), [], 'text before the first line');
  assert.ok(prefixed.startsWith('out: '), 'the text before the dump stays');
});

test('hex after 0x or \\x, xxd -u, base64 closed by a quote', () => {
  const ctx = () => context();
  assert.deepEqual(leaks(send(ctx(), `SELECT 0x${hex(ENV)}`), TOKEN), [], '0x');
  assert.deepEqual(leaks(send(ctx(), `bytea: \\x${hex(ENV)}`), TOKEN), [], '\\x');
  assert.deepEqual(leaks(send(ctx(), `$ xxd -u .env\n${xxd(ENV).replace(/: ([0-9a-f ]+) /g, (m) => m.toUpperCase())}\n`), TOKEN), [], 'xxd -u');
  const wrapped = b64(ENV).match(/.{1,76}/g)!;
  assert.deepEqual(leaks(send(ctx(), `{"data": "${wrapped.join('\\n')}", "x": 1}`), TOKEN), [], 'JSON source, last line before a quote');
});

test('decoding stays linear', () => {
  assertLinear((n) => {
    const text = 'AbCd'.repeat(n * 4);
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 20000, 'one long run that is not text');
  assertLinear((n) => {
    const text = `${b64('hello world, plain text')} `.repeat(n);
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 4000, 'many short runs of text');
  assertLinear((n) => {
    const text = 'abcdefghijklmnop\n'.repeat(n);
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 4000, 'many lines of one width');
  assertLinear((n) => {
    // Lines that look almost like a dump's first line, each tried with text before the address.
    const text = `out: 0000000 ${'ab '.repeat(40)}: x - y 00000z\n`.repeat(n);
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 4000, 'many near-dump lines');
  assertLinear((n) => {
    const text = xxd('plain text line. '.repeat(n));
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 1000, 'a long dump');
  assertLinear((n) => {
    const text = `${b64('plain text here')} `.repeat(n * 5);
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 20000, 'tens of thousands of short runs');
  assertLinear((n) => {
    const text = Array.from({ length: n }, (_, i) => `u${i}@corp.example.com ${b64('note number ' + i)}`).join('\n');
    return () => send(context(), text);
  }, 4000, 'detected values and runs mixed, through maskRequest');
  assertLinear((n) => {
    const text = 'x.example/'.repeat(n) + b64(MAIL);
    return () => binaryViews(text, { left: 1 << 30 }, () => false);
  }, 2000, 'a long path');
});
