import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { hintOf, SHORT_KINDS } from '../src/report.ts';
import { Ledger, Vault } from '../src/vault.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
// Built at runtime so the proxy running this session does not learn them from the file.
const lic = (region = '11', sep = '-') => [region, '19', '0' + '23456', '7' + '8'].join(sep);
const pp = (letter = 'M', body = '1' + '2345678') => letter + body;

test('운전면허번호: hyphenated with a region code, no context needed', () => {
  for (const r of ['11', '13', '26', '28']) assert.deepEqual(kinds(`면허 ${lic(r)}`), [`DRIVER_LICENSE:${lic(r)}`], r);
  assert.deepEqual(kinds(`no: ${lic('22')}`), [`DRIVER_LICENSE:${lic('22')}`], 'no keyword');
});

test('운전면허번호: region names on licenses issued before 2020', () => {
  const old = (region: string, sp = ' ') => `${region}${sp}${lic('12').slice(3)}`;
  for (const r of ['서울', '경기북부', '제주']) assert.deepEqual(kinds(`면허번호: ${old(r)}`), [`DRIVER_LICENSE:${old(r)}`], r);
  assert.deepEqual(kinds(old('부산', '')), [`DRIVER_LICENSE:${old('부산', '')}`], 'no space');
  assert.deepEqual(kinds(`대서울 ${lic('12').slice(3)}`), [], 'region name inside a word');
});

test('운전면허번호: 12 bare digits only next to 면허', () => {
  const bare = lic('11', '');
  assert.deepEqual(kinds(`운전면허번호 ${bare}`), [`DRIVER_LICENSE:${bare}`]);
  assert.deepEqual(kinds(`driver's license: ${bare}`), [`DRIVER_LICENSE:${bare}`]);
  assert.deepEqual(kinds(`order ${bare}`), [], 'no keyword');
  assert.deepEqual(kinds(`면허 갱신 안내\n\n주문 ${bare}`), [], 'keyword in an unrelated line');
});

test('운전면허번호 look-alikes', () => {
  for (const s of [lic('10'), lic('27'), lic('29'), lic('31'), `x-${lic()}`, `${lic()}-1`, '2024-11-26', '11-19-02345-78'])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('DRIVER_LICENSE')), [], s);
});

test('여권번호: old and new formats next to 여권/passport', () => {
  const newer = pp('M', '123' + 'A' + '4567');
  assert.deepEqual(kinds(`여권번호: ${pp()}`), [`PASSPORT:${pp()}`]);
  assert.deepEqual(kinds(`여권 ${newer}`), [`PASSPORT:${newer}`]);
  assert.deepEqual(kinds(`Passport No. ${pp('S')}`), [`PASSPORT:${pp('S')}`]);
  assert.deepEqual(kinds(`"passportNumber": "${pp('D')}"`), [`PASSPORT:${pp('D')}`]);
  assert.deepEqual(kinds(`<th>여권번호</th>\n<td>${pp()}</td>`), [`PASSPORT:${pp()}`]);
  assert.deepEqual(kinds(`${pp()} (여권)`), [`PASSPORT:${pp()}`], 'keyword after');
});

test('여권번호 look-alikes', () => {
  // Another letter is a US passport number (us.ts): next to 여권 too.
  assert.deepEqual(kinds(`여권 ${pp('A')}`), [`PASSPORT:${pp('A')}`]);
  for (const s of [`order ${pp()}`, `model ${pp('S')}`, `여권 ${pp('M', '1234567')}`, `여권 x${pp()}`, `여권 ${pp()}0`, `여권 사진 규격\n\n${pp()}`])
    assert.deepEqual(kinds(s), [], s);
});

test('운전면허번호: spaced only next to 면허', () => {
  const spaced = lic('28', ' ');
  assert.deepEqual(kinds(`면허번호: ${spaced}`), [`DRIVER_LICENSE:${spaced}`]);
  assert.deepEqual(kinds(spaced), [], 'no keyword');
  assert.deepEqual(kinds(`면허 ${lic('99', ' ')}`), [], 'not a region code');
  assert.deepEqual(kinds(`면허 1 ${spaced}`), [], 'part of a longer row');
  assert.deepEqual(kinds(`면허 ${spaced} 3`), [], 'part of a longer row, after');
});

test('운전면허번호: dotted only next to 면허', () => {
  const dotted = lic('11', '.');
  for (const ctx of ['면허번호: ', '운전면허 ', 'driver license no. ', 'driving_licence='])
    assert.deepEqual(kinds(ctx + dotted), [`DRIVER_LICENSE:${dotted}`], ctx);
  assert.deepEqual(kinds(dotted), [], 'no keyword');
  assert.deepEqual(kinds(`면허 ${lic('99', '.')}`), [], 'not a region code');
  for (const s of [`면허 1.${dotted}`, `면허 ${dotted}.3`, `면허 v..${dotted}`]) assert.deepEqual(kinds(s), [], `part of a longer dotted run: ${s}`);
  assert.deepEqual(kinds(`면허번호: ${dotted}.`), [`DRIVER_LICENSE:${dotted}`], 'a full stop after it');
});

test('여권번호 in lower case', () => {
  for (const v of [pp('m'), pp('M', '123' + 'b' + '4567'), pp('d', '123' + 'C' + '4567')])
    assert.deepEqual(kinds(`여권번호: ${v}`), [`PASSPORT:${v}`], v);
  assert.deepEqual(kinds(`order ${pp('m')}`), [], 'still needs the keyword');
  for (const s of [`passport.use(strategy, '${pp('d')}')`, `app.use(passport.authenticate('${pp('r')}'))`, `require('passport-local') // ${pp('s')}`])
    assert.deepEqual(kinds(s), [], s);
  for (const s of [`passport-number: ${pp()}`, `id="passport-no" value="${pp()}"`, `passport.number = "${pp()}"`, `userPassport: ${pp()}`, `customerPassportNo ${pp()}`])
    assert.deepEqual(kinds(s), [`PASSPORT:${pp()}`], s);
});

