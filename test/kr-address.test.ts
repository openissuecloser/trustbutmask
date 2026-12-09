import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { type RestoreContext, restoreText } from '../src/restore.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

// Road names are made up (예시로, 시험대로): districts are real, places are not.
const d = new Detector();
// The values counted; the forms remembered with them (an address with its glued building bracket)
// are checked in their own test.
const kinds = (s: string) => d.detect(s).filter((h) => !h.form).map((h) => `${h.kind}:${h.value}`);
const forms = (s: string) => d.detect(s).filter((h) => h.form).map((h) => `${h.kind}:${h.value}`);

test('Korean street and lot addresses, with 동·층·호 and a (참고항목)', () => {
  for (const a of [
    '서울특별시 강남구 예시로 152',
    '서울시 중구 가나다로7길 12-3 2층',
    '경기도 성남시 분당구 시험역로 235, 101동 1201호 (삼평동)',
    '강남구 예시로12번길 34 (역삼동, 시험아파트)',
    '서울 마포구 시험대로 12, 3층',
    '부산 해운대구 우동 1234-5번지',
    '종로구 을지로3가 123-4',
    '강남구 예시로 152(역삼동)',
    '기장군 기장읍 예시로 123',
    '세종특별자치시 시험대로 100',
    '세종특별자치시 조치원읍 예시로 93',
    '제주시 연동 312-1',
    '동작구 본동 123-4',
    '대구 수성구 파동 12-3',
    '고성군 토성면 시험리 산 12',
    '안산시 상록구 이동 123번지',
    '서울 강남구 예시로 152번지',
    '성남시분당구 예시로 1',
    '경기도광주시 예시로 5',
  ])
    assert.deepEqual(kinds(`주소: ${a}`), [`ADDRESS:${a}`], a);
  // A particle after the number ends the word; the address stops before it.
  assert.deepEqual(kinds('강남구 예시로 152에 있다'), ['ADDRESS:강남구 예시로 152']);
  assert.deepEqual(kinds('사무실은 강남구 예시로 152입니다.'), ['ADDRESS:강남구 예시로 152']);
  for (const p of ['에는', '에도', '에서도', '이라서', '였다', ' 입니다'])
    assert.deepEqual(kinds(`강남구 예시로 152${p}`), ['ADDRESS:강남구 예시로 152'], p);
  // A building name is not taken; with a floor after it, it is a sign the number ends an address.
  assert.deepEqual(kinds('강남구 예시로 152 시험빌딩 3층'), ['ADDRESS:강남구 예시로 152']);
  // Building name (one or two words) with a unit or floor after it (third review).
  for (const t of ['시험타워 1201호', '시험아파트 101동 1201호', '시험 타워 12층', '시험빌딩 B1층'])
    assert.deepEqual(kinds(`서울 강남구 예시로 152 ${t}`), ['ADDRESS:서울 강남구 예시로 152'], t);
  // Cells, closing punctuation, tags, field separators, spoken particles.
  for (const [text, value] of [
    ['1,강남구 예시로 152,홍길동', '강남구 예시로 152'],
    ['id,강남구 예시로 152,메모', '강남구 예시로 152'],
    ['서울 강남구 예시로 152\t홍길동', '서울 강남구 예시로 152'],
    ['<td>서울 강남구 예시로 152</td>', '서울 강남구 예시로 152'],
    ['"addr": "강남구 예시로 152\\n대표"', '강남구 예시로 152'],
    ['강남구 예시로 152 / 대표 홍길동', '강남구 예시로 152'],
    ['강남구 예시로 152 · 대표', '강남구 예시로 152'],
  ])
    assert.deepEqual(kinds(text), [`ADDRESS:${value}`], text);
  for (const p of ['?', '!', '…', ':', '가 맞나요', '인데', '도', '랑', '예요', ' 에 있습니다'])
    assert.deepEqual(kinds(`강남구 예시로 152${p}`), ['ADDRESS:강남구 예시로 152'], p);
  // Real formats from a Korean Wikipedia sample (shapes kept, places made up): a full chain with a
  // hyphenless lot, a remark in brackets after a space, a spaced N가, a glued bracket, an entity.
  for (const [text, value] of [
    ['경상북도 상주시 예시동 713에 있는 사찰', '경상북도 상주시 예시동 713'],
    ['가평군 조종면 예시리 163 (조계종)', '가평군 조종면 예시리 163'],
    ['대전광역시 중구 예시동 산17-1 (선학원)', '대전광역시 중구 예시동 산17-1'],
    ['대구광역시 수성구 시험대로 2424 (시험빌딩 7F)', '대구광역시 수성구 시험대로 2424'],
    ['서울특별시 성북구 예시동 3가 168 (보문종)', '서울특별시 성북구 예시동 3가 168'],
    ['마포구 예시동 369-1(현위치)로 이전', '마포구 예시동 369-1'],
    ['창원시 의창구 예시로 48번길 54&lt;br /&gt;', '창원시 의창구 예시로 48번길 54'],
    // News: 일원·일대 after a lot follows a place, never a count.
    ['음성군 대소면 예시리 293-5 일원에 들어선다', '음성군 대소면 예시리 293-5'],
    ['중구 예시동 130 일대 재개발', '중구 예시동 130'],
    ['유성구 시험로 211([[예시동]])', '유성구 시험로 211'],
    ['서울 용산구 시험로 263(3가 100번지) 현 위치', '서울 용산구 시험로 263'],
  ])
    assert.deepEqual(kinds(text), [`ADDRESS:${value}`], text);
  // In a JSON string and a Markdown table cell.
  assert.deepEqual(kinds('{"addr":"강남구 예시로 152"}'), ['ADDRESS:강남구 예시로 152']);
  assert.deepEqual(kinds('| 1 | 강남구 예시로 152 |'), ['ADDRESS:강남구 예시로 152']);
  // A remark in brackets after a space is no sign of an address (강남구 역삼동 12 (전년 대비) is a count).
  assert.deepEqual(kinds('강남구 예시로 152 (2024년 기준)'), []);
});

