// Random recall: values made from their published formats only (no rule code), put in the places
// they are written, and sent through maskRequest. A miss is a value with any part left in the
// body sent upstream. Each kind fails when it misses more than it does today (MISSES), so a new
// false-positive filter or a narrowed regex that drops real values shows up here even when the
// hand-picked examples next to it still pass. When a fix lowers a count, lower its MISSES too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector, LABEL_RE } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';

const N = 400;

/** Deterministic 32-bit generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
  const str = (n: number, chars: string) => Array.from({ length: n }, () => pick([...chars])).join('');
  return { next, int, pick, str };
}

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const DIGITS = '0123456789';
const ALNUM = UPPER + LOWER + DIGITS;
const URLSAFE = ALNUM + '-_';
const B64 = ALNUM + '+/';
const HEX = '0123456789abcdef';
const PRINTABLE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');

/** text = prefix + value + suffix; value is the secret as written there. */
interface Sample {
  prefix: string;
  value: string;
  suffix: string;
  /** Counted apart (a shape that is missed on purpose), or the kind's count. */
  tag?: string;
}

/** Whether any part of the value is left in what was sent. */
function leaked(sent: string, s: Sample): boolean {
  const rest = sent.replace(LABEL_RE, '');
  if (sent.startsWith(s.prefix) && sent.endsWith(s.suffix) && sent.length >= s.prefix.length + s.suffix.length) {
    // The surroundings kept: whatever is left between them besides labels and spaces is the value's.
    return sent.slice(s.prefix.length, sent.length - s.suffix.length).replace(LABEL_RE, '').trim() !== '';
  }
  // A label took some of the surroundings too: look for pieces of the value that are not theirs.
  const w = Math.min(4, s.value.length);
  const around = s.prefix + s.suffix;
  for (let i = 0; i + w <= s.value.length; i++) {
    const piece = s.value.slice(i, i + w);
    if (rest.includes(piece) && !around.includes(piece)) return true;
  }
  return false;
}

function misses(samples: Sample[]): Sample[] {
  const out: Sample[] = [];
  for (const s of samples) {
    const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
    const text = s.prefix + s.value + s.suffix;
    const body = maskRequest({ messages: [{ role: 'user', content: [{ type: 'text', text }] }] }, ctx).body as { messages: { content: { text: string }[] }[] };
    if (leaked(body.messages[0].content[0].text, s)) out.push(s);
  }
  return out;
}

/** The count, and a few misses with their digits and letters blurred, for the failure message. */
function report(name: string, missed: Sample[], max: number, of = N): string {
  const shape = (s: string) => s.replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9');
  return `${name}: ${missed.length} of ${of} missed, more than ${max}\n` + missed.slice(0, 8).map((s) => `  ${JSON.stringify(shape(s.prefix.slice(-30)) + '[' + shape(s.value) + ']' + shape(s.suffix.slice(0, 20)))}`).join('\n');
}

