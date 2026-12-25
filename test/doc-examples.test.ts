import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Detector, type Kind } from '../src/detect.ts';

// Examples written in docs/detection.md "잡지 않는 것", run as written: a rule change that makes an
// example wrong fails here, so the docs are fixed with it. Only examples that stand without their
// surroundings are listed; an item whose example is not here is not checked. `doc` must appear in
// the section as written; `text` is the input (the example, completed where the doc elides it);
// `found: true` means a value of `kind` is found; `found: false` means nothing is found at all (a
// value masked as another kind is still masked, which the docs would not call a miss).
interface Example { doc: string; text: string; kind: Kind; found: boolean }

const EXAMPLES: Example[] = [
  // 주소
  { doc: '`테헤란로 123`', text: '테헤란로 123', kind: 'ADDRESS', found: false },
  { doc: '`Gangnam-gu`', text: '123 Teheran-ro, Gangnam-gu, Seoul', kind: 'ADDRESS', found: false },
  { doc: '`부천 예시로 12`', text: '부천 예시로 12', kind: 'ADDRESS', found: false },
  { doc: '`서울 강남 예시로 12`', text: '서울 강남 예시로 12', kind: 'ADDRESS', found: false },
  { doc: '`세종 금남면 예시로 12`', text: '세종 금남면 예시로 12', kind: 'ADDRESS', found: false },
  { doc: '`역삼동 12`', text: '역삼동 12', kind: 'ADDRESS', found: false },
  { doc: '`… 152 시험빌딩`', text: '서울 강남구 예시로 152 시험빌딩', kind: 'ADDRESS', found: false },
  { doc: '`… 152, 101-1203`', text: '서울 강남구 예시로 152, 101-1203', kind: 'ADDRESS', found: false },
  { doc: '`101동 1203호`처럼 쓰면 잡는다', text: '서울 강남구 예시로 152 101동 1203호', kind: 'ADDRESS', found: true },
  // 차량 번호
  { doc: '`차량12가3456`', text: '차량12가3456', kind: 'PLATE', found: false },
  { doc: '`No.12가3456`', text: 'No.12가3456', kind: 'PLATE', found: false },
  // 미국 번호
  { doc: '`My number is 415 555 2691`', text: 'My number is 415 555 2691', kind: 'PHONE', found: false },
  { doc: '`2147483648`', text: 'limit 2147483648', kind: 'PHONE', found: false },
  { doc: '(`12-…`)', text: 'part 47-2093518', kind: 'EIN', found: false },
  { doc: '`123-45-6789`', text: 'SSN 123-45-6789', kind: 'SSN', found: false },
  { doc: '`078-05-1120`', text: 'SSN 078-05-1120', kind: 'SSN', found: false },
  { doc: '`%201-27-2021`', text: 'Update%201-27-2021.pdf', kind: 'SSN', found: false },
  { doc: '`1 415 …`처럼 띄우면 잡는다', text: 'call me at 1 415 555 2671', kind: 'PHONE', found: true },
  // 인도 번호
  { doc: '`XXXX XXXX 1234`', text: 'Aadhaar XXXX XXXX 1234', kind: 'AADHAAR', found: false },
  { doc: '`user@sbi`', text: 'user@sbi', kind: 'UPI', found: true },
  // 영국 번호
  { doc: '`QQ 12 34 56 A`', text: 'NI number QQ 12 34 56 A', kind: 'NINO', found: false },
  { doc: '`07700 900000`', text: 'ring me on 07700 900000', kind: 'PHONE', found: false },
  // 이메일
  { doc: '`a@example.com`', text: 'a@example.com', kind: 'EMAIL', found: false },
  { doc: '`홍길동@…`', text: '홍길동@sub.example.com', kind: 'EMAIL', found: false },
  { doc: '`a@시험.example.com`', text: 'a@시험.example.com', kind: 'EMAIL', found: false },
  // 비밀번호·키
  { doc: '`password=hunter2`', text: 'password=hunter2', kind: 'SECRET', found: false },
  { doc: '`password=CorrectHorseBattery`', text: 'password=CorrectHorseBattery', kind: 'SECRET', found: false },
  { doc: '`pw: 20241225`', text: 'pw: 20241225', kind: 'SECRET', found: false },
  { doc: '`비번: 1234`', text: '비번: 1234', kind: 'SECRET', found: false },
  { doc: '`PIN: 1234`', text: 'PIN: 1234', kind: 'SECRET', found: false },
  { doc: '`Minipass`', text: 'Minipass=Xy7pQ2rL9mK3', kind: 'SECRET', found: false },
  { doc: '`dbpass`', text: 'dbpass=Xy7pQ2rL9mK3', kind: 'SECRET', found: true },
  { doc: '`password=getPassword()`', text: 'password=getPassword()', kind: 'SECRET', found: false },
  { doc: '`PASS: TestLogin2`', text: 'PASS: TestLogin2', kind: 'SECRET', found: false },
  { doc: '`Pw2024.txt`', text: 'password=Pw2024.txt', kind: 'SECRET', found: false },
  { doc: '`--password 값`', text: 'mysql --password Xy7pQ2rL9mK3', kind: 'SECRET', found: false },
  { doc: '`--password=값`처럼 `=`로 붙인 것은 잡는다', text: 'mysql --password=Xy7pQ2rL9mK3', kind: 'SECRET', found: true }, // gitleaks:allow
  { doc: '`config.db.password`', text: 'Authorization: Bearer config.db.password', kind: 'SECRET', found: false },
  { doc: '`user-test-data-prod-0001`', text: 'Authorization: Bearer user-test-data-prod-0001', kind: 'SECRET', found: true },
  { doc: '`k8s-prod-east-cluster`', text: 'Authorization: Bearer k8s-prod-east-cluster', kind: 'SECRET', found: true },
  { doc: '`HomeNet2024`', text: 'WIFI:T:WPA;S:Cafe;P:HomeNet2024;;', kind: 'SECRET', found: false },
  // 한국어 비밀번호 메모
  { doc: '`비밀번호 abcd1234 입니다`', text: '비밀번호 abcd1234 입니다', kind: 'SECRET', found: false },
  { doc: '`비번: qwerty`', text: '비번: qwerty', kind: 'SECRET', found: false },
  { doc: '`Show&Hide`', text: '비밀번호: Show&Hide', kind: 'SECRET', found: true },
  // 근처 낱말이 필요한 번호·전화번호
  { doc: '`신한-110-…`', text: '신한-110-123-456789', kind: 'BANK_ACCOUNT', found: false },
  { doc: '`신한은행-110-…`', text: '신한은행-110-123-456789', kind: 'BANK_ACCOUNT', found: false },
  { doc: '`010·1234·5678`', text: '010·1234·5678', kind: 'PHONE', found: false },
  // 지갑·MAC·메신저
  { doc: '`aabb.ccdd.eeff`', text: 'mac aabb.ccdd.eeff', kind: 'MAC', found: false },
  { doc: '`@vitejs`', text: '@vitejs', kind: 'HANDLE', found: false },
];

const all = readFileSync(new URL('../docs/detection.md', import.meta.url), 'utf8');
const from = all.indexOf('\n## 잡지 않는 것\n');
const section = all.slice(from, all.indexOf('\n## ', from + 1));

test('doc examples: every example is in docs/detection.md "잡지 않는 것"', () => {
  assert.ok(from >= 0 && section.length > 100);
  for (const e of EXAMPLES) assert.ok(section.includes(e.doc), e.doc);
});

test('doc examples: each behaves as the docs say', () => {
  const d = new Detector();
  const behaves = (e: Example) => {
    const hits = d.detect(e.text);
    return e.found ? hits.some((h) => h.kind === e.kind) : hits.length === 0;
  };
  const wrong = EXAMPLES.filter((e) => !behaves(e))
    .map((e) => `${e.doc} → ${e.found ? 'not found' : 'found'} (${d.detect(e.text).map((h) => h.kind).join(',') || 'nothing'})`);
  assert.deepEqual(wrong, []);
});