test('not an address: no listed district, an everyday word, or a count after the number', () => {
  for (const s of [
    '혹시 오른쪽으로 2칸', // the sentence that sank the removed rule: 혹시 is not a district
    '강남구 오른쪽으로 2칸',
    '강남구 도로 3곳',
    '중구 이동 3회',
    '중구 활동 2',
    '서울시 강남구에 3년 살았다',
    '강남구 아파트 30평',
    '경기 광주시 인구 39만',
    '서구 행동 계획 1',
    '강남구 테헤란로 근처',
    '강남구 평균가 3억',
    '강남구 시험로 1.5km',
    '강남구 바로 3 블록',
    '서울 강남구 주로 30대',
    '강남구 지역별로 3',
    '대동구 예시로 5', // a district name inside another word
    // Counts, measures, ranges and lists after the number (review).
    '강남구 역삼동 1,234명',
    '강남구 비율로 3%',
    '강남구 역삼동 84㎡ 아파트 매매가',
    '강남구 역삼동 10:30 집회',
    '강남구 역삼동 2024/01/15',
    '강남구 1위로 3~5위',
    '강남구 개포동 1, 2단지',
    '강남구 예시로 152가구',
    // A word after a space, with no sign of an address.
    '강남구 위로 3 블록',
    '강남구 뒤로 2 정도',
    '서울 강남구 대치동 3 곳에서',
    '강남구 대치동 2 년째',
    '서울 송파구 잠실동 5 단지',
    '중구 거래로 3 건',
    '강남구 순서로 3, 서초구 순서로 2',
    '서구 사회로 2.',
    '세종 이후로 5 백년', // King Sejong, not the city
    '세종 이후로 5.',
    '서울 중구 2동 3, 4동 5',
    // Second review: a 시·도 in front is no sign (news text), counters, ranges, comparisons.
    '서울 강남구 역삼동 15 억',
    '서울 마포구 합정동 2 호선',
    '서울 강남구 대치동 2 학년',
    '서울 강남구 역삼동 3 개월',
    '서울 강남구 둘레길 3 코스',
    '세종시 전체로 3 년간',
    '서울 강남구 역삼동 3 ~ 5',
    '서울 강남구 역삼동 12 → 15',
    '서초구 강남대로 8 차선',
    // Numbered 가 place names and station names.
    '종로구 종로 3가',
    '서울 종로구 종로 3가역 근처',
    '중구 을지로 4가역',
    '서울 중구 을지로 3가 맛집',
    // A lot number alone is what a count by 동 looks like.
    '강남구 역삼동 12',
    '- 강남구 역삼동 12\n- 강남구 대치동 8',
    '결과: 강남구 대치동 3, 서초구 반포동 2',
    '강남구 역삼동 12 (전년 대비)',
    '강남구 대치동 2024. 3. 5.',
    '강남구 역삼동 3이상',
    '강남구 역삼동 15이내',
    '서구 세계로 3',
    // A line number after a stop name, not a unit (third review).
    '마포구 홍대로 3 정거장 2호선',
    '강남구 테헤란로 2 정류장 2호선 환승',
    '강남구 예시로 3 2호선',
    '강남구 위주로 2.',
    // Fourth review: ranges, lists, ratios, scores, 호점·호차, 층짜리.
    '강남구 시세로 3에서 5억 사이',
    '강남구 시세로 3 에서 5억 사이',
    '강남구 시세로 3부터 5억까지',
    '강남구 예시로 3,4',
    '강남구 예시로 3,1234',
    '강남구 시세로 3: 5',
    '강남구 예시로 3 / 4',
    '강남구 예시로 3|4',
    '| 강남구 예시로 3 | 4 |',
    '강남구 예시로 3 1호점',
    '강남구 역삼동 3 1호점',
    '강남구 역삼동 3 2호차',
    '강남구 예시로 3 2층짜리',
    '강남구 예시로 3 기준 3층 이상',
    // Section lengths in road notices (Wikipedia): a distance, not a lot number.
    // Fifth review: a 리 or 면 word alone, entities and glued brackets before counts, (증가) in a table.
    '중구 데이터처리 2 (배치)',
    '강남구 마리 3',
    '서구 측면 유리 2',
    '강남구 화면 상단바로 3',
    '서울 강남구 신사동 3&nbsp;건',
    '강남구 예시로 3&#37;',
    '강남구 신규로 3(4%)',
    '강남구 역삼동 12 (증가)',
    '서울 강남구 역삼동 152(12.3%)',
    '강원도 동해시 망상동 350m 구간 도로구역 변경',
    '서울특별시 도봉구 도봉동 10.82km 구간',
    '강남구 역삼동 12 (전년 대비)',
    '서울 강남구 역삼동 1,234명',
    // Tab- or space-aligned statistics tables.
    '강남구\t역삼동\t1234\t5678',
    '서울\t강남구\t역삼동\t1234',
    '강남구   역삼동   12,345',
    'Gangnam-gu 152',
  ])
    assert.deepEqual(kinds(s), [], s);
});

