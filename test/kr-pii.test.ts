import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
// Built at runtime so the proxy running this session does not learn them from the file.
const reg = (region: string, serial = '0123') => `2021-${region}-${serial}`;

test('통신판매업신고번호 with context', () => {
  const a = reg('서울강남');
  assert.deepEqual(kinds(`통신판매업신고번호 : 제 ${a}호`), [`ECOM_REG:${a}`]);
  assert.deepEqual(kinds(`통신판매업 신고 ${a}`), [`ECOM_REG:${a}`], 'keyword before, no 제/호');
  const b = reg('성남분당', '01234');
  assert.deepEqual(kinds(`통신판매업신고: 제${b}호`), [`ECOM_REG:${b}`], 'region without 시·도');
  const c = reg('성남분당A');
  assert.deepEqual(kinds(`통신판매업신고번호 ${c}`), [`ECOM_REG:${c}`], 'region with a letter');
});

test('통신판매업신고번호 shape without context is ignored', () => {
  for (const s of [reg('서울강남'), reg('테스트', '123'), reg('릴리스', '456'), `tag ${reg('정식')} ok`, '2024-01-15', 'v2023-beta-01'])
    assert.deepEqual(kinds(s), [], s);
});

test('everyday sentences that once matched the removed address rule stay clean (kr-address.test.ts)', () => {
  for (const s of ['혹시 오른쪽으로 2칸', '경기 결과로 3점', '제주 여행으로 4일', '서울 거리 5km'])
    assert.deepEqual(kinds(s), [], s);
});

test('review: 제/호 inside words and 공문 numbers are not context', () => {
  for (const s of [`문제 ${reg('버그', '123')} 호출 시 오류`, `삭제 ${reg('릴리스', '456')} 호환성`, `제 ${reg('총무과', '0012')}호`, `제 ${reg('서울강남')}호`])
    assert.deepEqual(kinds(s), [], s);
});

test('review: keyword window across lines and markup', () => {
  const a = reg('서울강남');
  assert.deepEqual(kinds(`- 통신판매 표시 수정\n- ${a}`), [], 'keyword in an unrelated line');
  assert.deepEqual(kinds(`<span>통신판매업신고번호</span> <span class="info-value">${a}</span>`), [`ECOM_REG:${a}`]);
  assert.deepEqual(kinds(`<dt>통신판매업신고</dt>\n          <dd class="footer__value">${a}</dd>`), [`ECOM_REG:${a}`]);
  assert.deepEqual(kinds(`${a} (통신판매업)`), [`ECOM_REG:${a}`], 'keyword after');
  const b = reg('서울 강남');
  assert.deepEqual(kinds(`통신판매업신고번호: ${b}`), [`ECOM_REG:${b}`], 'region with a space');
});
