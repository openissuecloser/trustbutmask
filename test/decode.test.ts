// Values written encoded or escaped: found in a decoded view, masked in their written form.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodedForms, decodedTwin, decodeText, decodeView, hasTerminalCode, originalSpan, TooManyEscapes } from '../src/decode.ts';
import { inspectionHits } from '../src/inspect.ts';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { buildReport, partOf } from '../src/report.ts';
import { restoreText, sinkFor } from '../src/restore.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

const AT = String.fromCharCode(64);
const EMAIL = 'alice.kim' + AT + 'corp-mail.example.com';
const ZWSP = String.fromCharCode(0x200b);
const SHY = String.fromCharCode(0xad);
const fullwidth = (s: string) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');

function run(text: string, opts: { dictionary?: string[]; domains?: string[] } = {}, vault = new Vault()) {
  const r = maskRequest({ messages: [{ role: 'user', content: text }] }, { vault, ledger: new Ledger(), detector: new Detector(opts) });
  const sent = (r.body as { messages: { content: string }[] }).messages[0].content;
  return { sent, vault, labels: r.labels, restored: restoreText(sent, sinkFor(undefined), { vault, ledger: new Ledger(), labels: r.labels }) };
}

test('a Markdown-escaped underscore (\_) does not cut an address, an account link or a key', () => {
  const name = 'jo' + 'hn' + '\\_' + 'qz';
  const email = `${name}@team.corp-${'mail'}.example.com`;
  const link = `x.com/${'jo' + 'hn'}\\_${'qz' + 'w'}`;
  const key = 'gh' + 'p' + '\\_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  for (const v of [email, link, key]) {
    const { sent, restored } = run(`see ${v} here`);
    assert.ok(!sent.includes('hn') && !sent.includes('qz') && !sent.includes('A1b2'), v);
    assert.equal(restored, `see ${v} here`, v);
  }
  // The same escape after JSON (\\_): a Markdown body inside a JSON string read raw.
  const json = `{"body": "key ${key.replace('\\_', '\\\\_')} and ${email.replace('\\_', '\\\\_')}"}`;
  const { sent: sentJson } = run(json);
  assert.ok(!sentJson.includes('A1b2') && !sentJson.includes('hn'), 'after JSON');
  // Remembered as written: the next request masks it by string match alone.
  const { vault } = run(`mail ${email}`);
  assert.ok(vault.has(email));
});

test('decodeView maps each decoded character back to its original span', () => {
  const s = 'a%40b\\u0063&#100;' + ZWSP + 'e';
  const v = decodeView(s)!;
  assert.equal(v.text, 'a@bcde');
  assert.deepEqual(originalSpan(v, 1, 2), [1, 4]); // %40
  assert.deepEqual(originalSpan(v, 3, 5), [5, 17]); // c&#100;
  assert.deepEqual(originalSpan(v, 5, 6), [18, 19]); // e, after the dropped zero-width space
  assert.equal(decodeView('nothing to decode, 100% sure & done'), undefined);
});

test('decodeView: multi-byte UTF-8, invalid bytes kept as written', () => {
  const s = encodeURIComponent('회사') + '/' + '%ED%9A' + '/' + '%FF';
  const v = decodeView(s)!;
  assert.equal(v.text, '회사/%ED%9A/%FF');
  assert.deepEqual(originalSpan(v, 0, 1), [0, 9]);
  assert.equal(decodeView('\\xec\\x82\\xac')!.text, '사');
  assert.equal(decodeView('\\354\\202\\254')!.text, '사'); // octal, as git and sed -n l write it
  assert.equal(decodeView('\\354\\202'), undefined); // incomplete sequence: nothing decodes
  assert.equal(decodeView('C:\\9xy and \\400'), undefined); // not three octal digits of one byte
  assert.equal(decodeView('a\\12b'), undefined); // two digits: not decoded
  assert.equal(decodeView('\\1234')!.text, 'S4'); // three digits, then a plain 4
  assert.equal(decodeView('%EB\\271%84')!.text, '\uBE44'); // escape forms mixed within one character
});

