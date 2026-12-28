import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { assertLinear } from './linear.ts';

// Made-up numbers with a valid shape (no real person's on purpose, though any SSN or EIN in a valid
// range may be someone's: a value to be caught has to be valid). The detector's own view: what a
// request with this text would mask.
const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
// A made-up routing number: 8 digits and the ABA 3-7-1 check digit computed here.
const abaValid = (head: string) => {
  const sum = [...head].reduce((t, c, i) => t + Number(c) * [3, 7, 1][i % 3], 0);
  return head + ((10 - (sum % 10)) % 10);
};

test('SSN with hyphens: by the shape, with the area, group and serial SSA assigns', () => {
  for (const v of ['536-22-8174', '001-01-0001', '899-99-9999', '665-12-3456', '667-12-3456']) {
    assert.deepEqual(kinds(`ref ${v} done`), [`SSN:${v}`], v);
  }
  // Never assigned (SSA): area 000, 666 and 900-999 (an ITIN range is the ITIN rule). Group 00 and
  // serial 0000 are not in SSA's text, so they are taken.
  for (const v of ['000-12-3456', '666-12-3456', '900-12-3456']) {
    assert.deepEqual(kinds(`ref ${v} done`), [], v);
  }
  for (const v of ['536-00-8174', '536-22-0000']) {
    assert.deepEqual(kinds(`ref ${v} done`), [`SSN:${v}`], v);
  }
  // Printed examples: the voided Woolworth card number and 123-45-6789; their neighbors are numbers.
  assert.deepEqual(kinds('e.g. 078-05-1120 or 123-45-6789'), []);
  assert.deepEqual(kinds('e.g. 078-05-1121 or 123-45-6788'), ['SSN:078-05-1121', 'SSN:123-45-6788']);
  // Part of a longer hyphenated or dotted run: an ISBN, a version, a date-like ID.
  for (const s of ['Update%201-27-2021.pdf', 'ISBN 978-536-22-8174-1', 'v1.536-22-8174', 'id 9-536-22-8174', 'x 536-22-8174-2', '536-22-8174.5']) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Next to those filters: after a % with a space, a dot after a word, a dash with a space.
  const ssn = ['538', '41', '2907'].join('-');
  for (const s of [`100% ${ssn}`, `No.${ssn}`, `- ${ssn}`, `#${ssn}`]) {
    assert.deepEqual(kinds(s), [`SSN:${ssn}`], s);
  }
  // At the end of a sentence or in parentheses it is still one.
  assert.deepEqual(kinds('SSN (536-22-8174).'), ['SSN:536-22-8174']);
});

test('ITIN: 9, then 4th and 5th digits in the IRS ranges', () => {
  for (const v of ['912-50-1234', '912-65-1234', '912-70-1234', '912-88-1234', '912-90-1234', '912-92-1234', '912-94-1234', '999-99-1234']) {
    assert.deepEqual(kinds(`no ${v}`), [`ITIN:${v}`], v);
  }
  // 93 is an ATIN; 01-49, 66-69, 89 are IRSNs or unused: not looked for.
  for (const v of ['912-93-1234', '912-49-1234', '912-66-1234', '912-69-1234', '912-89-1234']) {
    assert.deepEqual(kinds(`no ${v}`), [], v);
  }
  assert.deepEqual(kinds('ITIN: 912781234'), ['ITIN:912781234'], 'bare, next to ITIN');
});