test('사업자등록번호 without hyphens only next to 사업자', () => {
  // Fake number with a valid check digit, built at runtime.
  const b = ['220', '81', '6234'].join('');
  const k = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  const s = [...b].reduce((a, c, i) => a + Number(c) * k[i], 0) + Math.floor((Number(b[8]) * 5) / 10);
  const brn = b + ((10 - (s % 10)) % 10);
  const wrong = b + ((Number(brn[9]) + 1) % 10);
  for (const ctx of ['사업자번호: ', '사업자등록번호 ', '사업자 등록 번호: ', '사업자등록증 번호 ', '"biz_no": "', 'bizNo=', 'bizNoInput ', 'biz_nos ', 'brnNo=', 'BRN: ', '"businessNumber": "', 'business_reg_no=', 'corpRegNo: '])
    assert.deepEqual(kinds(ctx + brn), [`BRN:${brn}`], ctx);
  assert.deepEqual(kinds(`order ${brn}`), [], 'no keyword');
  for (const ctx of ['사업자 회원 주문번호: ', 'our business now at ', 'business notes ', 'businessNoted ', 'corpNotice id ', 'brnx ', '"biz_no": "ab', '사업자번호 INV-'])
    assert.deepEqual(kinds(ctx + brn).filter((k) => k.startsWith('BRN')), [], ctx);
  assert.deepEqual(kinds(`사업자번호: ${wrong}`), [], 'wrong check digit');
  // 3-2-5 with dots or spaces: the same conditions as bare digits.
  const split = (d: string, sep: string) => [d.slice(0, 3), d.slice(3, 5), d.slice(5)].join(sep);
  for (const sep of ['.', ' ']) {
    const v = split(brn, sep);
    for (const ctx of ['사업자번호: ', 'BRN: ', 'bizNo='])
      assert.deepEqual(kinds(ctx + v), [`BRN:${v}`], `${ctx}${JSON.stringify(sep)}`);
    assert.deepEqual(kinds(`order ${v}`).filter((k) => k.startsWith('BRN')), [], `no keyword ${JSON.stringify(sep)}`);
    assert.deepEqual(kinds(`사업자번호: ${split(wrong, sep)}`).filter((k) => k.startsWith('BRN')), [], `wrong check digit ${JSON.stringify(sep)}`);
    for (const s of [`사업자번호: 1${sep}${v}`, `사업자번호: ${v}${sep}3`]) assert.deepEqual(kinds(s).filter((k) => k.startsWith('BRN')), [], `part of a longer row: ${s}`);
  }
  // Dotted: after a label and a dot, and before or after a space and a digit (not its own
  // separator), it is not part of a longer row.
  const dotted = split(brn, '.');
  for (const s of [`사업자번호.${dotted}`, `business reg No.${dotted}`, `사업자번호 ${dotted} 2024년 등록`, `사업자번호 9 ${dotted}`])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('BRN')), [`BRN:${dotted}`], s);
  for (const s of [`사업자번호 v..${dotted}`]) assert.deepEqual(kinds(s).filter((k) => k.startsWith('BRN')), [], s);
  // Spaced, after a label and a dot or an ellipsis too; not after a decimal point.
  const spaced = split(brn, ' ');
  for (const s of [`사업자번호.${spaced}`, `business reg No.${spaced}`, `사업자번호...${spaced}`, `사업자번호 v..${spaced}`])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('BRN')), [`BRN:${spaced}`], s);
  for (const s of [`사업자번호 1.${spaced}`, `사업자번호 v1.${spaced}`]) assert.deepEqual(kinds(s).filter((k) => k.startsWith('BRN')), [], s);
  // One separator throughout.
  assert.deepEqual(kinds(`사업자번호: ${brn.slice(0, 3)}.${brn.slice(3, 5)} ${brn.slice(5)}`).filter((k) => k.startsWith('BRN')), [], 'mixed');
});

test('사업자등록번호: all zeros is not one, a valid number with many zeros still is', () => {
  const brn = (s: string) => kinds(s).filter((k) => k.startsWith('BRN'));
  const z = (n: number) => '0'.repeat(n);
  // All zeros passes the sum, but no tax office is 000. (A zero UUID or PDF xref line was never
  // detected itself: it was masked by the zero forms that spread from one remembered, mask.test.ts.)
  for (const s of [`${z(3)}-${z(2)}-${z(5)}`, `사업자번호: ${z(10)}`, `bizNo=${z(10)}`, `사업자번호: ${z(3)}.${z(2)}.${z(5)}`, `사업자번호: ${z(3)} ${z(2)} ${z(5)}`])
    assert.deepEqual(brn(s), [], JSON.stringify(s));
  // Only the office digit is not zero: the check digit (9) makes it a real-shaped number.
  const many = ['1', z(8), '9'].join('');
  const split = (sep: string) => [many.slice(0, 3), many.slice(3, 5), many.slice(5)].join(sep);
  for (const [s, v] of [[split('-'), split('-')], [`사업자번호: ${many}`, many], [`사업자번호: ${split('.')}`, split('.')], [`사업자번호: ${split(' ')}`, split(' ')]])
    assert.deepEqual(brn(s), [`BRN:${v}`], s);
});

// Fake registration numbers built with a given check-digit base (11: 주민, 13: 외국인).
const W = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
const reg = (b: string, base: number) => b + ((base - ([...b].reduce((a, c, i) => a + Number(c) * W[i], 0) % 11)) % 10);

test('외국인등록번호 without a hyphen: its own check digit', () => {
  for (const g of ['5', '6', '7', '8']) {
    const v = reg((g < '7' ? '90' : '10') + '0101' + g + '23456', 13); // 7 and 8: born in the 2000s
    assert.deepEqual(kinds(v), [`RRN:${v}`], g);
  }
  assert.deepEqual(kinds(reg('900101' + '1' + '23456', 13)), [], '주민등록번호 with the 외국인 check digit');
  assert.deepEqual(kinds(reg('900101' + '5' + '23456', 11)), [], '외국인등록번호 with the 주민 check digit');
});

test('주민·외국인등록번호 without a hyphen or check digit (issued since 2020) only next to the keyword', () => {
  for (const g of ['1', '3', '5', '6']) {
    const ok = reg('200101' + g + '23456', g >= '5' ? 13 : 11);
    const v = ok.slice(0, 12) + ((Number(ok[12]) + 1) % 10); // wrong check digit
    assert.deepEqual(kinds(v), [], `bare ${g}`);
    const ctxs = ['주민번호: ', '주민등록번호 ', '주민 등록 번호: ', '고객주민번호 ', '외국인 등록번호: ', '외국인등록증 번호: ', '주민등록증번호 ', 'RRN ', 'rrn_no=', 'user_rrn=', 'userRrn: ', 'customerRRN=', '"rrn": "', 'jumin_no=', 'juminNo: ', 'residentNo=', 'resident number: ', 'resident registration number: ', 'alien registration no. '];
    for (const ctx of ctxs) assert.deepEqual(kinds(ctx + v), [`RRN:${v}`], `${ctx}${g}`);
    assert.deepEqual(kinds(v + ' (주민번호)'), [`RRN:${v}`], `after ${g}`);
  }
  const v = '2001' + '011' + '234560';
  const none = (s: string, why: string) => assert.deepEqual(kinds(s).filter((k) => k.startsWith('RRN')), [], why);
  none('주민번호 확인 후 다음 줄로\n주문번호 ' + v, 'keyword in another line');
  none('주민번호 칸은 비워 두고, 아래에 적은 값은 외부 결제 시스템이 자동으로 붙인 주문 식별 번호로 ' + v, 'keyword more than 40 characters before');
  for (const ctx of ['주문번호 ', '회원번호: ', '입주민 번호 ', '거주민번호 ', '이주민번호 ', 'corrn ', 'currnt ', 'Jumping ', 'residential no ']) none(ctx + v, ctx);
});

test('주민·외국인등록번호: the date must be a real day', () => {
  const at = (mmdd: string) => '90' + mmdd + '-' + '1' + '234567';
  for (const mmdd of ['0230', '0431', '0631', '0931', '1131']) assert.deepEqual(kinds(at(mmdd)), [], mmdd);
  for (const mmdd of ['0229', '0131', '1231', '0430']) assert.deepEqual(kinds(at(mmdd)), [`RRN:${at(mmdd)}`], mmdd);
});

test('license and passport numbers are never shown whole on the dashboard', () => {
  assert.ok(SHORT_KINDS.has('DRIVER_LICENSE') && SHORT_KINDS.has('PASSPORT'));
  assert.ok(!hintOf(lic(), 'DRIVER_LICENSE').includes(lic()));
});

// Groupings of real banks (3-3-6, 4-3-6, 6-2-6, 3-4-4-2, 4-2-7); digits built at runtime.
const acct = (...groups: number[]) => groups.map((n, i) => String((i + 3) % 10).repeat(n - 1) + '1').join('-');