test('decodeView: twice URL-encoded bytes, %uXXXX, Markdown-escaped defang brackets', () => {
  const twice = encodeURIComponent(encodeURIComponent('\uD68C\uC0AC a@b'));
  assert.equal(decodeView(twice)!.text, '\uD68C\uC0AC a@b');
  assert.deepEqual(originalSpan(decodeView('x%2540y')!, 1, 2), [1, 6]);
  // %25 followed by hex that makes no character is a % encoded once, as before.
  assert.equal(decodeView('100%25abc')!.text, '100%abc');
  assert.equal(decodeView('%25ED%259A')!.text, '%ED%9A'); // incomplete sequence encoded twice: each %25 alone
  assert.equal(decodeView('%2525')!.text, '%'); // a % encoded twice
  assert.equal(decodeView('a%u0040b%uAC00')!.text, 'a@b\uAC00');
  assert.equal(decodeView('%u00')?.text, undefined); // not four hex digits
  assert.equal(decodeView('jo\\[at\\]corp\\[dot\\]test')!.text, 'jo[at]corp[dot]test');
  // A regex's escaped brackets around anything else are no change.
  // The closing bracket left plain (Markdown needs only the opening one escaped), and doubled after JSON.
  assert.equal(decodeView('jo\\[at]corp\\[.]test')!.text, 'jo[at]corp[.]test');
  assert.equal(decodeView('jo\\\\[at\\\\]corp')!.text, 'jo[at]corp');
  // The other defang brackets escaped alike; regex groups and words with a bare dot, mismatched
  // brackets and an escaped dot are no change.
  assert.equal(decodeView('jo\\<at\\>corp\\(dot\\)test')!.text, 'jo<at>corp(dot)test');
  assert.equal(decodeView('s/\\(.\\)/x/'), undefined);
  assert.equal(decodeView('grep \\<.\\>'), undefined);
  assert.equal(decodeView('x\\(at\\]y'), undefined);
  assert.equal(decodeView('re\\(\\.\\)'), undefined);
  // Escapes inside an escape, one unit each, mapped back to the whole span.
  assert.equal(decodeView('a&amp;#64;b')!.text, 'a@b');
  assert.deepEqual(originalSpan(decodeView('a&amp;#64;b')!, 1, 2), [1, 10]);
  assert.deepEqual(originalSpan(decodeView('a%26%2364%3Bb')!, 1, 2), [1, 12]);
  assert.equal(decodeView('a\\\\u0040b')!.text, 'a@b');
  assert.equal(decodeView('a%252540b')!.text, 'a@b');
  assert.equal(decodeView('&amp;amp;')!.text, '&'); // & escaped twice
  assert.equal(decodeView('a%2525252540b')!.text, 'a%40b'); // five times: one level left
  assert.equal(decodeView('a&amp;#000000000064;b')!.text, 'a&#000000000064;b'); // inner escape past the cut: none
  assert.equal(decodeView('a&amp;#000000064;b')!.text, 'a@b'); // one ending right at the longest
  assert.equal(decodeView('a&amp;#x00000040;b')!.text, 'a@b');
  // Octal after an escaped backslash is not opened: a number after a path separator would be cut.
  assert.equal(decodeView('C%3A%5C0312345678')!.text, 'C:\\0312345678');
  assert.equal(decodeView('C%3A%5C100files')!.text, 'C:\\100files');
  // \_ and the defang brackets after an escaped backslash are opened.
  assert.equal(decodeView('a%5C_b')!.text, 'a_b');
  assert.equal(decodeView('a&#92;_b')!.text, 'a_b');
  assert.equal(decodeView('a%5C%5Fb')!.text, 'a_b');
  assert.equal(decodeView('jo%5C(at%5C)corp')!.text, 'jo(at)corp');
  assert.equal(decodeView('C:\\\\Users\\\\_x')!.text, 'C:\\\\Users_x'); // a plain \\_ as before (Markdown after JSON)
  // No escape after the first one: as before.
  assert.equal(decodeView('q=1&amp;b=2')!.text, 'q=1&b=2');
  assert.equal(decodeView('100%25 off')!.text, '100% off');
  assert.equal(decodeView('C:\\\\Users\\\\x'), undefined); // a doubled backslash alone is no change
  // The once view keeps %2540 as "%40" (a remembered value with %XX in it).
  assert.equal(decodeView('a%252540b', undefined, false, true)!.text, 'a%2540b');
  for (const s of ['/\\[a-z\\]+/', 'm = re.compile(r"\\[(\\d+)\\]")', '\\[at the end\\]', '\\[x]']) assert.equal(decodeView(s), undefined, s);
  // ESC encoded twice or as %u001B starts a color code: the terminal view takes it out.
  for (const esc of ['%251B', '%u001B']) {
    const s = `ab${esc}[31mcd`;
    assert.ok(hasTerminalCode(s), esc);
    assert.equal(decodeView(s, undefined, true)!.text, 'abcd', esc);
  }
  // Each form looks a fixed number of characters ahead: linear, near misses included.
  for (const unit of ['%2525', '%25E', '%25EC%25', '%u004', '\\[ at ', '\\[at\\]x']) {
    assertLinear((n) => {
      const t = unit.repeat(Math.ceil(n / unit.length));
      return () => decodeView(t);
    }, 400_000, unit);
  }
});

const octal = (s: string) => [...new TextEncoder().encode(s)].map((b) => '\\' + b.toString(8).padStart(3, '0')).join('');

test('a Hangul dictionary term in a git status line (octal-quoted path) is masked', () => {
  // git quotes non-ASCII paths by default (core.quotePath): "\353\271\204...".
  const term = '비밀프로젝트';
  const line = `?? "docs/${octal(term)}.md"\n M src/app.ts`;
  const r = run(line, { dictionary: [term] });
  assert.ok(!r.sent.includes(octal(term)), r.sent);
  assert.ok(!r.sent.includes(octal(term).slice(0, 12)), r.sent); // not even the first character
  assert.equal(r.restored, line);
});

test('decodeView: quoted-printable only in a mail context', () => {
  assert.equal(decodeView('width=40 height=3D'), undefined);
  assert.equal(decodeView('Content-Transfer-Encoding: quoted-printable\n\na=40b.example, lo=\nng')!.text, 'Content-Transfer-Encoding: quoted-printable\n\na@b.example, long');
});

test('a phone number right after an encoded backslash is masked, not read as an octal byte', () => {
  const areas = ['031', '032', '033', '041', '042', '043', '051', '052', '053', '054', '055', '061', '062', '063', '064', '070'];
  for (const area of areas) {
    for (const before of ['q=a%5C', 'C%3A%5CUsers%5C', 'q=\\134', 'q=\\\\134', 'q=&#92;']) {
      for (const sep of ['', '-', '.', ' ', '%2D']) {
        const phone = `${area}${sep}2345${sep}6789`;
        const text = `${before}${phone} end`;
        const r = run(text);
        assert.ok(!r.sent.includes('6789'), `${text} → ${r.sent}`);
        assert.equal(r.restored, text);
      }
    }
    // Its digits URL-encoded too.
    const enc = `q=%5C${[...area].map((c) => '%3' + c).join('')}-2345-6789 end`;
    assert.ok(!run(enc).sent.includes('6789'), enc);
  }
});

