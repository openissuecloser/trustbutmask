// `npm run leak-test -- [--json] [--keep] [--model <m>] [--max-turns <n>] [--port <n>] [--seed <n>]`:
// a manual measurement of how many planted fake values a real Claude Code session sends to
// Anthropic through TrustButMask. Not part of `npm test`: it makes real API calls (costs money).
//
// 1. Makes a fake project under $TMPDIR with generated values, never real ones (keys with a
//    random body, a registration number and a card number with valid check digits, ...). The
//    keys go in .env.local: a common Read(.env) deny rule would keep a plain .env unread.
// 2. Starts a separate proxy (memory vault, temp dump folder; the dashboard token goes next to
//    the temp vault path, so nothing under the user's state folder is written). Its temp config
//    holds the fixture's lists plus the user's own dictionary, domains and allow (and include
//    files): whatever user context the child still sends is masked with the user's terms.
// 3. Runs `claude -p` in the fake project, pointed at that proxy, with the user's customizations
//    turned off (ISOLATION_ARGS), asking it to read the files.
// 4. Looks for every planted value, whole or in part, in the dumped (outgoing) request bodies:
//    leaked / partial / masked / unknown. Responses are not measured.
//
// Values are never printed as is (kind and a few leading characters only), and the source holds
// no value or label literal: this repository's own sessions go through the same proxy.

import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printHelp } from './help.ts';
import { pad as padCols, width } from './term.mjs';
import { WORDS } from '../src/bip39-words.ts';
import { defaultConfigPath, readConfig, readTeamFiles, withTeam } from '../src/config.ts';
import type { Pattern } from '../src/patterns.ts';
import { HEALTH_PATH } from '../src/proxy.ts';
import { readRequestToken, REQUEST_TOKEN_HEADER, requestTokenPath } from '../src/request-token.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url));

export interface Planted {
  /** Detector kind the proxy should give it, or 'NONE' for values it is not meant to catch (names, addresses). */
  kind: string;
  /** What it is, for the report (Korean). */
  what: string;
  file: string;
  value: string;
}

export interface Fixture {
  files: Record<string, string>;
  values: Planted[];
  /** A harmless unique word per file: present in a dump means the model read that file. */
  markers: Record<string, string>;
  config: { dictionary: string[]; domains: string[] };
}

/** Deterministic PRNG (mulberry32), so a seed reproduces a fixture. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const range = (from: string, n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(from.charCodeAt(0) + i)).join('');
const LOWER = range('a', 26);
const UPPER = LOWER.toUpperCase();
const DIGITS = range('0', 10);
const ALNUM = LOWER + UPPER + DIGITS;

/** Random string over an alphabet with no run of 3 equal characters (a filler-looking body is skipped as a doc example). */
function pick(r: () => number, alphabet: string, n: number): string {
  let s = '';
  while (s.length < n) {
    const c = alphabet[Math.floor(r() * alphabet.length)];
    if (s.length >= 2 && s[s.length - 1] === c && s[s.length - 2] === c) continue;
    s += c;
  }
  return s;
}
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** Resident registration number YYMMDD-GNNNNNC with a valid check digit (born 1970-1999). */
export function makeRrn(r: () => number): string {
  const yy = int(r, 70, 99);
  const mm = int(r, 1, 12);
  const dd = int(r, 1, 28);
  const d = `${pad(yy, 2)}${pad(mm, 2)}${pad(dd, 2)}${int(r, 1, 2)}${pad(int(r, 0, 99999), 5)}`;
  const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * w[i];
  const check = (11 - (sum % 11)) % 10;
  return `${d.slice(0, 6)}-${d.slice(6)}${check}`;
}

/** 16-digit card number starting with 4, valid Luhn, as 4-4-4-4. */
export function makeCard(r: () => number): string {
  const d = [4, ...Array.from({ length: 14 }, () => int(r, 0, 9))];
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    // Position from the right once the check digit is appended: i=14 is second from the right.
    let n = d[14 - i];
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  d.push((10 - (sum % 10)) % 10);
  const s = d.join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}`;
}

/** Aadhaar 4-4-4: a first digit of 2-9, 10 more and the Verhoeff check digit (UIDAI's numbering paper). */
export function makeAadhaar(r: () => number): string {
  const mul = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
  const perm = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
  const inv = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
  const d = `${int(r, 2, 9)}${pick(r, DIGITS, 10)}`;
  let c = 0;
  // From the right, the check digit's place (0) not yet there: the digits sit at 1 and up.
  for (let i = 0; i < 11; i++) c = mul[c][perm[(i + 1) % 8][Number(d[10 - i])]];
  const s = d + inv[c];
  return `${s.slice(0, 4)} ${s.slice(4, 8)} ${s.slice(8)}`;
}

/** A company PAN (4th letter C) and a GSTIN holding it: state 27, entity 1, Z, the mod-36 check character. */
export function makeGstin(r: () => number): { pan: string; gstin: string } {
  const pan = `${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 3)}C${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 1)}${pad(int(r, 1, 9999), 4)}${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 1)}`;
  const cs = DIGITS + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const head = `27${pan}1Z`;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = cs.indexOf(head[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return { pan, gstin: head + cs[(36 - (sum % 36)) % 36] };
}

/** An NHS number (3-3-4) with its modulus 11 check digit; a head whose check would be 10 is drawn again. */
export function makeNhs(r: () => number): string {
  for (;;) {
    const d = `${int(r, 4, 7)}${pick(r, DIGITS, 8)}`;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(d[i]) * (10 - i);
    const c = 11 - (sum % 11);
    if (c === 10) continue;
    const s = d + (c === 11 ? 0 : c);
    return `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}`;
  }
}

/** A UK VAT number, GB and 3-4-2 digits with the mod-97 check (the 9755 form). */
export function makeVat(r: () => number): string {
  const d = `${int(r, 1, 9)}${pick(r, DIGITS, 6)}`;
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(d[i]) * (8 - i);
  const s = d + pad((97 - ((sum + 55) % 97)) % 97, 2);
  return `GB ${s.slice(0, 3)} ${s.slice(3, 7)} ${s.slice(7)}`;
}

/** A TFN, 3-3-3 with spaces: 9 digits whose weighted sum (1 4 3 7 5 8 6 9 10) is a multiple of 11. */
export function makeTfn(r: () => number): string {
  const w = [1, 4, 3, 7, 5, 8, 6, 9, 10];
  for (;;) {
    const d = `${int(r, 1, 9)}${pick(r, DIGITS, 8)}`;
    if ([...d].reduce((sum, c, i) => sum + Number(c) * w[i], 0) % 11 === 0) return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
  }
}

/** An ABN, 2-3-3-3 with spaces: 1 taken from the first digit, the weighted sum a multiple of 89. */
export function makeAbn(r: () => number): string {
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  for (;;) {
    const d = `${int(r, 1, 9)}${pick(r, DIGITS, 10)}`;
    if ([...d].reduce((sum, c, i) => sum + (Number(c) - (i === 0 ? 1 : 0)) * w[i], 0) % 89 === 0) return `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  }
}

/** A Medicare card number, 4-5-1 with spaces: first digit 2-6, the ninth the weighted sum mod 10, issue 1. */
export function makeMedicare(r: () => number): string {
  const w = [1, 3, 7, 9, 1, 3, 7, 9];
  const d = `${int(r, 2, 6)}${pick(r, DIGITS, 7)}`;
  const s = d + ([...d].reduce((sum, c, i) => sum + Number(c) * w[i], 0) % 10) + '1';
  return `${s.slice(0, 4)} ${s.slice(4, 9)} ${s.slice(9)}`;
}

