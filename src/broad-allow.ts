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
import { t } from '../hooks/i18n.mjs';

export interface Probe {
  /** What the refusal calls it, as a code hooks/text-ko.mjs names (a kind's name as the dashboard writes it, or a key format's). */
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
  { name: 'RRN', kind: 'RRN', values: [['900101-1123450', '주민등록번호 {}'], ['9001011123450', '주민등록번호 {}']] }, // i18n-ignore
  { name: 'CARD', kind: 'CARD', values: [['4000-1234-1234-1234', '카드 {}'], ['4000123412341234', '카드 {}']] }, // i18n-ignore
  { name: 'PHONE', kind: 'PHONE', values: [['010-2468-1357', '연락처 {}'], ['01024681357', '연락처 {}']] }, // i18n-ignore
  { name: 'BRN', kind: 'BRN', values: [['123-45-67891', '사업자등록번호 {}'], ['1234567891', '사업자등록번호 {}']] }, // i18n-ignore
  { name: 'BANK_ACCOUNT', kind: 'BANK_ACCOUNT', values: [['110-246-813579', '계좌번호 {}'], ['110246813579', '계좌번호 {}']] }, // i18n-ignore
  { name: 'PASSPORT', kind: 'PASSPORT', values: [['M24681357', '여권번호 {}']] }, // i18n-ignore
  { name: 'HEALTH_INS', kind: 'HEALTH_INS', values: [['1-2468135790', '건강보험증번호 {}'], ['12468135790', '건강보험증번호 {}']] }, // i18n-ignore
  { name: 'ECOM_REG', kind: 'ECOM_REG', values: [['2024-서울강남-01234', '통신판매업 신고번호 {}']] }, // i18n-ignore
  { name: 'DRIVER_LICENSE', kind: 'DRIVER_LICENSE', values: [['11-24-681357-91', '운전면허번호 {}'], ['HARRI' + '804172J99AB', 'driving licence {}']] }, // i18n-ignore
  { name: 'SSN', kind: 'SSN', values: [['536-22-8174', 'SSN {}'], ['536228174', 'SSN: {}']] },
  // By the SSN's name: one 3-2-4 shape, so a regex for it counts one name (BROAD_NAMES).
  { name: 'SSN', kind: 'ITIN', values: [['912-78-4410', 'ITIN {}']] },
  { name: 'EIN', kind: 'EIN', values: [['47-2093518', 'EIN {}']] },
  // Split in two so no whole one sits in the source (masked in a tool input once the rule runs).
  { name: 'MBI', kind: 'MBI', values: [['1EG4' + 'TE5MK72', 'Medicare {}']] },
  { name: 'AADHAAR', kind: 'AADHAAR', values: [['4739 1058' + ' 2622', 'Aadhaar {}'], ['473910' + '582622', 'Aadhaar: {}']] },
  { name: 'PAN', kind: 'PAN', values: [['BQZPK' + '4821M', 'PAN {}']] },
  { name: 'GSTIN', kind: 'GSTIN', values: [['27BQZCK4' + '821M1ZR', 'GSTIN {}']] },
  { name: 'EPIC', kind: 'EPIC', values: [['XKQ' + '4820193', 'Voter ID {}']] },
  { name: 'UPI', kind: 'UPI', values: [['rajkumar' + '@okicici', 'pay to {}']] },
  { name: 'NINO', kind: 'NINO', values: [['JM48' + '2106C', 'NI number {}'], ['JM 48 ' + '21 06 C', 'NI {}']] },
  { name: 'NHS', kind: 'NHS', values: [['943 476' + ' 5919', 'NHS number {}'], ['943476' + '5919', 'NHS: {}']] },
  { name: 'UTR', kind: 'UTR', values: [['30481' + '27596', 'UTR {}'], ['30481 ' + '27596', 'Unique Taxpayer Reference: {}']] },
  { name: 'VAT', kind: 'VAT', values: [['GB5839' + '10423', 'VAT {}']] },
  { name: 'TFN', kind: 'TFN', values: [['623 611' + ' 655', 'TFN {}'], ['623611' + '655', 'Tax File Number: {}']] },
  { name: 'ABN', kind: 'ABN', values: [['20 830 709' + ' 034', 'ABN {}'], ['20830709' + '034', 'ABN: {}']] },
  { name: 'MEDICARE', kind: 'MEDICARE', values: [['4870 75902' + ' 1', 'Medicare {}'], ['48707590' + '21', 'Medicare: {}']] },
  { name: 'IHI', kind: 'IHI', values: [['8003 6059' + ' 4257 4555', 'IHI {}'], ['80036059' + '42574555', 'IHI: {}']] },
  { name: 'SIN', kind: 'SIN', values: [['528 193' + ' 642', 'SIN {}'], ['528193' + '642', 'Social Insurance Number: {}']] },
  { name: 'BN', kind: 'BN', values: [['649201' + '753', 'BN {}'], ['715038' + '626', '{}RT0001']] },
  { name: 'HCN', kind: 'HCN', values: [['5738 291' + ' 045', 'OHIP {}'], ['904127' + '7356', 'PHN: {}'], ['TREM' + '8562' + '1512', 'RAMQ {}']] },
  { name: 'AWS_ACCOUNT', kind: 'AWS_ACCOUNT', values: [['246813579024', 'arn:aws:iam::{}:role/x']] },
  { name: 'EMAIL', kind: 'EMAIL', values: [['dev@corp.example.com', 'mail {}']] },
  { name: 'IP', kind: 'PRIVATE_IP', values: [['10.20.30.40', 'host {}']] },
  { name: 'IP', kind: 'PUBLIC_IP', values: [['93.184.216.34', 'host {}']] },
  { name: 'MAC', kind: 'MAC', values: [['3c:22:fb:9a:11:07', 'mac {}']] },
  { name: 'WALLET', kind: 'WALLET', values: [['0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', 'eth {}']] },
  { name: 'ADDRESS', kind: 'ADDRESS', values: [['서울특별시 강남구 시험로 12', '주소: {} 입니다']] }, // i18n-ignore
  { name: 'PLATE', kind: 'PLATE', values: [['12가3456', '차량 {}']] }, // i18n-ignore
  { name: 'HANDLE', kind: 'HANDLE', values: [['t.me/zentrox_dev', 'see https://{}']] },
  { name: 'PASSWORD', kind: 'SECRET', values: [['Hunter2x9q', 'DB_PASSWORD={}']] },
  // Split in two so no whole token sits in the source: GitHub push protection ignores gitleaks:allow.
  { name: 'AWS_KEY', kind: 'SECRET', values: [['AKIAZZZZQW' + 'ERTYUIOP12', 'key {}']] }, // gitleaks:allow
  { name: 'GITHUB_TOKEN', kind: 'SECRET', values: [['ghp_aB3dE5fG7hJ9kL1m' + 'N3pQ5rS7tU9vW1xY3zA5', 'key {}']] }, // gitleaks:allow
  { name: 'SLACK_TOKEN', kind: 'SECRET', values: [['xoxb-2468135790-24681357901' + '23-aBcDeFgHiJkLmNoPqRsTuVwX', 'key {}']] }, // gitleaks:allow
  { name: 'GOOGLE_KEY', kind: 'SECRET', values: [['AIzaSyA1bC2dE3fG4hI' + '5jK6lM7nO8pQ9rS0tU1v', 'key {}']] }, // gitleaks:allow
  { name: 'JWT', kind: 'SECRET', values: [['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.doz' + 'jgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'key {}']] }, // gitleaks:allow
  { name: 'HEX_KEY', kind: 'SECRET', values: [['f3a9c1e7b2d84a6f9c0e1b2a3d4c5e6f', 'api_key = "{}"']] }, // gitleaks:allow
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
 * The names (Probe codes) an allow regex would exempt, '' first when it matches the empty value;
 * null when it ran out of time; undefined when it cannot run (too large: V8 compiles on the first
 * run, and its error quotes the whole pattern, so it is not passed on; the Detector refuses it by place).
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
    if (names === null) throw new ConfigError(t('allow.slowCheck', i + 1));
    if (names[0] === '') throw new ConfigError(t('allow.empty', i + 1));
    if (names.length < BROAD_NAMES) continue;
    throw new ConfigError(t('allow.broad', i + 1, names));
  }
}