test('each encoding of an email is masked and restored byte for byte', () => {
  for (const written of [
    encodeURIComponent(EMAIL),
    EMAIL.replace(AT, '\\u0040'),
    EMAIL.replace(AT, '\\x40'),
    EMAIL.replace(AT, '\\100'), // octal
    EMAIL.replace(AT, '&#64;'),
    EMAIL.replace(AT, '&#x40;'),
    EMAIL.replace(AT, '&commat;'),
    EMAIL.replace(AT, '\\u{40}'), // JavaScript, Rust, Swift
    EMAIL.replace(AT, '\\U00000040'), // Python, C
    EMAIL.replace(AT, '&#64'), // no semicolon: browsers accept it
    EMAIL.replace(AT, '&#00064;'), // leading zeros
    EMAIL.replace(AT, '&#x00040;'),
    fullwidth(EMAIL),
    EMAIL.replace(AT, '%2540'), // URL-encoded twice
    encodeURIComponent(encodeURIComponent(`${EMAIL}?n=김`)),
    EMAIL.replace(AT, '%u0040'), // JavaScript escape(), IIS
    EMAIL.replace(AT, '%U0040'),
    EMAIL.replace(AT, '\\[at\\]'), // Markdown-escaped defanged spelling
    EMAIL.replace(AT, '\\[@\\]').replace(/\./g, '\\[.\\]'),
    EMAIL.replace(AT, ' \\[ AT \\] '),
    EMAIL.replace(AT, '\\[at]'), // only the opening bracket escaped
    EMAIL.replace(AT, '\\[\u00a0at\u00a0\\]'), // no-break spaces, as the defang rules take
    EMAIL.replace(AT, '\\\\[at\\\\]').replace(/\./g, '\\\\[.\\\\]'), // after JSON
    EMAIL.replace(AT, '\\<at\\>'), // the other defang brackets escaped alike
    EMAIL.replace(AT, '\\(at\\)').replace(/\./g, '\\(dot\\)'),
    EMAIL.replace(AT, '\\{at\\}'),
    EMAIL.replace(AT, '\\<at>'), // only the opening one
    EMAIL.replace(AT, '\\\\<at\\\\>'), // after JSON
    // Escapes inside an escape.
    EMAIL.replace(AT, '&amp;#64;'), // HTML escaped twice
    EMAIL.replace(AT, '&amp;commat;'),
    EMAIL.replace(AT, '\\\\u0040'), // JSON escaped twice
    EMAIL.replace(AT, '%26%2364%3B'), // an entity URL-encoded
    EMAIL.replace(AT, '%5Cu0040'), // a \u escape URL-encoded
    EMAIL.replace(AT, '%25u0040'), // a %u escape URL-encoded
    EMAIL.replace(AT, '%252540'), // URL-encoded three times
    EMAIL.replace(AT, '%25252540'), // four times
    EMAIL.replace(AT, '%5C[at%5C]'),
    EMAIL.replace('alice', 'al%5C_ice'), // Markdown \_ with its backslash URL-encoded
    EMAIL.replace(AT, '&#92;<at&#92;>'),
    EMAIL.replace(AT, '%5C%750040'), // the inner escape's first character escaped too
    EMAIL.replace(AT, '&amp;%2364;'),
    EMAIL.replace(AT, '\\\\U00000040'),
    EMAIL.replace(AT, '\\\\x40'),
    encodeURIComponent(encodeURIComponent(encodeURIComponent(EMAIL))),
  ]) {
    const text = `contact: ${written} (ok)`;
    const r = run(text);
    assert.ok(!r.sent.includes(written), written);
    assert.ok(!r.sent.includes('alice'), written);
    assert.equal(r.restored, text, written);
  }
});

test('the written form gets its own label; the decoded value is learned too', () => {
  const r = run(`a ${EMAIL} b ${encodeURIComponent(EMAIL)}`);
  const kinds = r.vault.entries().map((e) => [e.kind, e.value]);
  assert.deepEqual(kinds, [['EMAIL', EMAIL], ['EMAIL', encodeURIComponent(EMAIL)]]);
  assert.equal(r.sent.match(/⟦EMAIL_\d+⟧/g)!.length, 2);
  assert.notEqual(r.sent.match(/⟦EMAIL_\d+⟧/g)![0], r.sent.match(/⟦EMAIL_\d+⟧/g)![1]);
});

test('listed domains and dictionary terms written encoded or with invisible characters', () => {
  const d = run('curl https://api%2Eacme-internal%2Eexample%2Ecom/x', { domains: ['acme-internal.example.com'] });
  assert.ok(!/acme/.test(d.sent), d.sent);
  for (const t of ['Ac' + ZWSP + 'me', 'Ac' + SHY + 'me', fullwidth('Acme'), 'Ac%6De']) {
    const r = run(`codename ${t} ships`, { dictionary: ['Acme'] });
    assert.ok(!r.sent.includes(t), t);
    assert.equal(r.restored, `codename ${t} ships`, t);
  }
});