// Wi-Fi network QR content (the ZXing format): WIFI:T:<auth>;S:<ssid>;P:<password>;H:<hidden>;;
// with \ ; , " : escaped by a backslash, fields in any order, the password in double quotes when
// it could be read as hex. 8 to 63 characters for WPA.
function wifiSamples(): Sample[] {
  const r = rng(101);
  const esc = (s: string) => s.replace(/[\\;,":]/g, (c) => '\\' + c);
  const word = () => r.pick(['home', 'office', 'cafe', 'guest', 'sunny', 'blue', 'tiger', 'maple', 'river', 'star', 'happy', 'family']);
  const password = () => {
    switch (r.int(0, 3)) {
      case 0: return word() + word() + r.str(r.int(2, 4), DIGITS) + r.pick(['', '!', '@', '#', '$']);
      case 1: return r.str(r.int(8, 20), ALNUM);
      case 2: return r.str(r.int(8, 30), PRINTABLE).replace(/^ | $/g, 'x');
      default: return r.str(r.pick([10, 26, 64]), HEX);
    }
  };
  const out: Sample[] = [];
  for (let i = 0; i < N; i++) {
    const ssid = esc(r.pick(['', 'My ', 'The ']) + word() + r.pick(['', '_5G', '-2.4G', ' ' + r.str(4, DIGITS)]));
    const pw = esc(password());
    const quoted = r.next() < 0.15;
    const auth = r.pick(['WPA', 'WPA2', 'SAE', 'WEP']);
    const hidden = r.pick(['', 'H:true;', 'H:false;']);
    const [before, after] = r.pick([
      [`WIFI:T:${auth};S:${ssid};P:`, `;${hidden};`],
      [`WIFI:S:${ssid};T:${auth};P:`, `;${hidden};`],
      [`WIFI:P:`, `;S:${ssid};T:${auth};${hidden};`],
      [`WIFI:T:${auth};S:${ssid};${hidden}P:`, ';;'],
    ]);
    const q = quoted ? '"' : '';
    const content = { before: before + q, after: q + after };
    const where = r.int(0, 3);
    if (where === 0 || (where === 1 && (pw + ssid).includes("'"))) out.push({ prefix: content.before, value: pw, suffix: content.after });
    else if (where === 1) out.push({ prefix: `qrencode -o wifi.png '${content.before}`, value: pw, suffix: `${content.after}'` });
    else if (where === 2) {
      const j = (s: string) => JSON.stringify(s).slice(1, -1);
      out.push({ prefix: `{"name": "${j(ssid)}", "qr": "${j(content.before)}`, value: j(pw), suffix: `${j(content.after)}"}` });
    } else out.push({ prefix: '와이파이 QR 내용:\n```\n' + content.before, value: pw, suffix: content.after + '\n```' });
  }
  return out;
}

// Bearer tokens (RFC 6750: b64token) as servers issue them: opaque base64url or base64, hex, UUID,
// JWT, dotted opaque, Google OAuth access tokens; in the headers clients write.
function bearerSamples(): Sample[] {
  const r = rng(202);
  const token = () => {
    switch (r.int(0, 6)) {
      case 0: return r.str(r.int(20, 120), URLSAFE);
      case 1: { const n = r.int(6, 30) * 4; return r.str(n - 2, B64) + '=='; }
      case 2: return r.str(r.pick([32, 40, 64]), HEX);
      case 3: return [8, 4, 4, 4, 12].map((n) => r.str(n, HEX)).join('-');
      case 4: return 'eyJ' + r.str(30, URLSAFE) + '.eyJ' + r.str(r.int(40, 120), URLSAFE) + '.' + r.str(43, URLSAFE);
      case 5: return r.str(r.int(10, 24), URLSAFE) + '.' + r.str(r.int(20, 48), URLSAFE);
      default: return 'ya29.' + r.str(r.int(60, 150), URLSAFE);
    }
  };
  const out: Sample[] = [];
  for (let i = 0; i < N; i++) {
    const [prefix, suffix] = r.pick([
      ['Authorization: Bearer ', ''],
      ['curl -s -H "Authorization: Bearer ', '" https://api.example.com/v1/items'],
      ['headers = {"Authorization": "Bearer ', '"}'],
      ["fetch(url, { headers: { Authorization: 'Bearer ", "' } })"],
      ['> authorization: bearer ', '\n> accept: */*'],
      ['"Authorization": "Bearer ', '",'],
      ['토큰은 Bearer ', ' 입니다'],
    ]);
    out.push({ prefix, value: token(), suffix });
  }
  return out;
}

// Korean bank account numbers one space apart, in the groupings banks print (국민 6-2-6, 신한
// 3-3-6, 우리 4-3-6, 하나 3-6-5, 농협 3-4-4-2, 기업 3-6-2-3, 카카오뱅크 4-2-7, 토스뱅크 4-4-4,
// 새마을금고 4-4-4-1), next to a bank name or an account word as people write them.
function accountSamples(): Sample[] {
  const r = rng(303);
  const formats = [[6, 2, 6], [3, 3, 6], [4, 3, 6], [3, 6, 5], [3, 4, 4, 2], [3, 6, 2, 3], [4, 2, 7], [4, 4, 4], [4, 4, 4, 1]];
  // Short names too, without 계좌 in the sentence (KB 국민 송금, IBK로 보내 주세요).
  const banks = ['국민은행', 'KB국민', 'KB 국민', '신한은행', '신한', '우리은행', '하나은행', 'NH농협', '농협', 'IBK기업은행', 'IBK', '기업은행', '카카오뱅크', '카뱅', '토스뱅크', '케이뱅크', '우체국', '새마을금고', 'SC제일은행', 'SC제일', '신협', '수협'];
  const out: Sample[] = [];
  for (let i = 0; i < N; i++) {
    const groups = r.pick(formats).map((n, k) => (k === 0 ? r.str(1, '123456789') + r.str(n - 1, DIGITS) : r.str(n, DIGITS)));
    const bank = r.pick(banks);
    const [prefix, suffix] = r.pick([
      [`입금 계좌: ${bank} `, ''],
      [`${bank} `, ' 로 입금 부탁드립니다'],
      ['계좌번호 ', ` (${bank})`],
      [`환불 받을 계좌는 ${bank} `, ' 입니다.'],
      ['', ` ${bank}`],
      ['- 계좌: ', '\n- 연락처는 메일로'],
      [`| 계좌 | ${bank} `, ' |'],
      [`${bank} 계좌 `, '로 보내 주세요'],
      [`${bank} `, ''],
      ['', ` ${bank}으로 보내 주세요`],
    ]);
    const lengths = groups.map((g) => g.length).join('-');
    out.push({ prefix, value: groups.join(' '), suffix, tag: lengths === '4-4-4' ? 'account 4-4-4' : 'account' });
  }
  return out;
}

// Misses today, all ones docs/detection.md "잡지 않는 것" names. Wi-Fi: passwords that read as code
// once unescaped (a character class [^, a quoted one with an operator at an end, \\; in a JSON
// string) or an example word with few other letters (homehome624). An
// account number spaced 4-4-4 is missed on purpose and counted apart (of how many were made), so a
// fix there cannot hide a new miss in the other groupings. Raise one only with a reason in the
// commit (a false positive with a source that the fix had to give up).
const MISSES = { wifi: 10, bearer: 0, account: 0, account444: 35 };

test('random recall: Wi-Fi QR passwords', () => {
  const m = misses(wifiSamples());
  assert.ok(m.length <= MISSES.wifi, report('wifi', m, MISSES.wifi));
});

test('random recall: Bearer tokens', () => {
  const m = misses(bearerSamples());
  assert.ok(m.length <= MISSES.bearer, report('bearer', m, MISSES.bearer));
});

test('random recall: spaced bank account numbers', () => {
  const all = accountSamples();
  for (const [tag, max] of [['account', MISSES.account], ['account 4-4-4', MISSES.account444]] as const) {
    const samples = all.filter((s) => s.tag === tag);
    const m = misses(samples);
    assert.ok(m.length <= max, report(tag, m, max, samples.length));
  }
});