test('an address is masked and restored as written', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const text = '배송지는 서울시 강남구 예시로 152, 101동 1201호 입니다';
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: text }] }, ctx);
  const sent = (r.body as any).messages[0].content as string;
  assert.ok(!sent.includes('예시로'), sent);
  const rc: RestoreContext = { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels };
  assert.equal(restoreText(sent, 'all', rc), text);
});

test('a remembered address does not mask the start of a longer number', () => {
  const vault = new Vault();
  const ledger = new Ledger();
  const ctx = { vault, ledger, detector: d };
  const send = (content: string) => (maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, ctx).body as any).messages[0].content as string;
  send('강남구 예시로 1');
  for (const s of ['다음 주소: 강남구 예시로 15에는', '강남구 예시로 1-2 앞']) {
    const sent = send(s);
    assert.ok(!/\u27e6ADDRESS_1\u27e7/.test(sent), `${s} → ${sent}`);
  }
  assert.match(send('여기 강남구 예시로 1 맞나요'), /\u27e6ADDRESS_1\u27e7/);
  assert.ok(!/\u27e6ADDRESS_1\u27e7/.test(send('강남구 예시로 1\u20132 앞')), 'en dash makes another number');
  // A dash before a word is punctuation: the address is masked (third review).
  for (const s of ['강남구 예시로 1\u2014대표', '강남구 예시로 1- 2층', '강남구 예시로 1-대표'])
    assert.match(send(s), /\u27e6ADDRESS_1\u27e7/, s);
});

test('an encoded address ending in an escape is masked before a digit or a hyphen', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const send = (content: string) => (maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, ctx).body as any).messages[0].content as string;
  const enc = encodeURIComponent('강남구 예시로 1, 101동 1201호');
  assert.ok(!send(`q=${enc}&x=1`).includes(enc));
  for (const after of ['-2', '9']) assert.ok(!send(`q=${enc}${after}`).includes(enc), after);
});

test('address rule stays linear on long Hangul runs', () => {
  const r = (s: string, count: number, m: number) => s.repeat(Math.round(count * m));
  const runs = [(m: number) => r('강남구 ', 50000, m), (m: number) => r('강남구 ' + '가'.repeat(12), 12000, m), (m: number) => '강남구 예시로 ' + r('1', 200000, m)];
  // A run of spaces or tabs after an address (review: split between two optional spaces, quadratic).
  for (const head of ['강남구 예시로 1', '강남구 역삼동 1', '강남구 예시로 1 101동']) runs.push((m) => head + r(' ', 64000, m) + 'x', (m) => head + r('\t', 64000, m) + 'x', (m) => head + r(', ', 32000, m) + 'x');
  for (const make of runs) {
    assertLinear((n) => {
      const s = make(n / 4);
      return () => d.detect(s);
    }, 4, make(0.0001).slice(0, 20));
  }
});

