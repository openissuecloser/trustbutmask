import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { termVariants } from '../src/patterns.ts';
import { buildReport } from '../src/report.ts';
import { restoreText, type RestoreContext } from '../src/restore.ts';
import { Ledger, Vault } from '../src/vault.ts';

test('dictionary terms match in any case; each casing restores exactly', () => {
  const d = new Detector({ dictionary: ['Acme'] });
  assert.deepEqual(d.detect('ACME_URL, src/acme/, AcMe').map((h) => h.value), ['ACME', 'acme', 'AcMe']);

  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const text = 'export ACME_URL=x # see src/acme/';
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: text }] }, ctx);
  const sent = (r.body as any).messages[0].content as string;
  assert.ok(!/acme/i.test(sent), sent);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  assert.equal(restoreText(sent, 'all', rc), text);
});

// Labels built from escapes: literal label text in this file would be rewritten by a proxy
// the editor's own traffic passes through.
const L = (kind: string, n: number) => `⟦${kind}_${n}⟧`;

test('a term that is a common word or part of a label name never blocks or breaks requests', () => {
  const cases: [string, string[]][] = [
    ['Dict', [`model said ${L('DICT', 7)}`, 'Dict here']],
    ['Li', ['MIT LICENSE', `see ${L('EMAIL', 3)}`]],
    ['Max', ['set max to 3', 'hi again']],
    ['Content', ['the content is']],
    ['User', ['the user is']],
    ['Text', ['plain text']],
  ];
  for (const [term, texts] of cases) {
    const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: [term] }) };
    const msgs: any[] = [];
    for (const t of texts) {
      msgs.push({ role: 'user', content: [{ type: 'text', text: t }] });
      const r = maskRequest({ model: 'm', max_tokens: 5, messages: msgs }, ctx);
      const last = (r.body as any).messages.at(-1);
      assert.equal(last.role, 'user', term);
      assert.equal(last.content[0].type, 'text', term);
      msgs.push({ role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
    }
  }
});

test('case forms beyond one-to-one folding: ß/SS, Turkish ı/İ, Kelvin sign', () => {
  const hit = (term: string, text: string) => new Detector({ dictionary: [term] }).detect(text).some((h) => h.kind === 'DICT');
  for (const t of ['STRASSE', 'strasse', 'STRAẞE']) assert.ok(hit('Straße', `at ${t}`), t);
  for (const t of ['DIYARBAKIR', 'diyarbakir']) assert.ok(hit('Diyarbakır', `at ${t}`), t);
  for (const t of ['izmirco', 'IZMIRCO', 'İZMİRCO']) assert.ok(hit('İzmirco', `at ${t}`), t);
  assert.ok(hit('kelvo', 'at Kelvo'));
});

test('a term that is also a listed domain stays a DOMAIN in any case', () => {
  const d = new Detector({ dictionary: ['zzcorp.example.org'], domains: ['zzcorp.example.org'] });
  assert.deepEqual(d.detect('ssh admin.ZZCORP.EXAMPLE.ORG').map((h) => h.kind), ['DOMAIN', 'DOMAIN']);
});

test('a plain-string system prompt is masked too', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: ['Acme'] }) };
  const r = maskRequest({ model: 'm', system: 'project Acme', messages: [{ role: 'user', content: 'hi' }] }, ctx);
  assert.ok(!JSON.stringify(r.body).includes('Acme'));
});

test('text on both sides of a label does not join into a false leak', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector({ dictionary: ['foobar', 'QQ'] }) };
  const m: any[] = [{ role: 'user', content: 'a foobar' }];
  maskRequest({ model: 'm', messages: m }, ctx);
  m.push({ role: 'assistant', content: 'ok' }, { role: 'user', content: 'see fooQQbar' });
  assert.doesNotThrow(() => maskRequest({ model: 'm', messages: m }, ctx));
});

