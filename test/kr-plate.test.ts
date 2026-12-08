import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
// Built at runtime so the proxy running this session does not learn them from the file.
const plate = (front: string, use: string, serial: string, sep = '') => [front, use, serial].join(sep);

test('vehicle plates: 2 or 3 digits, use letter, 4 digits, with or without spaces', () => {
  for (const p of [plate('12', '가', '3456'), plate('12', '가', '3456', ' '), plate('123', '소', '4567'), plate('123', '소', '4567', ' '), `${plate('12', '하', '')} 3456`]) {
    assert.deepEqual(kinds(`차 번호는 ${p}이요.`), [`PLATE:${p}`], p);
  }
  const r = `서울 ${plate('12', '바', '3456', ' ')}`;
  assert.deepEqual(kinds(`${r} 차주분이시죠?`), [`PLATE:${r}`], 'older form with the region');
  const r1 = `대구${plate('5', '가', '5666')}`;
  assert.deepEqual(kinds(`안녕하세요, ${r1} 차주분`), [`PLATE:${r1}`], 'region with one digit');
});

test('vehicle plates: particles and words after, spaces and brackets before', () => {
  const p = plate('01', '조', '7376', ' ');
  for (const s of [`${p}가 네 차는 아니지`, `${p}번 차량이`, `${p}는 내 거고`, `${p} 1234`]) assert.deepEqual(kinds(s), [`PLATE:${p}`], s);
  const q = plate('34', '오', '2110');
  for (const s of [`차량 ${q}`, `(${q})`, `번호:${q}`, `"${q}"`, `${q}\n`]) assert.deepEqual(kinds(s), [`PLATE:${q}`], s);
  // next to the filters: a serial with zeros that is not all zeros, a spaced plate near a court
  // word, a glued one far from it, and words after that are not a unit
  const z = plate('12', '거', '0042', ' ');
  assert.deepEqual(kinds(`발렛 ${z}입니다.`), [`PLATE:${z}`]);
  const c = plate('12', '도', '3456', ' ');
  assert.deepEqual(kinds(`법원은 ${c} 차량의 운전자에게 선고했다`), [`PLATE:${c}`], 'spaced, near a court word');
  const g = plate('12', '도', '3456');
  assert.deepEqual(kinds(`${g} 차량이 법규를 어겼고, 그 일로 오늘 오후에 운전자가 법원에 출석했다`), [`PLATE:${g}`], 'glued, the court word far after');
  assert.deepEqual(kinds(`법원 앞 주차장에 오래 서 있던 흰색 승합차가 오늘 아침에 견인되었는데 번호는 ${g}`), [`PLATE:${g}`], 'glued, the court word more than 40 characters before');
  assert.deepEqual(kinds(`판결 요지\n오늘 견인된 차량 ${g}`), [`PLATE:${g}`], 'glued, the court word on the line above');
  // a line or cell of a JSON string: right after an escaped \n, \r or \t
  for (const esc of ['\\n', '\\r\\n', '\\t']) {
    const s = JSON.stringify({ rows: `차량번호${esc.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t')}${q}` });
    assert.deepEqual(kinds(s), [`PLATE:${q}`], s);
  }
  for (const s of [`${p} 여기 있어요`, `${p}여?`, `${p} 원래 내 차`, `${p} 만 원 냈어`, `${p} 년식은 몰라`, `${p}, 2024년식`]) assert.deepEqual(kinds(s), [`PLATE:${p}`], s);
});

test('vehicle plate shapes that are not plates', () => {
  for (const s of [
    `매출 ${plate('14', '조', '8000', ' ')}억원으로`, // an amount: 조 is a use letter (news corpus)
    `${plate('32', '조', '5000')}억원`,
    `${plate('204', '주', '2012', ' ')}년 7월`, // weeks, then a year (news corpus)
    `예: ${plate('00', '가', '0000')}`, // the blank in a form
    `${plate('12', '개', '3456', ' ')}`, // not a use letter
    '2024년 1234',
    `v1.${plate('12', '가', '3456')}`, // part of a longer token
    `a${plate('12', '가', '3456')}`,
    `${plate('1234', '가', '3456')}`, // four digits before the letter
    JSON.stringify({ rows: `차량번호\n${plate('1234', '가', '3456')}` }), // and so right after an escape
    `${plate('12', '가', '34567')}`,
    // Korean Wikipedia and a news corpus
    `대법원 1997. 4. 17. 선고 ${plate('96', '도', '3376')} 판결`, // a case number
    `판례/(${plate('82', '도', '2074')}) 간통죄`,
    `[[부산고등법원]] ${plate('93', '노', '1395')}`,
    `1476승 ${plate('65', '무', '1138', ' ')}패`, // a record
    `추징금 ${plate('17', '조', '8000', ' ')}여억`,
    `${plate('15', '조', '3758')}원어치`,
    `제주시 ${plate('516', '로', '3041', ' ')}-24`, // a road address
    `칙령 제${plate('98', '호', '1895', ' ')}. 5. 26`, // glued to a Hangul word
    `코로나${plate('19', '로', '2000', ' ')}여 명`,
  ]) assert.deepEqual(kinds(s), [], s);
});