test('Hangul written as conjoining jamo (NFD, macOS file names) is read as precomposed syllables', () => {
  const nfd = (s: string) => s.normalize('NFD');
  const v = decodeView(`ls: ${nfd('한글')}.txt`)!;
  assert.equal(v.text, 'ls: 한글.txt');
  assert.deepEqual(originalSpan(v, 4, 5), [4, 7]); // 한: three jamo
  assert.deepEqual(originalSpan(v, 5, 6), [7, 10]); // 글
  assert.deepEqual(originalSpan(decodeView(nfd('가나'))!, 1, 2), [2, 4]); // no trailing consonant: two
  assert.equal(decodeView('이미 합친 한글'), undefined); // precomposed text: nothing to decode
  assert.equal(decodeView('ᄀ ᅡ'), undefined); // a lone jamo stays as written
  // A remembered name (approved in shadow mode, no rule finds it) in a decomposed file name.
  const vault = new Vault();
  vault.add('홍길동', 'NAME', { basis: 'shape' });
  const line = `-rw-r--r--  1 me  staff  ${nfd('홍길동')}_${nfd('이력서')}.pdf`;
  const r = run(line, {}, vault);
  assert.ok(!r.sent.includes(nfd('홍길동')), r.sent);
  assert.ok(r.sent.includes(nfd('이력서')), r.sent);
  assert.equal(r.restored, line); // restored as written, decomposed
  // The Korean rules read the view too: an address in a decomposed file name.
  const address = ['서울특별시', '강남구', '테헤란로', '123'].join(' ');
  const a = run(`find: ./${nfd(address)}.hwp`);
  assert.ok(!a.sent.includes(nfd('테헤란로')), a.sent);
  assert.equal(a.restored, `find: ./${nfd(address)}.hwp`);
  assertLinear((n) => {
    const t = nfd('한').repeat(Math.ceil(n / 3));
    return () => decodeView(t);
  }, 400_000, 'jamo');
});

test('every default-ignorable character is dropped from the view, not only zero-width ones', () => {
  // LRM/RLM (text pasted from RTL sources, Excel), bidi embeddings, invisible operators, the
  // combining grapheme joiner, a variation selector, a Hangul filler, a tag character (two units)
  for (const cp of [0x200e, 0x200f, 0x202a, 0x202e, 0x2061, 0x2064, 0x034f, 0xfe0f, 0x3164, 0xe0041]) {
    const t = 'Ac' + String.fromCodePoint(cp) + 'me';
    const r = run(`codename ${t} ships`, { dictionary: ['Acme'] });
    assert.ok(!r.sent.includes('me ships'), cp.toString(16));
    assert.equal(r.restored, `codename ${t} ships`, cp.toString(16));
  }
});