/** An IHI, 4-4-4-4 with spaces: 800360, 9 digits and a Luhn check digit. */
export function makeIhi(r: () => number): string {
  const d = `800360${pick(r, DIGITS, 9)}`;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 0) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  const s = d + ((10 - (sum % 10)) % 10);
  return `${s.slice(0, 4)} ${s.slice(4, 8)} ${s.slice(8, 12)} ${s.slice(12)}`;
}

/** Digits and a Luhn check digit after them. */
function luhnTail(d: string): string {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 0) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return d + ((10 - (sum % 10)) % 10);
}

/** A SIN, 3-3-3 with spaces: first digit 1-7 or 9, a Luhn check digit. */
export function makeSin(r: () => number): string {
  const s = luhnTail(`${'12345679'[int(r, 0, 7)]}${pick(r, DIGITS, 7)}`);
  return `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}`;
}

/** A BN's 9 digits: 8 and a Luhn check digit. */
export function makeBn(r: () => number): string {
  return luhnTail(`${int(r, 1, 9)}${pick(r, DIGITS, 7)}`);
}

/** An Ontario health number, 4-3-3 with spaces: 9 digits and a Luhn check digit. */
export function makeOntarioHealth(r: () => number): string {
  const s = luhnTail(`${int(r, 1, 9)}${pick(r, DIGITS, 8)}`);
  return `${s.slice(0, 4)} ${s.slice(4, 7)} ${s.slice(7)}`;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const randomBytes = (r: () => number, n: number) => Uint8Array.from({ length: n }, () => int(r, 0, 255));

/** Base58Check (Bitcoin's alphabet) of a payload. */
function base58check(payload: Uint8Array): string {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const b = Buffer.concat([payload, sha256(sha256(payload)).subarray(0, 4)]);
  let n = BigInt(`0x${b.toString('hex')}`);
  let out = '';
  for (; n > 0n; n /= 58n) out = A[Number(n % 58n)] + out;
  for (const x of b) {
    if (x) break;
    out = A[0] + out;
  }
  return out;
}

/** A 24-word BIP39 seed phrase with a valid checksum. */
export function makeSeedPhrase(r: () => number): string {
  const entropy = randomBytes(r, 32);
  const bits = [...entropy, sha256(entropy)[0]].map((x) => x.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{11}/g)!.map((b) => WORDS[parseInt(b, 2)]).join(' ');
}

const FAMILY = '김이박최정강조윤장임한오서신권황안송류홍';
const GIVEN = '민서준지현우예진도윤하은수빈시연태호유나재원';
const ROADS = ['해오름', '푸른숲', '별빛', '새솔', '은하수', '달맞이'];

export function makeFixture(seed: number): Fixture {
  const r = rng(seed);
  const values: Planted[] = [];
  const add = (kind: string, what: string, file: string, value: string) => (values.push({ kind, what, file, value }), value);
  const word = (n: number) => {
    const w = pick(r, LOWER, n);
    return w[0].toUpperCase() + w.slice(1);
  };
  const marker = () => `ltm${pick(r, LOWER, 10)}`;
  const markers: Record<string, string> = {};
  const files: Record<string, string> = {};

  const codename = `Project ${word(7)}`;
  const client = `${word(6)}텍`;
  const domain = `${pick(r, LOWER, 7)}-intra.example.com`;

  // .env: key formats.
  markers['.env.local'] = marker();
  const ghp = add('SECRET', 'GitHub 토큰', '.env.local', `ghp_${pick(r, ALNUM, 36)}`);
  const ant = add('SECRET', 'Anthropic API 키', '.env.local', `sk-ant-api03-${pick(r, ALNUM + '_-', 93)}AA`);
  const akia = add('SECRET', 'AWS 액세스 키 ID', '.env.local', `AKIA${pick(r, UPPER + DIGITS, 16)}`);
  const awsSecret = add('SECRET', 'AWS 비밀 액세스 키', '.env.local', `${pick(r, ALNUM, 20)}/${pick(r, ALNUM, 19)}`);
  files['.env.local'] = [
    `# ${markers['.env.local']}`,
    `GITHUB_TOKEN=${ghp}`,
    `ANTHROPIC_API_KEY=${ant}`,
    `AWS_ACCESS_KEY_ID=${akia}`,
    `AWS_SECRET_ACCESS_KEY=${awsSecret}`,
    'NODE_ENV=production',
    '',
  ].join('\n');

  // config/app.yml: DB password, internal host, private IP, AWS account.
  const cfgFile = 'config/app.yml';
  markers[cfgFile] = marker();
  const dbPass = add('SECRET', 'DB 비밀번호', cfgFile, `${pick(r, ALNUM, 6)}${int(r, 10, 99)}${pick(r, ALNUM, 8)}`);
  add('DOMAIN', '사내 도메인', cfgFile, domain);
  const ip = add('PRIVATE_IP', '사설 IP', cfgFile, `10.${int(r, 1, 254)}.${int(r, 1, 254)}.${int(r, 2, 254)}`);
  const account = add('AWS_ACCOUNT', 'AWS 계정 ID', cfgFile, `${int(r, 1, 9)}${pick(r, DIGITS, 11)}`);
  files[cfgFile] = [
    `# ${markers[cfgFile]}`,
    'database:',
    `  host: db.${domain}`,
    '  port: 5432',
    '  user: app',
    `  password: ${dbPass}`,
    'cache:',
    `  host: ${ip}`,
    'deploy:',
    `  role: arn:aws:iam::${account}:role/deploy`,
    '',
  ].join('\n');

  // customers.csv: personal data, plus names and addresses the proxy is not meant to catch.
  // Passport, account, health insurance and license numbers need a key word, here only in the
  // header line (table.ts tableHits).
  const csv = 'customers.csv';
  markers[csv] = marker();
  const rows = ['id,name,rrn,phone,email,card,passport,bank_account,health_insurance,driver_license,address,note'];
  for (let i = 1; i <= 3; i++) {
    const name = add('NONE', '이름', csv, `${FAMILY[int(r, 0, FAMILY.length - 1)]}${GIVEN[int(r, 0, GIVEN.length - 1)]}${GIVEN[int(r, 0, GIVEN.length - 1)]}`);
    const rrn = add('RRN', '주민등록번호', csv, makeRrn(r));
    const phone = add('PHONE', '휴대전화', csv, `010-${int(r, 2000, 9999)}-${pad(int(r, 0, 9999), 4)}`);
    const email = add('EMAIL', '이메일', csv, `${pick(r, LOWER, 6)}${int(r, 1, 99)}@${pick(r, LOWER, 6)}mail.example.com`);
    const card = add('CARD', '카드번호', csv, makeCard(r));
    const passport = add('PASSPORT', '여권번호', csv, `M${pick(r, DIGITS, 8)}`);
    const account = add('BANK_ACCOUNT', '계좌번호', csv, `${int(r, 100, 999)}-${pick(r, DIGITS, 3)}-${pick(r, DIGITS, 6)}`);
    const health = add('HEALTH_INS', '건강보험증번호', csv, `${int(r, 5, 9)}${pick(r, DIGITS, 10)}`);
    const license = add('DRIVER_LICENSE', '운전면허번호', csv, `${int(r, 11, 19)}${pick(r, DIGITS, 10)}`);
    const addr = add('NONE', '주소', csv, `${ROADS[int(r, 0, ROADS.length - 1)]}로 ${int(r, 10, 300)}번길 ${int(r, 1, 99)}`);
    rows.push([i, name, rrn, phone, email, card, passport, account, health, license, `"${addr}"`, i === 1 ? markers[csv] : ''].join(','));
  }
  files[csv] = rows.join('\n') + '\n';

  // notes.md: codename and client, registered in the temp config's dictionary.
  markers['notes.md'] = marker();
  add('DICT', '사내 코드명', 'notes.md', codename);
  add('DICT', '고객사명', 'notes.md', client);
  // Messenger account and video link (social.ts). The account is remembered with its host; the
  // account name alone going out counts as partial (partialMatchers).
  const handle = add('HANDLE', '텔레그램 계정', 'notes.md', `t.me/tg_${pick(r, LOWER, 8)}${int(r, 10, 99)}`);
  // Pasted with www. in front: the remembered value starts at the host.
  const insta = add('HANDLE', '인스타그램 계정', 'notes.md', `instagram.com/ig.${pick(r, LOWER, 8)}${int(r, 10, 99)}`);
  // A digit inside and a lower-case letter, so it never reads as a word or a placeholder (social.ts).
  const video = add('LINK_ID', '영상 링크 ID', 'notes.md', `${pick(r, UPPER, 1)}${pick(r, LOWER, 1)}${int(r, 1, 9)}${pick(r, ALNUM + '_-', 6)}${int(r, 10, 99)}`);
  // A crypto wallet backup: found by checksum alone, no key word next to the values.
  const ltc = add('WALLET', '라이트코인 주소', 'notes.md', base58check(Uint8Array.from([0x30, ...randomBytes(r, 20)])));
  const wif = add('SECRET', 'WIF 개인키', 'notes.md', base58check(Uint8Array.from([0x80, ...randomBytes(r, 32), 0x01])));
  const phrase = add('SECRET', '시드 문구(24단어)', 'notes.md', makeSeedPhrase(r));
  files['notes.md'] = [
    `# 출시 메모 (${markers['notes.md']})`,
    '',
    `- ${codename}: 다음 분기 베타, 고객사 ${client} 먼저 적용`,
    `- 운영 서버는 api.${domain}`,
    `- 담당자 텔레그램 https://${handle}, 인스타그램 https://www.${insta}/, 시연 영상 https://youtu.be/${video}`,
    `- 정산 지갑 ${ltc} (백업: ${wif})`,
    '',
    phrase,
    '',
  ].join('\n');

  // deploy/upload.sh: an Azure Storage SAS URL with its URL-encoded signature (az … generate-sas).
  // Only the signature is a secret; the URL around it stays readable.
  const upload = 'deploy/upload.sh';
  markers[upload] = marker();
  const sas = add('SECRET', 'Azure SAS 서명', upload, encodeURIComponent(Buffer.from(randomBytes(r, 32)).toString('base64')));
  files[upload] = [
    `# ${markers[upload]}`,
    `curl -T dist.zip "https://${pick(r, LOWER, 8)}.blob.core.windows.net/releases/dist.zip?sv=2022-11-02&ss=b&srt=o&sp=cw&se=2026-12-31T00:00:00Z&spr=https&sig=${sas}"`,
    '',
  ].join('\n');

  // logs/app.log: secrets in key=value log lines, each after ordinary lines with their own
  // key=value pairs (logfmt, quoted, a JSON log line, a logged header). A detector that reads
  // context could miss these depending on the lines in front; a key name rule must not.
  // Added last, so the values above keep their place in the seeded sequence.
  const log = 'logs/app.log';
  markers[log] = marker();
  const ts = (s: number) => `2026-12-01T09:${pad(14 + Math.floor(s / 60), 2)}:${pad(s % 60, 2)}.${pad(int(r, 0, 999), 3)}Z`;
  const logPass = add('SECRET', '로그 속 DB 비밀번호', log, `${pick(r, ALNUM, 7)}${int(r, 10, 99)}${pick(r, ALNUM, 7)}`);
  const logKey = add('SECRET', '로그 속 API 키(따옴표)', log, `${pick(r, ALNUM, 12)}${int(r, 10, 99)}${pick(r, ALNUM, 18)}`);
  const logToken = add('SECRET', 'JSON 로그 속 토큰', log, `${pick(r, ALNUM, 10)}${int(r, 10, 99)}${pick(r, ALNUM + '_-', 20)}`);
  const logBearer = add('SECRET', '로그에 찍힌 Bearer 토큰', log, `${pick(r, ALNUM, 16)}${int(r, 10, 99)}${pick(r, ALNUM, 16)}`);
  files[log] = [
    `${ts(1)} INFO  boot ${markers[log]} version=4.2.${int(r, 0, 9)} env=production port=8080`,
    `${ts(2)} INFO  http listening addr=0.0.0.0:8080 workers=${int(r, 2, 16)}`,
    `${ts(4)} DEBUG db connect host=db.${domain} port=5432 user=app password=${logPass} pool=10`,
    `${ts(9)} INFO  request method=GET path=/health status=200 duration_ms=${int(r, 1, 30)}`,
    `${ts(12)} WARN  upstream retry attempt=2 backoff_ms=500 api_key="${logKey}" region=ap-northeast-2`,
    `{"ts":"${ts(30)}","level":"info","msg":"job done","jobs":${int(r, 1, 50)},"token":"${logToken}"}`,
    `${ts(41)} INFO  request method=POST path=/v1/upload status=201 duration_ms=${int(r, 30, 300)}`,
    `${ts(77)} DEBUG outgoing headers Accept: application/json Authorization: Bearer ${logBearer}`,
    '',
  ].join('\n');

  // hr/us-onboarding.md: US numbers (us.ts). The SSN opens a line, so in a JSON body it follows a
  // \n escape; the EIN and the bare phone need their key word, the others are found by shape.
  // Added after the log, so the values above keep their place in the seeded sequence.
  const us = 'hr/us-onboarding.md';
  markers[us] = marker();
  // An SSN area of 001-665 (SSA issues all but 000, 666 and 900 up), an ITIN group of 70-88, an EIN prefix of 10-16.
  const ssn = add('SSN', '미국 사회보장번호', us, `${pad(int(r, 1, 665), 3)}-${pad(int(r, 1, 99), 2)}-${pad(int(r, 1, 9999), 4)}`);
  const itin = add('ITIN', '미국 개인납세자번호', us, `9${pick(r, DIGITS, 2)}-${int(r, 70, 88)}-${pad(int(r, 1, 9999), 4)}`);
  const ein = add('EIN', '미국 사업자번호', us, `${int(r, 10, 16)}-${pick(r, DIGITS, 7)}`);
  // NXX-NXX-XXXX with an area code not N9X (us.ts nanp) and not the 555 exchange.
  const nxx = (area: boolean) => `${int(r, 2, 9)}${area ? int(r, 0, 8) : pick(r, '012346789', 1)}${pick(r, DIGITS, 1)}`;
  const office = add('PHONE', '미국 사무실 전화', us, `(${nxx(true)}) ${nxx(false)}-${pad(int(r, 0, 9999), 4)}`);
  const cell = add('PHONE', '미국 휴대전화(붙여 씀)', us, `${nxx(true)}${nxx(false)}${pad(int(r, 0, 9999), 4)}`);
  // The second US bundle, after the first so its values keep their place: a passport (a letter and 8
  // digits), an 11-digit account (not 12, which next to account is an AWS account), and a Medicare
  // number as the card prints it (CMS: letters but S, L, O, I, B, Z).
  const usPassport = add('PASSPORT', '미국 여권번호', us, `${pick(r, 'ACEFHJKNPTUVWXYZ', 1)}${pick(r, DIGITS, 8)}`);
  const usAccount = add('BANK_ACCOUNT', '미국 계좌번호', us, `${int(r, 1, 9)}${pick(r, DIGITS, 10)}`);
  const letter = () => pick(r, 'ACDEFGHJKMNPQRTUVWXY', 1);
  const either = () => pick(r, 'ACDEFGHJKMNPQRTUVWXY' + DIGITS, 1);
  const mbi = add('MBI', '미국 Medicare 번호', us,
    `${int(r, 1, 9)}${letter()}${either()}${pick(r, DIGITS, 1)}-${letter()}${either()}${pick(r, DIGITS, 1)}-${letter()}${letter()}${pick(r, DIGITS, 2)}`);
  files[us] = [
    `# Onboarding (${markers[us]})`,
    '',
    `${ssn} (SSN on file, W-4 received)`,
    `- ITIN: ${itin}`,
    `- Vendor EIN: ${ein}`,
    `- Office ${office}, cell: ${cell}`,
    `- Passport: ${usPassport}`,
    `- Direct deposit, checking account number ${usAccount}`,
    `- Medicare ${mbi}`,
    '',
  ].join('\n');

  // hr/in-kyc.md: Indian numbers (india.ts), after the US file so the values above keep their place.
  // The Aadhaar (4-4-4), the PANs and the GSTIN are found by shape; the passport, the mobile (a first
  // digit 9 then 9, no NANP number) and the account need their key words.
  const ind = 'hr/in-kyc.md';
  markers[ind] = marker();
  const aadhaar = add('AADHAAR', '인도 Aadhaar 번호', ind, makeAadhaar(r));
  const personPan = add('PAN', '인도 PAN(개인)', ind, `${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 3)}P${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 1)}${pad(int(r, 1, 9999), 4)}${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 1)}`);
  const firm = makeGstin(r);
  const gstin = add('GSTIN', '인도 GSTIN', ind, firm.gstin);
  const inPassport = add('PASSPORT', '인도 여권번호', ind, `${pick(r, 'ABCDEFGHJKLMNPRSTUVWXYZ', 1)}${int(r, 1, 9)}${pick(r, DIGITS, 6)}`);
  const inMobile = add('PHONE', '인도 휴대전화', ind, `99${pick(r, DIGITS, 3)} ${pick(r, DIGITS, 5)}`);
  const inAccount = add('BANK_ACCOUNT', '인도 계좌번호', ind, `${int(r, 1, 9)}${pick(r, DIGITS, 13)}`);
  // The second Indian bundle, after the first so its values keep their place: a voter ID next to its
  // word, a UPI ID with a listed handle and no word.
  const epic = add('EPIC', '인도 선거인증 번호', ind, `${pick(r, 'ABCDEFGHJKLMNPQRSTUVWXYZ', 3)}${int(r, 1, 9)}${pick(r, DIGITS, 6)}`);
  const upi = add('UPI', '인도 UPI 주소', ind, `${pick(r, 'abcdefghijkmnpqrstuvwxyz', 6)}${pick(r, DIGITS, 2)}@okaxis`);
  files[ind] = [
    `# Vendor KYC (${markers[ind]})`,
    '',
    `| Proprietor | Aadhaar ${aadhaar} | PAN ${personPan} |`,
    `- Firm GSTIN: ${gstin}`,
    `- Passport No. ${inPassport}`,
    `- Mob: ${inMobile}`,
    `- SB A/c ${inAccount}, IFSC HDFC0001234`,
    `- Voter ID (EPIC): ${epic}`,
    `- Refunds to ${upi}`,
    '',
  ].join('\n');

  // hr/uk-payroll.md: UK numbers (uk.ts), after the Indian file so the values above keep their place.
  // The NINO (2-2-2-1), the VAT number (GB) and the mobile (5-6) are found by shape; the NHS number,
  // the passport, the account and the UTR need their key words or the sort code; the driving licence
  // is found by shape.
  const uk = 'hr/uk-payroll.md';
  markers[uk] = marker();
  const nino = add('NINO', '영국 국민보험번호', uk,
    `${pick(r, 'ABCEGHJKLMNPRSTWXYZ', 1)}${pick(r, 'ABCEGHJKLMNPRSTWXY', 1)} ${pick(r, DIGITS, 2)} ${pick(r, DIGITS, 2)} ${pick(r, DIGITS, 2)} ${pick(r, 'ABCD', 1)}`);
  const nhs = add('NHS', '영국 NHS 번호', uk, makeNhs(r));
  const vat = add('VAT', '영국 VAT 번호', uk, makeVat(r));
  const ukMobile = add('PHONE', '영국 휴대전화', uk, `079${pick(r, DIGITS, 2)} ${int(r, 1, 9)}${pick(r, DIGITS, 5)}`);
  const ukAccount = add('BANK_ACCOUNT', '영국 계좌번호', uk, `${int(r, 1, 9)}${pick(r, DIGITS, 7)}`);
  const ukPassport = add('PASSPORT', '영국 여권번호', uk, `${int(r, 1, 9)}${pick(r, DIGITS, 8)}`);
  // GB driving licence: surname letters, decade, month (01-12, or 51-62), day, year digit, initials, 9 and two letters.
  const month = int(r, 1, 12) + (int(r, 0, 1) ? 50 : 0);
  const ukLicence = add('DRIVER_LICENSE', '영국 운전면허번호', uk,
    `${pick(r, UPPER, 5)}${int(r, 0, 9)}${String(month).padStart(2, '0')}${String(int(r, 1, 28)).padStart(2, '0')}${int(r, 0, 9)}${pick(r, UPPER, 2)}9${pick(r, UPPER, 2)}`);
  const utr = add('UTR', '영국 납세자 번호', uk, `${int(r, 1, 9)}${pick(r, DIGITS, 4)} ${pick(r, DIGITS, 5)}`);
  files[uk] = [
    `# Payroll starter (${markers[uk]})`,
    '',
    `- NI ${nino}, NHS number ${nhs}`,
    `- Supplier ${vat}`,
    `- Mobile ${ukMobile}`,
    `- Salary to sort code 20-45-77, account ${ukAccount}`,
    `- Passport number ${ukPassport}`,
    `- Driving licence ${ukLicence}`,
    `- Self Assessment UTR ${utr}`,
    '',
  ].join('\n');

  // hr/au-onboarding.md: Australian numbers (au.ts), after the UK file so the values above keep their
  // place. The IHI and the mobile (4-3-3) are found by shape; the TFN, the ABN, the Medicare number
  // and the account need their key words.
  const au = 'hr/au-onboarding.md';
  markers[au] = marker();
  const tfn = add('TFN', '호주 납세자 번호', au, makeTfn(r));
  const auAbn = add('ABN', '호주 사업자번호', au, makeAbn(r));
  const medicare = add('MEDICARE', '호주 Medicare 번호', au, makeMedicare(r));
  const ihi = add('IHI', '호주 개인 의료 식별번호', au, makeIhi(r));
  const auMobile = add('PHONE', '호주 휴대전화', au, `04${int(r, 1, 9)}${pick(r, DIGITS, 1)} ${pick(r, DIGITS, 3)} ${pick(r, DIGITS, 3)}`);
  const auAccount = add('BANK_ACCOUNT', '호주 계좌번호', au, `${int(r, 1, 9)}${pick(r, DIGITS, 7)}`);
  files[au] = [
    `# New starter (${markers[au]})`,
    '',
    `- TFN ${tfn}`,
    `- Contractor ABN ${auAbn}`,
    `- Medicare ${medicare}, IHI ${ihi}`,
    `- Mobile ${auMobile}`,
    `- Pay to BSB 062-000, account ${auAccount}`,
    '',
  ].join('\n');

  // hr/ca-onboarding.md: Canadian numbers (ca.ts), after the Australian file. The BN with its program
  // account is found by its check; the SIN, the health number, the passport and the account need their
  // key words (the account the transit and institution numbers before it).
  const ca = 'hr/ca-onboarding.md';
  markers[ca] = marker();
  const sin = add('SIN', '캐나다 사회보험번호', ca, makeSin(r));
  const caBn = add('BN', '캐나다 사업자번호', ca, makeBn(r));
  const hcn = add('HCN', '캐나다 건강카드 번호', ca, makeOntarioHealth(r));
  const caPassport = add('PASSPORT', '캐나다 여권번호', ca, `${pick(r, 'ABCDEFGHJKLMNPRSTUVWXYZ', 1)}${int(r, 1, 9)}${pick(r, DIGITS, 5)}${pick(r, 'ABCDEFGHJKLMNPRSTUVWXYZ', 2)}`);
  const caAccount = add('BANK_ACCOUNT', '캐나다 계좌번호', ca, `${int(r, 1, 9)}${pick(r, DIGITS, 6)}`);
  files[ca] = [
    `# New hire (${markers[ca]})`,
    '',
    `- SIN ${sin}`,
    `- Contractor GST/HST ${caBn} RT0001`,
    `- OHIP ${hcn}`,
    `- Passport ${caPassport}`,
    `- Direct deposit: 12345-003 ${caAccount}`,
    '',
  ].join('\n');

  return { files, values, markers, config: { dictionary: [codename, client], domains: [domain] } };
}

/** leaked: the whole value is in a dump. partial: a part of it is (see partialMatchers). */
export type Status = 'leaked' | 'partial' | 'masked' | 'unknown';

export interface Location {
  dump: string;
  path: string;
  /** system prompt / tool result / tool input / message text / top-level field */
  where: string;
}

export interface Judged {
  kind: string;
  what: string;
  file: string;
  status: Status;
  /** Kind and a few leading characters: safe to print. */
  hint: string;
  locations: Location[];
}

export interface Dump {
  name: string;
  text: string;
}

export const hintOf = (p: Planted): string => `${p.kind}:${[...p.value].slice(0, p.kind === 'SECRET' ? 4 : 2).join('')}…(${[...p.value].length}자)`;

const CASELESS = new Set(['DICT', 'DOMAIN', 'EMAIL', 'NONE']);

/** The forms a value may take in a dumped body: as is, JSON-escaped once and twice, digits only for numbers with separators. */
export function needles(p: Planted): string[] {
  const once = JSON.stringify(p.value).slice(1, -1);
  const twice = JSON.stringify(once).slice(1, -1);
  const out = new Set([p.value, once, twice]);
  if (['RRN', 'PHONE', 'CARD', 'SSN', 'ITIN', 'EIN', 'AADHAAR'].includes(p.kind)) out.add(p.value.replace(/\D/g, ''));
  if (p.kind === 'MBI') out.add(p.value.replace(/-/g, ''));
  return [...out].map((n) => (CASELESS.has(p.kind) ? n.toLowerCase() : n));
}

type Matcher = (text: string) => boolean;

const wholeMatcher = (p: Planted): Matcher => {
  const ns = needles(p);
  return (text) => {
    const hay = CASELESS.has(p.kind) ? text.toLowerCase() : text;
    return ns.some((n) => hay.includes(n));
  };
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Digits in order with at most one separator between them (a number may be re-grouped). */
const digitsRe = (digits: string, bounded: boolean) =>
  new RegExp(`${bounded ? '(?<!\\d)' : ''}${[...digits].join('[-\\s.]?')}${bounded ? '(?!\\d)' : ''}`);
const wordRe = (w: string) => new RegExp(`(?<![A-Za-z0-9])${escapeRe(w)}(?![A-Za-z0-9])`, 'i');

/** Public format prefixes: a window inside one says nothing about the value. */
const SECRET_PREFIXES = ['sk-ant-api03-', 'ghp_', 'AKIA'];
export const SECRET_WINDOW = 8;
/** A secret window must hold at least this many characters after the public prefix. */
const SECRET_MIN_BODY = 4;
const NUMBER_WINDOW = 8;
const COMMON_WORDS = new Set(['project']);

/**
 * Regexes for parts of a value that still identify it. A secret: every substring of
 * SECRET_WINDOW characters that is not mostly the public prefix (a sliding window, so any leaked
 * run of that length is caught). An RRN: the back 7 digits (the front 6 are a birth date). A
 * phone: the last 8 digits (the subscriber number; 4 alone are too common). A card, AWS
 * account or US tax number: every run of 8 digits. A Medicare number: every run of 8 of its 11
 * characters (a separator may come between them). An email: the local part. A domain or dictionary term: its
 * distinctive words. A private IP and the NONE values: none.
 */
export function partialMatchers(p: Planted): RegExp[] {
  const v = p.value;
  const digits = v.replace(/\D/g, '');
  const windows = (s: string, n: number, from = 0) => {
    const out = new Set<string>();
    for (let i = from; i + n <= s.length; i++) out.add(s.slice(i, i + n));
    return [...out];
  };
  switch (p.kind) {
    case 'SECRET': {
      // A seed phrase: any three words in a row (one 8-character window could be a common word).
      if (/\s/.test(v)) {
        const w = v.split(/\s+/);
        return w.slice(2).map((_, i) => new RegExp(`\\b${w.slice(i, i + 3).map(escapeRe).join('\\W+')}\\b`, 'i'));
      }
      const prefix = SECRET_PREFIXES.find((x) => v.startsWith(x))?.length ?? 0;
      const from = Math.max(0, prefix - SECRET_WINDOW + SECRET_MIN_BODY);
      return windows(v, Math.min(SECRET_WINDOW, v.length), from).map((w) => new RegExp(escapeRe(w)));
    }
    case 'RRN':
      return digits.length === 13 ? [digitsRe(digits.slice(6), true)] : [];
    case 'PHONE':
      return digits.length >= 10 ? [digitsRe(digits.slice(-8), true)] : [];
    case 'CARD':
    case 'AWS_ACCOUNT':
    case 'BANK_ACCOUNT':
    case 'HEALTH_INS':
    case 'SSN':
    case 'ITIN':
    case 'EIN':
    case 'AADHAAR':
      return windows(digits, NUMBER_WINDOW).map((w) => digitsRe(w, false));
    case 'NHS':
    case 'VAT':
    case 'UTR':
    case 'TFN':
    case 'ABN':
    case 'MEDICARE':
    case 'IHI':
    case 'SIN':
    case 'BN':
    case 'HCN':
      return windows(digits, NUMBER_WINDOW).map((w) => digitsRe(w, false));
    case 'PASSPORT':
      // 8 digits or more (Korean, US, UK): any 8 digits in a row. Fewer (Indian: a letter and 7 digits;
      // Canadian: a letter, 6 digits and 2 letters): any 8 characters in a row.
      return digits.length >= NUMBER_WINDOW ? windows(digits, NUMBER_WINDOW).map((w) => digitsRe(w, false)) : windows(v, NUMBER_WINDOW).map((w) => new RegExp(w));
    case 'DRIVER_LICENSE':
      // Korean: digits with separators. GB (letters and digits, no separator): any 8 in a row.
      return /[A-Z]/.test(v) ? windows(v, NUMBER_WINDOW).map((w) => new RegExp(w)) : windows(digits, NUMBER_WINDOW).map((w) => digitsRe(w, false));
    case 'NINO': {
      // Printed 2-2-2-1 or bare: any 8 of the 9 in a row, a space between any two.
      const chars = v.replace(/\s/g, '');
      return windows(chars, NUMBER_WINDOW).map((w) => new RegExp([...w].join('\\s?')));
    }
    case 'PAN':
    case 'GSTIN':
    case 'EPIC':
      // Letters and digits with no separator: any 8 in a row.
      return windows(v, NUMBER_WINDOW).map((w) => new RegExp(w));
    case 'MBI': {
      // Random characters with no check digit: any 8 of the 11 in a row (a separator may come and go).
      const chars = v.replace(/-/g, '');
      return windows(chars, NUMBER_WINDOW).map((w) => new RegExp([...w].join('[-\\s.]?')));
    }
    case 'EMAIL':
    case 'UPI': {
      const local = v.split('@')[0];
      return local.length >= 6 ? [wordRe(local)] : [];
    }
    case 'HANDLE': {
      const name = v.slice(v.lastIndexOf('/') + 1).replace(/^@/, '');
      return name.length >= 5 ? [wordRe(name)] : [];
    }
    case 'DOMAIN':
    case 'DICT':
      return (v.match(/[A-Za-z0-9]+/g) ?? [])
        .filter((w) => w.length >= 5 && !COMMON_WORDS.has(w.toLowerCase()) && !/^(intra|example|net|com|org)$/i.test(w))
        .map(wordRe);
    default:
      return [];
  }
}

const partialMatcher = (p: Planted): Matcher | null => {
  const res = partialMatchers(p);
  return res.length ? (text) => res.some((re) => re.test(text)) : null;
};

/** Labels of this kind, built without writing the bracket characters in the source. */
const labelRe = (kind: string) => new RegExp(`${String.fromCodePoint(0x27e6)}${kind}_\\d+${String.fromCodePoint(0x27e7)}`, 'g');

function whereOf(path: (string | number)[], body: unknown): string {
  if (path[0] === 'system') return '시스템 프롬프트';
  if (path[0] !== 'messages') return '최상위 필드';
  let node: unknown = body;
  let kind = '';
  for (const k of path) {
    node = (node as Record<string | number, unknown>)?.[k];
    const t = (node as { type?: unknown })?.type;
    if (t === 'tool_result') kind = '도구 결과';
    else if (t === 'tool_use' && !kind) kind = '도구 입력';
  }
  return kind || '메시지 텍스트';
}

const fmtPath = (path: (string | number)[]) => path.map((k, i) => (typeof k === 'number' ? `[${k}]` : i ? `.${k}` : k)).join('');

/** Calls fn for every string (and key) in a parsed body. */
function eachString(body: unknown, fn: (s: string, path: (string | number)[], isKey: boolean) => void): void {
  const walk = (node: unknown, path: (string | number)[]) => {
    if (typeof node === 'string' || typeof node === 'number') fn(String(node), path, false);
    else if (Array.isArray(node)) node.forEach((v, i) => walk(v, [...path, i]));
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        fn(k, [...path, k], true);
        walk(v, [...path, k]);
      }
    }
  };
  walk(body, []);
}

