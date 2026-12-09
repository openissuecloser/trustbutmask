// Refuses an allow regex so broad that it would exempt values of many kinds at once (".+", "\d+",
// "[A-Za-z0-9]{20,}"): every value it matches goes out unmasked, and proxy.ts forgetAllowed forgets
// every remembered one at start, which removing the entry later does not undo. Judged by running the
// regex on fake values of each kind the Detector finds (test/broad-allow.test.ts checks it still
// finds each), never on the user's remembered values: the same settings get the same answer on every
// computer, and a new user with nothing remembered is checked too.
// A guard against a slip, not a boundary: a regex written to miss these fakes is not refused.

import vm from 'node:vm';
import { ConfigError } from './error-text.ts';
import { compileWholeRegex, isRegexEntry, type Pattern } from './patterns.ts';
import type { Kind } from './detect.ts';

export interface Probe {
  /** What the refusal calls it (a kind's name as the dashboard writes it, or a key format's). */
  name: string;
  kind: Kind;
  /** Each value with text the Detector finds it in as that kind ({} is the value). */
  values: [value: string, found: string][];
}

/**
 * One per kind a rule finds by its shape (not DICT, DOMAIN or this computer's names, which come from
 * the settings or the machine, nor LINK_ID, which may be a word); a key format each for SECRET
 * (exempting one service's keys is a choice, exempting every key shape is the slip). Fake values: a
 * checksum where the rule wants one, nothing real.
 */