test('terminal color codes: values split by them are found in a second view, besides the plain one', () => {
  const ESC = String.fromCharCode(0x1b);
  const term = (s: string) => decodeView(s, undefined, true);
  const v = term(`ab${ESC}[01;31m${ESC}[Kcd${ESC}[m${ESC}[Kef`)!;
  assert.equal(v.text, 'abcdef');
  assert.deepEqual(originalSpan(v, 1, 3), [1, 14]); // b … c, codes between
  assert.equal(v.changes, 2); // codes next to each other are one record
  // The plain view is as before: color codes are not taken out there.
  assert.equal(decodeView(`ab${ESC}[31mcd`), undefined);
  // Only colors, erases and character set choices: other sequences and a lone ESC stay as written.
  assert.equal(term(`a${ESC}b ${ESC}]0;title ${ESC}[1C ${ESC}(`), undefined);
  assert.equal(term(`a${ESC}(B${ESC}[mb`)!.text, "ab"); // tput sgr0
  // grep --color colors only the part that matched: a dictionary term split by it.
  for (const t of [`Ac${ESC}[01;31m${ESC}[Kme${ESC}[m${ESC}[K`, `Ac\\u001b[1;31mme\\u001b[0m`, `Ac\\x1b[31mme`, `Ac\\033[31mme`, `Ac&#27;[31mme`]) {
    const r = run(`codename ${t} ships`, { dictionary: ['Acme'] });
    assert.ok(!r.sent.includes(t) && !r.sent.includes('Ac'), t);
    assert.equal(r.restored, `codename ${t} ships`, t);
  }
  // A color code between a key and its value hid the context from the rule.
  const pw = 'Xk29fj' + 'Q8vLm2';
  const r = run(`${ESC}[1mpassword:${ESC}[m ${ESC}[32m${pw}${ESC}[0m`);
  assert.ok(!r.sent.includes(pw), r.sent);
  // A value already known, colored in part later.
  const vault = new Vault();
  vault.add(pw, 'SECRET', { basis: 'shape' });
  const later = run(`found Xk29${ESC}[01;31m${ESC}[KfjQ8vL${ESC}[m${ESC}[Km2 here`, {}, vault);
  assert.ok(!later.sent.includes('fjQ8vL'), later.sent);
  // An escaped ESC before an encoded value that starts like a code's end (m, K, digits): the
  // terminal view reads the code and cuts the value, the plain view still finds it whole.
  const mail = 'mike.kim' + '&#64;' + 'corp-mail.example.com';
  for (const before of ['^[[', '\\e[', '\\u001b[', '\\u001b[2024', '&#27;[', `${ESC}[`]) {
    const m = run(`see ${before}${mail} now`);
    assert.ok(m.vault.entries().some((e) => e.kind === 'EMAIL' && e.value.endsWith(mail)), before);
    assert.ok(!m.sent.includes('ike.kim'), before);
  }
  for (const [term2, written] of [['marlin', 'marl&#105;n'], ['Kestrel', 'Kestr%65l']]) {
    const d = run(`see \\u001b[${written} now`, { dictionary: [term2] });
    assert.ok(!d.sent.includes(written), written);
  }
  // Both views where a text is checked outside masking: a QR code's content, and decodeText is
  // the plain view as before.
  for (const code of ['x \\u001b[Kestr%65l y', `a${ESC}[1mKes${ESC}[mtrel`]) {
    const hits = inspectionHits('x', new Detector({ dictionary: ['Kestrel'] }), new Vault(), [code]);
    assert.ok(hits.some((h) => h.kind === 'DICT'), code);
  }
  assert.equal(decodeText('x \\u001b[Kestr%65l'), 'x \u001b[Kestrel');
  assert.deepEqual(decodedForms(`a${ESC}[31mb`), [`a${ESC}[31mb`, 'ab']);
  // tput sgr0 resets with ESC ( B then ESC [ m: after a colored value, a colored key, inside a known value.
  for (const t of [`password: ${ESC}[32m${pw}${ESC}(B${ESC}[m`, `${ESC}[1mpassword:${ESC}(B${ESC}[m ${pw}`]) {
    assert.ok(!run(t).sent.includes(pw), JSON.stringify(t.length));
  }
  assert.ok(!run(`Xk29${ESC}[31mfjQ8vL${ESC}(B${ESC}[mm2`, {}, vault).sent.includes('fjQ8vL'));
  // A character set choice alone (no color code in the string), written as an escape, and SI
  // after the reset (tput sgr0 on TERM=screen).
  const SI = String.fromCharCode(0x0f);
  for (const t of [`password:${ESC}(B ${pw}`, `\\u001b[1mpassword:\\u001b(B\\u001b[m ${pw}`, `password: \\x1b[32m${pw}\\x1b(B\\x1b[m`, `${ESC}[1mpassword:${ESC}[m${SI} ${pw}`, `\\u001b[1mpassword:\\u001b[m\\u000f ${pw}`, `\\033[1mpassword:\\033[m\\017 ${pw}`]) {
    assert.ok(!run(t).sent.includes(pw), JSON.stringify(t.length));
  }
  // An SI is part of a code only right after one: elsewhere it stays, and builds no second view.
  assert.equal(term(`a${ESC}[mb${SI}c`)!.text, `ab${SI}c`);
  assert.deepEqual(decodedForms(`Ac${SI}me`), [`Ac${SI}me`]);
  assert.equal(decodeText('C:\\x1b(x)'), 'C:\u001b(x)'); // a written ESC takes only the sets tput writes
  assert.deepEqual(decodedForms('C:\\x1b(x)'), ['C:\\x1b(x)', 'C:\u001b(x)']);
  const bVault = new Vault();
  bVault.add(`Ac${ESC}(Bme`, 'DICT', { basis: 'shape' });
  assert.deepEqual(buildReport({ since: 'x', hits: { [String.fromCodePoint(0x27e6) + 'DICT_1' + String.fromCodePoint(0x27e7)]: 1 } }, bVault, { dictionary: ['Acme'], top: 10, withValues: true }).unused, []);
  // The dashboard counts a term hit only split by color codes as used.
  const splitVault = new Vault();
  splitVault.add(`Ac${ESC}[01;31m${ESC}[Kme`, 'DICT', { basis: 'shape' });
  const DL = String.fromCodePoint(0x27e6) + 'DICT_1' + String.fromCodePoint(0x27e7);
  assert.deepEqual(buildReport({ since: 'x', hits: { [DL]: 1 } }, splitVault, { dictionary: ['Acme'], top: 10, withValues: true }).unused, []);
  // Colon-style colors (kitty, wezterm) and ESC in a quoted-printable mail.
  const colon = run(`found Xk29${ESC}[38:5:196mfjQ8vL${ESC}[4:3mm2 here`, {}, vault);
  assert.ok(!colon.sent.includes('fjQ8vL'), colon.sent);
  const qp = run(`Content-Transfer-Encoding: quoted-printable\n\n=1B[1mpassword=1B[0m: ${pw}`);
  assert.ok(!qp.sent.includes(pw), qp.sent);
  // A stray ESC before an escape is not a code: the escape still decodes.
  const blue = run(`x ${ESC}\\x42luebird y`, { dictionary: ['Bluebird'] });
  assert.ok(!blue.sent.includes('luebird'), blue.sent);
  // Unfinished sequences (parameters with no final byte) do not make the scan quadratic.
  assertLinear((n) => {
    const t = `${ESC}[${'1;'.repeat(50)}\\u001b[${'2;'.repeat(50)}`.repeat(Math.ceil(n / 210));
    return () => term(t);
  }, 1_000_000);
});

test('a value already known is caught encoded later', () => {
  const vault = new Vault();
  vault.add('Acme', 'DICT', { basis: 'shape' }); // learned earlier; no dictionary configured now
  const r = run('see Ac&#109;e docs', {}, vault);
  assert.ok(!r.sent.includes('Ac&#109;e'), r.sent);
});

test('secrets in an encoded context (password%3D...) are masked', () => {
  const pw = 'Xk29fj' + 'Q8vLm2';
  const r = run(`curl 'https://login.example.com/?user=bob&password%3D${pw}'`);
  assert.ok(!r.sent.includes(pw), r.sent);
});

test('decoded label-shaped text is not treated as a label', () => {
  const label = String.fromCodePoint(0x27e6) + 'EMAIL_1' + String.fromCodePoint(0x27e7);
  const r = run(`x ${encodeURIComponent(label)} y`);
  assert.equal(r.vault.entries().filter((e) => e.kind !== 'LITERAL').length, 0);
});

test('report: an entry hit only in its encoded form is not listed as unused', () => {
  const vault = new Vault();
  vault.add('acme-internal%2Eexample%2Ecom', 'DOMAIN', { basis: 'shape' });
  const L = String.fromCodePoint(0x27e6) + 'DOMAIN_1' + String.fromCodePoint(0x27e7);
  assert.deepEqual(buildReport({ since: 'x', hits: { [L]: 1 } }, vault, { domains: ['acme-internal.example.com'], top: 10, withValues: true }).unused, []);
});