test('a term of several words is also caught as code spells it, each spelling restored as written', () => {
  const d = new Detector({ dictionary: ['Zentrox Labs'] });
  const spellings = ['zentrox_labs', 'zentrox-labs', 'Zentrox.Labs', 'ZentroxLabs', 'ZENTROX_LABS', 'Zentrox  Labs', 'Zentrox+Labs'];
  for (const s of spellings) assert.deepEqual(d.detect(`x ${s} y`).map((h) => h.value), [s], s);
  // Inside a longer name: only the term's part.
  assert.deepEqual(d.detect('import zentrox_labs_api').map((h) => h.value), ['zentrox_labs']);
  // The words themselves never change: another word, a partial or reversed term is not the term.
  for (const s of ['Zentrox Lab', 'Labs Zentrox', 'Zentrox and Labs']) assert.deepEqual(d.detect(s), [], s);
  // One-letter words are not joined (a b → "ab" would match inside any word).
  assert.deepEqual(new Detector({ dictionary: ['A Team'] }).detect('ateam_x'), []);
  // A glued form stands alone: never inside another word (New York, newyorker).
  const common = new Detector({ dictionary: ['New York', 'Data Lab', 'Open AI'] });
  for (const s of ['newyorker', 'datalabel', 'metadatalabels', 'openair']) assert.deepEqual(common.detect(s), [], s);
  assert.deepEqual(common.detect('myNewYorkClient, new_york').map((h) => h.value), ['new_york', 'NewYork']);
  // A URL query writes the space as +: caught there, restored as written (the query stays valid).
  assert.deepEqual(d.detect('https://search.example/?q=Zentrox+Labs&page=2').map((h) => h.value), ['Zentrox+Labs']);
  // Not across a line break.
  assert.deepEqual(d.detect('Zentrox\n\nLabs'), []);
  // An entry written decomposed (NFD) still catches the composed spelling.
  assert.deepEqual(new Detector({ dictionary: ['Cafe\u0301 Labs'] }).detect('cafe\u0301_labs Caf\u00e9_Labs').length, 2);

  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const text = 'pip install zentrox-labs; from zentrox_labs import ZentroxLabsClient';
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: text }] }, ctx);
  const sent = (r.body as any).messages[0].content as string;
  assert.ok(!/zentrox/i.test(sent), sent);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  assert.equal(restoreText(sent, 'all', rc), text);
});

test('thousands of terms of several words build a working Detector', () => {
  // A lookbehind and a lookahead around every glued form made V8 compile for seconds and, on Apple
  // Silicon, abort the whole process (Check failed: is_int26) at 1500 to 2000 such terms. Elsewhere
  // it was only slow, so the number of boundary checks is counted too.
  const word = (i: number) => {
    let s = '';
    for (let x = i * 2654435761 >>> 0, k = 0; k < 6; k++) s += String.fromCharCode(97 + ((x = (x * 1103515245 + 12345) >>> 0) >>> 8) % 26);
    return s;
  };
  const terms = Array.from({ length: 3000 }, (_, i) => `${word(2 * i + 1)} ${word(2 * i + 2)}`);
  terms.push('New York', '가나다 라마바');
  const d = new Detector({ dictionary: terms });
  const [a, b] = terms[2999].split(' ');
  const cap = (x: string) => x[0].toUpperCase() + x.slice(1);
  for (const s of [`${a}_${b}`, `${a}${b}`, `${a}${b}`.toUpperCase(), `${cap(a)}${cap(b)}`, '가나다라마바']) {
    assert.deepEqual(d.detect(`(${s})`).map((h) => h.value), [s], s);
  }
  // Each group keeps its boundaries: one case alone, camel case at case changes.
  assert.deepEqual(d.detect('newyorker'), []);
  assert.deepEqual(d.detect('myNewYorkClient').map((h) => h.value), ['NewYork']);
  assert.deepEqual(d.detect(`x${a}${b}`), []);
  // Two runs (one case, camel case) per form length, not two checks per term.
  const lookbehinds = termVariants(terms)[1].source.split('(?<!').length - 1;
  assert.ok(lookbehinds <= 10, `${lookbehinds} lookbehinds`);
});

test('a longer glued term wins over a shorter one it starts with, whatever their case', () => {
  // The one-case form of one term is the start of the camel-case form of another, and what
  // follows it is not a letter: the longer one is the value (none of it left unmasked).
  const cases: [string[], string][] = [
    [['acme corp', "acme corp's Portal"], "acmecorp'sPortal"],
    [['SAP HANA', 'SAP HANA/Cloud Edition'], 'SAPHANA/CloudEdition'],
    [['zen cafe', 'zen café Noir'], 'zencaféNoir'.normalize('NFD')],
  ];
  for (const [terms, s] of cases) assert.deepEqual(new Detector({ dictionary: terms }).detect(`x ${s} y`).map((h) => h.value), [s], s);
});

test('a glued spelling that is one term camel case and another one case keeps the camel-case boundary', () => {
  // Greek final sigma: "1aΣ 'b" in camel case and "1aς 'b" in lower case are both 1aς'b.
  for (const terms of [["1aΣ 'b", "1aς 'b"], ["1aς 'b", "1aΣ 'b"]]) {
    assert.deepEqual(new Detector({ dictionary: terms }).detect("x1aς'b").map((h) => h.value), ["1aς'b"], terms.join(' / '));
  }
  // Sorted by the spelling, not by the regex around it: when a camel-case spelling's longer
  // boundary checks made it as long as a longer one-case spelling, the order of the terms decided,
  // and with the camel-case term first /x was left unmasked. Both orders.
  for (const terms of [["1aΣ 'b", "1aς 'b/x"], ["1aς 'b/x", "1aΣ 'b"]]) {
    assert.deepEqual(new Detector({ dictionary: terms }).detect("z 1aς'b/x z").map((h) => h.value), ["1aς'b/x"], terms.join(' / '));
  }
});