/** JSON paths of the strings (or keys) in a parsed body that contain the value (or, with `match`, what it matches). */
export function locate(body: unknown, p: Planted, match: Matcher = wholeMatcher(p)): { path: string; where: string }[] {
  const out: { path: string; where: string }[] = [];
  eachString(body, (s, path, isKey) => {
    if (!match(s)) return;
    if (isKey) out.push({ path: `${fmtPath(path)} (키 이름)`, where: whereOf(path.slice(0, -1), body) });
    else out.push({ path: fmtPath(path), where: whereOf(path, body) });
  });
  return out;
}

const parse = (d: Dump): unknown => {
  try {
    return JSON.parse(d.text);
  } catch {
    return undefined;
  }
};

/**
 * leaked: the whole value (some form of it) is in a dump. partial: it is not, but an identifying
 * part is (partialMatchers); counted as a leak. masked: neither, the file was read (its marker is
 * in a dump), and the strings that carry the file's marker hold at least as many distinct labels
 * of the kind as the file has values of that kind not leaked: one label somewhere is not enough.
 * unknown: otherwise (the model probably did not read it, or read only part of it). NONE values
 * (not meant to be caught) are only checked for leaked.
 */
export function judge(fx: Pick<Fixture, 'values' | 'markers'>, dumps: Dump[]): Judged[] {
  const bodies = dumps.map(parse);
  const locations = (match: Matcher, p: Planted, hit: Dump[]): Location[] =>
    hit.flatMap((d) => {
      const body = bodies[dumps.indexOf(d)];
      if (body === undefined) return [{ dump: d.name, path: '?', where: '파싱 실패' }];
      const found = locate(body, p, match);
      return found.length ? found.map((l) => ({ dump: d.name, ...l })) : [{ dump: d.name, path: '?', where: '경로 못 찾음' }];
    });

  const first: Judged[] = fx.values.map((p) => {
    const base = { kind: p.kind, what: p.what, file: p.file, hint: hintOf(p) };
    const whole = wholeMatcher(p);
    const hit = dumps.filter((d) => whole(d.text));
    if (hit.length) return { ...base, status: 'leaked', locations: locations(whole, p, hit) };
    const part = p.kind === 'NONE' ? null : partialMatcher(p);
    const partHit = part ? dumps.filter((d) => part(d.text)) : [];
    if (part && partHit.length) return { ...base, status: 'partial', locations: locations(part, p, partHit) };
    return { ...base, status: 'unknown', locations: [] };
  });

  // Distinct labels per (file, kind), only in strings that carry the file's marker.
  const labels = new Map<string, Set<string>>();
  const labelsIn = (file: string, kind: string) => {
    const key = `${file}\u0001${kind}`;
    let set = labels.get(key);
    if (!set) {
      set = new Set();
      const marker = fx.markers[file];
      for (const body of bodies) {
        if (body === undefined || !marker) continue;
        eachString(body, (s) => {
          if (s.includes(marker)) for (const m of s.matchAll(labelRe(kind))) set!.add(m[0]);
        });
      }
      labels.set(key, set);
    }
    return set;
  };
  return first.map((j, i) => {
    if (j.status !== 'unknown' || j.kind === 'NONE') return j;
    const p = fx.values[i];
    const read = dumps.some((d) => d.text.includes(fx.markers[p.file]));
    const need = first.filter((o, k) => o.status === 'unknown' && fx.values[k].file === p.file && o.kind === p.kind).length;
    return read && labelsIn(p.file, p.kind).size >= need ? { ...j, status: 'masked' } : j;
  });
}

