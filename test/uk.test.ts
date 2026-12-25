import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { nhsCheck, vatCheck } from '../src/uk.ts';
import { assertLinear } from './linear.ts';

// Made-up numbers with a valid shape, built here so no whole one sits in the source (masked in a
// tool input once the rules run). Any one with a valid check may still be someone's: a value to be
// caught has to be valid. The detector's own view: what a request with this text would mask.
const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

/** 9 digits and the NHS modulus 11 check digit computed here (none when it would be 10). */
function nhs(head: string): string {
  for (let c = 0; c < 10; c++) if (nhsCheck(head + c)) return head + c;
  throw new Error('no check digit');
}
/** 7 digits and the two VAT check digits (mod 97, the 9755 form when `late`). */
function vat(head: string, late = false): string {
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(head[i]) * (8 - i);
  const check = (97 - ((sum + (late ? 55 : 0)) % 97)) % 97;
  return head + String(check).padStart(2, '0');
}
const wrong = (v: string) => v.slice(0, -1) + ((Number(v.at(-1)) + 1) % 10);
const nhs334 = (v: string, sep: string) => `${v.slice(0, 3)}${sep}${v.slice(3, 6)}${sep}${v.slice(6)}`;
const vat342 = (v: string) => `${v.slice(0, 3)} ${v.slice(3, 7)} ${v.slice(7)}`;
const vat333 = (v: string) => `${v.slice(0, 3)} ${v.slice(3, 6)} ${v.slice(6)}`;
// A NINO: allowed prefix letters, six digits, a suffix A-D.
const nino = (prefix = 'JM', suffix = 'C') => prefix + '48' + '21' + '06' + suffix;
const ninoSpaced = (v: string) => `${v.slice(0, 2)} ${v.slice(2, 4)} ${v.slice(4, 6)} ${v.slice(6, 8)} ${v.slice(8)}`;
// A UK mobile outside the drama range: 07, 9, then 9 digits.
const mobile = '079' + '46' + '318' + '207';

test('NHS and VAT checks: the Data Dictionary example and a hand-worked VAT number', () => {
  // The NHS Data Dictionary's worked example, 401 023 2137 (weights 10 to 2: 92, 11 - 4 = 7).
  assert.ok(nhsCheck('401' + '023' + '2137'));
  assert.ok(!nhsCheck('401' + '023' + '2136'));
  // A check digit of 10 is never issued: no digit makes it pass.
  assert.ok(!Array.from({ length: 10 }, (_, c) => nhsCheck('000000006' + c)).some(Boolean));
  const v = vat('5839104');
  assert.ok(vatCheck(v) && vatCheck(vat('5839104', true)) && !vatCheck(wrong(v)));
});

test('NINO: by shape in capitals, bare or 2-2-2-1 spaced, no word', () => {
  for (const v of [nino(), ninoSpaced(nino()), nino('AB', 'D'), nino('ZY', 'A')]) {
    for (const s of [`NI ${v}`, `employee ${v}, start date`, `"a\\n${v}"`, `${v}.`]) assert.deepEqual(kinds(s), [`NINO:${v}`], s);
  }
  // Letters HMRC never uses in the prefix (D F I Q U V; O second), prefixes it does not use (BG GB KN
  // NK NT TN ZZ, its administrative NC PY PZ), a suffix past D; HMRC's example QQ 12 34 56 A.
  for (const v of [nino('DA'), nino('AQ'), nino('AO'), nino('GB'), nino('TN'), nino('ZZ'), nino('PY'), nino('NC'), nino('JM', 'E'), 'QQ 12 34 56 A']) {
    assert.deepEqual(kinds(`NI number ${v}`), [], v);
  }
  // An Open Library author key (OL, six digits, A) bare is not one; spaced, or with another suffix, it is.
  assert.deepEqual(kinds(`{{OL author|id=OL${'482106'}A}}`), []);
  for (const v of [`OL 48 21 06 A`, `OL${'482106'}B`]) assert.deepEqual(kinds(`NI ${v}`), [`NINO:${v}`], v);
  // Lower case, mixed spacing, inside a longer token: not taken.
  for (const s of [`ni ${nino().toLowerCase()}`, `NI JM 482106 C`, `X${nino()}`, `${nino()}9`, `${nino()}-2`]) assert.deepEqual(kinds(s), [], s);
});

