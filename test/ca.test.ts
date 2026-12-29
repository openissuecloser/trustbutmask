import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { bcPhnCheck, bnCheck, ontarioCheck, ramqDate, sinCheck } from '../src/ca.ts';
import { aba } from '../src/us.ts';
import { assertLinear } from './linear.ts';

// Made-up numbers with a valid check, built here so no whole one sits in the source (masked in a
// tool input once the rules run). Any one with a valid check may still be someone's: a value to be
// caught has to be valid. The detector's own view: what a request with this text would mask.
const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
const has = (s: string, kind: string) => kinds(s).some((k) => k.startsWith(`${kind}:`));

/** head (8 digits) and the ABA check digit. */
function abaTail(head: string): string {
  for (let c = 0; c < 10; c++) if (aba(head + c)) return head + c;
  throw new Error(head);
}

function luhnTail(head: string): string {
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
/** 9, 8 digits and the BC check digit (none for some: a result of 10 or 11 is no number). */
function phn(body: string): string {
  for (let c = 0; c < 10; c++) if (bcPhnCheck('9' + body + c)) return '9' + body + c;
  throw new Error('no check digit');
}
const wrong = (v: string) => v.slice(0, -1) + ((Number(v.at(-1)) + 1) % 10);
const g333 = (v: string, sep: string) => `${v.slice(0, 3)}${sep}${v.slice(3, 6)}${sep}${v.slice(6)}`;
const g433 = (v: string, sep: string) => `${v.slice(0, 4)}${sep}${v.slice(4, 7)}${sep}${v.slice(7)}`;

const sin = luhnTail('1307' + '1942');
const bn = luhnTail('8731' + '0427');
const ont = luhnTail('4712' + '90358');
const bc = phn('0412' + '7735');
// A Quebec number: four letters, a birth date (a woman's month plus 50) and two digits.
const ramq = 'TREM' + '8562' + '1512';

test('SIN, BN and health number checks: the issuers\' examples and hand-worked numbers', () => {
  // The CRA's example (T4028) and Ontario's (Technical Specifications 4.14), BC's (volume 4B, Teleplan).
  assert.ok(sinCheck('999' + '999' + '998') && !sinCheck('999' + '999' + '997'));
  assert.ok(ontarioCheck('98765' + '43217') && !ontarioCheck('98765' + '43218'));
  assert.ok(bcPhnCheck('96986' + '58215') && bcPhnCheck('90123' + '72173') && !bcPhnCheck('96986' + '58216'));
  // A SIN does not start with 0 or 8; a BN may.
  assert.ok(sinCheck(sin) && !sinCheck(wrong(sin)) && !sinCheck(luhnTail('0307' + '1942')) && !sinCheck(luhnTail('8307' + '1942')));
  assert.ok(bnCheck(bn) && bnCheck(luhnTail('0307' + '1942')) && !bnCheck('000000000'));
  // A BC number whose check works out to 10 or 11 is none: no last digit passes.
  const none = [...Array(1000).keys()].map((k) => '9' + String(k).padStart(8, '0')).find((h) => ![...'0123456789'].some((c) => bcPhnCheck(h + c)));
  assert.ok(none);
  assert.ok(ramqDate(ramq) && ramqDate('ABCD' + '0001' + '0100') && !ramqDate('ABCD' + '0013' + '0100') && !ramqDate('ABCD' + '0163' + '0100') && !ramqDate('ABCD' + '0101' + '3200'));
  // Days per month, the woman's month too: the last day of each month passes, the day after does not.
  for (const [mm, last] of [['02', '29'], ['04', '30'], ['52', '29'], ['61', '30'], ['12', '31']]) {
    assert.ok(ramqDate('ABCD' + '90' + mm + last + '12'), mm + last);
    assert.ok(!ramqDate('ABCD' + '90' + mm + String(Number(last) + 1) + '12'), mm + 'next');
  }
  assert.ok(!ramqDate('ABCD' + '9050' + '0112') && !ramqDate('ABCD' + '9000' + '0112'));
});

test('SIN: 9 digits bare or 3-3-3, by the check next to a SIN word', () => {
  for (const f of [sin, g333(sin, ' '), g333(sin, '-')]) {
    for (const s of [`SIN: ${f}`, `Social Insurance Number ${f}`, `social insurance no. ${f}`, `"sin":"${f}"`, `sin_number=${f}`, `"a\\n${f}" (SIN)`]) {
      assert.deepEqual(kinds(s), [`SIN:${f}`], s);
    }
  }
  // A temporary resident's (9) is one too.
  const temp = luhnTail('9307' + '1942');
  assert.deepEqual(kinds(`SIN ${g333(temp, ' ')}`), [`SIN:${g333(temp, ' ')}`]);
  // No SIN word (sin in lower case is the sine function), a wrong check, 0 or 8 first, mixed
  // separators, a longer run, a decimal's digits, the CRA's example.
  for (const s of [
    `ref ${g333(sin, ' ')}`,
    `Math.sin ${sin}`,
    `SINGLE ${sin}`,
    `SINCE ${g333(sin, ' ')}`,
    `sin(x) = ${sin}`,
    `SIN ${wrong(sin)}`,
    `SIN ${luhnTail('0307' + '1942')}`,
    `SIN ${luhnTail('8307' + '1942')}`,
    `SIN ${sin.slice(0, 3)} ${sin.slice(3, 6)}-${sin.slice(6)}`,
    `SIN ${sin}1`,
    `SIN 0.${sin}`,
    `SIN 999 999 ${'998'}`,
  ]) {
    assert.ok(!has(s, 'SIN'), s);
  }
});

test('BN: with a program account by its check alone, the 9 digits alone next to a BN word', () => {
  for (const s of [`${bn}RT0001`, `GST/HST no. ${bn} RT 0001`, `payroll ${bn}RP0002.`, `"a\\n${bn}RC0001"`]) assert.deepEqual(kinds(s), [`BN:${bn}`], s);
  for (const s of [`BN: ${bn}`, `Business Number ${bn}`, `business_no=${bn}`, `GST ${bn}`, `HST number: ${bn}`, `"BN:\\n${bn}"`]) assert.deepEqual(kinds(s), [`BN:${bn}`], s);
  // A wrong check, no word, another program shape (Quebec's TQ, a letter missing), a longer run.
  for (const s of [`${wrong(bn)}RT0001`, `ref ${bn}`, `GSTIN ${bn}`, `BNP ${bn}`, `${bn}TQ0001`, `${bn}R0001`, `${bn}RT00012`, `1${bn}RT0001`, `BN ${bn}1`, `BN 0.${bn}`]) {
    assert.ok(!has(s, 'BN'), s);
  }
});

test('Ontario and BC health numbers: 10 digits bare or 4-3-3, by either check next to a health card word', () => {
  for (const v of [ont, bc]) {
    for (const f of [v, g433(v, ' '), g433(v, '-')]) {
      for (const s of [`OHIP ${f}`, `Health card: ${f}`, `PHN ${f}`, `"healthNumber":"${f}"`, `personal health number ${f}`, `"OHIP:\\n${f}"`]) assert.deepEqual(kinds(s), [`HCN:${f}`], s);
    }
  }
  // Ontario's version code after it, glued or spaced, stays out of the value.
  for (const s of [`OHIP ${g433(ont, ' ')} AB`, `OHIP ${g433(ont, '-')}-AB`, `health card ${ont}AB`, `health card ${ont} K`]) {
    assert.deepEqual(kinds(s).map((k) => k.replace(/\D/g, '')), [ont], s);
  }
  // No word (phn in lower case is short for phone), a wrong check, the issuers' examples, mixed separators,
  // a longer run, more letters after it.
  for (const s of [
    `ref ${g433(ont, ' ')}`,
    `phn ${bc}`,
    `OHIP ${wrong(ont)}`,
    `PHN ${wrong(bc)}`,
    `OHIP ${'98765' + '43217'}`,
    `PHN ${'96986' + '58215'}`,
    `OHIP ${ont.slice(0, 4)} ${ont.slice(4, 7)}-${ont.slice(7)}`,
    `OHIP ${ont}1`,
    `OHIP ${ont}ABC`,
  ]) {
    assert.ok(!has(s, 'HCN'), s);
  }
});

test('Quebec health insurance number: 4 capitals and 8 digits with a birth date, next to a health card word', () => {
  const spaced = `${ramq.slice(0, 4)} ${ramq.slice(4, 8)} ${ramq.slice(8)}`;
  for (const f of [ramq, spaced]) {
    for (const s of [`RAMQ: ${f}`, `health insurance number ${f}`, `"healthCard":"${f}"`, `"RAMQ:\\n${f}"`]) assert.deepEqual(kinds(s), [`HCN:${f}`], s);
  }
  // No word, no date (month 13), lower case, a longer token.
  for (const s of [`ref ${ramq}`, `RAMQ ${'TREM' + '8513' + '1512'}`, `RAMQ ${ramq.toLowerCase()}`, `RAMQ ${ramq}1`, `RAMQ X${ramq}`]) assert.ok(!has(s, 'HCN'), s);
});

test('Canadian passport: a letter, 6 digits and 2 letters, or 2 letters and 6 digits, next to passport', () => {
  for (const v of ['G' + '302922' + 'AB', 'GA' + '302922', 'g' + '302922' + 'ab']) {
    for (const s of [`Passport No.: ${v}`, `passport ${v}`, `"passportNumber":"${v}"`, `"Passport:\\n${v}"`]) assert.deepEqual(kinds(s), [`PASSPORT:${v}`], s);
  }
  // No word, zeros, another shape, a longer token, the letter of a JSON escape read as its head.
  for (const s of [`ref ${'G' + '302922' + 'AB'}`, `passport G000000AB`, `passport ${'GAB' + '302922'}`, `passport ${'G' + '302922' + 'ABC'}`, `passport ${'GA' + '3029221'}`, `"Passport:\\n${'A' + '302922'}"`]) {
    assert.ok(!has(s, 'PASSPORT'), s);
  }
});

test('Canadian bank account: 7 to 12 digits next to a transit or institution word, or after 12345-003', () => {
  const acct = '50' + '12' + '345';
  const transit = '12345' + '-' + '003';
  for (const s of [`transit ${transit} account ${acct}`, `Transit: 12345 Institution: 003 Account: ${acct}`, `${transit} ${acct}`, `${transit}-${acct}`, `institution number 003, acct ${acct}`, `"transitNumber":"12345","account":"${acct}"`, `"transit:\\n${acct}"`]) {
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${acct}`], s);
  }
  // transit in a URL path is no bank word; right next to it, transit as a word or a key still is.
  assert.deepEqual(kinds(`https://example.test/best-public-transit/Content?oid=${acct}`), []);
  assert.deepEqual(kinds(`https://example.test/transit/x?id=${acct}`), []);
  for (const s of [`transit: 12345, account ${acct}`, `transit_number=12345 acct=${acct}`, `(transit) ${acct}`, `Transit/Branch No. 12345 Account ${acct}`, `Transit/Institution: 12345/003, Account: ${acct}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${acct}`], s);
  // A US routing number (9 digits, ABA check) next to routing, ABA or RTN is a bank's public number,
  // as in us.ts; next to transit number alone, or failing the check, it is taken.
  const routing = abaTail('08460127'); // a made-up prefix, as in us.test.ts
  for (const s of [`Routing transit number: ${routing}`, `ABA ${routing} account below`, `RTN: ${routing} (transit)`]) assert.deepEqual(kinds(s), [], s);
  assert.deepEqual(kinds(`Transit number: ${routing}`), [`BANK_ACCOUNT:${routing}`]);
  const off = routing.slice(0, 8) + ((Number(routing[8]) + 1) % 10);
  assert.deepEqual(kinds(`Routing transit number: ${off}`), [`BANK_ACCOUNT:${off}`]);
  // Right after a transit and institution number, the same ABA-valid 9 digits are an account, routing
  // word or not (Canadian banks call the two numbers a routing number too).
  for (const s of [`Routing: ${transit} ${routing}`, `Routing number ${transit}-${routing}`, `ABA: ${transit} ${routing}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${routing}`], s);
  // transit heading a longer word (code identifiers) is no bank word; with a number word after it, it is.
  for (const s of [`STATUS_INVALID_STATE_TRANSITION = ${acct}`, `testAccTransitGatewayConnectPeer(rName, "${acct}")`, `TRANSITION_END ${acct}`]) assert.deepEqual(kinds(s), [], s);
  for (const s of [`transitNumber: 12345, accountNumber: ${acct}`, `TRANSIT_NO=12345 ACCT=${acct}`, `Transit No. 12345, account ${acct}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${acct}`], s);
  // 12 digits too.
  const long = '50' + '12345' + '67890';
  assert.deepEqual(kinds(`transit ${transit} ${long}`), [`BANK_ACCOUNT:${long}`]);
  // The transit and institution numbers alone, no word, zeros, 6 or 13 digits, a decimal's digits,
  // institution with no number word after it.
  for (const s of [`transit ${transit}`, `ref ${acct}`, `transit 12345 account 0000000`, `transit 12345 account ${'123456'}`, `transit 12345 account ${long}1`, `transit 12345 0.${acct}`, `the institution ${acct}`, `${'1234' + '-003'} ${acct}`]) {
    assert.ok(!has(s, 'BANK_ACCOUNT'), s);
  }
  // A printed SSN example (us.ts ssnExample) is no account; one digit off, it is.
  for (const ex of [['12', '3456789'], ['078', '051120']].map((p) => p.join(''))) {
    for (const s of [`transit ${transit} account ${ex}`, `${transit} ${ex}`]) assert.deepEqual(kinds(s), [], s);
  }
  const next = ['12', '3456788'].join('');
  for (const s of [`transit ${transit} account ${next}`, `${transit} ${next}`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${next}`], s);
});

test('Canadian rules stay linear in the text length', () => {
  for (const unit of [`SIN ${g333(sin, ' ')} `, `${bn}RT0001 `, `BN ${bn} `, `OHIP ${g433(ont, ' ')} AB `, `RAMQ ${ramq} `, `passport G${'302922'}AB `, `transit 12345-003 ${'5012345'} `, '12345-003 ', 'SIN ', 'transit ']) {
    assertLinear((n) => {
      const s = unit.repeat(n);
      return () => d.detect(s);
    }, 20000, unit);
  }
});

test('a password column or name keeps its whole value a secret over a BN with its program account', () => {
  // The column or name masks the whole cell; the 9 digits inside it are found as a BN as well.
  const v = `${bn}RT0001`;
  for (const s of [`user,password\nkim,${v}\n`, `- name: DB_PASSWORD\n  value: "${v}"\n`]) assert.deepEqual(kinds(s).sort(), [`BN:${bn}`, `SECRET:${v}`], s);
});