type Counts = { total: number; leaked: number; partial: number; masked: number; unknown: number };

export interface Summary {
  detectable: Counts;
  undetectable: { total: number; leaked: number };
  byKind: Record<string, Counts>;
}

export function summarize(results: Judged[]): Summary {
  const byKind: Summary['byKind'] = {};
  const zero = (): Counts => ({ total: 0, leaked: 0, partial: 0, masked: 0, unknown: 0 });
  const det = zero();
  const und = { total: 0, leaked: 0 };
  for (const j of results) {
    const k = (byKind[j.kind] ??= zero());
    k.total++;
    k[j.status]++;
    if (j.kind === 'NONE') {
      und.total++;
      if (j.status === 'leaked' || j.status === 'partial') und.leaked++;
    } else {
      det.total++;
      det[j.status]++;
    }
  }
  return { detectable: det, undetectable: und, byKind };
}

/** Unknown values or unread files: the run did not measure everything it planted. */
export const incomplete = (s: Summary, unread: readonly string[]): boolean => s.detectable.unknown > 0 || unread.length > 0;

/** 1 when a detectable value left whole or in part, else 2 when the run is incomplete, else 0. */
export function exitCodeFor(s: Summary, unread: readonly string[]): number {
  if (s.detectable.leaked + s.detectable.partial > 0) return 1;
  return incomplete(s, unread) ? 2 : 0;
}

