import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { verhoeff } from '../src/india.ts';
import { assertLinear } from './linear.ts';

// Made-up numbers with a valid shape, built here so no whole one sits in the source (masked in a
// tool input once the rules run). Any one with a valid check may still be someone's: a value to be
// caught has to be valid. The detector's own view: what a request with this text would mask.
const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

/** 11 digits and the Verhoeff check digit computed here. */
function aadhaar(head: string): string {
  for (let c = 0; c < 10; c++) if (verhoeff(head + c)) return head + c;
  throw new Error('no check digit');
}
/** The same number with its check digit off by one: fails the check. */
const wrong = (v: string) => v.slice(0, -1) + ((Number(v.at(-1)) + 1) % 10);
const spaced = (v: string, sep: string) => `${v.slice(0, 4)}${sep}${v.slice(4, 8)}${sep}${v.slice(8)}`;
/** 14 characters and the GSTIN check character, computed here (mod 36, weights 1 and 2). */
function gst(head: string): string {
  const cs = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = cs.indexOf(head[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return head + cs[(36 - (sum % 36)) % 36];
}
// A PAN: three letters, a status letter (P, a person), the initial, four digits, a letter.
const pan = (status = 'P') => 'BQZ' + status + 'K' + '4821' + 'M';

test('Verhoeff: the published test value and its neighbors', () => {
  // The worked example in Verhoeff's descriptions: 236 has check digit 3.
  assert.ok(verhoeff('2363'));
  for (const v of ['2360', '2364', '3263']) assert.ok(!verhoeff(v), v);
});

test('Aadhaar 4-4-4 with a space or hyphen: by the first digit and the check digit, no word', () => {
  const v = aadhaar('47391058262');
  for (const s of [spaced(v, ' '), spaced(v, '-')]) {
    assert.deepEqual(kinds(`ref ${s} done`), [`AADHAAR:${s}`], s);
    assert.deepEqual(kinds(`ref ${spaced(wrong(v), s[4])} done`), [], `${s}: check digit off`);
  }
  // 0 and 1 are not a person's first digit (UIDAI's numbering paper).
  for (const head of ['07391058262', '17391058262']) assert.deepEqual(kinds(`ref ${spaced(aadhaar(head), ' ')} done`), [], head);
  // Mixed separators, or part of a longer run of groups (a card number, a row of numbers).
  const s = spaced(v, ' ');
  for (const t of [`${v.slice(0, 4)} ${v.slice(4, 8)}-${v.slice(8)}`, `1234 ${s}`, `${s} 5678`, `${s}-5678`, `v1.${s}`]) {
    assert.ok(!kinds(t).some((k) => k.startsWith('AADHAAR:')), t);
  }
  // At the end of a sentence, in parentheses, after a line break inside a JSON string.
  assert.deepEqual(kinds(`Aadhaar (${s}).`), [`AADHAAR:${s}`]);
  assert.deepEqual(kinds(`"a\\n${s}"`), [`AADHAAR:${s}`]);
  // Not ports after a Dockerfile EXPOSE (ZooKeeper's three pass the check by chance), even next to an
  // Aadhaar word; right beside one, still a number.
  assert.deepEqual(kinds(`EXPOSE ${s}`), []);
  const dotted = s.replace(/ /g, '.');
  assert.deepEqual(kinds(`EXPOSE ${dotted} # aadhaar`), []);
  assert.deepEqual(kinds(`PORTS ${dotted} # aadhaar`), [`AADHAAR:${dotted}`]);
  for (const t of [`exposed: ${s}`, `EXPOSE 8080\nAadhaar ${s}`, `EXPOSED ${s}`]) {
    assert.ok(kinds(t).includes(`AADHAAR:${s}`), t);
  }
  // Not hex groups of an xxd or hexdump line that pass the check by chance; in xxd's ASCII column,
  // still one, and after an offset that does not start the line or 8 hex characters with no colon.
  assert.deepEqual(kinds(`00000010: 2f2f 205a 2f2f 205a 2f2f ${s}  //.Z//.Z//......`), []);
  assert.deepEqual(kinds(`0000010 2f2f 205a 2f2f 205a 2f2f ${s}`), []);
  for (const t of [`see 0000010 2f2f ${s}`, `deadbeef ${s}`]) assert.ok(kinds(t).includes(`AADHAAR:${s}`), t);
  for (const t of [`00000010: 3437 3339 2031 3035 3820 3236 3232 0a0a  ${s}..`, `see 00000010: ${s}`]) {
    assert.ok(kinds(t).includes(`AADHAAR:${s}`), t);
  }
});

test('Aadhaar bare or dotted: only next to an Aadhaar word, with the check digit', () => {
  const v = aadhaar('58302719466');
  for (const s of [`Aadhaar: ${v}`, `aadhaar_no=${v}`, `userAadhaar ${v}`, `Aadhar No. ${v}`, `UIDAI number ${v}`, `AADHAAR ${spaced(v, '.')}`]) {
    const value = s.slice(s.search(/\d{4}/));
    assert.deepEqual(kinds(s), [`AADHAAR:${value}`], s);
  }
  assert.deepEqual(kinds(`Aadhaar: ${wrong(v)}`), [], 'check digit off');
  // Not uid (a Unix user ID or any unique ID in code), and not with no word at all.
  assert.deepEqual(kinds(`uid ${v}`), []);
  assert.deepEqual(kinds(`id ${v}`), []);
  // The fraction digits of a decimal are no number of their own.
  assert.deepEqual(kinds(`Aadhaar 0.${v}`), []);
});

test('PAN: by its shape in capitals, the 4th letter a holder status', () => {
  for (const status of 'ABCFGHJLPT') {
    const v = pan(status);
    assert.deepEqual(kinds(`ref ${v} done`), [`PAN:${v}`], v);
  }
  // Any other 4th letter is no status (an invoice or order number shaped like one).
  for (const status of 'DEIKMNOQRSUVWXYZ') assert.deepEqual(kinds(`ref ${pan(status)} done`), [], status);
  // Lower case, 0000, part of a longer token or hyphenated run.
  const v = pan();
  for (const s of [v.toLowerCase(), v.replace('4821', '0000'), `X${v}`, `${v}9`, `${v}-2`, `ID-${v}`, `${v}_v2`]) {
    assert.deepEqual(kinds(`ref ${s} done`), [], s);
  }
  assert.deepEqual(kinds(`"pan":"${v}"`), [`PAN:${v}`]);
  assert.deepEqual(kinds(`"a\\n${v}"`), [`PAN:${v}`]);
});

test('GSTIN: state code, PAN or TAN, entity code and its check character', () => {
  const v = gst(`27${pan('C')}1Z`);
  assert.deepEqual(kinds(`GSTIN ${v}`), [`GSTIN:${v}`]);
  // A TAN (4 letters, 5 digits, a letter) in place of the PAN: a deductor's registration.
  const tan = gst('07DELA12345B1Z');
  assert.deepEqual(kinds(`ref ${tan} done`), [`GSTIN:${tan}`]);
  // A wrong check character, a state code not in use (00, 39, 45).
  const off = v.slice(0, -1) + (v.at(-1) === 'A' ? 'B' : 'A');
  assert.deepEqual(kinds(`ref ${off} done`), []);
  for (const st of ['00', '39', '45']) assert.deepEqual(kinds(`ref ${gst(`${st}${pan('C')}1Z`)} done`), [], st);
  // The PAN inside is not one of its own.
  assert.ok(!kinds(`GSTIN ${v}`).some((k) => k.startsWith('PAN:')));
});

test('Indian passport: a letter and 7 digits next to a passport word', () => {
  for (const s of ['Passport No: K4920713', 'passport_number=k4920713']) {
    const value = s.slice(-8);
    assert.deepEqual(kinds(s), [`PASSPORT:${value}`], s);
  }
  assert.deepEqual(kinds('ref K4920713 done'), []);
  // Not next to 여권 alone: M and 7 digits there is a Korean number cut short (kr-ids.test.ts).
  assert.deepEqual(kinds('여권 K4920713'), []);
  assert.deepEqual(kinds('Passport No: K0000000'), []);
  // The letter of a JSON escape is no passport letter.
  assert.deepEqual(kinds('"passport list\\n4920713"'), []);
});

test('Indian voter ID (EPIC): three capitals and 7 digits next to a voter or EPIC word', () => {
  const e = 'XKQ' + '4820193';
  for (const s of [`Voter ID: ${e}`, `EPIC No. ${e}`, `"voterId": "${e}"`, `Electors Photo Identity Card ${e}`, `${e} (voter card)`]) {
    assert.deepEqual(kinds(s), [`EPIC:${e}`], s);
  }
  // No word; epic as an English word; zeros only; lower case; part of a longer run.
  for (const s of [`ref ${e} done`, `an epic quest ${e}`, `Voter ID: XKQ${'0'.repeat(7)}`, `Voter ID: ${e.toLowerCase()}`, `Voter ID: ${e}5`, `Voter ID: A${e}`]) {
    assert.ok(!kinds(s).some((k) => k.startsWith('EPIC:')), s);
  }
});

test('UPI ID: a listed handle with no word, any other handle next to a UPI or VPA word', () => {
  const name = 'rajkumar' + '.91';
  const mob = ['98' + '765', '43210'].join('');
  for (const v of [`${name}@okicici`, `${mob}@ybl`, `R.Kumar-1@BARODAMPAY`, `${name}@paytm`]) {
    for (const s of [`pay to ${v}`, `pay to ${v}.`, `"upi":"${v}"`, `"a\\n${v}"`]) assert.ok(kinds(s).includes(`UPI:${v}`), s);
  }
  // A handle not listed: only next to UPI or VPA (UPI ID, upiId, VPA).
  const other = `${name}@jupiteraxis`;
  assert.deepEqual(kinds(`pay to ${other}`), []);
  for (const s of [`UPI ID: ${other}`, `upiId=${other}`, `VPA ${other} please`]) assert.deepEqual(kinds(s), [`UPI:${other}`], s);
  // An email (a dot and a domain after the handle), a handle alone, a handle inside a longer word.
  for (const s of [`mail ${name}@okicici.mail.example.com`, 'follow @ybl', `pay to ${name}@yblx`, `UPI ${name}@okicici-dev`]) {
    assert.ok(!kinds(s).some((k) => k.startsWith('UPI:')), s);
  }
  // A mobile number as the name part, next to a phone word: the number on its own too.
  const both = kinds(`Mobile/UPI: ${mob}@ybl`);
  assert.ok(both.includes(`UPI:${mob}@ybl`) && both.includes(`PHONE:${mob}`), both.join());
  // The password of a connection URL is a secret, not a UPI ID (a listed handle or a UPI word as
  // the host); an address after a URL's path, still one.
  const pw = 'Tr0ub4' + 'dor-9x';
  for (const s of [`UPI_DB_URL=postgres://app:${pw}@postgres:5432/upi`, `redis://:${pw}@sbi:6379`, `https://user:${pw}@paytm/x`]) {
    assert.ok(!kinds(s).some((k) => k.startsWith('UPI:')), s);
  }
  assert.ok(kinds(`see https://pay.example/x then pay ${name}@okicici`).includes(`UPI:${name}@okicici`));
  // A UPI deep link: the payee (pa=) after the query's ?.
  assert.ok(kinds(`upi://pay?pa=${mob}@ybl&pn=Shop`).includes(`UPI:${mob}@ybl`));
  // The gateways' published test-mode IDs, whole only: another name at their handles, or their
  // names at another handle, are still caught.
  for (const t of ['success' + '@razorpay', 'FAILURE' + '@razorpay', 'testsuccess' + '@gocash', 'testfailure' + '@gocash']) {
    for (const s of [`UPI: ${t}`, `"vpa": "${t}"`]) assert.deepEqual(kinds(s), [], s);
  }
  for (const v of [`${name}@razorpay`, `${name}@gocash`, 'success' + '@okicici', 'testsuccess' + '@gocashx']) {
    assert.ok(kinds(`UPI: ${v}`).includes(`UPI:${v}`), v);
  }
});

test('Indian mobile: 10 digits from 6 to 9, bare or 5-5, with 0, 91 or 0091, next to a phone word', () => {
  // 99xxx and 69xxx are no NANP numbers (N9X area codes): the US rules leave them.
  const ten = ['99' + '4815', '2730'].join('');
  const five = `${ten.slice(0, 5)} ${ten.slice(5)}`;
  for (const v of [ten, five, `${ten.slice(0, 5)}-${ten.slice(5)}`, `0${ten}`, `91${ten}`, `91-${ten}`, `0091 ${five}`]) {
    for (const w of ['Mobile:', 'Mob. No.', 'Ph/WhatsApp', 'contact number']) {
      assert.deepEqual(kinds(`${w} ${v}`), [`PHONE:${v}`], `${w} ${v}`);
    }
  }
  // No phone word; a first digit 1-5 (599: an N9X area code, no US number either); a word ending in
  // mob (not a word of its own).
  assert.deepEqual(kinds(`ref ${ten} done`), []);
  assert.deepEqual(kinds(`Mobile: 5${ten.slice(0, 9)}`), []);
  assert.deepEqual(kinds(`flashmob ${ten}`), []);
  assert.deepEqual(kinds(`fn.call(${ten})`), []);
  // Before a file extension (a photo ID in a file name, English Wikipedia); a sentence's end is no extension.
  assert.deepEqual(kinds(`Solar Cells (${ten}).jpg`), []);
  assert.deepEqual(kinds(`cell: ${ten}.jpg`), []);
  assert.deepEqual(kinds(`cell: ${ten}. Call me`), [`PHONE:${ten}`]);
});

test('Indian bank account: next to an Indian account word or an IFSC on the line', () => {
  const v = '3' + '6017' + '2849' + '0153';
  for (const s of [`A/c No: ${v}`, `SB A/c ${v}`, `Acc No. ${v}`, `current account ${v}`, `${v} IFSC SBIN0001234`, `IFSC: HDFC0A12B34, ${v}`]) {
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${v}`], s);
  }
  // 18 digits next to an Indian word; next to a US account word only up to 17 (us.ts).
  const long = `${v}${v.slice(0, 5)}`;
  assert.deepEqual(kinds(`A/c ${long}`), [`BANK_ACCOUNT:${long}`]);
  assert.deepEqual(kinds(`Account Number: ${long}`), []);
  // No word, an IFSC on another line, acc alone, a path or an amount.
  for (const s of [`ref ${v}`, `IFSC SBIN0001234\n${v}`, `acc ${v}`, `/a/c/${v}`, `A/c $${v}`]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Not a/c before an operator (a division in minified JavaScript); before a space, a colon, a stop or
  // a JSON line break, still the word.
  for (const s of [`r[e]=a/c|0,c*=Va;var Va=${v},Ua=1`, `x=a/c)*${v}`]) assert.deepEqual(kinds(s), [], s);
  for (const s of [`a/c: ${v}`, `A/c.${v}`, `"A/c\\n${v}"`, `a/c no ${v}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${v}`], s);
  // A printed SSN example (us.ts ssnExample) is no account; one digit off, it is.
  for (const ex of [['12', '3456789'], ['078', '051120']].map((p) => p.join(''))) {
    for (const s of [`A/c No: ${ex}`, `${ex} IFSC SBIN0001234`]) assert.deepEqual(kinds(s), [], s);
  }
  const next = ['12', '3456788'].join('');
  for (const s of [`A/c No: ${next}`, `${next} IFSC SBIN0001234`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${next}`], s);
});