test('계좌번호 next to an account word or a bank name', () => {
  const shapes = [acct(3, 3, 6), acct(4, 3, 6), acct(6, 2, 6), acct(3, 4, 4, 2), acct(4, 2, 7)];
  for (const a of shapes) assert.deepEqual(kinds(`입금 계좌: ${a}`), [`BANK_ACCOUNT:${a}`], a);
  const a = acct(3, 3, 6);
  for (const s of [`신한 ${a} 홍길동`, `국민은행 ${a}`, `KB국민 ${a}`, `${a} kb국민`, `KB 국민 ${a}`, `KB-국민 ${a}`, `KB  국민 ${a}`, `KB   국민 ${a}`, `KB${' '.repeat(8)}국민 ${a}`, `KB\t국민 ${a}`, `KB\t\t국민 ${a}`, `KB - 국민 ${a}`, `KB. 국민 ${a}`, `KB-   국민 ${a}`, `KB-${' '.repeat(8)}국민 ${a}`, `KB${' '.repeat(8)}-${' '.repeat(8)}국민 ${a}`, `${a} KB${' '.repeat(8)}-${' '.repeat(8)}국민`, `${a}${' '.repeat(14)}국민은행`, `IBK ${a}`, `IBK기업 ${a}`, `(IBK) ${a}`, `SC제일 ${a}`, `KB.국민 ${a}`, `카카오뱅크 ${a}`, `<th>예금주·계좌</th>\n<td>${a}</td>`, `bank_account: "${a}"`, `${a} (농협)`])
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${a}`], s);
  const bare = a.replace(/-/g, '');
  assert.deepEqual(kinds(`계좌번호 ${bare}`), [`BANK_ACCOUNT:${bare}`], 'without hyphens');
  const mg = acct(4, 4, 4, 1); // 새마을금고: the last group is one digit
  for (const s of [`제 계좌는 새마을금고 ${mg}입니다`, `${a} 토스뱅킹`, `카뱅 ${a}`]) {
    const v = s.includes(mg) ? mg : a;
    assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${v}`], s);
  }
});

test('계좌번호: zeros only is no one\'s, one other digit still is an account', () => {
  const zeros = (g: number[], sep: string, last: string) => g.map((n) => '0'.repeat(n)).join(sep).slice(0, -1) + last;
  // Hyphens, bare digits, dots, spaces; a word, a bank name, a bank_account key, a table cell.
  const forms = (last: string) => [
    `계좌번호: ${zeros([3, 3, 6], '-', last)}`,
    `bank_account=${zeros([13], '', last)}`,
    `입금 계좌 ${zeros([4, 4, 4], '-', last)}`,
    `신한 ${zeros([3, 2, 6], '.', last)}`,
    `계좌 ${zeros([3, 6, 2, 3], ' ', last)}`,
    `<th>계좌</th>\n<td>${zeros([6, 2, 6], '-', last)}</td>`,
  ];
  // Also a 3-2-5 by 계좌, once taken by the BRN rule, which no longer takes zeros either.
  for (const s of [...forms('0'), `bank_account=${'0'.repeat(12)}`, `계좌: ${zeros([3, 2, 5], '-', '0')}`]) assert.deepEqual(kinds(s), [], s);
  for (const s of forms('1')) assert.deepEqual(kinds(s).map((k) => k.split(':')[0]), ['BANK_ACCOUNT'], s);
  // 12 digits under a bank_account key go to the AWS account rule first (detect.ts), as before.
  assert.deepEqual(kinds(`bank_account=${'0'.repeat(11)}1`).map((k) => k.split(':')[0]), ['AWS_ACCOUNT']);
});

test('계좌번호 look-alikes', () => {
  const a = acct(3, 3, 6);
  for (const s of [
    `주문번호 ${a}`, // no account word
    `우리 서버 ${a}`, // 우리 = "we"
    `하나 더 ${a}`, // 하나 = "one"
    `기업 고객 ${a}`,
    `국민 여러분 ${a}`, // 국민 = "nation", without KB
    `NKB국민 ${a}`, // KB inside another word
    `KB국민카드 가맹점 ${a}`, // the card company
    `KB ${a}`, // KB alone: a unit too
    `IBKR order ${a.replace(/-/g, '')}`, // IBK inside another word
    `lib_ibk ${a.replace(/-/g, '')}`,
    `ibk ${a}`, // lower case
    `용량 512KB 국민 ${a}`, // a unit before 국민
    `용량 512KB  국민 ${a}`,
    `용량 512KB     국민 ${a}`,
    `KB${' '.repeat(9)}국민 ${a}`, // past the bound: up to 8 spaces on each side of one separator
    `KB-${' '.repeat(9)}국민 ${a}`,
    `${a} 메모 열네 글자 더 쓴 뒤의 국민은행`, // a keyword starting past 15 characters after the number
    `${a}${' '.repeat(15)}국민은행`,
    `SC 제일 잘하는 ${a}`, // 제일 = "most"
    `{"img":"x9IBK","ts":${a.replace(/-/g, '')}}`, // inside base64
    `계좌 ${acct(3, 3, 2)}`, // 8 digits
    `계좌 ${acct(5, 5, 5, 2)}`, // 17 digits
    `토스 ${a}`, // 토스 alone is an everyday word
    `계좌 ${acct(3, 3, 1)}`, // 7 digits
    `입금 주소 0x${'ab'.repeat(4)}${a.replace(/-/g, '')}${'cd'.repeat(4)}`, // digits inside a hex string
    `은행 점검 공지\n\n${a}`, // keyword in an unrelated line
  ])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('BANK_ACCOUNT')), [], s);
});

test('계좌번호 with its groups one space apart', () => {
  const spaced = (...groups: number[]) => acct(...groups).replace(/-/g, ' ');
  for (const a of [spaced(3, 3, 6), spaced(4, 3, 6), spaced(6, 2, 6), spaced(3, 4, 4, 2), spaced(3, 6, 2, 3), spaced(2, 2, 6), spaced(4, 2, 7), spaced(4, 4, 4, 1)]) {
    assert.deepEqual(kinds(`계좌 ${a}`), [`BANK_ACCOUNT:${a}`], a);
    assert.deepEqual(kinds(`${a} 기업은행으로 보내 주세요`), [`BANK_ACCOUNT:${a}`], `${a} (bank after)`);
    assert.deepEqual(kinds(`${a} KB국민`), [`BANK_ACCOUNT:${a}`], `${a} (KB국민 after)`);
  }
  const a = spaced(3, 3, 6);
  for (const s of [
    `입금 계좌: 1. ${a}`,
    `계좌: ${a} - 홍길동`,
    `신한 ${a}\t2024-12-01`,
    `국민은행 ${a}번으로 보내 주세요`,
    `농협 ${a} 개인 계좌`,
    // words that start with a unit letter
    `신한 계좌 ${a}건데 맞아요?`,
    `국민은행 ${a} 원래 쓰던 거`,
    `신한 계좌 ${a} 조회해 줘`,
    `농협 ${a} 만약 안 되면`,
    `신한 ${a} 명의 홍길동`,
    `신한 ${a} (예금주 홍길동)`,
    `신한은행 ${a} 조은비`, // a name that starts with a unit and a particle
    `신한 계좌 ${a}건가요?`,
    `신한은행 ${a} 조만간 보낼게요`,
    `신한은행 ${a} 원이현`,
    `신한은행 ${a} (예금주 원미경)`,
    `우리은행 ${a} 건 확인 부탁드립니다`, // a spaced 건 is "the matter"
    `신한 ${a} (${['010', '2345', '6789'].join('-')})`, // another number in brackets
    `계좌 ${a} (1번)`,
    `계좌 ${a} / ${['010', '2345', '6789'].join('-')}`, // a spaced slash between items
    `${['010', '2345', '6789'].join('-')} / ${a} 신한`,
  ])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('BANK_ACCOUNT')), [`BANK_ACCOUNT:${a}`], s);
});