export const PROBES: readonly Probe[] = [
  { name: '주민번호', kind: 'RRN', values: [['900101-1123450', '주민등록번호 {}'], ['9001011123450', '주민등록번호 {}']] },
  { name: '카드번호', kind: 'CARD', values: [['4000-1234-1234-1234', '카드 {}'], ['4000123412341234', '카드 {}']] },
  { name: '전화번호', kind: 'PHONE', values: [['010-2468-1357', '연락처 {}'], ['01024681357', '연락처 {}']] },
  { name: '사업자번호', kind: 'BRN', values: [['123-45-67891', '사업자등록번호 {}'], ['1234567891', '사업자등록번호 {}']] },
  { name: '계좌번호', kind: 'BANK_ACCOUNT', values: [['110-246-813579', '계좌번호 {}'], ['110246813579', '계좌번호 {}']] },
  { name: '여권번호', kind: 'PASSPORT', values: [['M24681357', '여권번호 {}']] },
  { name: '건강보험증번호', kind: 'HEALTH_INS', values: [['1-2468135790', '건강보험증번호 {}'], ['12468135790', '건강보험증번호 {}']] },
  { name: '통신판매업 신고번호', kind: 'ECOM_REG', values: [['2024-서울강남-01234', '통신판매업 신고번호 {}']] },
  { name: '운전면허번호', kind: 'DRIVER_LICENSE', values: [['11-24-681357-91', '운전면허번호 {}']] },
  { name: 'AWS 계정', kind: 'AWS_ACCOUNT', values: [['246813579024', 'arn:aws:iam::{}:role/x']] },
  { name: '이메일', kind: 'EMAIL', values: [['dev@corp.example.com', 'mail {}']] },
  { name: 'IP 주소', kind: 'PRIVATE_IP', values: [['10.20.30.40', 'host {}']] },
  { name: 'IP 주소', kind: 'PUBLIC_IP', values: [['93.184.216.34', 'host {}']] },
  { name: 'MAC 주소', kind: 'MAC', values: [['3c:22:fb:9a:11:07', 'mac {}']] },
  { name: '지갑 주소', kind: 'WALLET', values: [['0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', 'eth {}']] },
  { name: '주소', kind: 'ADDRESS', values: [['서울특별시 강남구 시험로 12', '주소: {} 입니다']] },
  { name: '차량 번호', kind: 'PLATE', values: [['12가3456', '차량 {}']] },
  { name: '메신저·SNS 계정', kind: 'HANDLE', values: [['t.me/zentrox_dev', 'see https://{}']] },
  { name: '비밀번호', kind: 'SECRET', values: [['Hunter2x9q', 'DB_PASSWORD={}']] },
  // Split in two so no whole token sits in the source: GitHub push protection ignores gitleaks:allow.
  { name: 'AWS 키', kind: 'SECRET', values: [['AKIAZZZZQW' + 'ERTYUIOP12', 'key {}']] }, // gitleaks:allow
  { name: 'GitHub 토큰', kind: 'SECRET', values: [['ghp_aB3dE5fG7hJ9kL1m' + 'N3pQ5rS7tU9vW1xY3zA5', 'key {}']] }, // gitleaks:allow
  { name: 'Slack 토큰', kind: 'SECRET', values: [['xoxb-2468135790-24681357901' + '23-aBcDeFgHiJkLmNoPqRsTuVwX', 'key {}']] }, // gitleaks:allow
  { name: 'Google API 키', kind: 'SECRET', values: [['AIzaSyA1bC2dE3fG4hI' + '5jK6lM7nO8pQ9rS0tU1v', 'key {}']] }, // gitleaks:allow
  { name: 'JWT', kind: 'SECRET', values: [['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.doz' + 'jgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'key {}']] }, // gitleaks:allow
  { name: '16진 API 키', kind: 'SECRET', values: [['f3a9c1e7b2d84a6f9c0e1b2a3d4c5e6f', 'api_key = "{}"']] }, // gitleaks:allow
];

/** Names (distinct) this many or more and the entry is refused: two is a kind written two ways at most. */
export const BROAD_NAMES = 3;

/**
 * The probes are short and run after the slow-regex check, so a regex it refused never gets here; one
 * it could not judge in its time may, and is refused (the blocking side).
 */
const LIMIT_MS = 1000;
const ctx = vm.createContext({ job: null as null | (() => void) });
const script = new vm.Script('job()');

/**
 * The names an allow regex would exempt, '' first when it matches the empty value; null when it ran
 * out of time; undefined when it cannot run (too large: V8 compiles on the first run, and its error
 * quotes the whole pattern, so it is not passed on; the Detector refuses it by place).
 */
export function exempted(re: RegExp, probes: readonly Probe[] = PROBES): string[] | null | undefined {
  const names = new Set<string>();
  ctx.job = () => {
    if (re.test('')) names.add('');
    for (const p of probes) if (!names.has(p.name) && p.values.some(([v]) => re.test(v))) names.add(p.name);
  };
  try {
    script.runInContext(ctx, { timeout: LIMIT_MS });
  } catch (err) {
    // Made in the vm's realm: not an instanceof Error here, so told by its code.
    return (err as { code?: unknown } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? null : undefined;
  } finally {
    ctx.job = null;
  }
  return [...names];
}

const AFTER = '이대로면 그런 값을 마스킹하지 않고, 이미 기억한 값도 시작하거나 저장할 때 잊습니다(항목을 빼도 돌아오지 않습니다).';
const FIX = '마스킹하지 않을 값의 모양에만 맞게 좁히세요(앞에 고정 글자를 두거나 글자 수를 정하는 식으로). 값 하나는 정규식이 아닌 문자열 항목으로 넣으면 됩니다.';

/**
 * Refuses a broad allow regex by place and the kinds it would exempt, never its text. An invalid
 * one is left to the Detector to refuse in its own words (V8's message quotes the whole pattern).
 */
export function checkBroadAllow(entries: readonly Pattern[] | undefined, probes: readonly Probe[] = PROBES): void {
  for (const [i, e] of (entries ?? []).entries()) {
    if (!isRegexEntry(e)) continue;
    let re: RegExp;
    try {
      re = compileWholeRegex(e, '');
    } catch {
      continue;
    }
    const names = exempted(re, probes);
    if (names === undefined) continue;
    const at = `allow의 ${i + 1}번째 항목 정규식이`;
    if (names === null) throw new ConfigError(`${at} 어떤 값에 맞는지 확인하는 데 너무 오래 걸립니다. ${FIX}`);
    if (names[0] === '') throw new ConfigError(`${at} 빈 값에도 맞습니다(모든 부분을 생략할 수 있음). 대개 뜻한 것보다 훨씬 많은 값에 맞습니다. ${AFTER} ${FIX}`);
    if (names.length < BROAD_NAMES) continue;
    const shown = names.length > 4 ? `${names.slice(0, 4).join('·')} 등 ${names.length}가지` : names.join('·');
    throw new ConfigError(`${at} 너무 넓습니다: ${shown}에 모두 맞습니다. ${AFTER} ${FIX}`);
  }
}