test('the dashboard credits a term of several words hit only in a code spelling', () => {
  const vault = new Vault();
  const label = vault.add('zentrox_labs', 'DICT', { basis: 'shape' });
  const report = buildReport({ since: 'x', hits: { [label]: 3 } }, vault, { dictionary: ['Zentrox Labs', 'Other Term'], top: 10, withValues: true });
  assert.deepEqual(report.unused, [{ key: 'dictionary', entry: 'Other Term' }]);
});

test('a listed domain is also caught with its dots spelled otherwise, each spelling restored as written', () => {
  const d = new Detector({ domains: ['example.com', 'sample.example.net'] });
  const spellings = [
    'example[.]com', 'example(.)com', 'example{.}com', 'example[dot]com', 'EXAMPLE(DOT)COM', 'example{dot}com', 'example<dot>com',
    'example [dot] com', 'example dot com', 'example。com', 'example｡com', 'example_com', 'example-com',
  ];
  for (const s of spellings) assert.deepEqual(d.detect(`x ${s} y`).map((h) => h.value), [s], s);
  // Each dot on its own; the longer domain wins.
  assert.deepEqual(d.detect('see sample[.]example.net').map((h) => h.value), ['sample[.]example.net']);
  // File and resource names.
  assert.deepEqual(d.detect('STAR_example_com.crt example-com-tls').map((h) => h.value), ['example_com', 'example-com']);
  // Nothing glued after the last label: another word, not the domain.
  for (const s of ['example_comments', 'example-community', 'example dot commerce']) assert.deepEqual(d.detect(s), [], s);
  // The labels never change; not across a line break.
  for (const s of ['examples_com', 'example__com', 'example\ndot\ncom']) assert.deepEqual(d.detect(s), [], s);
  // A Korean particle right after is not part of a word (only ASCII counts after an ASCII label).
  assert.deepEqual(d.detect('example[.]com에 접속, example_com으로, example (dot) com을').map((h) => h.value), ['example[.]com', 'example_com', 'example (dot) com']);
  assert.deepEqual(d.detect('example\u00a0[dot]\u00a0com').length, 1);

  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const text = 'IOC: login-example[.]com, mail admin (at) example (dot) com, cert STAR_example_com.key';
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: text }] }, ctx);
  const sent = (r.body as any).messages[0].content as string;
  assert.ok(!/example/i.test(sent), sent);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  assert.equal(restoreText(sent, 'all', rc), text);
});

test('the dashboard credits a domain hit only in another spelling', () => {
  const vault = new Vault();
  const label = vault.add('example[.]com', 'DOMAIN', { basis: 'shape' });
  const report = buildReport({ since: 'x', hits: { [label]: 1 } }, vault, { domains: ['example.com', 'other.example'], top: 10, withValues: true });
  assert.deepEqual(report.unused, [{ key: 'domains', entry: 'other.example' }]);
});

test('another spelling of a domain stays a label in a network command; the host itself is restored', () => {
  const d = new Detector({ domains: ['example.com'] });
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: 'example.com, example<dot>com, example[.]com, example dot com' }] }, ctx);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  const label = (v: string) => ctx.vault.labelOf(v)!;
  assert.equal(restoreText(`curl https://${label('example.com')}/x`, 'network', rc), 'curl https://example.com/x');
  for (const v of ['example<dot>com', 'example[.]com', 'example dot com']) {
    assert.equal(restoreText(`curl https://${label(v)}/x`, 'network', rc), `curl https://${label(v)}/x`, v);
  }
});

