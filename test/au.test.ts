import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { abnCheck, medicareCheck, tfnCheck } from '../src/au.ts';
import { assertLinear } from './linear.ts';

// Made-up numbers with a valid check, built here so no whole one sits in the source (masked in a
// tool input once the rules run). Any one with a valid check may still be someone's: a value to be
// caught has to be valid. The detector's own view: what a request with this text would mask.
const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
const has = (s: string, kind: string) => kinds(s).some((k) => k.startsWith(`${kind}:`));

/** 8 digits and the TFN check digit computed here (none for some heads: the weight 10 leaves one sum out). */
function tfn(head: string): string {
  for (let c = 0; c < 10; c++) if (tfnCheck(head + c)) return head + c;
  throw new Error('no check digit');
}
/** The two ABN check digits before 9 digits. */
function abn(tail: string): string {
  for (let c = 10; c < 100; c++) if (abnCheck(c + tail)) return c + tail;
  throw new Error('no check digits');
}
/** 8 digits, the Medicare check digit, the issue number (and the reference number when given). */
function medicare(head: string, issue = '1', irn = ''): string {
  const w = [1, 3, 7, 9, 1, 3, 7, 9];
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(head[i]) * w[i];
  return head + (sum % 10) + issue + irn;
}
/** 800360, 9 digits and the Luhn check digit. */
function ihi(body: string): string {
  const head = '800' + '360' + body;
  for (let c = 0; c < 10; c++) {
    const v = head + c;
    let sum = 0;
    for (let i = 0; i < v.length; i++) {
      let n = Number(v[v.length - 1 - i]);
      if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
      sum += n;
    }
    if (sum % 10 === 0) return v;
  }
  throw new Error('no check digit');
}
const wrong = (v: string) => v.slice(0, -1) + ((Number(v.at(-1)) + 1) % 10);
const g333 = (v: string, sep: string) => `${v.slice(0, 3)}${sep}${v.slice(3, 6)}${sep}${v.slice(6)}`;
const g2333 = (v: string) => `${v.slice(0, 2)} ${v.slice(2, 5)} ${v.slice(5, 8)} ${v.slice(8)}`;
const g451 = (v: string) => `${v.slice(0, 4)} ${v.slice(4, 9)} ${v.slice(9)}`;
const g4444 = (v: string, sep: string) => `${v.slice(0, 4)}${sep}${v.slice(4, 8)}${sep}${v.slice(8, 12)}${sep}${v.slice(12)}`;
const g433 = (v: string, sep: string) => `${v.slice(0, 4)}${sep}${v.slice(4, 7)}${sep}${v.slice(7)}`;
// An Australian mobile outside ACMA's list for fiction.
const mobile = '04' + '46' + '318' + '207';

test('TFN, ABN and Medicare checks: the ABR example and hand-worked numbers', () => {
  // The ABR's example (Format of the ABN): valid, and left alone as an example below.
  assert.ok(abnCheck('51' + '824' + '753' + '556'));
  assert.ok(!abnCheck('51' + '824' + '753' + '557'));
  const t = tfn('62361165');
  assert.ok(tfnCheck(t) && !tfnCheck(wrong(t)) && !tfnCheck('000000000'));
  const m = medicare('48707590');
  assert.ok(medicareCheck(m) && medicareCheck(m + '2') && !medicareCheck('1' + m.slice(1)) && !medicareCheck('7' + m.slice(1)));
});

test('TFN: 9 digits bare or 3-3-3, by the check next to a TFN word', () => {
  const v = tfn('62361165');
  for (const f of [v, g333(v, ' '), g333(v, '-')]) {
    for (const s of [`TFN: ${f}`, `Tax File Number ${f}`, `tax file no. ${f}`, `"tfn":"${f}"`, `"a\\n${f}" (TFN)`]) assert.deepEqual(kinds(s), [`TFN:${f}`], s);
  }
  // Starting with 0 (an area code's shape in Korea): still a TFN, as 3-3-3.
  const zero = tfn('03203948');
  for (const f of [zero, g333(zero, ' '), g333(zero, '-')]) assert.deepEqual(kinds(`TFN ${f}`), [`TFN:${f}`], f);
  // No TFN word, a wrong check, mixed separators, a longer run, 8 digits, a decimal's digits.
  for (const s of [`ref ${g333(v, ' ')}`, `TFN ${wrong(v)}`, `TFN ${v.slice(0, 3)} ${v.slice(3, 6)}-${v.slice(6)}`, `TFN ${v}1`, `TFN ${v.slice(1)}`, `TFN 0.${v}`, `tfnord ${v}`]) {
    assert.ok(!has(s, 'TFN'), s);
  }
});