test('spaced look-alikes of 계좌번호', () => {
  const j = (...g: string[]) => g.join(' ');
  const phone = j('010', '2345', '6789');
  for (const s of [
    `은행별 건수 ${j('12', '345', '678', '901', '234')}`, // five groups: a row of numbers
    `은행 카드 ${j('4123', '5678', '9012', '3456')}`, // 16 digits
    `주문 ${j('123', '456789', '01', '234')}`, // no account word
    `계좌 ${j('12', '34', '56')}`, // 6 digits
    `카카오뱅크 ${j('123456', '7890')}억원`, // amounts with a unit
    `송금 ${j('54321', '765432')}`, // two numbers side by side
    `시중은행 연도별 대출 잔액 ${j('2022', '2023', '2024')}`, // a row of years
    `은행 수수료 ${j('1000', '2000', '3000')}건`,
    `은행 잔액 ${j('12', '345', '678', '901')} 달러`, // thousands
    `  5432  ${j('54321', '765432', '1234')} 은행거래내역.csv`, // wc columns
    `은행 0.${j('12345', '67890', '1234')}`, // after a decimal point
    `은행 12:${j('34', '1234', '123456')}`, // after a time
    `은행 ${j('123', '1234', '12345')}.5`, // before a decimal point
    `은행 로그 ${j('2024', '12', '01', '1430')} 처리`, // a date and a time
    `은행 ${j('2024', '1201', '143055')}`,
    `은행 거래 참조 ${['2024', '123456', '7'].join('-')}`, // a one-digit last group that is not 4-4-4-1
    `은행 ${j('1234', '12345', '123')}개`, // counts and amounts
    `은행 ${j('1234', '12345', '123')} 명이`,
    `은행 ${j('1234', '12345', '123')}원입니다`,
    `은행 ${j('1234', '12345', '123')}원까지`,
    `은행 ${j('1234', '12345', '123')}년째`,
    `은행 ${j('1234', '12345', '123')}만큼`,
    `은행 ${j('1234', '12345', '123')}원이요`,
    `은행 ${j('1234', '12345', '123')} 원까지`,
    `은행 ${j('1234', '12345', '123')} (12.5%)`,
    `은행 ${j('1234', '12345', '123')} (3건)`,
    `은행 ${j('1234', '12345', '123')} (3.2억원)`,
    `은행 ${j('1234', '12345', '123')} (약 3건)`,
    `송금 ${j('1234', '12345', '123')} 원으로 나눠서`,
    `은행 ${j('1234', '12345', '123')} 년째`,
    `은행 ${j('1234', '12345', '123')}  원`,
    `은행 ${j('1234', '12345', '123')} bp`,
    `은행 ${j('1234', '12345', '123')}$`,
    `은행 $${j('1234', '12345', '123')}`,
    `은행 ${j('1234', '12345', '123')}/12`, // next to another number
    `은행 ${j('1234', '12345', '123')} - 12`,
    `은행 12 - ${j('1234', '12345', '123')}`,
    `은행 ${j('1234', '12345', '123')} ~ 1234`,
    `은행 ${j('1234', '12345', '123')} (1234)`,
    `은행 거래 ${j('01', '12', '2024', '1430')}`, // day-first date
    `우리은행 +82 ${j('10', '2345', '6789')}`, // a phone in international form
  ])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('BANK_ACCOUNT')), [], s);
  assert.deepEqual(kinds(`입금 계좌 ${phone}`), [`PHONE:${phone}`]);
});

test('a number that is a phone or business number keeps that kind next to 계좌', () => {
  const phone = ['010', '2' + '345', '6789'].join('-');
  assert.deepEqual(kinds(`입금 계좌 ${phone}`), [`PHONE:${phone}`]);
});

// Fake keys built at runtime (32 lowercase hex for Kakao, 78 alphanumerics for PortOne).
const hex32 = 'a1b2c3d4'.repeat(4);
const portone = 'aB3'.repeat(26);

test('Korean service keys: Kakao and PortOne headers, Kakao admin key, Naver Cloud headers', () => {
  assert.deepEqual(kinds(`curl -H "Authorization: KakaoAK ${hex32}" https://dapi.kakao.com/v2/local`), [`SECRET:${hex32}`]);
  assert.deepEqual(kinds(`KAKAO_ADMIN_KEY=${hex32}`), [`SECRET:${hex32}`]);
  assert.deepEqual(kinds(`KAKAO_REST_API_KEY=${hex32}`), [`SECRET:${hex32}`]);
  assert.deepEqual(kinds(`Authorization: PortOne ${portone}`), [`SECRET:${portone}`]);
  const ncp = 'D7' + '8BB444D6D3C84CA3' + '8X';
  assert.deepEqual(kinds(`-H "x-ncp-iam-access-key: ${ncp}"`), [`SECRET:${ncp}`]);
});

test('Korean service key look-alikes', () => {
  for (const s of [`KakaoAK ${hex32.slice(1)}`, `KakaoAK ${hex32.toUpperCase()}`, 'Authorization: KakaoAK ${REST_API_KEY}', `PortOne ${'abc'.repeat(20)}`, 'PortOne SDK v2 integration guide', 'is_admin_key: true'])
    assert.deepEqual(kinds(s), [], s);
});

// Fake registration numbers: a 1 January birthday in year yy, gender digit g, valid check digit.
const born = (yy: string, g: string) => reg(yy + '0101' + g + '23456', g >= '5' ? 13 : 11);
const split = (v: string, sep: string) => v.slice(0, 6) + sep + v.slice(6);
const rrnOnly = (s: string) => kinds(s).filter((k) => k.startsWith('RRN'));

test('주민·외국인등록번호 with a space, dot or slash: the check digit or the keyword, like bare digits', () => {
  for (const g of ['1', '6']) {
    const v = born('90', g);
    const wrong = v.slice(0, 12) + ((Number(v[12]) + 1) % 10);
    for (const sep of [' ', '\t', '.', '/', ' - ', ' -', '- ', ' . ', '/ ']) {
      assert.deepEqual(kinds(`no ${split(v, sep)}`), [`RRN:${split(v, sep)}`], `${g} ${JSON.stringify(sep)}`);
      assert.deepEqual(rrnOnly(split(wrong, sep)), [], `wrong check digit ${g} ${JSON.stringify(sep)}`);
      assert.deepEqual(kinds(`주민번호: ${split(wrong, sep)}`), [`RRN:${split(wrong, sep)}`], `keyword ${g} ${JSON.stringify(sep)}`);
    }
  }
});

test('주민·외국인등록번호 with other separators: not part of a longer row, decimal or path', () => {
  const v = born('90', '1');
  for (const s of [`1 ${split(v, ' ')}`, `${split(v, ' ')} 2`, `${split(v, ' ')}-3`, `1.${split(v, '.')}`, `${split(v, '.')}.5`, `/${split(v, '/')}/`, `/api/${split(v, '/')}`, `v${split(v, '.')}`, `${split(v, '.')}.txt`, `x-${split(v, ' ')}`, `${split(v, '.')}e3`, split(v, '  '), split(v, '_')])
    assert.deepEqual(rrnOnly(s), [], s);
});

test('주민·외국인등록번호: born in the 2000s after today is no one', () => {
  const next = String((new Date().getFullYear() + 1) % 100).padStart(2, '0');
  for (const g of ['3', '4', '7', '8']) {
    const v = born(next, g);
    for (const s of [split(v, '-'), v, split(v, ' '), `주민번호: ${split(v, '-')}`]) assert.deepEqual(rrnOnly(s), [], `${g} ${s}`);
  }
  for (const v of [born('10', '3'), born('10', '8'), born(next, '1'), born(next, '5')]) assert.deepEqual(rrnOnly(v), [`RRN:${v}`], v);
});

// An 11-digit fake number, built at runtime.
const hi = '1' + '2345' + '678901';