test('SSN without hyphens: only next to a word for it', () => {
  for (const s of ['SSN: 536228174', 'ssn=536228174', 'user_ssn 536 22 8174', 'customerSSN: 536.22.8174', 'Social Security number 536228174', 'socialSecurityNo: 536228174', 'Tax ID: 536228174', 'TIN 536228174']) {
    const v = s.match(/\d[\d .]+\d/)![0];
    assert.deepEqual(kinds(s), [`SSN:${v}`], s);
  }
  for (const s of ['Social anarchists, oclc=750831024', 'taxon_id=200027528', 'employer 472093518', 'order 536228174', 'id 536 22 8174', 'pssn 536228174', 'tin can 536228174', 'SSN: 536 228174', 'SSN 0.536228174']) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('EIN: a valid IRS prefix next to EIN, employer ID, tax ID or TIN', () => {
  for (const s of ['EIN: 47-2093518', 'FEIN 472093518', 'ein_no=47-2093518', 'Employer Identification Number 47-2093518', 'Federal Tax ID: 47-2093518', 'TIN 47-2093518']) {
    const v = s.match(/\d[\d-]+\d/)![0];
    assert.deepEqual(kinds(s), [`EIN:${v}`], s);
  }
  // Prefixes the IRS does not list (00, 07-09, 17-19, 28, 29, 49, 69, 70, 78, 79, 89, 96, 97); their
  // neighbors are listed.
  for (const p of ['00', '07', '09', '17', '29', '49', '69', '70', '78', '89', '96', '97']) {
    assert.deepEqual(kinds(`EIN: ${p}-2093518`), [], p);
  }
  for (const p of ['01', '06', '10', '16', '20', '27', '48', '50', '68', '71', '77', '80', '88', '90', '95', '98', '99']) {
    assert.deepEqual(kinds(`EIN: ${p}-2093518`), [`EIN:${p}-2093518`], p);
  }
  // The SSN example the SSN rule leaves out is no EIN either (remembered, it would be masked inside
  // character tables); one off it is a number.
  const example = ['12', '3456789'];
  for (const s of [`EIN: ${example.join('-')}`, `EIN ${example.join('')}`, `Tax ID: ${example.join('')}`]) assert.deepEqual(kinds(s), [], s);
  const next = ['12', '3456788'];
  assert.deepEqual(kinds(`EIN: ${next.join('-')}`), [`EIN:${next.join('-')}`]);
  assert.deepEqual(kinds(`EIN ${next.join('')}`), [`EIN:${next.join('')}`]);
  // No word: a part or case number. German "ein".
  for (const s of ['part 47-2093518', 'Ticket 47-2093518', 'das ist ein 47-2093518']) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('US phone numbers: parentheses, hyphens and dots by the shape', () => {
  for (const v of ['(415) 555-2671', '(415)555-2671', '(415)  555-2681', '(415) 555 - 2682', '1 (415) 555-2671', '415-555-2671', '1-415-555-2704', '415 555-2684', '415- 555-2685', '1- 415 - 555 - 2686', '415.555.2671', '1.415.555.2671', '415) 555-2683', '415) 555 - 2688']) {
    assert.deepEqual(kinds(`reach me at ${v}.`), [`PHONE:${v}`], v);
  }
  // NXX: an area code or exchange starting with 0 or 1 is no NANP number (a Korean 031-… is its own rule).
  for (const s of ['123-456-7890', '415-155-2671', '(115) 555-2671', '415.055.2671']) {
    assert.deepEqual(kinds(s), [], s);
  }
  // N9X area codes are reserved for expansion (an input mask (999) 999-9999); N8X next to them is taken.
  for (const s of ['(999) 999-9999', '297-555-2671', '(290) 555-2671', 'phone: 2995552671']) {
    assert.deepEqual(kinds(s), [], s);
  }
  for (const v of ['(289) 555-2671', '989-555-2671', '(208) 555-2671']) {
    assert.deepEqual(kinds(`reach me at ${v}.`), [`PHONE:${v}`], v);
  }
  // 555-0100 to 555-0199 are fictitious, kept for examples; 555-0200 and 555-0099 are numbers.
  assert.deepEqual(kinds('(415) 555-0100 or 415-555-0199'), []);
  assert.deepEqual(kinds('(415) 555-0200 or 415-555-0099'), ['PHONE:(415) 555-0200', 'PHONE:415-555-0099']);
  // Inside longer runs: a version, a hyphenated ID, a decimal.
  for (const s of ['v2.415.555.2671', 'id-415-555-2671', '415-555-2671-9', '415.555.2671.3']) {
    assert.deepEqual(kinds(s), [], s);
  }
  // As typed in mail (AESLC): after a dash, dots or another number, glued to a word, 1 and a space,
  // a hyphen right after the parentheses.
  for (const [s, v] of [
    ['ASAP - 415-555-2693', '415-555-2693'], ['- 415-555-2693', '415-555-2693'], ['cell...415-555-2694', '415-555-2694'],
    ['Tel.415-555-2694', '415-555-2694'], ['Hwy 290 415-555-2696', '415-555-2696'], ['415-555-2698FAX', '415-555-2698'],
    ['or 1 415 555-2695.', '1 415 555-2695'], ['(415)-555-2692', '(415)-555-2692'], ['....(415)-555-2692', '(415)-555-2692'],
    ['Wk(415)555-2697 x', '(415)555-2697'], ['(415) 555-2698FAX', '(415) 555-2698'], ['(415) 555-2698x12', '(415) 555-2698'],
  ]) {
    assert.deepEqual(kinds(s), [`PHONE:${v}`], s);
  }
  // Not the tail of a longer run of digits (12 - 415-…, 1.415-…, 4(415)…) or a +CC number's.
  for (const s of ['12 - 415-555-2693', '12 -415-555-2693', '1.415-555-2693', '4(415)555-2697', '2.(415) 555-2697', '415-555-26981', '(415) 555-2698_1']) {
    assert.deepEqual(kinds(s), [], s);
  }
  assert.deepEqual(kinds('call me....415 555 2699'), ['PHONE:415 555 2699']);
  assert.deepEqual(kinds('Houston, TX 77002 (415) 555-2690'), ['PHONE:(415) 555-2690'], 'after a ZIP code');
  // With +1 it is the international rule's, taken once.
  assert.deepEqual(kinds('call +1 (415) 555-2671 now'), ['PHONE:+1 (415) 555-2671']);
  assert.deepEqual(kinds('call +1 415-555-2671 now'), ['PHONE:+1 415-555-2671']);
});

test('US phone numbers with spaces or bare: only next to a phone word', () => {
  for (const s of ['phone: 4155552671', 'Tel. 415 555 2671', 'tel:4155552671', 'cell phone 415 555  2671', 'call me at 1 415 555 2671', 'Contact Rick (415 555 2689)', 'phoneNumber=4155552671', 'Fax: 415 555 2671']) {
    const v = s.match(/\d[\d ]+\d/)![0];
    assert.deepEqual(kinds(s), [`PHONE:${v}`], s);
  }
  // No phone word: rows of numbers, IDs, constants (2^31, 2^32 are NANP-shaped). Words that only
  // contain one: telemetry, cellular, callback, fn.call(, check_call.
  for (const s of ['size 4155552671', 'limit 2147483648', 'open-telemetry runs/4155552671', 'cellular 4155552671', 'callback(4155552671)', 'fn.call(this, 4294967296)', 'check_call(["truncate", "-s", "5368709120"])', 'phone 0.4155552671', 'call 14155552671', 'Bell telephone magazine (1922) (14754100424).jpg', 'Munch, lhôtel de ville (4853547949) x', 'Krant per fax (4193509648).jpg', 'Mobile |url=https://lex.example/mobile/ldoc/2137242459']) {
    assert.deepEqual(kinds(s), [], s);
  }
  assert.deepEqual(kinds('phone: 415 555 0123'), [], 'fictitious');
});

test('keyword rules: a sentence end or a word after the value still ends it', () => {
  // Next to the end filters (another digit after a space or a dot, a hyphen, a file extension).
  const ssn = ['538', '41', '2907'].join('');
  const ein = ['47', '2093518'].join('');
  const phone = ['415', '555', '2703'].join('');
  for (const [s, kind, v] of [
    [`SSN: ${ssn}.`, 'SSN', ssn], [`SSN: ${ssn} x`, 'SSN', ssn], [`SSN: ${ssn}. Next`, 'SSN', ssn],
    [`EIN: ${ein}.`, 'EIN', ein], [`EIN: ${ein} x`, 'EIN', ein],
    [`phone: ${phone}.`, 'PHONE', phone], [`phone: ${phone} x`, 'PHONE', phone], [`phone: ${phone}. Thanks`, 'PHONE', phone],
  ]) {
    assert.deepEqual(kinds(s), [`${kind}:${v}`], s);
  }
  for (const s of [`SSN: ${ssn} 4`, `SSN: ${ssn}.4`, `SSN: ${ssn}-1`, `EIN: ${ein} 4`, `phone: ${phone} 4`, `phone: ${phone}.jpg`]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('a 3-3-4 value the Korean account and password rules took keeps its kind', () => {
  // RULES order: the US rules come after them (a SECRET is restored into fewer tools than a PHONE).
  const v = ['415', '555', '2702'].join('-');
  assert.deepEqual(kinds(`비밀번호: ${v}`), [`SECRET:${v}`]);
  assert.deepEqual(kinds(`계좌 ${v}`), [`BANK_ACCOUNT:${v}`]);
  assert.deepEqual(kinds('비밀번호 (415) 555-2701'), ['PHONE:(415) 555-2701']);
});

test('a value a table column or a name-value pair names keeps that kind over a US shape', () => {
  // The table and pair checks run after RULES: the column or name decides, and the US kind stays
  // one of the hit's kinds (Hit.kinds), so the value is protected while either kind is.
  const v = ['415', '555', '2702'].join('-');
  const ssn = ['538', '41', '2907'].join('-');
  for (const [s, kind, value] of [
    [`user,password\nkim,${v}\n`, 'SECRET', v],
    [`name,계좌번호\nkim,${v}\n`, 'BANK_ACCOUNT', v],
    [`- name: DB_PASSWORD\n  value: "${v}"\n`, 'SECRET', v],
    [`[{"Name":"DB_PASSWORD","Value":"${v}"}]`, 'SECRET', v],
    [`user,password\nkim,${ssn}\n`, 'SECRET', ssn],
  ]) {
    const hits = d.detect(s).filter((h) => h.value === value);
    assert.deepEqual(hits.map((h) => [h.kind, h.kinds]), [[kind, [ssn === value ? 'SSN' : 'PHONE']]], s);
  }
  // A phone column keeps the US kind; the same value with no column is a PHONE.
  assert.deepEqual(kinds(`name,phone\nkim,${v}\n`), [`PHONE:${v}`]);
  assert.deepEqual(kinds(`call ${v}`), [`PHONE:${v}`]);
  // With PHONE left unprotected, the password column still protects it.
  const skipping = new Detector({ skipKinds: ['PHONE'] });
  const [hit] = skipping.detect(`user,password\nkim,${v}\n`);
  assert.ok(hit && skipping.protects([hit.kind, ...(hit.kinds ?? [])], hit.value));
});

test('contacted and "reached at" are phone words (mail, AESLC)', () => {
  for (const [s, v] of [
    ['John can be contacted at 415 555 2705.', '415 555 2705'],
    ['can be reached at, 415 555 2706 or 415 555 2707.', '415 555 2706', '415 555 2707'],
  ]) {
    const want = s.includes(' or ') ? ['415 555 2706', '415 555 2707'] : [v];
    assert.deepEqual(kinds(s), want.map((x) => `PHONE:${x}`), s);
  }
  // reached without at (a count, a limit) is not.
  for (const s of ['reached 4155552708 rows', 'limit reached at4155552708']) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Korean words are no phone words: near them a 10-digit number is an order or date number', () => {
  assert.deepEqual(kinds('전화 문의 주문번호 2024121801'), []);
});

test('US headers are no table key words (the table check is not widened)', () => {
  // A bare SSN under an ssn header is not taken; a hyphenated one is, by its shape anywhere.
  const bare = ['538', '41', '2907'].join('');
  const hyphenated = ['538', '41', '2907'].join('-');
  assert.deepEqual(kinds(`name,ssn\nKim,${bare}\n`), []);
  assert.deepEqual(kinds(`name,ssn\nKim,${hyphenated}\n`), [`SSN:${hyphenated}`]);
  // A row of phone words does not close a password table above it.
  const [pw1, pw2] = [['Zq7', 'vb2', 'Lmw'].join(''), ['Hk4', 'pd9', 'Rts'].join('')];
  for (const s of [
    `user,password\nalice,${pw1}\nphone,mobile,cell\nbob,${pw2}\n`,
    `| user | password |\n|---|---|\n| alice | ${pw1} |\n| contact | sms | tel |\n| bob | ${pw2} |\n`,
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${pw1}`, `SECRET:${pw2}`], s);
  }
  // A name-value pair still names it, and the number picks the kind: an ITIN under SSN, not area 666.
  assert.deepEqual(kinds('[{"name":"SSN","value":"912781234"},{"name":"SSN","value":"666228174"}]'), ['ITIN:912781234']);
});

test('right after a JSON escape (a line or a TSV cell inside a JSON string), as the SECRET rules', () => {
  const ssn = ['538', '41', '2907'].join('-');
  const dotted = ['415', '555', '2671'].join('.');
  const closed = '415) ' + ['555', '2672'].join('-');
  for (const [s, v] of [
    [JSON.stringify({ file: `name\n${ssn}\nend` }), `SSN:${ssn}`],
    [JSON.stringify({ row: `kim\t${ssn}` }), `SSN:${ssn}`],
    [JSON.stringify({ row: `kim\r\n${dotted}` }), `PHONE:${dotted}`],
    [JSON.stringify({ sig: `Bob\n${closed}` }), `PHONE:${closed}`],
    [JSON.stringify({ note: `SSN:\n${ssn.replace(/-/g, '')}` }), `SSN:${ssn.replace(/-/g, '')}`],
    [JSON.stringify({ note: `EIN:\t${['47', '2093518'].join('-')}` }), `EIN:${['47', '2093518'].join('-')}`],
    [JSON.stringify({ note: `phone:\t${['415', '555', '2673'].join(' ')}` }), `PHONE:${['415', '555', '2673'].join(' ')}`],
  ]) {
    assert.deepEqual(kinds(s), [v], s);
  }
  // Only the escape: a letter before the value still ends it (n, t, r are letters of their own).
  for (const s of [`ann${ssn}`, `art${dotted}`, `id${ssn}`]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('US passport: a letter and 8 digits or 9 digits, next to passport or 여권', () => {
  const book = ['A', '2741', '9036'].join('');
  const card = ['C', '3058', '1742'].join('');
  const old = ['4827', '1', '9035'].join('');
  for (const [s, v] of [
    [`Passport No.: ${book}`, book],
    [`passport number ${old}`, old],
    [`"passportNumber": "${book.toLowerCase()}"`, book.toLowerCase()],
    [`Passport card ${card}`, card],
    [`passport_no=${old}`, old],
    [`${book} (passport)`, book],
    [`여권번호 ${old}`, old],
    [`Passport No.${old}`, old],
    [`passport: ${old}.`, old],
  ]) {
    assert.deepEqual(kinds(s), [`PASSPORT:${v}`], s);
  }
  // No passport word, or a passport.js call; a longer run, a version, a decimal, a hash.
  for (const s of [
    `order ${old}`,
    `ref ${book}`,
    `passport.authenticate('local'), id ${old}`,
    `passport ${old}0`,
    `passport x${book}`,
    `passport ${old}-2`,
    `passport v1.${old}`,
    `passport 0.${old}`,
    `passport ${book}f`,
    `passport ${old} 5`,
    `passport ${'0'.repeat(9)}`,
    `passport ${Array.from({ length: 9 }, (_, i) => i + 1).join('')}`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // A Korean passport number keeps the Korean rule (the same kind).
  const kr = ['M', '7034', '2918'].join('');
  assert.deepEqual(kinds(`passport ${kr}`), [`PASSPORT:${kr}`]);
  // Inside a JSON string after an escape.
  assert.deepEqual(kinds(JSON.stringify({ note: `passport:\n${old}` })), [`PASSPORT:${old}`]);
  // The escape's letter is no passport letter: 8 digits after a line break are not one.
  assert.deepEqual(kinds(JSON.stringify({ note: `passport:\n${old.slice(1)}` })), []);
  // Under a passport column of a table (the table's own header words).
  assert.deepEqual(kinds(`name,passport\nKim,${old}\n`), [`PASSPORT:${old}`]);
  // A bare number next to an SSN word stays an SSN.
  const ssn = ['538', '41', '2907'].join('');
  assert.deepEqual(kinds(`SSN ${ssn}`), [`SSN:${ssn}`]);
});

test('US bank account: 8 to 17 digits next to an account word, not the routing number', () => {
  const acct8 = ['4071', '9382'].join('');
  const acct12 = ['7302', '5518', '9264'].join('');
  const acct17 = ['53019', '28466', '1037', '284'].join('');
  // An ABA-valid routing number: prefix 08 and the 3-7-1 check digit computed here.
  const routing = abaValid('08460127');
  for (const [s, v] of [
    [`Account number: ${acct8}`, acct8],
    [`account_no=${acct12}`, acct12],
    [`"accountNumber": "${acct17}"`, acct17],
    [`Acct #${acct12}`, acct12],
    [`acct: ${acct8}`, acct8],
    [`Checking account ${acct12}`, acct12],
    [`savings_account: ${acct8}`, acct8],
    [`Account No.${acct8}`, acct8],
    [`ACCOUNT NUMBER ${acct12}.`, acct12],
  ]) {
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${v}`], s);
  }
  // Next to a routing word: the account is taken, the routing number is not.
  assert.deepEqual(kinds(`Routing: ${routing} Account: ${acct8}`), [`BANK_ACCOUNT:${acct8}`]);
  // 12 digits right after an account key stay the AWS account rule's (detect.ts; masked all the same).
  assert.deepEqual(kinds(`Routing: ${routing} Account: ${acct12}`), [`AWS_ACCOUNT:${acct12}`]);
  assert.deepEqual(kinds(`ABA ${routing} / ${acct8}`), [`BANK_ACCOUNT:${acct8}`]);
  assert.deepEqual(kinds(`routing number ${routing}`), []);
  // Next to those filters: a 9-digit account whose check digit fails, by a routing word; 8 digits from
  // 20 or 19 that are no date (month 13, day 00).
  const nine = routing.slice(0, 8) + ((Number(routing[8]) + 1) % 10);
  assert.deepEqual(kinds(`Routing number: ${routing}, account number: ${nine}`), [`BANK_ACCOUNT:${nine}`]);
  for (const v of ['20261323', '19991200']) assert.deepEqual(kinds(`account number ${v}`), [`BANK_ACCOUNT:${v}`], v);
  // A routing number without its word, or a routing word with no routing number, is no account cue.
  assert.deepEqual(kinds(`ref ${routing} / ${acct8}`), []);
  assert.deepEqual(kinds(`routing_http_header: "max-age=${acct8}"`), []);
  // ABA inside a constant name is no routing word.
  assert.deepEqual(kinds(`STATUS_ABANDON = ${routing} ${acct8}`), []);
  // Not account alone, checking or savings alone, an amount, a date, zeros, a longer run, a decimal.
  for (const s of [
    `account ${acct12}`,
    `user account id ${acct8}`,
    `checking ${acct12}`,
    `savings ${acct12}`,
    `account number $${acct8}`,
    `account number 20261223`,
    `account number ${'0'.repeat(10)}`,
    `account number ${acct17}9`,
    `account number 0.${acct12}`,
    `account number ${acct12}-2`,
    `account number x${acct12}`,
    `acct_${acct12}`,
    `account number ${['407', '1938'].join('')}`,
    `abacus ${acct12}`,
    `acme/acct/${acct12}`,
    `account number /story/${acct12}`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Inside a JSON string after an escape; under a bank account column.
  assert.deepEqual(kinds(JSON.stringify({ note: `account number:\n${acct8}` })), [`BANK_ACCOUNT:${acct8}`]);
  assert.deepEqual(kinds(`name,bank account\nKim,${acct8}\n`), [`BANK_ACCOUNT:${acct8}`]);
  // A number another US rule takes keeps its kind.
  const ssn = ['538', '41', '2907'].join('');
  assert.deepEqual(kinds(`SSN ${ssn}, account number below`), [`SSN:${ssn}`]);
});

test('US bank account in hyphenated groups: next to an account word, not a date', () => {
  const v3 = ['482', '7302551892'].join('-');
  const v6 = ['730255', '189264'].join('-');
  const v4 = ['4071', '9382', '5518'].join('-');
  const v8 = ['40', '719382'].join('-'); // 8 digits, the least
  const v17 = ['53019', '28466', '1037284'].join('-');
  for (const [s, v] of [
    [`Account Number: ${v3}`, v3],
    [`- **Account Number:** ${v6}`, v6],
    [`| Account Number | ${v4} |`, v4],
    [`acct ${v8}`, v8],
    [`checking account ${v17}.`, v17],
    [`The payment was made to the account number ${v3}, as agreed.`, v3],
  ]) {
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${v}`], s);
  }
  // Next to the date filter: 8 hyphenated digits that are no date (month 13, day or month 32), and a
  // 4-4 pair that is no range of years. Next to the zero filter: one digit that is not 0.
  // Next to the SSN example filter: 9 digits one off it.
  for (const v of ['2026-13-01', '32-12-2026', '12-32-2026', ['2026', '4417'].join('-'), ['00', '000001'].join('-'), ['123', '456', '788'].join('-')]) {
    assert.deepEqual(kinds(`account number ${v}`), [`BANK_ACCOUNT:${v}`], v);
  }
  // Not without an account word, not a date or a range of years, not too few or too many digits, not
  // a group of one digit, not part of a longer run.
  for (const s of [
    `order ${v3}`,
    `account ${v3}`,
    `routing number ${v3}`,
    'account number 2026-12-23',
    'account number 12-23-2026',
    'account number 23-12-2026',
    'account number 2019-2024',
    `account number ${['12', '3456'].join('-')}`,
    `account number ${['530192', '846610', '372849'].join('-')}`,
    `account number ${['4071938', '2'].join('-')}`,
    `account number x${v3}`,
    `account number ${v3}-7`,
    `account number ${['00', '000000'].join('-')}`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // A shape an earlier US rule takes keeps its kind: a 3-2-4 SSN, a 3-3-4 phone number.
  const ssn = ['538', '41', '2907'].join('-');
  assert.deepEqual(kinds(`account number ${ssn}`), [`SSN:${ssn}`]);
  const phone = ['415', '867', '2930'].join('-'); // not 555-01xx, kept for fiction
  assert.deepEqual(kinds(`account number ${phone}`).map((k) => k.split(':')[0]), ['PHONE']);
  // Under an account column of a table the column name sets the kind; the earlier kind stays in kinds.
  const cell = new Detector().detect(`| Name | Account Number |\n|---|---|\n| Kim | ${ssn} |`);
  assert.deepEqual(cell.map((h) => [h.kind, h.kinds]), [['BANK_ACCOUNT', ['SSN']]]);
});

test('Medicare number (MBI): the CMS shape, bare or with 4-3-4 dashes, by shape', () => {
  // Built from parts: a whole one in a tool input is masked once the rule runs here.
  const a = ['1', 'EG4', 'TE5', 'MK72'];
  const b = ['9', 'A0', '7', 'C3', '7', 'XY', '04'];
  const bare = a.join('');
  const dashed = a[0] + a[1] + '-' + a[2] + '-' + a[3];
  const other = b.join('');
  for (const [s, v] of [
    [bare, bare],
    [dashed, dashed],
    [other, other],
    [`Medicare: ${bare}`, bare],
    [`mbi=${bare};`, bare],
    [`"${dashed}"`, dashed],
    [JSON.stringify({ note: `x\n${bare}` }), bare],
  ]) {
    assert.deepEqual(kinds(s), [`MBI:${v}`], s);
  }
  const example = ['1', 'EG4', 'TE5', 'MK73'];
  for (const s of [
    example.join(''), // CMS's example
    example[0] + example[1] + '-' + example[2] + '-' + example[3],
    bare.toLowerCase(), // capitals only
    a[0] + a[1] + '-' + a[2] + a[3], // one dash only
    a[0] + a[1] + ' ' + a[2] + ' ' + a[3], // spaces
    '0' + bare.slice(1), // position 1 is 1-9
    'X' + bare, bare + '9', bare + 'X', '-' + bare, bare + '-1', // part of a longer token or run
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Each excluded letter (S, L, O, I, B, Z) in a letter place, a letter in a digit place.
  for (const c of ['S', 'L', 'O', 'I', 'B', 'Z']) {
    assert.deepEqual(kinds('1' + c + bare.slice(2)), [], c);
    assert.deepEqual(kinds(bare.slice(0, 8) + c + bare.slice(9)), [], c);
  }
  assert.deepEqual(kinds(bare.slice(0, 3) + 'E' + bare.slice(4)), [], 'letter in place 4');
  assert.deepEqual(kinds(bare.slice(0, 10) + 'E'), [], 'letter in place 11');
});

test('US rules stay linear on long runs', () => {
  const r = (s: string, n: number) => s.repeat(Math.max(1, Math.floor(n)));
  const inputs = [
    (m: number) => r('2', 40000 * m),
    (m: number) => 'phone ' + r('2 ', 20000 * m),
    (m: number) => 'SSN ' + r('222 ', 20000 * m),
    (m: number) => r('(222) ', 15000 * m),
    (m: number) => r('222 - ', 15000 * m),
    (m: number) => r('222.', 20000 * m),
    (m: number) => 'EIN ' + r('22-', 20000 * m),
    (m: number) => 'passport ' + r('2 ', 20000 * m),
    (m: number) => 'passport ' + r('a2', 20000 * m),
    (m: number) => 'account number ' + r('2 ', 20000 * m),
    (m: number) => 'account number ' + r('22-', 20000 * m),
    (m: number) => 'account number ' + r('22-22-22 ', 10000 * m),
    (m: number) => 'routing ' + r('2', 40000 * m),
    (m: number) => 'ABA ' + r(abaValid('08460127') + ' ', 8000 * m),
    (m: number) => r('1A2', 20000 * m),
    (m: number) => r('1AA2-', 15000 * m),
    (m: number) => r('1AA2-AA2-', 10000 * m),
    (m: number) => r('1 - ', 20000 * m) + '222-222-2222',
    // A long Hangul run in a line a table header check reads (the Korean phone words once took it as a word start at each syllable).
    (m: number) => r('가', 40000 * m) + ', 나\n',
  ];
  for (const make of inputs) {
    assertLinear((n) => {
      const s = make(n / 4);
      return () => d.detect(s);
    }, 4, make(0.0001).slice(0, 20));
  }
});