test('the merged 전남광주통합특별시 (2026-07-01) and its short forms count as a 시·도', () => {
  // 제7조①: 전남광주통합특별시, short form 광주특별시; news writes 전남광주시. Districts kept their names.
  for (const sido of ['전남광주통합특별시', '광주특별시', '전남광주시']) {
    for (const rest of [['광산구', '예시로', '152'], ['여수시', '시험대로', '7'], ['담양군', '예시면', '시험로', '12']]) {
      const a = [sido, ...rest].join(' ');
      assert.deepEqual(kinds(`주소: ${a}`), [`ADDRESS:${a}`], a);
    }
    // A lot number alone needs a 시·도 in front (a count by 동 looks the same otherwise).
    const lot = [sido, '동구', '예시동', '12'].join(' ');
    assert.deepEqual(kinds(`주소: ${lot}`), [`ADDRESS:${lot}`], lot);
  }
  assert.deepEqual(kinds(['동구', '예시동', '12'].join(' ')), []); // as before without one
});

test('a side road with one letter between 번 and 길 (12번안길, 12번가길)', () => {
  const at = (...p: string[]) => p.join(' ');
  for (const a of [
    at('서울특별시 강남구', '예시로12번안길', '15'),
    at('서울특별시 강남구', '예시로132번가길', '9-1(역삼동)'),
    at('경기도 성남시 분당구', '시험대로3번나길', '7'),
    at('부산광역시 해운대구', '예시로', '17번다길', '22'),
    // The side roads taken before still are, glued or spaced.
    at('강남구', '예시로7길', '15'),
    at('강남구', '예시로', '12번길', '3'),
    at('강남구', '예시로12가길', '8'),
    at('강남구', '예시로', '12번길', '3-1(역삼동)'),
  ])
    assert.deepEqual(kinds(`주소: ${a}`), [`ADDRESS:${a}`], a);
  // Two letters between 번 and 길 are no side road, so the number after it is not the building's.
  assert.deepEqual(kinds(at('강남구', '예시로12번안쪽길', '15 정도')), []);
});

test('(변동) and (이동) after a road address name its 동; after a lot number they stay a column', () => {
  const at = (...p: string[]) => p.join(' ');
  for (const a of [
    at('대전광역시 서구', '예시로', '72(변동)'),
    at('경기도 의왕시', '시험말길', '22(이동)'),
    at('서구', '예시로233번길', '73(변동)'),
    at('서구', '예시로', '5-2(이동, 시험아파트)'),
  ])
    assert.deepEqual(kinds(`주소: ${a}`), [`ADDRESS:${a}`], a);
  // A lot number with (변동)/(이동) next to it, and the other table words, are not taken.
  for (const s of [at('강남구', '역삼동', '12 (변동)'), at('강남구', '역삼동', '12-3(이동)'), at('강남구', '역삼동', '12-3(변동)'), at('강남구', '예시로', '12(증가)'), at('강남구', '예시로', '12(처리)')])
    assert.deepEqual(kinds(s), [], s);
});