test('건강보험증번호: 11 digits or N-NNNNNNNNNN next to 건강보험', () => {
  const typed = hi[0] + '-' + hi.slice(1);
  const ctxs = ['건강보험증번호: ', '건강 보험증 번호 ', '국민건강보험 ', '의료보험 번호: ', '보험증번호 ', '건보 ', 'Health Insurance No. ', 'healthInsuranceNo=', '"health_insurance_number": "'];
  for (const ctx of ctxs) for (const v of [hi, typed]) assert.deepEqual(kinds(ctx + v), [`HEALTH_INS:${v}`], ctx + v);
  assert.deepEqual(kinds(`<th>건강보험증번호</th>\n<td>${hi}</td>`), [`HEALTH_INS:${hi}`]);
  assert.deepEqual(kinds(`${hi} (건강보험)`), [`HEALTH_INS:${hi}`], 'keyword after');
});

test('건강보험증번호: zeros only is no one\'s, one other digit still is a number', () => {
  const z = (n: number) => '0'.repeat(n);
  for (const s of [`건강보험증번호: ${z(11)}`, `건강보험 0-${z(10)}`, `<th>건강보험증번호</th>\n<td>${z(11)}</td>`])
    assert.deepEqual(kinds(s), [], s);
  for (const [s, kind, v] of [
    [`건강보험증번호: ${z(10)}1`, 'HEALTH_INS', `${z(10)}1`],
    [`건강보험 1-${z(10)}`, 'HEALTH_INS', `1-${z(10)}`],
  ])
    assert.deepEqual(kinds(s), [`${kind}:${v}`], s);
});

test('건강보험증번호 look-alikes', () => {
  const none = (s: string) => assert.deepEqual(kinds(s).filter((k) => k.startsWith('HEALTH_INS')), [], s);
  for (const s of [`order ${hi}`, `보험 ${hi}`, `건강보험 안내\n\n주문 ${hi}`, `건강보험 ${hi}0`, `건강보험 ${hi.slice(1)}`, `건강보험 x${hi}`, `건강보험 ${hi}-1`, `건강보험 12-${hi.slice(1)}`, `건강보험 ${hi.slice(0, 2)}-${hi.slice(2)}`, `이 조건보다 주문번호 ${hi} 먼저`, `사건보고 ${hi}`, `물건보다 ${hi}`, `보험증권번호 ${hi}`, `건보 0.${hi}`]) none(s);
  for (const s of [`건보 ${hi}`, `건보번호: ${hi}`, `보험증 번호 ${hi}`, `국민건강보험공단 ${hi}`]) assert.deepEqual(kinds(s), [`HEALTH_INS:${hi}`], s);
  const mobile = '010' + '2345' + '6789';
  assert.deepEqual(kinds(`건강보험 고객 연락처 ${mobile}`), [`PHONE:${mobile}`], 'a mobile number stays a PHONE');
});

test('건강보험증번호 is never shown whole on the dashboard', () => {
  assert.ok(SHORT_KINDS.has('HEALTH_INS'));
  assert.ok(!hintOf(hi, 'HEALTH_INS').includes(hi));
});

test('전화번호 dialed from abroad: 0082, 82- and the (0) trunk prefix', () => {
  const t = '2' + '345-' + '6789';
  const yes = ['0082-10-' + t, '0082 10 ' + t.replace('-', ' '), '0082.10.' + t.replace('-', '.'), '0082-(0)10-' + t, '0082-2-' + '123-4567', '0082 31 ' + '123 4567', '0082-70-' + t, '82-10-' + t, '82-2-' + '123-4567', '82-(0)10-' + t, '+82 (0)10-' + t, '+82-(0)2-' + '123-4567', '+82 (0)2 ' + '123 4567'];
  for (const p of yes) assert.deepEqual(kinds(`tel ${p}.`), [`PHONE:${p}`], p);
  const no = ['82 10 ' + t.replace('-', ' '), '182-10-' + t, 'x82-10-' + t, 'v-82-10-' + t, '82-10-' + t + '-9', '82-10-' + t + '.5', '82-99-' + t, '82-' + '10' + t.replace('-', ''), '10082-10-' + t, '1.82-10-' + t];
  for (const p of no) assert.deepEqual(kinds(p).filter((k) => k.startsWith('PHONE')), [], p);
});

test('일반전화: area code in parentheses, dots or spaces, and the 050X personal numbers', () => {
  const n = '1234', m = '56' + '78';
  const yes = [`(02) ${n}-${m}`, `(02)${n}-${m}`, `(02)-${n}-${m}`, `(031) 123-${m}`, `(02) ${n} ${m}`, `(070)${n}${m}`, `02.${n}.${m}`, `031 123 ${m}`, `02 ${n} ${m}`,
    `02 ${n}-${m}`, `02.${n}-${m}`, `02\u00a0${n}\u00a0${m}`, `02\t${n}\t${m}`, `02)${n}-${m}`, `02) ${n}-${m}`, `(010) ${n}-${m}`, `010)${n}-${m}`, `010) ${n}-${m}`, `(02)\u00a0${n}-${m}`, `(02)\t${n}-${m}`, `(02) ${n}\u00a0${m}`, `(010)\u00a0${n}-${m}`,
    `0505-123-${m}`, `0507-${n}-${m}`, `0505.${n}.${m}`, `(0505) 123-${m}`,
    // Fullwidth parentheses (Korean and Japanese input methods, HWP), an ideographic space after them.
    `（02）${n}-${m}`, `（02） ${n}-${m}`, `（031）123-${m}`, `（010）${n}-${m}`, `02）${n}-${m}`, `（02）　${n} ${m}`, `（070）${n}${m}`, `（02)${n}-${m}`];
  for (const p of yes) assert.deepEqual(kinds(`tel ${p}.`), [`PHONE:${p}`], p);
  assert.deepEqual(kinds(`전화（02）${n}-${m}`), [`PHONE:（02）${n}-${m}`]);
  // Right after a label and a dot, or Korean text.
  // Next to a number and a dot, only the dotted form is a version or an IP.
  for (const p of [`02 ${n} ${m}`, `0505-123-${m}`, `02-${n} ${m}`]) assert.deepEqual(kinds(`1.${p}`), [`PHONE:${p}`], p);
  for (const p of [`02 ${n} ${m}`, `0505-123-${m}`]) assert.deepEqual(kinds(`${p}.5`), [`PHONE:${p}`], p);
  for (const p of [`02.${n}.${m}`, `0505-123-${m}`, `02 ${n} ${m}`]) {
    assert.deepEqual(kinds(`TEL.${p}`), [`PHONE:${p}`], p);
    assert.deepEqual(kinds(`전화${p}`), [`PHONE:${p}`], p);
  }
  // Digits only: 11 digits (070, a three-digit area code), the 050X numbers, 02 + 7; not the 10-digit ISBN shape.
  for (const p of [`070${n}${m}`, `031${n}${m}`, `0505123${m}`, `02123${m}`]) assert.deepEqual(kinds(`tel ${p}`), [`PHONE:${p}`], p);
  for (const p of [`031${n}${m}`, `02123${m}`]) assert.deepEqual(kinds(`Tel.${p}`), [`PHONE:${p}`], p);
  const aws = '0505' + '1234' + '5678';
  for (const t of [`AWS_ACCOUNT_ID=${aws}`, `arn:aws:iam::${aws}:role/x`]) assert.deepEqual(kinds(t), [`AWS_ACCOUNT:${aws}`], t);
  for (const p of [`02${n}${m}`, `031123${m}`, `0505${n}${m}`, `isbn 0201${'633612'}`, `x070${n}${m}`, `070${n}${m}9`, `1.031${n}${m}`])
    assert.deepEqual(kinds(p).filter((k) => k.startsWith('PHONE')), [], p);
  const no = [
    `1.02.${n}.${m}`, `v1.02.${n}.${m}`, `02.${n}.${m}.9`, // a version or an IP
    `0501-123-${m}`, `0509-123-${m}`, `0500-123-${m}`, // not a 050X personal number
    `(099) 123-${m}`, `(02) 12-${m}`, `12 ${n} ${m}`, `202 ${n} ${m}`, `102)${n}-${m}`,
    `（099）123-${m}`, `（02）12-${m}`, `102）${n}-${m}`, `（（02）${n}-${m}9`, // the same with fullwidth parentheses
  ];
  for (const p of no) assert.deepEqual(kinds(p).filter((k) => k.startsWith('PHONE')), [], p);
});