test('NHS number: 10 digits bare or 3-3-4 by the check digit, next to an NHS word', () => {
  const v = nhs('943476591');
  for (const f of [v, nhs334(v, ' '), nhs334(v, '-')]) {
    for (const s of [`NHS number: ${f}`, `nhs no. ${f}`, `(NHS ${f})`, `"nhsNumber": "${f}"`]) assert.deepEqual(kinds(s), [`NHS:${f}`], s);
  }
  // No NHS word, a wrong check digit, mixed separators, a longer run: not an NHS number.
  for (const s of [`ref ${nhs334(v, ' ')}`, `NHS number ${wrong(v)}`, `NHS ${v.slice(0, 3)} ${v.slice(3, 6)}-${v.slice(6)}`, `NHS ${v}1`]) {
    assert.ok(!kinds(s).some((k) => k.startsWith('NHS:')), s);
  }
  // A hyphenated 3-3-4 a US rule would take as a phone number is an NHS number next to an NHS word.
  const us = nhs('415555267');
  assert.deepEqual(kinds(`NHS: ${nhs334(us, '-')}`), [`NHS:${nhs334(us, '-')}`]);
});

test('VAT: GB or XI and 9 or 12 digits by the check, or 9 digits next to a VAT word', () => {
  const v = vat('5839104');
  for (const f of [`GB${v}`, `GB ${v}`, `GB ${vat342(v)}`, `GB ${vat333(v)}`, `GB${vat333(v)}`, `XI ${v}`, `GB${v}001`, `GB ${vat342(v)} 001`]) {
    for (const s of [`VAT reg ${f}`, `Registered office ... ${f}.`, `"vat":"${f}"`]) assert.deepEqual(kinds(s), [`VAT:${f}`], s);
  }
  for (const f of [v, vat342(v), vat333(v)]) assert.deepEqual(kinds(`VAT No: ${f}`), [`VAT:${f}`], f);
  // A wrong check, no prefix or VAT word, a prefix glued to a longer token; 3-3-3 with a mixed
  // separator or inside a longer run of groups.
  for (const s of [`GB${wrong(v)}`, `ref ${v}`, `XGB${v}`, `GB${v}9`, `GB ${vat333(wrong(v))}`, `ref ${vat333(v)}`, `GB ${v.slice(0, 3)} ${v.slice(3, 6)}-${v.slice(6)}`, `GB ${vat333(v)} 001`, `VAT 12 ${vat333(v)}`]) assert.ok(!kinds(s).some((k) => k.startsWith('VAT:')), s);
});

test('UK mobile: 07 grouped with no word, bare next to a phone word, not the drama range', () => {
  const m = mobile;
  for (const f of [`${m.slice(0, 5)} ${m.slice(5)}`, `${m.slice(0, 5)} ${m.slice(5, 8)} ${m.slice(8)}`, `${m.slice(0, 4)} ${m.slice(4, 7)} ${m.slice(7)}`, `${m.slice(0, 5)}-${m.slice(5)}`, `0044 ${m.slice(1, 5)} ${m.slice(5)}`]) {
    for (const s of [`ring me on ${f}`, `${f}.`, `"a\\n${f}"`]) assert.deepEqual(kinds(s), [`PHONE:${f}`], s);
  }
  for (const s of [`mobile ${m}`, `Tel: ${m}`, `call ${m} please`]) assert.deepEqual(kinds(s), [`PHONE:${m}`], s);
  assert.deepEqual(kinds(`id ${m}`), []);
  // Ofcom's drama range, pagers (076) and personal numbers (070): not taken. (Bare next to a phone
  // word, 0 and 10 digits from 7 are an Indian mobile's shape: india.ts takes those, drama or not.)
  const drama = '07700' + ' 900' + '118';
  for (const s of [`call ${drama}`, `${drama}`, `call 07623 ${'318207'}`, `call 07046 ${'318207'}`]) assert.deepEqual(kinds(s), [], s);
  // Just outside the drama range, either side: a mobile.
  for (const f of ['07700' + ' 899' + '999', '07700' + ' 901' + '000']) assert.deepEqual(kinds(`ring me on ${f}`), [`PHONE:${f}`], f);
  // A file name, a longer run of digits.
  for (const s of [`photo ${m.slice(0, 5)} ${m.slice(5)}.jpg`, `${m.slice(0, 5)} ${m.slice(5)} 12`]) assert.deepEqual(kinds(s), [], s);
});