test('ABN: 11 digits bare or 2-3-3-3, by the check next to an ABN word, not the ABR example', () => {
  const v = abn('830709034');
  for (const f of [v, g2333(v)]) {
    for (const s of [`ABN: ${f}`, `Australian Business Number ${f}`, `"abn":"${f}"`, `abn_number=${f}`, `Pty Ltd (ABN ${f}).`]) assert.deepEqual(kinds(s), [`ABN:${f}`], s);
  }
  // No word (abnormal is none), a wrong check, hyphens, mixed spacing, a longer run, the ABR's example.
  for (const s of [`ref ${g2333(v)}`, `abnormal ${v}`, `ABN ${wrong(v)}`, `ABN ${v.slice(0, 2)}-${v.slice(2, 5)}-${v.slice(5, 8)}-${v.slice(8)}`, `ABN ${v.slice(0, 2)} ${v.slice(2)}`, `ABN ${v}1`, `ABN 51 824 753 556`]) {
    assert.ok(!has(s, 'ABN'), s);
  }
});

test('Medicare card number: 4-5-1 or bare 10, 11 with the reference number, next to a Medicare word', () => {
  const v = medicare('48707590');
  for (const f of [v, g451(v), v + '2']) {
    for (const s of [`Medicare: ${f}`, `Medicare card no. ${f}`, `"medicareNumber":"${f}"`]) assert.deepEqual(kinds(s), [`MEDICARE:${f}`], s);
  }
  // No word, a wrong check, a first digit outside 2-6, other spacing, a longer run.
  const one = medicare('18707590');
  for (const s of [`ref ${g451(v)}`, `Medicare ${v.slice(0, 8)}${(Number(v[8]) + 1) % 10}${v[9]}`, `Medicare ${one}`, `Medicare ${v.slice(0, 5)} ${v.slice(5)}`, `Medicare ${v}12`]) {
    assert.ok(!has(s, 'MEDICARE'), s);
  }
  // The US Medicare number (MBI, letters and digits) is still that kind next to the same word.
  assert.deepEqual(kinds(`Medicare ${'1EG4' + 'TE5MK72'}`), [`MBI:${'1EG4' + 'TE5MK72'}`]);
});

test('IHI: 800360 and 10 digits, bare or 4-4-4-4, by the Luhn check with no word, before the card rule', () => {
  const v = ihi('594257455');
  for (const f of [v, g4444(v, ' '), g4444(v, '-')]) {
    for (const s of [`IHI ${f}`, `patient ${f}.`, `"a\\n${f}"`]) assert.deepEqual(kinds(s), [`IHI:${f}`], s);
  }
  // A wrong check (no card either), mixed separators, a longer run.
  for (const s of [`IHI ${wrong(v)}`, `IHI ${v.slice(0, 4)} ${v.slice(4, 8)}-${v.slice(8, 12)} ${v.slice(12)}`, `IHI ${v}1`, `IHI 1${v}`]) assert.ok(!has(s, 'IHI'), s);
});

test('Australian mobile: 04 as 4-3-3 with no word, bare next to a phone word, not ACMA fiction numbers', () => {
  const m = mobile;
  for (const f of [g433(m, ' '), g433(m, '-')]) {
    for (const s of [`ring me on ${f}`, `${f}.`, `"a\\n${f}"`]) assert.deepEqual(kinds(s), [`PHONE:${f}`], s);
  }
  for (const s of [`mobile ${m}`, `Mob: ${m}`, `call ${m} please`]) assert.deepEqual(kinds(s), [`PHONE:${m}`], s);
  assert.deepEqual(kinds(`id ${m}`), []);
  // ACMA's numbers for fiction, the first and last of its list; one next to them is a mobile.
  for (const f of ['0491' + ' 570' + ' 006', '0491' + '-579' + '-760']) assert.deepEqual(kinds(`call ${f}`), [], f);
  assert.deepEqual(kinds(`call ${'0491' + '579' + '760'}`), []);
  const near = '0491' + ' 570' + ' 007';
  assert.deepEqual(kinds(`ring me on ${near}`), [`PHONE:${near}`]);
  // Mixed separators, 05, a file name, a longer run of groups.
  for (const s of [`ring ${m.slice(0, 4)} ${m.slice(4, 7)}-${m.slice(7)}`, `ring ${'05' + g433(m, ' ').slice(2)}`, `photo ${g433(m, ' ')}.jpg`, `${g433(m, ' ')} 12`]) assert.ok(!has(s, 'PHONE'), s);
});