test('계좌번호 written with dots, next to an account word', () => {
  const a = acct(3, 3, 6).replace(/-/g, '.');
  for (const s of [`입금 계좌: ${a}`, `국민은행 ${a}`, `${a} (농협)`]) assert.deepEqual(kinds(s), [`BANK_ACCOUNT:${a}`], s);
  for (const g of [[4, 3, 6], [3, 4, 4, 2], [6, 2, 6]]) {
    const v = acct(...g).replace(/-/g, '.');
    assert.deepEqual(kinds(`계좌 ${v}`), [`BANK_ACCOUNT:${v}`], v);
  }
  for (const s of [`주문번호 ${a}`, `계좌 1.${a}`, `계좌 ${a}.5`, `계좌 ${acct(3, 3, 1).replace(/-/g, '.')}`,
    '입금일: 2024.12.01', '송금 2024.12.01 완료', '입금 일시 2024.12.01.1530', '뱅킹 앱 버전 2023.11.05'])
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('BANK_ACCOUNT')), [], s);
  const mg = acct(4, 4, 4, 1).replace(/-/g, '.');
  assert.deepEqual(kinds(`새마을금고 계좌 ${mg}`), [`BANK_ACCOUNT:${mg}`]);
  assert.deepEqual(kinds(`계좌번호.${a}`), [`BANK_ACCOUNT:${a}`], 'after a label and a dot');
  // Next to the date filter: a year-like first group with a part that is no month is an account.
  for (const v of ['2024.123.456789', '1998.13.4567890', '2024.0123.4567.89']) assert.deepEqual(kinds(`계좌 ${v}`), [`BANK_ACCOUNT:${v}`], v);
  // An address next to an account word stays an address.
  const ip = [10, 20, 30, 40].join('.');
  assert.deepEqual(kinds(`신한은행 연동 서버 ${ip}`).map((k) => k.replace(/:.*/, '')), ['PRIVATE_IP']);
});

test('전화번호 with a spaced hyphen, and a country code in brackets', () => {
  const t = '1234', u = '56' + '78';
  for (const p of [`02 - ${t} - ${u}`, `031 - 123 - ${u}`, `010 - ${t} - ${u}`, `0505 - ${t} - ${u}`, `(+82) 10-${t}-${u}`, `(+82) 2-${t}-${u}`, `(+82)10-${t}-${u}`,
    `+82 - 10 - ${t} - ${u}`, `(+82) 10 - ${t} - ${u}`, `(02) - ${t} - ${u}`, `010\t-\t${t}\t-\t${u}`, `010- ${t}- ${u}`, `010 -${t} -${u}`, `02 - ${t} ${u}`, `010 ${t} - ${u}`, `02.${t} - ${u}`, `(02)${t} - ${u}`]) {
    const hits = kinds(`tel ${p}.`).filter((k) => k.startsWith('PHONE'));
    assert.ok(hits.length > 0 && hits.every((h) => p.includes(h.slice('PHONE:'.length))) && hits.some((h) => h.endsWith(u)), p);
  }
  for (const p of [`12 - ${t} - ${u}`, `2024 - ${t} - ${u}`, `02 -- ${t} - ${u}`]) assert.deepEqual(kinds(p).filter((k) => k.startsWith('PHONE')), [], p);
  // A number right after something that looks like an area code and a spaced hyphen stays whole.
  for (const [before, p] of [['14:02 - ', `0505-${t}-${u}`], ['02 - ', `02.${t}.${u}`], ['031 - ', `0505-${t}-${u}`], ['016 - ', `010.${t}.${u}`]]) {
    const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
    const sent = (maskRequest({ messages: [{ role: 'user', content: `${before}${p} 수신` }] }, ctx).body as any).messages[0].content as string;
    assert.ok(!sent.includes(u), before + p);
  }
});

// Fake card numbers with a valid Luhn digit, built at runtime.
const withLuhn = (body: string) => {
  for (let c = 0; c < 10; c++) {
    const d = body + c;
    const sum = [...d].reverse().reduce((a, x, i) => a + (i % 2 ? (Number(x) * 2 > 9 ? Number(x) * 2 - 9 : Number(x) * 2) : Number(x)), 0);
    if (sum % 10 === 0) return d;
  }
  throw new Error('unreachable');
};
const group = (d: string, sizes: number[], sep: string) => sizes.map((n, i) => d.slice(sizes.slice(0, i).reduce((a, b) => a + b, 0), sizes.slice(0, i + 1).reduce((a, b) => a + b, 0))).join(sep);
const cardOnly = (s: string) => kinds(s).filter((k) => k.startsWith('CARD'));
const badLuhn = (d: string) => d.slice(0, -1) + ((Number(d.at(-1)) + 1) % 10);

test('카드번호: Amex 4-6-5, Diners 4-6-4, 19 digits 4-4-4-4-3', () => {
  const amex = withLuhn('3' + '7' + '12' + '345678' + '9012');
  const diners = withLuhn('3' + '0' + '56' + '930902' + '590');
  const long = withLuhn('6' + '011' + '0009' + '9013' + '9424' + '12');
  for (const sep of [' ', '-']) {
    for (const [d, sizes] of [[amex, [4, 6, 5]], [diners, [4, 6, 4]], [withLuhn('3' + '4' + '12' + '345678' + '9012'), [4, 6, 5]], [withLuhn('3' + '6' + '12' + '345678' + '901'), [4, 6, 4]]] as const) {
      const v = group(d, [...sizes], sep);
      assert.deepEqual(cardOnly(`card ${v}`), [`CARD:${v}`], v);
      assert.deepEqual(cardOnly(badLuhn(v)), [], `Luhn ${v}`);
    }
    const v = group(long, [4, 4, 4, 4, 3], sep);
    const hits = cardOnly(`card ${v}`);
    assert.ok(hits.includes(`CARD:${v}`), v);
    // A 16-digit head that happens to pass Luhn may be found too; it lies inside the whole, which is masked first.
    for (const h of hits) assert.ok(v.startsWith(h.slice('CARD:'.length)), h);
    assert.ok(!cardOnly(badLuhn(v)).includes(`CARD:${badLuhn(v)}`), `Luhn ${v}`);
  }
});