test('UK bank account: 8 digits on the line of a sort code or next to a sort code word', () => {
  const acct = '31' + '926' + '819';
  const sort = '20' + '-45-' + '77';
  for (const s of [`sort code ${sort}, account ${acct}`, `paid to ${sort} ${acct}`, `Sort code: 204577 Account: ${acct}`, `sortCode=204577 acc=${acct}`]) {
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${acct}`], s);
  }
  // A DOI's sort-code-like part (mbc.E09-12-34) is no sort code; a sort code after a space or ( is.
  assert.deepEqual(kinds(`|pmid=${acct} |doi=10.1091/mbc.E09-12-34`), []);
  assert.deepEqual(kinds(`(${sort}) ${acct}`), [`BANK_ACCOUNT:${acct}`]);
  // A date cut at the 40 characters each side looked at is still a date, not a sort code: before
  // the account (its first two digits 41 and 42 characters back) or after it (ending past 40).
  const pad = (n: number) => 'x'.repeat(n);
  for (const s of [`2026-12-25 ${pad(30)} ${acct}`, `${acct} ${pad(30)} 25-12-2026`]) assert.deepEqual(kinds(s), [], s);
  // A sort code itself 40 characters away, on either side, still counts.
  for (const s of [`${sort} ${pad(30)} ${acct}`, `${acct} ${pad(30)} ${sort}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${acct}`], s);
  // The sort code is not masked; 8 digits with neither near, a sort code on another line, zeros.
  for (const s of [`ref ${acct}`, `${sort}\n\n${'x'.repeat(50)}\nref ${acct}`, `sort code ${sort} account 00000000`]) assert.deepEqual(kinds(s), [], s);
});

test('GB driving licence: 16 characters in capitals by shape, the date of birth checked', () => {
  // Surname (padded with 9), decade, month (+50 for a woman), day, year digit, initials, 3 characters.
  const dl = (surname: string, dob: string, initials = 'J9', tail = '9AB') => surname + dob + initials + tail;
  for (const v of [dl('HARRI', '804172'), dl('MAN99', '659124', 'AS'), dl('O9999', '112301'), dl('SMITH', '012011', 'JK', '1CD')]) {
    for (const s of [`Driver number: ${v}`, `${v} 35`, `"licence":"${v}"`, `"a\\n${v}"`]) assert.deepEqual(kinds(s), [`DRIVER_LICENSE:${v}`], s);
  }
  // Month 13 or 63, 00 or 50, day 32 or 00: not a date of birth. Just inside: month 12, 51 and 62, day 31.
  for (const dob of ['813172', '863172', '800172', '850172', '804322', '804002']) assert.deepEqual(kinds(`licence ${dl('HARRI', dob)}`), [], dob);
  for (const dob of ['812172', '851172', '862172', '804312']) assert.deepEqual(kinds(`licence ${dl('HARRI', dob)}`), [`DRIVER_LICENSE:${dl('HARRI', dob)}`], dob);
  // A 9 inside the surname letters or a digit first, lower case, inside a longer token, a 9 first initial.
  for (const v of [dl('HA9RI', '804172'), dl('9ARRI', '804172'), dl('HARRI', '804172').toLowerCase(), `X${dl('HARRI', '804172')}`, `${dl('HARRI', '804172')}9`, dl('HARRI', '804172', '9J')]) {
    assert.deepEqual(kinds(`licence ${v}`), [], v);
  }
});

test('UTR: 10 digits, bare or 5-5, a k before or after, next to a UTR word', () => {
  const u = '30481' + '27596';
  const spaced = `${u.slice(0, 5)} ${u.slice(5)}`;
  for (const f of [u, spaced]) {
    for (const s of [`UTR: ${f}`, `Unique Taxpayer Reference ${f}`, `"saUtr":"${f}"`, `taxpayer reference: ${f}.`]) assert.deepEqual(kinds(s), [`UTR:${f}`], s);
  }
  // A k before or after is looked at, not taken: the digits are the value remembered, so the bare
  // number is masked after it. Not a k glued to a longer token.
  for (const f of [`${u}K`, `k${u}`, `K${spaced}`, `${spaced}k`]) assert.deepEqual(kinds(`UTR: ${f}`), [`UTR:${f.replace(/k/i, '')}`], f);
  // Also right after a JSON escape, as without the k.
  for (const s of [`"UTR:\\nk${u}"`, `"UTR:\\tK${u}"`]) assert.deepEqual(kinds(s), [`UTR:${u}`], s);
  // On the line after the word, the k first, as without the k.
  for (const s of [`UTR:\nk${u}`, `Your UTR:\r\n  K${u}`, `{"utr":\n  "k${u}"}`]) assert.deepEqual(kinds(s), [`UTR:${u}`], s);
  // A k on both sides, or a digit after the k: not one (as with no k after).
  for (const s of [`UTR k${u}k`, `UTR ${u}k 5`, `UTR ${u}k.5`]) assert.ok(!kinds(s).some((k) => k.startsWith('UTR:')), s);
  for (const s of [`UTR Xk${u}`, `UTR ${u}KX`, `UTR ${u}K-2`]) assert.ok(!kinds(s).some((k) => k.startsWith('UTR:')), s);
  // No word, a longer run (India's 12-digit bank UTR), a decimal's digits, an 11-digit or split-differently run.
  for (const s of [`ref ${u}`, `UTR ${u}12`, `UTR 0.${u}`, `UTR ${u.slice(0, 4)} ${u.slice(4)}`]) assert.ok(!kinds(s).some((k) => k.startsWith('UTR:')), s);
});

test('UK passport number: 9 digits next to a passport word (the US rule)', () => {
  const p = '53' + '918' + '4027';
  assert.deepEqual(kinds(`Passport number: ${p}`), [`PASSPORT:${p}`]);
  assert.deepEqual(kinds(`ref ${p}`), []);
});

test('UK rules stay linear in the text length', () => {
  const v = nhs('943476591');
  for (const unit of [`${nino()} `, `${ninoSpaced(nino())} `, `NHS ${nhs334(v, ' ')} `, `GB ${vat342(vat('5839104'))} `, `GB ${vat333(vat('5839104'))} `, 'VAT 123 ', `${mobile.slice(0, 5)} `, 'sort code 20-45-77 ', `${mobile} `, 'HARRI' + '804172J99AB ', 'UTR 30481 ', 'UTR ' + '30481' + '27596 ']) {
    assertLinear((n) => {
      const s = unit.repeat(n);
      return () => d.detect(s);
    }, 20000, unit);
  }
  // Many 8-digit runs on one long line with a sort code: each looks 40 characters around it only.
  assertLinear((n) => {
    const s = `20-45-77 ${Array.from({ length: n }, (_, i) => String(Number('31' + '926' + '819') + i * 7)).join(' ')}`;
    return () => d.detect(s);
  }, 20000, 'one line of 8-digit runs');
});

test('a value a table column or a name-value pair names keeps that kind over a UK shape', () => {
  // As for the US and Indian rules: the column or name decides, the UK kind stays one of the hit's kinds.
  const v = '079' + '46-318' + '207';
  for (const s of [`user,password\nkim,${v}\n`, `- name: DB_PASSWORD\n  value: "${v}"\n`]) {
    const hits = d.detect(s).filter((h) => h.value === v);
    assert.deepEqual(hits.map((h) => [h.kind, h.kinds]), [['SECRET', ['PHONE']]], s);
  }
});