test('Australian bank account: 6 to 9 digits next to a BSB word, the BSB itself not masked', () => {
  const acct = '81' + '296' + '544';
  const bsb = '062' + '-' + '000';
  for (const s of [`BSB ${bsb} account ${acct}`, `BSB: ${bsb} ${acct}`, `BSB: 062000 Account: ${acct}`, `bsb=062000 acc=${acct}`, `"bsbNumber":"062000","accountNumber":"${acct}"`]) {
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${acct}`], s);
  }
  // 6 and 9 digits are accounts too, but not the 6 digits right after the BSB word.
  for (const a of ['123' + '456', '812' + '965' + '441']) assert.deepEqual(kinds(`BSB ${bsb} Acc No ${a}`), [`BANK_ACCOUNT:${a}`], a);
  for (const s of [`BSB 062000`, `BSB: 062000`, `BSB No. 062000`, `bsb_number = "062000"`, `**BSB:** 062000`, `| BSB | 062000 |`, `<td>BSB</td><td>062000</td>`, `BSB code: 062000`, `BSB_CODE=062000`, `BSB (062000)`, `BSB, 062000`, `BSB - 062000`]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // A word between the BSB word and the 6 digits: an account number.
  for (const s of [`BSB: 062000, account 123${'456'}`, `| BSB | 062000 | Account | 123${'456'} |`, `BSB code 062000 Acc 123${'456'}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:123${'456'}`], s);
  // A BSB word glued to digits is a library's book ID (bsb and 8 digits), no BSB word; with a name after it, one is.
  const book = 'bsb' + '000' + '12345';
  assert.deepEqual(kinds(`/~db/0001/${book}/images/index.html?id=${acct}`), []);
  assert.deepEqual(kinds(`bsbNo 062000 acc ${acct}`), [`BANK_ACCOUNT:${acct}`]);
  // No BSB word (a 3-3 with a hyphen alone says nothing), zeros, 5 or 10 digits, a decimal's digits.
  for (const s of [`ref ${bsb} ${acct}`, `BSB ${bsb} account 00000000`, `BSB ${bsb} account ${'12345'}`, `BSB ${bsb} account ${acct}12`, `BSB ${bsb} 0.${acct}`]) {
    assert.ok(!has(s, 'BANK_ACCOUNT'), s);
  }
  // A printed SSN example (us.ts ssnExample) is no account; one digit off, it is.
  for (const ex of [['12', '3456789'], ['078', '051120']].map((p) => p.join(''))) {
    for (const s of [`BSB ${bsb} account ${ex}`, `BSB: ${bsb} ${ex}`]) assert.deepEqual(kinds(s), [], s);
  }
  const next = ['12', '3456788'].join('');
  for (const s of [`BSB ${bsb} account ${next}`, `BSB: ${bsb} ${next}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${next}`], s);
});

test('Australian rules stay linear in the text length', () => {
  for (const unit of [`TFN ${g333(tfn('62361165'), ' ')} `, `ABN ${g2333(abn('830709034'))} `, `Medicare ${g451(medicare('48707590'))} `, `${g4444(ihi('594257455'), ' ')} `, `${g433(mobile, ' ')} `, `${mobile} `, 'BSB 062-000 ', 'BSB 123456 ', '8003 60 ', '04 ']) {
    assertLinear((n) => {
      const s = unit.repeat(n);
      return () => d.detect(s);
    }, 20000, unit);
  }
});

test('a value a table column or a name-value pair names keeps that kind over an Australian shape', () => {
  // As for the US, Indian and UK rules: the column or name decides, the Australian kind stays one of the hit's kinds.
  const v = g433(mobile, '-');
  for (const s of [`user,password\nkim,${v}\n`, `- name: DB_PASSWORD\n  value: "${v}"\n`]) {
    const hits = d.detect(s).filter((h) => h.value === v);
    assert.deepEqual(hits.map((h) => [h.kind, h.kinds]), [['SECRET', ['PHONE']]], s);
  }
});