test('a written form the allow list exempts is not remembered (no forget-and-relearn churn)', () => {
  const raw = encodeURIComponent(EMAIL);
  const vault = new Vault();
  const r = maskRequest({ messages: [{ role: 'user', content: `b ${raw}` }] }, { vault, ledger: new Ledger(), detector: new Detector({ allow: [{ pattern: '.*%40.*', regex: true }] }) });
  const sent = (r.body as { messages: { content: string }[] }).messages[0].content;
  assert.ok(vault.has(EMAIL), 'the decoded value is still learned');
  assert.equal(vault.has(raw), false);
  assert.ok(sent.includes(raw), 'the exempt written form goes as is');
});

test('decodeView: quoted-printable needs the header line; soft breaks alone decode', () => {
  const hdr = 'Content-Transfer-Encoding: quoted-printable\n\n';
  assert.equal(decodeView(hdr + 'Ac=\nme')!.text, hdr + 'Acme');
  // Source that only mentions the encoding is left alone.
  assert.equal(decodeView("if (enc === 'quoted-printable') style = 'width=40px';"), undefined);
});

test('decodeView: spans with drops and multi-unit characters next to each other', () => {
  const ZW = String.fromCharCode(0x200b);
  const s = ZW + '%40' + ZW + '%F0%9F%98%80' + 'z';
  const v = decodeView(s)!;
  assert.equal(v.text, AT + String.fromCodePoint(0x1f600) + 'z');
  assert.deepEqual(originalSpan(v, 0, 1), [1, 4]); // the leading drop is outside
  assert.deepEqual(originalSpan(v, 1, 3), [5, 17]); // both surrogate units share one span
  assert.deepEqual(originalSpan(v, 3, 4), [17, 18]);
});

test('a large string with one escape is decoded and scanned around the escape only', () => {
  const make = (n: number) => {
    const big = 'x '.repeat(n);
    return big + encodeURIComponent(EMAIL) + big;
  };
  const text = make(1_000_000);
  const r = run(text);
  assert.ok(!r.sent.includes(encodeURIComponent(EMAIL)));
  assertLinear((n) => {
    const t = make(n);
    return () => run(t);
  }, 1_000_000);
  const v = decodeView(text)!;
  assert.equal(v.changes, 1); // one record for the one escape, not one per character
});

test('a run of same-length escapes is one record, and each unit still maps to its own escape', () => {
  const s = 'a%41%42%43b&amp;&lt;' + fullwidth('XY') + '%E4%B8%AD%E4%B8%AD' + ZWSP + '%44=' + SHY + SHY + 'z';
  const v = decodeView(s)!;
  assert.equal(v.text, 'aABCb&<XY' + '\u4e2d\u4e2d' + 'D=z');
  assert.ok(v.changes < 10, `${v.changes} records`);
  for (let p = 0; p < v.text.length; p++) {
    const [from, to] = originalSpan(v, p, p + 1);
    assert.equal(decodeText(s.slice(from, to)), v.text[p], `unit ${p}: ${s.slice(from, to)}`);
  }
  // a value inside a run maps back to exactly its escapes
  assert.deepEqual(originalSpan(v, 2, 4), [4, 10]);
});

test('a string of more separate escapes than the limit is refused, not inspected in part', () => {
  assert.throws(() => decodeView('a&amp;'.repeat(11), 10), TooManyEscapes);
  assert.ok(decodeView('a&amp;'.repeat(10), 10));
  assert.equal(decodeView('%41'.repeat(1000), 10)!.changes, 1, 'a run is one record');
});

test('a cut piece is not learned even when the same text occurs whole further in', () => {
  // The window starts 1024 units before the escape, here one unit into the first address: its
  // piece "lice@..." also occurs inside the second, whole address in the middle of the window.
  const email = 'alice' + AT + 'corp-mail.example.com';
  const head = email + ' '.repeat(200) + email;
  const text = head + ' '.repeat(1025 - head.length) + '%41';
  const vault = new Vault();
  maskRequest({ messages: [{ role: 'user', content: text }] }, { vault, ledger: new Ledger(), detector: new Detector() });
  assert.deepEqual(vault.entries().map((e) => e.value), [email]);
});

test('a value the detection window cuts is not learned as a piece', () => {
  // The window around the escape ends 1024 units after it, inside the address: "...corp-mail.ex"
  // is an address too, and learned it would be masked everywhere.
  const email = 'someone' + AT + 'sub.corp-mail.example.com';
  const text = 'x%41' + ' '.repeat(1000) + email;
  const vault = new Vault();
  const r = maskRequest({ messages: [{ role: 'user', content: text }] }, { vault, ledger: new Ledger(), detector: new Detector() });
  assert.deepEqual(r.stats.found, { EMAIL: 1 });
  assert.deepEqual(vault.entries().map((e) => e.value), [email]);
});

test('found counts a value once, not its written form again', () => {
  const vault = new Vault();
  const r = maskRequest({ messages: [{ role: 'user', content: `x ${encodeURIComponent(EMAIL)}` }] }, { vault, ledger: new Ledger(), detector: new Detector() });
  assert.deepEqual(r.stats.found, { EMAIL: 1 });
  assert.equal(vault.size, 2);
});