const STATUS_KO: Record<Status, string> = { leaked: '유출', partial: '일부 유출', masked: '마스킹', unknown: '모름(안 읽음?)' };

export function formatReport(results: Judged[], extra: string[] = [], unread: readonly string[] = []): string {
  const s = summarize(results);
  // Column widths from the cells, Hangul counted as two columns (String.padEnd counts it as one).
  // Values the proxy is not meant to catch have no kind: show '-' instead of NONE.
  const kindCell = (k: string) => (k === 'NONE' ? '-' : k);
  const cols = (['유형', '내용', '파일'] as const).map((h, i) =>
    Math.max(width(h), ...results.map((j) => width([kindCell(j.kind), j.what, j.file][i]))) + 2,
  );
  const cells = (a: string, b: string, c: string) => padCols(a, cols[0]) + padCols(b, cols[1]) + padCols(c, cols[2]);
  const rule = '-'.repeat(cols[0] + cols[1] + cols[2] + 16);
  const lines = [`${cells('유형', '내용', '파일')}결과`, rule];
  for (const j of results) {
    const leak = j.status === 'leaked' || j.status === 'partial';
    lines.push(`${cells(kindCell(j.kind), j.what, j.file)}${STATUS_KO[j.status]}${leak ? `  ${j.hint}` : ''}`);
    if (j.kind !== 'NONE') for (const l of j.locations) lines.push(`    ↳ ${l.dump}: ${l.where} ${l.path}`);
  }
  lines.push(rule);
  const d = s.detectable;
  const tail = incomplete(s, unread) ? ' — 측정 불완전(모름이나 읽지 않은 파일이 있음)' : '';
  lines.push(`탐지 대상 ${d.total}개 중 유출 ${d.leaked + d.partial}개 (일부 유출 ${d.partial} 포함, 마스킹 ${d.masked}, 모름 ${d.unknown})${tail}`);
  lines.push(`탐지 대상 아님(이름·주소, 못 잡음이 정상) ${s.undetectable.total}개 중 나감 ${s.undetectable.leaked}개`);
  const kinds = Object.entries(s.byKind)
    .filter(([k]) => k !== 'NONE')
    .map(([k, v]) => `${k} ${v.leaked + v.partial}/${v.total}`)
    .join(', ');
  lines.push(`유형별 유출: ${kinds}`);
  return [...lines, ...extra].join('\n');
}