test('카드번호 written with dots: the check digit decides', () => {
  const d = withLuhn('4' + '111' + '2222' + '3333' + '444');
  const v = group(d, [4, 4, 4, 4], '.');
  assert.deepEqual(cardOnly(`card ${v}`), [`CARD:${v}`]);
  for (const s of [badLuhn(v), `1.${v}`, `${v}.7`]) assert.deepEqual(cardOnly(s), [], s);
  assert.deepEqual(cardOnly(`Card No.${v}`), [`CARD:${v}`], 'after a label and a dot');
  // Amex 4-6-5, Diners 4-6-4 and 19 digits 4-4-4-4-3 with dots, held to the same edges.
  const amex = withLuhn('3' + '7' + '12' + '345678' + '9012');
  const diners = withLuhn('3' + '0' + '56' + '930902' + '590');
  const long = withLuhn('6' + '011' + '0009' + '9013' + '9424' + '12');
  for (const [d, sizes] of [[amex, [4, 6, 5]], [diners, [4, 6, 4]], [withLuhn('3' + '4' + '12' + '345678' + '9012'), [4, 6, 5]], [withLuhn('3' + '8' + '12' + '345678' + '901'), [4, 6, 4]], [long, [4, 4, 4, 4, 3]]] as const) {
    const g = group(d, [...sizes], '.');
    assert.deepEqual(cardOnly(`card ${g}`), [`CARD:${g}`], g);
    assert.deepEqual(cardOnly(`Card No.${g}`), [`CARD:${g}`], `after a label and a dot: ${g}`);
    for (const s of [badLuhn(g), `1.${g}`, `${g}.7`, `x..${g}`]) assert.deepEqual(cardOnly(s), [], s);
  }
  // Not Amex or Diners: 35 with 4-6-5, 31 with 4-6-4.
  for (const [d, sizes] of [[withLuhn('3' + '5' + '12' + '345678' + '9012'), [4, 6, 5]], [withLuhn('3' + '1' + '12' + '345678' + '901'), [4, 6, 4]]] as const) {
    const g = group(d, [...sizes], '.');
    assert.deepEqual(cardOnly(`card ${g}`), [], g);
  }
});

test('카드번호 groupings: look-alikes', () => {
  const amex = group(withLuhn('3' + '7' + '12' + '345678' + '9012'), [4, 6, 5], ' ');
  const other = group(withLuhn('3' + '5' + '12' + '345678' + '9012'), [4, 6, 5], ' '); // not 34/37
  const diners = group(withLuhn('3' + '0' + '56' + '930902' + '590'), [4, 6, 4], '-');
  const mixed = amex.replace(' ', '-');
  for (const s of [other, mixed, `1 ${amex}`, `${amex} 2`, `x-${diners}`, `${diners}-5`, `9 ${diners.replace(/-/g, ' ')}`])
    assert.deepEqual(cardOnly(s), [], s);
});

test('a keyword on the line above counts across line numbers that Read and cat -n write', () => {
  const p = pp();
  for (const s of [`     5→여권번호:\n     6→${p}`, `5\t여권번호:\n6\t${p}`, `  12→여권번호\n  13→\n  14→${p}`])
    assert.deepEqual(kinds(s), [`PASSPORT:${p}`], s);
  // A word on a line between them still breaks the link.
  assert.deepEqual(kinds(`     5→여권번호:\n     6→메모\n     7→${p}`), []);
});

// Printed float64 values in code and data files: the fraction digits after "<digit>." pass Luhn
// (and the mobile and registration shapes) by chance, seen in public Python packages.
test('카드·휴대폰·주민번호: the fraction digits of a decimal are not a number', () => {
  const card = withLuhn('4' + '539' + '1488' + '0343' + '646');
  const cardDash = group(card, [4, 4, 4, 4], '-');
  const amex = withLuhn('3' + '7' + '12' + '345678' + '9012'); // bare 15 digits
  const mobile = '010' + '2345' + '6789';
  const mobileDash = '010-' + '2345-' + '6789';
  const rrn = born('90', '1');
  const kindOf = (v: string) => (v === mobile || v === mobileDash ? 'PHONE' : v.replace(/-/g, '').length === 13 ? 'RRN' : 'CARD');
  const only = (s: string, v: string) => kinds(s).filter((k) => k.startsWith(kindOf(v)));
  const yes = (s: string, v: string) => assert.deepEqual(only(s, v), [`${kindOf(v)}:${v}`], JSON.stringify(s));
  const no = (s: string, v: string) => assert.deepEqual(only(s, v), [], JSON.stringify(s));
  for (const v of [card, amex, mobile, rrn]) {
    for (const s of [`0.${v}`, `x = 12.${v}`, `-0.${v},`, `3.${v}e-05`, `[1.5, 0.${v}]`, `\n0.${v}\n`, `\n1.${v},`, `1234.${v}`, `\n  2.${v}x`]) no(s, v);
    // Next to the boundary: still found.
    for (const s of [`1. ${v}`, `확인했습니다. ${v}`, `확인했습니다.${v}`, `No.${v}`, `Tel.${v}`, `1.5,${v}`, `{"n":${v}}`, `${v}.`, `2024.12.01 ${v}`]) yes(s, v);
    // A numbered list item at a line start, written without a space after the dot.
    for (const s of [`1.${v}`, `\n1.${v}\n`, `\n  12.${v} 결제`, `"a\\n3.${v}\\n"`, `메모\n9.${v}`, `999.${v}`, `"a\\r\\n1.${v}\\r\\n"`, `"a\\n\\t2.${v}\\t"`]) yes(s, v);
    // The same after the line number that Read and cat -n put first.
    for (const s of [`     5→1.${v}\n`, `5\t1.${v}\n`, `  12→  3.${v} 결제`]) yes(s, v);
    for (const s of [`     5→0.${v}\n`, `5\t1.${v},`, `- 1.${v}`, `${' '.repeat(70)}1.${v}`]) no(s, v);
  }
  // Separated numbers are never a fraction.
  for (const v of [cardDash, mobileDash, split(rrn, '-')])
    for (const s of [`1.${v}`, `2024.12.01.${v}`, `v1.2.${v}`, `0.${v}`]) yes(s, v);
});

// A git SHA or a sha256 holds a mobile-shaped digit run by chance (seen in public
// Python packages): one 40-character hash in about 2,000.
test('휴대폰: a digit run inside a longer hex string is part of a hash, not a number', () => {
  const mobile = '010' + '2345' + '6789';
  const only = (s: string) => kinds(s).filter((k) => k.startsWith('PHONE'));
  const yes = (s: string, v = mobile) => assert.deepEqual(only(s), [`PHONE:${v}`], JSON.stringify(s));
  const no = (s: string) => assert.deepEqual(only(s), [], JSON.stringify(s));
  // Hex glued on with a letter next to the number: the rule never starts or ends a number next to a digit.
  const hex = (n: number) => 'c3a9f1e07b5d24'.repeat(10).slice(0, n);
  const L = (n: number) => hex(n - 1) + 'e'; // n hex characters before the number
  const R = (n: number) => 'd' + hex(n - 1); // n hex characters after it
  // 40 (git), 64 (sha256), 128 characters, the run anywhere in it, and either case.
  for (const s of [
    L(14) + mobile + R(15), L(29) + mobile, mobile + R(29), L(30) + mobile + R(23), L(60) + mobile + R(57),
    `commit ${L(10)}${mobile}${R(19)}`, `"sha256": "${L(26)}${mobile}${R(27)}"`, (L(14) + mobile + R(15)).toUpperCase(),
    L(9) + mobile, mobile + R(9), L(5) + mobile + R(4), `${'d0e'.repeat(3)}${mobile}`,
  ]) no(s);
  // A word or a bit of markup glued to the number has too few hex letters in a row.
  for (const s of [
    `Tel:${mobile}`, `HP${mobile}`, `Phone${mobile}`, `Mobile${mobile}`, `phone${mobile}ext12`, `Phone${mobile}Ext`,
    `"a\\n${mobile}\\n"`, `a%0A${mobile}`, `<td>${mobile}</td>`, `${mobile}abc@mail`, `face${mobile}`,
    // Fewer than 9 hex characters outside the number, or fewer than 3 letters among them.
    L(8) + mobile, mobile + R(8), L(4) + mobile + R(4), `xx${L(2)}${mobile}${R(2)}xx`, `0x${L(5)}${mobile}`,
    `${'0'.repeat(8)}e${mobile}`, `${mobile}e${'0'.repeat(14)}d`,
    // Records and words glued on: digits with a one-letter code, a serial, a date, a-f words.
    `19900101F${mobile}`, `KIM19850315F${mobile}SEOUL`, `${mobile}F19900101`, `0001A${mobile}`, `seq=00012B${mobile}`,
    `img_ab12cd${mobile}`, `${mobile}e1234`, `${mobile}a20241203`, `A${mobile}B1234`, `20241203a${mobile}`,
    `abcde${mobile}`, `ABCDE${mobile}`, `Facade${mobile}`, `DECADE${mobile}`, `${mobile}DEFACED`, `addCafe${mobile}`,
    `face${mobile}a`, `Ed${mobile}abc`,
  ]) yes(s);
  // A 10-digit number the same way.
  const m10 = '011' + '234' + '5678';
  for (const s of [`${m10}abcdef`, `abc${m10}abc`]) yes(s, m10);
  no(L(9) + m10);
  // Separated numbers are not part of a hash.
  const dash = '010-' + '2345-' + '6789';
  for (const s of [`${L(20)}${dash}`, `${dash}${R(20)}`]) yes(s, dash);
  // Only 16 characters are looked at on each side: a longer hex run still counts.
  no(L(100) + mobile + R(100));
  // Without the check the same strings would be found: the cases above are not vacuous.
  assert.deepEqual(only(`g${mobile}g`), [`PHONE:${mobile}`]);
});