test('network Bash: an encoded host written form is not restored (the shell would read & and ;)', () => {
  const vault = new Vault();
  const enc = vault.add('corp&#46;example', 'DOMAIN', { basis: 'shape' });
  const pct = vault.add('corp%2Eexample', 'DOMAIN', { basis: 'shape' });
  const oct = vault.add('corp\\056example', 'DOMAIN', { basis: 'shape' });
  const plainL = vault.add('corp.example', 'DOMAIN', { basis: 'shape' });
  const ctx = { vault, ledger: new Ledger(), labels: new Set([enc, pct, oct, plainL]) };
  for (const l of [enc, pct, oct]) {
    const cmd = `curl https://${l}/x`;
    assert.equal(restoreText(cmd, sinkFor('Bash', { command: cmd }), ctx), cmd);
  }
  const cmd = `curl https://${plainL}/x`;
  assert.equal(restoreText(cmd, sinkFor('Bash', { command: cmd }), ctx), 'curl https://corp.example/x');
  // A Hangul host written as conjoining jamo (NFD) is the host's own letters, not an escape.
  const nfdHost = '회사.example'.normalize('NFD');
  const nfdL = vault.add(nfdHost, 'DOMAIN', { basis: 'shape' });
  const cmd2 = `curl https://${nfdL}/x`;
  assert.equal(restoreText(cmd2, sinkFor('Bash', { command: cmd2 }), { ...ctx, labels: new Set([nfdL]) }), `curl https://${nfdHost}/x`);
  // Shown in its own characters on the dashboard, as before decode.ts read jamo.
  assert.ok(partOf(nfdHost, 'DOMAIN').startsWith(nfdHost[0]), partOf(nfdHost, 'DOMAIN'));
  // Only jamo are composed for that: an escape followed by a combining mark stays an escape
  // (String.normalize would merge its last letter with the mark and hide it).
  assert.equal(partOf('us%4A\u0301er' + AT + 'corp.example', 'EMAIL'), '');
  // Mixed with a fullwidth digit (read one for one): still a part, its syllables composed.
  assert.equal(partOf(nfdHost.replace('.', '\uff11.'), 'DOMAIN'), partOf('\ud68c\uc0ac\uff11.example', 'DOMAIN'));
});

test('allowing a value also forgets its encoded written forms', async () => {
  const { createProxy } = await import('../src/proxy.ts');
  const p = createProxy({
    upstream: 'https://api.example.test', log: () => {}, allow: [EMAIL],
    store: { load: () => [{ value: EMAIL, kind: 'EMAIL' }, { value: encodeURIComponent(EMAIL), kind: 'EMAIL' }], save: () => {} },
  });
  assert.equal(p.vault.has(EMAIL), false);
  assert.equal(p.vault.has(encodeURIComponent(EMAIL)), false);
});

