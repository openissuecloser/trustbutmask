// Why a value was found (detect.ts Basis): each rule names its basis, and a check that tells per
// match returns it. Values are built here from fragments (check digits computed), so the proxy
// running a session on this file does not learn them.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { WORDS } from '../src/bip39-words.ts';
import { BASES, type Basis, Detector, type Hit, type Kind } from '../src/detect.ts';

const d = new Detector();
/** The basis of the first value (not a form) of this kind found in text. */
function basisOf(text: string, kind: Kind, det = d): Basis | undefined {
  return det.detect(text).find((h) => h.kind === kind && !h.form)?.basis;
}

// --- values ---

const W = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
/** A resident registration number (13 digits) with its check digit; wrong when asked. */
function rrn(front12: string, wrong = false): string {
  const check = (11 - ([...front12].reduce((a, c, i) => a + Number(c) * W[i], 0) % 11)) % 10;
  return front12 + ((check + (wrong ? 1 : 0)) % 10);
}
/** A business registration number (10 digits) with its check digit. */
function brn(nine: string): string {
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(nine[i]) * w[i];
  sum += Math.floor((Number(nine[8]) * 5) / 10);
  return nine + ((10 - (sum % 10)) % 10);
}
function iban(country: string, bban: string): string {
  let rest = 0;
  for (const c of bban + country + '00') {
    const n = c <= '9' ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55;
    rest = (n < 10 ? rest * 10 + n : rest * 100 + n) % 97;
  }
  return country + String(98 - rest).padStart(2, '0') + bban;
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const bytes = (n: number, tag: string) => Buffer.concat([0, 1].map((i) => sha256(Buffer.from(`${tag}/${i}`)))).subarray(0, n);
function b58check(payload: Uint8Array): string {
  const b = Buffer.concat([payload, sha256(sha256(payload)).subarray(0, 4)]);
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let s = '';
  for (; n > 0n; n /= 58n) s = B58[Number(n % 58n)] + s;
  for (const x of b) {
    if (x) break;
    s = '1' + s;
  }
  return s;
}
/** A Bitcoin Cash P2PKH address (cashaddr, without the prefix) for a 20-byte hash. */
function cashaddr(hash: Uint8Array): string {
  const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const GEN = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const x of [0, ...hash]) {
    acc = ((acc << 8) | x) & 0xffff;
    bits += 8;
    for (; bits >= 5; bits -= 5) words.push((acc >> (bits - 5)) & 31);
  }
  if (bits) words.push((acc << (5 - bits)) & 31);
  let c = 1n;
  for (const d of [...[...'bitcoincash'].map((ch) => ch.charCodeAt(0) & 31), 0, ...words, 0, 0, 0, 0, 0, 0, 0, 0]) {
    const top = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    for (let i = 0; i < 5; i++) if ((top >> BigInt(i)) & 1n) c ^= GEN[i];
  }
  c ^= 1n;
  const check = Array.from({ length: 8 }, (_, i) => Number((c >> BigInt(5 * (7 - i))) & 31n));
  return [...words, ...check].map((w) => CHARS[w]).join('');
}
function bip39(entropy: Uint8Array): string[] {
  const bin = (b: Uint8Array) => [...b].map((x) => x.toString(2).padStart(8, '0')).join('');
  const bits = bin(entropy) + bin(sha256(entropy)).slice(0, (entropy.length * 8) / 32);
  return bits.match(/.{11}/g)!.map((b) => WORDS[parseInt(b, 2)]);
}
const road = ['서울특별시 강남구 ', '시험', '로 ', '15', '2'].join('');
const lot = ['서울특별시 강남구 ', '시험', '동 ', '12', '-3'].join('');
const lotBare = ['강남구 ', '시험', '동 ', '13'].join('');
const ip = (...o: number[]) => o.join('.');
/** A card number: the body and its Luhn digit, in groups of four. */
function luhn(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    let n = Number(body[body.length - 1 - i]);
    if (i % 2 === 0) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return (body + ((10 - (sum % 10)) % 10)).match(/.{4}/g)!.join('-');
}

// --- rules ---