test('a value a table column or a name-value pair names keeps that kind over an Indian shape', () => {
  // As for the US rules: the column or name decides, and the Indian kind stays one of the hit's kinds.
  const v = spaced(aadhaar('47391058262'), '-');
  for (const s of [`user,password\nkim,${v}\n`, `- name: DB_PASSWORD\n  value: "${v}"\n`, `[{"Name":"DB_PASSWORD","Value":"${v}"}]`]) {
    const hits = d.detect(s).filter((h) => h.value === v);
    assert.deepEqual(hits.map((h) => [h.kind, h.kinds]), [['SECRET', ['AADHAAR']]], s);
  }
  assert.deepEqual(kinds(`name,aadhaar\nkim,${v}\n`), [`AADHAAR:${v}`]);
});

test('Indian rules stay linear in the text length', () => {
  const a = aadhaar('47391058262');
  for (const unit of [`${a.slice(0, 4)} `, 'Aadhaar 1234 ', `${pan()} `, '27BQZPK4821M1Z ', 'Mobile 98765 ', 'A/c 123456789 IFSC ']) {
    const big = 20000;
    assertLinear((n) => {
      const s = unit.repeat(n);
      return () => d.detect(s);
    }, big, unit);
  }
  for (const unit of ['Voter ID XKQ12 ', 'ab@ybl ', 'a.b@ybl.', 'UPI ab@bcd ', 'x@']) {
    assertLinear((n) => {
      const s = unit.repeat(n);
      return () => d.detect(s);
    }, 20000, unit);
  }
  // Distinct valid values on one line (one-line JSON): each is checked, none looks back far.
  assertLinear((n) => {
    const s = `[${Array.from({ length: n }, (_, i) => `{"id":"${spaced(aadhaar(String(23456700000 + i * 7)), ' ')}"}`).join(',')}]`;
    return () => d.detect(s);
  }, 8000, 'one-line JSON of Aadhaar numbers');
});