test('JSON with escaped slashes (PHP json_encode): decoded, and a webhook URL in it is masked', () => {
  const v = decodeView('https:\\/\\/a.example\\/b')!;
  assert.equal(v.text, 'https://a.example/b');
  assert.deepEqual(originalSpan(v, 7, 8), [8, 10]); // the second \/
  const hook = 'https://hooks.slack.com/' + 'services/T0A1B2C3D/B0E4F5G6H/' + 'aB3dE5fG7hI9jK1lM3nO5pQ7';
  const php = JSON.stringify({ webhook: hook }).replace(/\//g, '\\/');
  const { sent, restored } = run(php);
  assert.ok(!sent.includes(hook.replace(/\//g, '\\/')) && !sent.includes('aB3dE5fG7hI9jK1lM3nO5pQ7'), sent);
  assert.equal(restored, php);
  // The same value written both ways in one request: both masked, restored byte for byte.
  const both = `${hook}\n${php}`;
  const twice = run(both);
  assert.ok(!twice.sent.includes(hook) && !twice.sent.includes('aB3dE5fG7hI9jK1lM3nO5pQ7'), twice.sent);
  assert.equal(twice.restored, both);
  // An escaped backslash before a slash is PHP's \/ escaped again (JSON in JSON): read as /, as
  // \\u0040 reads as @. The view is only for detection, masking works on the original span.
  assert.equal(decodeView('a\\\\/b')!.text, 'a/b');
  const phpTwice = JSON.stringify(php).slice(1, -1);
  const r2 = run(phpTwice);
  assert.ok(!r2.sent.includes('aB3dE5fG7hI9jK1lM3nO5pQ7'), r2.sent);
  assert.equal(r2.restored, phpTwice);
});

test('a value a rule finds in its written (escaped) form is counted once; its decoded form is masked later too', () => {
  const vault = new Vault();
  const r = maskRequest({ messages: [{ role: 'user', content: 'see https:\\/\\/instagram.com\\/acme.design42' }] }, { vault, ledger: new Ledger(), detector: new Detector() });
  assert.deepEqual(r.stats.found, { HANDLE: 1 });
  // A key seen first URL-encoded in a function URL, then written plainly: both masked.
  const key = 'Zq3' + 'r8TkW2mPx7Lb9QeVc4NdYh6JfAg1Ks5Uo0Ri3Ez8BnCw2Xt7Mv' + '==';
  const fn = 'https://' + 'orders-app.azurewebsites.net/api/HttpTrigger1';
  const { sent } = run(`${fn}?code=${encodeURIComponent(key)}\nplain: ${key}`);
  assert.ok(!sent.includes(key) && !sent.includes(encodeURIComponent(key)), sent);
});

test('an escaped invisible or fullwidth character is normalized like a raw one', () => {
  for (const e of ['&#8203;', '&#x200B;', '%E2%80%8B', '\\u200B', '&#173;']) {
    const { sent } = run(`term Zephyr${e}code here`, { dictionary: ['Zephyrcode'] });
    assert.ok(!sent.includes('Zephyr') && !sent.includes(`${e}code`), `${e}: ${sent}`);
  }
  for (const z of ['%EF%BC%BA', '&#xFF3A;', '\\uFF3A']) {
    const { sent } = run(`term ${z}ephyrcode here`, { dictionary: ['Zephyrcode'] });
    assert.ok(!sent.includes('ephyrcode'), `${z}: ${sent}`);
  }
  assert.equal(decodeView('a&#8203;b')!.text, 'ab');
});

test('a dash between digits reads as a hyphen; prose dashes leave a string undecoded', () => {
  const en = String.fromCharCode(0x2013);
  const phone = ['010', '2' + '345', '6' + '789'];
  for (const dash of [en, String.fromCharCode(0x2212), String.fromCharCode(0x2010), String.fromCharCode(0xfe63)]) {
    const raw = phone.join(dash);
    const { sent } = run(`연락처 ${raw}`);
    assert.ok(!sent.includes(raw) && !sent.includes(phone[2]), `${dash.charCodeAt(0).toString(16)}: ${sent}`);
    // Escaped too, still only between digits: the escaped en dash before " 1" stays a dash.
    assert.equal(decodeView(`x %E2%80%93 1${dash}2 3%E2%80%934`)!.text, `x ${en} 1-2 3-4`);
  }
  // Digits around a dash count as decoded: fullwidth or escaped digits, &ndash; and &minus; too.
  const fw = (d: string) => [...d].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
  for (const raw of [phone.map(fw).join(en), phone.join('&ndash;'), phone.join('&minus;'), phone.join('&#8211;')]) {
    const { sent } = run(`연락처 ${raw}`);
    assert.ok(!sent.includes(raw), `${raw}: ${sent}`);
  }
  assert.equal(decodeView('1&#8211;&#50;')!.text, '1-2');
  // A dropped character or color code between the digit and the dash keeps what came before it.
  assert.equal(decodeView(`010${ZWSP}${en}2345`)!.text, '010-2345');
  assert.equal(decodeView(`${fw('1')}x${ZWSP}${en}2`)!.text, `1x${en}2`);
  assert.equal(decodeView(`12\x1b[0m${en}34`, undefined, true)!.text, '12-34');
  // After the dash too: what the view drops is skipped before the next digit.
  assert.equal(decodeView(`010${en}${ZWSP}2345`)!.text, '010-2345');
  assert.equal(decodeView(`1${en}&#8203;2`)!.text, '1-2');
  assert.equal(decodeView(`12${en}\x1b[0m34`, undefined, true)!.text, '12-34');
  assert.equal(decodeView(`12${en}\\u001b[01;31m\\u001b[K34`, undefined, true)!.text, '12-34');
  const qp = 'Content-Transfer-Encoding: quoted-printable\n\n';
  assert.equal(decodeView(`${qp}010=E2=80=93=\n2345`)!.text, `${qp}010-2345`);
  // grep --color marking only the digits after the dash.
  const colored = `연락처 ${phone[0]}${en}\x1b[01;31m\x1b[K${phone[1]}\x1b[m\x1b[K${en}${phone[2]}`;
  assert.ok(!run(colored).sent.includes(phone[2]), colored);
  // A dash at the end of the string, with something else to decode before it.
  for (const s of [`%41 1${en}`, '%41 1&#8211;', '1%E2%80%93', `${fw('1')}${en}`, `%41 1${en}${ZWSP}`, `%41 1${en}\x1b[0m`, `%41 1${en}%E2%80%8B`]) {
    assert.doesNotThrow(() => decodeView(s), s);
    assert.doesNotThrow(() => decodeView(s, undefined, true), s);
  }
  // Skipped characters followed by no digit leave the dash.
  assert.equal(decodeView(`1${en}${ZWSP}${en}2`)!.text, `1${en}${en}2`);
  // The skip after one dash stops at the next kept character, so runs after many dashes stay linear.
  assertLinear((n) => {
    const t = `1${en}${ZWSP.repeat(20)}x`.repeat(Math.ceil(n / 23));
    return () => decodeView(t);
  }, 400_000, 'invisible after dashes');
  assertLinear((n) => {
    const t = `1${en}${'\x1b[m'.repeat(20)}x`.repeat(Math.ceil(n / 63));
    return () => decodeView(t, undefined, true);
  }, 400_000, 'color codes after dashes');
  // The "3" ending %93 is no digit before the next escape.
  assert.equal(decodeView('1%E2%80%93%E2%80%932')!.text, `1${en}${en}2`);
  // Not between digits, or the em dash: nothing to decode.
  for (const s of [`a ${en} b`, `2020${String.fromCharCode(0x2014)}2021`, `x${en}1`]) assert.equal(decodeView(s), undefined, s);
});

test('decodedTwin: a value with escapes in it reads decoded, color codes taken out too', () => {
  const E = '\x1b';
  assert.equal(decodedTwin('Zq' + '%40' + 'xY7p'), 'Zq' + '@' + 'xY7p');
  assert.equal(decodedTwin(`Zq${E}[31m%40xY${E}[m7p`), 'Zq@xY7p');
  assert.equal(decodedTwin('Zq%2540xY7p'), 'Zq@xY7p', 'encoded twice: read fully');
  assert.equal(decodedTwin('plain-value'), undefined, 'nothing to decode');
  assert.equal(decodedTwin('%41%42'), undefined, 'too short to mask everywhere');
});

test('a line continuation inside a JSON string is read in linear time, long backslash runs included', () => {
  for (const unit of ['\\\\\\n', '\\\\\\\\n', '\\\\\\r\\n', 'a\\\\\\']) {
    assertLinear((n) => {
      const t = unit.repeat(Math.ceil(n / unit.length));
      return () => decodeView(t);
    }, 400_000, unit);
  }
  assertLinear((n) => {
    const t = '\\'.repeat(n) + 'n';
    return () => decodeView(t);
  }, 400_000, 'one run');
});