test('a building or company bracket glued to an address goes with it as another form', () => {
  const at = (...p: string[]) => p.join(' ');
  for (const [a, bracket] of [
    [at('전라북도 남원시', '시험면', '예시2길', '77'), '(시험회관)'],
    [at('경기도 가평군', '시험면', '예시로', '489-23'), '(시험모텔 별관)'],
    [at('강남구', '예시로', '152'), '(현위치)'],
    [at('강남구', '예시로', '152, 3층'), '(시험빌딩)'],
    [at('강남구', '예시로', '12-3'), '((주)시험상사)'],
    [at('강남구', '예시로', '152'), '(' + '가'.repeat(31) + ')'],
  ]) {
    const text = `주소: ${a}${bracket}에서`;
    assert.deepEqual(kinds(text), [`ADDRESS:${a}`], text);
    assert.deepEqual(forms(text), [`ADDRESS:${a}${bracket}`], text);
  }
  // No form: the address already ends in its (참고항목), the bracket is after a space, holds a
  // bracket, or runs past 31 characters (one starting with a digit is no address at all, below).
  for (const [text, value] of [
    [at('강남구', '예시로', '152(역삼동)'), at('강남구', '예시로', '152(역삼동)')],
    [at('서울특별시 강남구', '예시로', '152 (조계종)'), at('서울특별시 강남구', '예시로', '152')],
    [at('강남구', '예시로', '152(시험(별관))'), at('강남구', '예시로', '152')],
    [at('강남구', '예시로', '152(') + '가'.repeat(32) + ')', at('강남구', '예시로', '152')],
  ]) {
    assert.deepEqual(kinds(text), [`ADDRESS:${value}`], text);
    assert.deepEqual(forms(text), [], text);
  }
  // A count with a bracket after it is still no address, (주) or not.
  for (const s of [at('강남구', '신규로', '3(4%)'), at('강남구', '역삼동', '12(1950년)'), at('강남구', '역삼동', '12((주)시험)')])
    assert.deepEqual(kinds(s), [], s);
  // Masked whole and restored as written; the address alone is masked later too.
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: d };
  const send = (content: string) => maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, ctx);
  const text = `배송지는 ${at('강남구', '예시로', '77')}(시험회관)입니다`;
  const r = send(text);
  const sent = (r.body as any).messages[0].content as string;
  assert.ok(!sent.includes('예시로') && !sent.includes('시험회관'), sent);
  assert.equal(restoreText(sent, 'all', { vault: ctx.vault, ledger: ctx.ledger, labels: r.labels }), text);
  const later = (send(`여기 ${at('강남구', '예시로', '77')}`).body as any).messages[0].content as string;
  assert.ok(!later.includes('예시로'), later);
});

test('the same address again brings the bracket glued after it there', () => {
  const at = (...p: string[]) => p.join(' ');
  const a = at('강남구', '예시로', '77');
  assert.deepEqual(forms(`주소 ${a}입니다. 또 ${a}(시험회관)에서`), [`ADDRESS:${a}(시험회관)`]);
  assert.deepEqual(forms(`${a}(시험회관), ${a}(다른관), ${a}(시험회관)`), [`ADDRESS:${a}(시험회관)`, `ADDRESS:${a}(다른관)`]);
  assert.deepEqual(kinds(`${a}(시험회관), ${a}(다른관)`), [`ADDRESS:${a}`]);
  // Each repeat is checked again, in time linear in the text.
  assertLinear((n) => {
    const s = `${a}(시험회관) `.repeat(n);
    return () => d.detect(s);
  }, 2000, 'repeated address');
});

test('allowing an address forgets its remembered bracket forms at start', async () => {
  const { createProxy } = await import('../src/proxy.ts');
  const at = (...p: string[]) => p.join(' ');
  const a = at('강남구', '예시로', '77');
  const other = at('강남구', '예시로', '78');
  const own = at('강남구', '예시로', '77(역삼동)');
  // As written URL-encoded (learnWrittenForms keeps that form too).
  const enc = encodeURIComponent(`${a}(시험회관)`);
  const p = createProxy({
    upstream: 'https://api.example.test', log: () => {}, allow: [a],
    store: { load: () => [`${a}(시험회관)`, `${a}((주)시험상사)`, enc, `${other}(시험회관)`, own].map((value) => ({ value, kind: 'ADDRESS' as const })), save: () => {} },
  });
  assert.equal(p.vault.has(enc), false, 'its written form');
  assert.equal(p.vault.has(`${a}(시험회관)`), false);
  assert.equal(p.vault.has(`${a}((주)시험상사)`), false);
  assert.equal(p.vault.has(`${other}(시험회관)`), true, 'another address keeps its form');
  // An address ending in its own (동) is a value of its own, detected again if forgotten.
  assert.equal(p.vault.has(own), true);
});

test('address rule stays linear on runs of side-road pieces', () => {
  const r = (s: string, count: number, m: number) => s.repeat(Math.round(count * m));
  const runs = [
    (m: number) => '강남구 ' + r('로1번가', 30000, m),
    (m: number) => '강남구 예시로' + r('1번', 60000, m),
    (m: number) => ['강남구', '예시로1'].join(' ') + r('번', 120000, m),
    (m: number) => '강남구 ' + r('로12번안길 ', 20000, m),
    (m: number) => r(['강남구', '예시로1'].join(' ') + '번가길 ', 12000, m),
  ];
  for (const make of runs) {
    assertLinear((n) => {
      const s = make(n / 4);
      return () => d.detect(s);
    }, 4, make(0.0001).slice(0, 20));
  }
});