test('basis: every rule names one; format exactly for the key formats (keyFormat && !keys)', () => {
  const det = new Detector({ domains: ['corp.example'], dictionary: ['tbmcodename', 'tbm fake term', { pattern: 'TBM-\\d{6}', regex: true }] });
  const rules = det.ruleBases();
  for (const r of rules) {
    assert.ok(BASES.includes(r.basis), `${r.kind}: ${r.basis}`);
    assert.equal(r.basis === 'format', r.keyFormat, `${r.kind}: ${r.basis}`);
  }
  assert.ok(rules.filter((r) => r.keyFormat).length > 30);
  // The rules made from the settings, and the IP rules after them.
  assert.deepEqual(rules[0], { kind: 'LITERAL', basis: 'literal', keyFormat: false });
  for (const r of rules) {
    if (r.kind === 'DOMAIN') assert.equal(r.basis, 'domain');
    if (r.kind === 'DICT') assert.equal(r.basis, 'dictionary');
  }
  assert.equal(rules.filter((r) => r.kind === 'DOMAIN').length, 2);
  assert.equal(rules.filter((r) => r.kind === 'DICT').length, 4); // terms, two code spellings, a regex
  assert.deepEqual(rules.slice(-4).map((r) => r.basis), ['shape', 'keyword', 'keyword', 'shape']);
  // Only these come from outside the rules; no rule claims them.
  for (const b of ['learned', 'candidate', 'machine', 'variant', 'run'] as const) assert.ok(!rules.some((r) => r.basis === b), b);
});

test('basis: by checksum, by check digits and words, by a key format, by words around, by shape', () => {
  // A key format; a key found by its name (keyword).
  assert.equal(basisOf('token ghp_' + 'A1b2C3d4'.repeat(4) + 'E5f6', 'SECRET'), 'format');
  assert.equal(basisOf('Authorization: Bearer ' + ['tbm', 'Fake', '7x9Q', 'zL2p', 'Wm4n', 'Rt8v'].join(''), 'SECRET'), 'keyword');
  assert.equal(basisOf('WIFI:S:home;T:WPA;P:' + ['Tbm2', 'fake9', 'pass'].join('') + ';;', 'SECRET'), 'keyword');
  assert.equal(basisOf('arn:aws:iam::' + ['1234', '5678', '9012'].join('') + ':role/x', 'AWS_ACCOUNT'), 'keyword');
  // Resident numbers: hyphenated by shape (no checksum taken), bare by the checksum or the word near.
  const valid = rrn('900101' + '123456');
  assert.equal(basisOf(valid.slice(0, 6) + '-' + valid.slice(6), 'RRN'), 'shape');
  assert.equal(basisOf(`no ${valid}`, 'RRN'), 'checksum');
  assert.equal(basisOf(`no ${valid.slice(0, 6)} ${valid.slice(6)}`, 'RRN'), 'checksum');
  const wrong = rrn('900101' + '123456', true);
  assert.equal(basisOf(`no ${wrong}`, 'RRN'), undefined);
  assert.equal(basisOf(`주민번호 ${wrong}`, 'RRN'), 'keyword');
  assert.equal(basisOf(`주민번호 ${wrong.slice(0, 6)} ${wrong.slice(6)}`, 'RRN'), 'keyword');
  assert.equal(basisOf(`주민번호 ${valid}`, 'RRN'), 'checksum', 'the checksum alone passes it: not both');
  // Business numbers: hyphenated by the check digit; bare needs the word too (both).
  const b = brn('123' + '45' + '6789');
  assert.equal(basisOf(`${b.slice(0, 3)}-${b.slice(3, 5)}-${b.slice(5)}`, 'BRN'), 'checksum');
  assert.equal(basisOf(`사업자번호: ${b}`, 'BRN'), 'both');
  // IBAN (mod 97 in value()), cards (Luhn).
  assert.equal(basisOf(iban('DE', '1234' + '5678' + '9012' + '3456' + '78'), 'BANK_ACCOUNT'), 'checksum');
  assert.equal(basisOf(luhn('4' + '539' + '1488' + '0343' + '646'), 'CARD'), 'checksum');
  // Wallets: an address and a key by their checksum; an EVM address has none.
  assert.equal(basisOf(b58check(Buffer.concat([Buffer.from([0]), bytes(20, 'tbm-p2pkh')])), 'WALLET'), 'checksum');
  assert.equal(basisOf(b58check(Buffer.concat([Buffer.from([0x80]), bytes(32, 'tbm-wif'), Buffer.from([1])])), 'SECRET'), 'checksum');
  assert.equal(basisOf('0x' + 'ab12'.repeat(10), 'WALLET'), 'shape');
  // Bitcoin Cash: a group rule (the prefix optional), its checksum computed on the value.
  assert.equal(basisOf(cashaddr(bytes(20, 'tbm-cash')), 'WALLET'), 'checksum');
  assert.equal(basisOf('bitcoincash:' + cashaddr(bytes(20, 'tbm-cash')), 'WALLET'), 'checksum');
  // Shapes. Words that only rule a value out (isLogin for an email, 판결 for a plate) are no basis.
  assert.equal(basisOf(['tbm', 'fake'].join('.') + '@' + ['mail', 'example', 'com'].join('.'), 'EMAIL'), 'shape');
  assert.equal(basisOf(['12', '가', '3456'].join(''), 'PLATE'), 'shape');
});