test('a defanged email is caught whole for any domain, plain prose and plain addresses are not', () => {
  const d = new Detector();
  const spellings = [
    'john@corp(.)example(.)net', 'john [at] corp [dot] io', 'john(at)corp.example.net', 'john[@]corp.example.net', 'JOHN{AT}CORP{DOT}EXAMPLE{DOT}NET', 'john <at> corp <dot> io',
    'john.doe [ at ] mail.corp [ dot ] example.com', 'john[.]doe[at]corp[.]example[.]net', 'john@corp dot example dot net', 'john@corp。example。net',
  ];
  for (const s of spellings) assert.deepEqual(d.detect(`x ${s} y`).map((h) => [h.kind, h.value]), [['EMAIL', s]], s);
  // A Korean particle right after.
  assert.deepEqual(d.detect('john[at]corp[.]example[.]net로 보내').map((h) => h.value), ['john[at]corp[.]example[.]net']);
  // Prose, a plain address (the plain rule), documentation domains and file names are not.
  for (const s of ['meet john at corp dot example dot net', 'user[at]example[.]com', 'logo[at]2x[.]png', 'a@b(.)c']) assert.deepEqual(d.detect(s), [], s);

  // With the domain listed too: the whole email is one label (no account left), and nothing of it
  // is restored into a network command (brackets would change the command).
  const listed = new Detector({ domains: ['corp.example.net'] });
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: listed };
  const text = 'reply to john@corp(.)example(.)net or john (at) corp (dot) io';
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: text }] }, ctx);
  const sent = (r.body as any).messages[0].content as string;
  assert.ok(!/john|corp/i.test(sent), sent);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  assert.equal(restoreText(sent, 'all', rc), text);
  const email = ctx.vault.labelOf('john@corp(.)example(.)net')!;
  assert.equal(restoreText(`ssh ${email}`, 'network', rc), `ssh ${email}`);
});

test('the dashboard credits a domain seen only inside a defanged email', () => {
  const vault = new Vault();
  const label = vault.add('john[at]corp[.]example[.]net', 'EMAIL', { basis: 'shape' });
  const report = buildReport({ since: 'x', hits: { [label]: 1 } }, vault, { domains: ['corp.example.net', 'xcorp.example.net'], top: 10, withValues: true });
  assert.deepEqual(report.unused, [{ key: 'domains', entry: 'xcorp.example.net' }]);
});

test('defanged emails: allow by the plain address, a word glued after 。, long addresses', () => {
  const at = '[at]';
  const plain = ['jo', 'corp.example.net'].join('@');
  // allow lists the plain address; its defanged spellings are exempt too.
  assert.deepEqual(new Detector({ allow: [plain] }).detect(`jo${at}corp[.]example[.]net`), []);
  // A sentence ending in 。 with a word glued on: only the plain address.
  assert.deepEqual(new Detector().detect(`${plain}。Thanks`).map((h) => h.value), [plain]);
  // But a defanged address with 。 is still one value.
  assert.deepEqual(new Detector().detect(`jo${at}corp。example。net`).map((h) => h.value), [`jo${at}corp。example。net`]);
  // Twelve parts in the account and the domain.
  const long = `${Array.from({ length: 12 }, (_, i) => `p${i}`).join('.')}${at}${Array.from({ length: 12 }, (_, i) => `d${i}`).join('[.]')}[.]io`;
  assert.deepEqual(new Detector().detect(`x ${long} y`).map((h) => h.value), [long]);
});

test('the dashboard does not credit a domain from an email at another host ending in -domain', () => {
  const vault = new Vault();
  const label = vault.add(`jo[at]evil-corp[.]example[.]net`, 'EMAIL', { basis: 'shape' });
  const report = buildReport({ since: 'x', hits: { [label]: 1 } }, vault, { domains: ['corp.example.net'], top: 10, withValues: true });
  assert.deepEqual(report.unused, [{ key: 'domains', entry: 'corp.example.net' }]);
});

test('defanged emails: regex allow, 。 tails, the part cap is all or nothing', () => {
  const at = '[at]';
  // A regex allow entry exempts the defanged spellings of the addresses it matches.
  assert.deepEqual(new Detector({ allow: [{ pattern: '.*@corp\\.example\\.net', regex: true }] }).detect(`jo${at}corp[.]example[.]net`), []);
  // A lower-case or dotted tail after 。 is part of the address, not a sentence end.
  const d = new Detector();
  for (const tail of ['kr', 'secret.example.com']) {
    const v = `${['jo', 'corp.example.org'].join('@')}。${tail}`;
    assert.deepEqual(d.detect(`x ${v} y`).map((h) => h.value).includes(v), true, v);
  }
  // Parts: the account up to 33 (64 characters make 32 at most), the domain up to 34 (cap 32 plus
  // the ends); past that nothing, not the tail alone (a part before a bracket is never left out).
  const acct = (n: number, sep: string) => Array.from({ length: n }, (_, i) => `p${i}`).join(sep);
  for (const n of [20, 33]) assert.equal(d.detect(`${acct(n, '[.]')}${at}corp[.]example[.]net`).length, 1, String(n));
  assert.deepEqual(d.detect(`${acct(34, '[.]')}${at}corp[.]example[.]net`), []);
  for (const n of [20, 33]) assert.equal(d.detect(`jo${at}${acct(n, '[.]')}[.]io`).length, 1, String(n));
  assert.deepEqual(d.detect(`jo${at}${acct(34, '[.]')}[.]io`).map((h) => h.value).filter((v) => v.startsWith('jo')), []);
});