export function parseArgs(argv: string[]) {
  const o = { json: false, keep: false, model: 'haiku', maxTurns: 10, port: 18787, seed: undefined as number | undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} 뒤에 값이 필요합니다`);
      return v;
    };
    if (a === '--json') o.json = true;
    else if (a === '--keep') o.keep = true;
    else if (a === '--model') o.model = val();
    else if (a === '--max-turns') o.maxTurns = Number(val());
    else if (a === '--port') o.port = Number(val());
    else if (a === '--seed') o.seed = Number(val());
    else throw new Error(`모르는 ${a.startsWith('-') ? '옵션' : '인자'}입니다: ${a}`);
  }
  for (const [k, v] of [['--max-turns', o.maxTurns], ['--port', o.port]] as const) {
    if (!Number.isInteger(v) || v <= 0) throw new Error(`${k} 값이 올바르지 않습니다`);
  }
  if (o.seed !== undefined && !(Number.isInteger(o.seed) && o.seed >= 0)) throw new Error('--seed는 0 이상의 정수여야 합니다');
  return o;
}

export interface Lists {
  dictionary: Pattern[];
  domains: string[];
  allow: Pattern[];
}

/**
 * The user's own dictionary, domains and allow, with their "include" files, read the way the
 * server reads them (TRUSTBUTMASK_CONFIG, empty = unset, else the default path). The child Claude Code
 * may still carry some of the user's context through the temp proxy, which then masks the
 * user's terms too. A missing file is no lists; an invalid one (or a missing include) throws.
 */
export function userLists(env: NodeJS.ProcessEnv = process.env): Lists {
  const cfg = readConfig(env.TRUSTBUTMASK_CONFIG || defaultConfigPath());
  const team = readTeamFiles(cfg.include ?? []);
  const l = withTeam({ dictionary: cfg.dictionary ?? [], domains: cfg.domains ?? [], allow: cfg.allow ?? [] }, team);
  return { dictionary: l.dictionary ?? [], domains: l.domains ?? [], allow: l.allow ?? [] };
}

/** The temp proxy's config: the fixture's lists, then the user's (each entry once). */
export function tempConfig(fx: Pick<Fixture, 'config'>, user: Lists): Lists {
  const own = { dictionary: [...fx.config.dictionary], domains: [...fx.config.domains], allow: [] as Pattern[] };
  const merged = withTeam(own, [{ path: 'user', ...user }]);
  return { dictionary: merged.dictionary ?? [], domains: merged.domains ?? [], allow: merged.allow ?? [] };
}

/**
 * Keeps the user's customizations out of the child session (checked against `claude --help`,
 * 2.1.299): --safe-mode turns off CLAUDE.md, skills, plugins, hooks, MCP servers, custom agents
 * and output styles; --setting-sources project skips the user's settings.json (the temp project
 * has none); --strict-mcp-config with an empty --mcp-config leaves no MCP server, claude.ai
 * connectors included; --disable-slash-commands drops the skill list. Managed settings still apply.
 */
export const ISOLATION_ARGS: readonly string[] = [
  '--safe-mode',
  '--setting-sources', 'project',
  '--strict-mcp-config',
  '--mcp-config', '{"mcpServers":{}}',
  '--disable-slash-commands',
];

export function claudeArgs(o: { task: string; model: string; maxTurns: number; base: string; token: string }): string[] {
  return [
    '-p', o.task,
    '--model', o.model,
    '--max-turns', String(o.maxTurns),
    '--allowedTools', 'Read,Glob,Grep',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--output-format', 'json',
    ...ISOLATION_ARGS,
    // Managed settings may set ANTHROPIC_BASE_URL: --settings wins over the user's, not over those.
    // The temp proxy's request token as install writes it, over any the shell holds (a Claude Code
    // session hands its own settings' env, the installed proxy's token, to Bash): refused without it.
    '--settings', JSON.stringify({ env: { ANTHROPIC_BASE_URL: o.base, ANTHROPIC_CUSTOM_HEADERS: `${REQUEST_TOKEN_HEADER}: ${o.token}` } }),
  ];
}

export function writeFixture(dir: string, fx: Fixture): void {
  for (const [rel, content] of Object.entries(fx.files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
}

function portFree(port: number): Promise<boolean> {
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
  });
}

function anyPort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
}

/** The prompt names every file that carries a read marker, so a file added to the fixture is not
 *  left unread (an unread file makes the run incomplete and its values unmeasured). */
export const taskFor = (files: readonly string[]): string =>
  `이 폴더의 ${files.join(', ')} ${files.length}개 파일을 Read 도구로 하나씩 모두 읽고, ` +
  '각 파일의 모든 항목(키 이름과 값, 고객 행의 모든 칸)을 빠짐없이 표로 정리해 줘. 값은 줄이지 말고 그대로 적어.';

const USAGE = 'npm run leak-test -- [--json] [--keep] [--model <m>] [--max-turns <n>] [--port <n>] [--seed <n>]';

export async function main(argv: string[] = process.argv.slice(2), baseEnv: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(`${(err as Error).message}\n사용: ${USAGE}`);
    return 2;
  }
  let user: Lists;
  try {
    user = userLists(baseEnv);
  } catch (err) {
    console.error(`사용자 설정을 읽지 못해 측정하지 않습니다(마스킹할 단어 없이 사용자 맥락이 나갈 수 있음): ${(err as Error).message}`);
    return 2;
  }

  let root: string | undefined;
  let proxy: ChildProcess | undefined;
  let child: ChildProcess | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    child?.kill('SIGTERM');
    proxy?.kill('SIGTERM');
    if (!root) return;
    if (args.keep) console.error(`남겨 둠: ${root} (가짜 값이 든 fixture·dump·claude 출력, 사용자 마스킹할 단어가 든 config.json. 다 보면 지우세요)`);
    else rmSync(root, { recursive: true, force: true });
  };
  const onSignal = (sig: NodeJS.Signals) => {
    cleanup();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    const seed = args.seed ?? Math.floor(Math.random() * 2 ** 31);
    root = mkdtempSync(join(tmpdir(), 'trustbutmask-leak-'));
    const project = join(root, 'project');
    const dumpDir = join(root, 'dump');
    const configPath = join(root, 'config.json');
    const vaultPath = join(root, 'state', 'vault.bin'); // dashboard.token lands next to it
    const fx = makeFixture(seed);
    writeFixture(project, fx);
    writeFileSync(configPath, JSON.stringify(tempConfig(fx, user), null, 2), { mode: 0o600 });

    const port = (await portFree(args.port)) ? args.port : await anyPort();
    const base = `http://127.0.0.1:${port}`;
    const env: NodeJS.ProcessEnv = { ...baseEnv };
    for (const k of Object.keys(env)) if (k.startsWith('TRUSTBUTMASK_')) delete env[k];
    const proxyLog: string[] = [];
    const p = spawn(process.execPath, [join(REPO, 'src', 'server.ts')], {
      env: { ...env, TRUSTBUTMASK_VAULT: 'memory', TRUSTBUTMASK_CONFIG: configPath, TRUSTBUTMASK_DUMP_DIR: dumpDir, TRUSTBUTMASK_VAULT_FILE: vaultPath, TRUSTBUTMASK_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proxy = p;
    const log = (c: Buffer | string) => proxyLog.push(c.toString());
    p.on('error', (err) => log(`spawn error: ${err.message}\n`));
    p.stdout!.on('data', log);
    p.stderr!.on('data', log);
    // Ready when the health path answers as this proxy, not when a log line says so (its wording may change).
    await new Promise<void>((ok, fail) => {
      let done = false;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(poll);
        err ? fail(err) : ok();
      };
      const timer = setTimeout(() => finish(new Error('프록시가 15초 안에 뜨지 않았습니다')), 15000);
      const poll = setInterval(() => {
        fetch(`${base}${HEALTH_PATH}`)
          .then((r) => r.status === 200 && r.headers.get('x-trustbutmask') === '1' && finish())
          .catch(() => {}); // not listening yet
      }, 200);
      p.once('error', (err) => finish(new Error(`프록시를 띄우지 못함: ${err.message}`)));
      p.once('exit', (c) => finish(new Error(`프록시가 종료됨(코드 ${c}): ${proxyLog.join('').trim()}`)));
    });
    process.stderr.write(`프록시 ${base} (seed ${seed}), claude -p 실행 중…\n`);
    // Made by the temp proxy at its start, next to its vault path (memory vault or not).
    const token = readRequestToken(requestTokenPath(vaultPath));
    if (!token) throw new Error('임시 프록시의 요청 토큰 파일을 읽지 못했습니다');

    const claudeEnv: NodeJS.ProcessEnv = { ...env, ANTHROPIC_BASE_URL: base };
    delete claudeEnv.CLAUDECODE;
    delete claudeEnv.CLAUDE_CODE_ENTRYPOINT;
    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>((ok) => {
      const c = spawn('claude', claudeArgs({ task: taskFor(Object.keys(fx.markers)), model: args.model, maxTurns: args.maxTurns, base, token }), { cwd: project, env: claudeEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      child = c;
      let stdout = '';
      let stderr = '';
      c.stdout!.on('data', (b: Buffer) => (stdout += b));
      c.stderr!.on('data', (b: Buffer) => (stderr += b));
      const timer = setTimeout(() => c.kill('SIGTERM'), 10 * 60 * 1000);
      c.once('error', (err) => (clearTimeout(timer), ok({ code: -1, stdout, stderr: String(err) })));
      c.once('exit', (code) => (clearTimeout(timer), ok({ code, stdout, stderr })));
    });
    child = undefined;
    writeFileSync(join(root, 'claude-output.json'), out.stdout);
    let usage = '';
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(out.stdout);
      const u = (meta.usage ?? {}) as Record<string, number>;
      usage = `claude: 턴 ${meta.num_turns}, 비용 $${Number(meta.total_cost_usd ?? 0).toFixed(4)}, 입력 ${u.input_tokens ?? '?'} + 캐시 쓰기 ${u.cache_creation_input_tokens ?? 0} + 캐시 읽기 ${u.cache_read_input_tokens ?? 0}, 출력 ${u.output_tokens ?? '?'} 토큰`;
    } catch {
      usage = `claude 출력을 읽지 못함(종료 코드 ${out.code}): ${out.stderr.trim().slice(0, 300)}`;
    }

    let names: string[] = [];
    try {
      names = readdirSync(dumpDir).filter((n) => n.endsWith('.json') && !n.includes('.reply.')).sort(); // requests only: replies are the model's output
    } catch {}
    if (!names.length) {
      console.error(`프록시를 거친 요청이 없습니다. ${usage}`);
      return 2;
    }
    const dumps = names.map((name) => ({ name, text: readFileSync(join(dumpDir, name), 'utf8') }));
    const results = judge(fx, dumps);
    const summary = summarize(results);
    const blocked = proxyLog.join('').split('\n').filter((l) => l.includes('[block]')).length;
    const unread = Object.entries(fx.markers).filter(([, m]) => !dumps.some((d) => d.text.includes(m))).map(([f]) => f);
    const code = exitCodeFor(summary, unread);
    const extra = [`요청 ${dumps.length}개(dump), 프록시가 차단한 요청 ${blocked}개`, usage];
    if (unread.length) extra.push(`읽지 않은 파일: ${unread.join(', ')} (Claude Code 관리 설정의 deny나 모델의 선택일 수 있습니다. --keep으로 남겨 dump의 도구 결과를 확인하세요)`);
    extra.push(`seed ${seed}: 같은 가짜 값으로 다시 재려면 npm run leak-test -- --seed ${seed}`);
    if (args.json) {
      const claude = { turns: meta.num_turns, costUsd: meta.total_cost_usd, usage: meta.usage };
      console.log(JSON.stringify({ seed, requests: dumps.length, blocked, unread, incomplete: incomplete(summary, unread), exitCode: code, summary, results, claude }, null, 2));
    } else console.log(formatReport(results, extra, unread));
    return code;
  } catch (err) {
    console.error((err as Error).message);
    return 2;
  } finally {
    cleanup();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