test('basis: IP rules, a phone number in a link, platform links by what is kept', () => {
  assert.equal(basisOf(ip(45, 77, 1, 2), 'PUBLIC_IP'), 'shape');
  assert.equal(basisOf(['2001', 'db8', '85a3', '0', '0', '8a2e', '370', '7334'].join(':'), 'PUBLIC_IP'), 'shape');
  assert.equal(basisOf(`http://${((10 << 24) | (1 << 16) | (2 << 8) | 3) >>> 0}/x`, 'PRIVATE_IP'), 'keyword');
  assert.equal(basisOf(`ec2-${[3, 4, 5, 6].join('-')}.compute.amazonaws.com`, 'PUBLIC_IP'), 'keyword');
  assert.equal(basisOf('https://wa.me/' + ['8210', '1234', '5678'].join(''), 'PHONE'), 'keyword');
  // Kept with its host: shape. The code alone (random-looking): keyword. A query field never holds the host.
  assert.equal(basisOf('https://x.com/' + 'tbmfake', 'HANDLE'), 'shape');
  assert.equal(basisOf('https://youtu.be/' + ['abcd', 'efgh', 'ijk'].join(''), 'LINK_ID'), 'shape');
  assert.equal(basisOf('https://youtu.be/' + ['Ab3k', 'Z9xQ', '1pL'].join(''), 'LINK_ID'), 'keyword');
  assert.equal(basisOf('https://discord.gg/' + 'tbmfake', 'LINK_ID'), 'shape', 'an alias is kept with its host');
  assert.equal(basisOf('https://www.tiktok.com/@' + 'tbmfake/video/' + '7' + '0'.repeat(9) + '1'.repeat(9), 'LINK_ID'), 'keyword', 'a long number: the code alone');
  const page = 'https://blog.naver.com/PostView.naver?blogId=' + 'tbmfake' + '&logNo=';
  assert.equal(basisOf(page + '22345' + '6789', 'HANDLE'), 'keyword');
  assert.equal(basisOf(page + '22345' + '6789', 'LINK_ID'), 'keyword', 'nine digits: logNo= kept, still no host');
  assert.equal(basisOf('https://blog.naver.com/' + 'tbm' + 'fake/' + '22345' + '6789', 'LINK_ID'), 'shape');
  assert.equal(basisOf('https://blog.naver.com/' + 'tbm' + 'fake/' + '22345' + '67890', 'LINK_ID'), 'keyword');
});