// Card-shaped numbers in public Python packages and Korean news whose surroundings show another
// kind of number: math in code, data in tables, doctest output, a hash, a phone number.
test('카드번호: numbers of another kind around a card shape are not a card', () => {
  const card = withLuhn('4' + '539' + '1488' + '0343' + '646'); // 16 bare digits
  const card15 = withLuhn('3' + '7' + '12' + '345678' + '9012');
  const spaced = group(card, [4, 4, 4, 4], ' ');
  const dashed = group(card, [4, 4, 4, 4], '-');
  const zeros = group('0'.repeat(16), [4, 4, 4, 4], ' '); // passes the check digit
  const zeroLead = group(withLuhn('0' + '539' + '1488' + '0343' + '646'), [4, 4, 4, 4], '-');
  const yes = (s: string, v = card) => assert.deepEqual(cardOnly(s), [`CARD:${v}`], JSON.stringify(s));
  const no = (s: string) => assert.deepEqual(cardOnly(s), [], JSON.stringify(s));
  const hex = (n: number) => 'c3a9f1e07b5d24'.repeat(5).slice(0, n - 1) + 'e';
  // No card number starts with 0: a bit diagram, a run of zeros.
  for (const s of [`|EEEEE|MM MMMM MMMM|${zeros}|`, zeros, zeroLead]) no(s);
  // Digits inside a hex hash.
  for (const s of [`'${hex(10)}${card}bb12a4'`, `${hex(9)}${card}`]) no(s);
  // Math in code: the integer part of a decimal, a term multiplied by a one-letter name, a
  // numerator in a call divided by a parenthesis or a power, the mantissa of an mpmath tuple.
  for (const s of [
    `Decimal('${card15}.12345678901')`, `x = ${card}.12500001`, `+ ${card}*p*q*s**2`, `${card}*t**10 +`, `${card}*x`,
    `mpf(${card15})/10**15`, `S(${card})/(15*7**12)`, `mpmath.mpf((0, ${card15}, -50, 53))`, `mpf((1, ${card}, -9, 54))`,
  ]) no(s);
  // Doctest output: a decimal under a >>> line, also after Read's line numbers or in a JSON string.
  for (const s of [`>>> hist.sum()\n1.${card}\n`, `     3→>>> loss.item()\n     4→1.${card}\n`, `"a\\n>>> x\\n1.${card}\\n"`, `  >>> f()\n  2.${card}\n`]) no(s);
  // One stretch of a longer row of digit groups, and a phone number after ☎.
  const row = group(badLuhn(withLuhn('1234' + '5678' + '9012' + '345')), [4, 4, 4, 4], ' ');
  for (const s of [`${row} ${spaced} 7890 1234`, `${row.replace(/ /g, '-')}-${dashed}-7890`, `☎ ${spaced}`, `☎${dashed}`, `℡ ${spaced}`]) no(s);
  // Next to the boundaries: still a card.
  for (const s of [
    `${card}/12/27`, `${card}/1227`, `(${card})`, `**${card}**`, `${card}*`, `${card}.`, `${card}. 다음`, `${card}*12`,
    `AB${card}CD`, `ref${card}`, `${hex(8)}${card}`, `>>> x\n\n1.${card}\n`, `... 계속\n1.${card}\n`, `>>>\n결과\n1.${card}\n`,
    `mpf(${card})`, `(1, ${card}, -9)`, `카드 ${card} 결제`,
    // A float-printed number (pandas to_csv, json.dumps), a short fraction, an expiry after a
    // closing parenthesis, asterisks in notes.
    `order_id,card_number,amount\n1001,${card}.0,50000\n`, `{"card": ${card}.0}`, `${card}.00`, `card ${card}.5만원 결제`, `카드: ${card}.2) 유효기간`,
    `카드(${card})/12/27`, `신한(${card})/1227`, `Card(${card})/12/27`, `(${card})/(12/27)`, `카드 ${card}*Visa`, `카드번호 ${card}*(법인)`, `${card}*CVC 123`,
    `${card}*x2`, `${card}*X`, `${card}.123`, `카드번호 ${card}.1227`, `카드 ${card}.1227.123`, `${card}.150원`, `${card}.12345678.9`,
    `visa(${card})/(12/27)`, `card(${card})/(1227)`,
  ]) yes(s);
  const tel = '1588' + '-' + '1234';
  // A longer field beside the groups (a date, an order or approval number, an amount) is no row.
  for (const s of [`PAY 20241203 ${spaced} 1227 OK`, `주문 10023 ${spaced} 50000원`, `승인번호 30012345 ${spaced} 1227`, `12345 ${spaced} 67890`, `2024-12-03T10:00:00 12345 ${spaced} 99000`]) yes(s, spaced);
  yes(`ORD-20241203-${dashed}-1227`, dashed);
  for (const s of [`${spaced} 12/27 123`, `${spaced} 1227`, `Tel ${spaced}`, `☎ ${tel} 카드 ${spaced}`, `${spaced} ☎`]) yes(s, spaced);
  // 19 digits and the dotted form keep starting with a non-zero digit.
  const long = withLuhn('0' + '011' + '0009' + '9013' + '9424' + '12');
  no(group(long, [4, 4, 4, 4, 3], '-'));
});

test('국제 전화번호: a signed decimal with an exponent or an imaginary unit is not a number', () => {
  const d = '2' + '345' + '6789' + '01';
  const intl = (s: string) => kinds(s).filter((k) => k.startsWith('PHONE'));
  for (const s of [`0.5 +1.${d.slice(0, 8)}j`, `vec(+1.${d.slice(0, 8)}E-3f)`, `[-1.5 +1.${d}e+05]`, `(+1.${d}j)`]) assert.deepEqual(intl(s), [], s);
  // WHOIS and EPP write a phone number as +CC. and the digits; a space before a signed decimal
  // cannot tell it from one.
  for (const s of [`Registrant Phone: +1.${d}`, `delta +1.${d}`, `+1.${d} (office)`, `tel +44.${d}.`, `+1.${d}jr`]) {
    const v = s.match(/\+\d+\.\d+/)![0];
    assert.deepEqual(intl(s), [`PHONE:${v}`], s);
  }
});