test('basis: an address by its shape or by words after it', () => {
  assert.equal(basisOf(`${road}에 있다`, 'ADDRESS'), 'shape');
  assert.equal(basisOf(lot, 'ADDRESS'), 'shape');
  assert.equal(basisOf(`${road} 101동 1201호 (시험동)`, 'ADDRESS'), 'shape', 'a bracket in the detail is in the value');
  // A bracket naming the 동 is the detail (tail), in the value: glued or spaced, by its shape.
  assert.equal(basisOf(`${road}(시험동)`, 'ADDRESS'), 'shape');
  assert.equal(basisOf(`${road} (시험동)`, 'ADDRESS'), 'shape');
  assert.equal(basisOf(`${road} (조계종)`, 'ADDRESS'), 'keyword', 'a remark after a space, outside the value');
  assert.equal(basisOf(`${lot} (조계종)`, 'ADDRESS'), 'keyword');
  assert.equal(basisOf(`${road}(시험회관)`, 'ADDRESS'), 'keyword', 'a glued bracket');
  assert.equal(basisOf(`${road} 시험타워 1201호`, 'ADDRESS'), 'keyword', 'a building and a unit after it');
  assert.equal(basisOf(`${lotBare} 일대`, 'ADDRESS'), 'keyword');
});

test("basis: a value's other forms take its first match's", () => {
  const glued = d.detect(`${road}(시험회관)`);
  assert.deepEqual(glued.map((h) => [h.basis, Boolean(h.form)]), [['keyword', false], ['keyword', true]]);
  // A later match bringing a form: the form takes the first match's basis, not the later one's.
  const later = d.detect(`${road}에 있다. 다시 ${road}(시험회관)`);
  assert.deepEqual(later.map((h) => [h.basis, Boolean(h.form)]), [['shape', false], ['shape', true]]);
  // The user's lists: a host under a listed domain is a form of it.
  const det = new Detector({ domains: ['corp.example'], dictionary: ['tbmcodename', { pattern: 'TBM-\\d{6}', regex: true }] });
  assert.deepEqual(
    det.detect('admin.corp.example tbmcodename TBM-123456').map((h) => [h.kind, h.basis, Boolean(h.form)]),
    [['DOMAIN', 'domain', false], ['DOMAIN', 'domain', true], ['DICT', 'dictionary', false], ['DICT', 'dictionary', false]],
  );
});

test('basis: a value of a kind left unprotected keeps the first rule’s basis (Hit.kinds)', () => {
  const phone = ['010', '2345', '6789'].join('-');
  const [hit] = new Detector({ skipKinds: ['SECRET'] }).detect(`ADMIN_PASSWORD=${phone}`);
  assert.deepEqual([hit.kind, hit.kinds, hit.basis], ['SECRET', ['PHONE'], 'keyword']);
});

test('basis: table cells by their column name, unless the check digits tell', () => {
  // Rows more than 400 characters below the header line, out of the rules' reach (nearKeyword,
  // brnHint), so only the table finds them.
  const filler = Array.from({ length: 100 }, (_, i) => `${i + 1},-,-,-`).join('\n');
  const wrong = rrn('900101' + '123456', true);
  const b = brn('123' + '45' + '6789');
  const text = `id,주민번호,사업자번호,password\n${filler}\n99,${wrong},${b},${['Tbm', '7fake', 'Pass9'].join('')}\n`;
  assert.ok(text.indexOf('\n99,') > 400);
  assert.equal(new Detector().detect(text.slice(text.indexOf('\n99,'))).length, 0, 'the row alone finds nothing');
  const hits = d.detect(text);
  const of = (kind: Kind) => hits.filter((h: Hit) => h.kind === kind).map((h) => h.basis);
  assert.deepEqual(of('RRN'), ['keyword']);
  assert.deepEqual(of('BRN'), ['both']);
  assert.deepEqual(of('SECRET'), ['keyword']);
});

test('basis: seed phrases by the checksum, numbering, or a word around them', () => {
  const p24 = bip39(bytes(32, 'tbm-seed-24')).join(' ');
  assert.equal(basisOf(p24, 'SECRET'), 'checksum');
  const p12 = bip39(bytes(16, 'tbm-seed-12'));
  assert.equal(basisOf(p12.map((w, i) => `${i + 1}. ${w}`).join('\n'), 'SECRET'), 'checksum', 'numbering is no word around it');
  assert.equal(basisOf(`mnemonic: ${p12.join(' ')}`, 'SECRET'), 'both');
  assert.equal(basisOf(p12.join(' '), 'SECRET'), undefined);
});
