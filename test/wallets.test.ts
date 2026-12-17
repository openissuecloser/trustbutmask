// Crypto wallet keys and addresses beyond Bitcoin, TRON and EVM (infra-ids.test.ts): checksum
// formats detected from the value alone, and seed phrases.
//
// Values are built here from deterministic bytes rather than written out, and the published
// vectors that are keys are split: a public repository should not hold strings that secret
// scanners take for keys, and a session behind the proxy would see them masked.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { WORDS } from '../src/bip39-words.ts';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { createProxy } from '../src/proxy.ts';
import { inspectionHits } from '../src/inspect.ts';
import { algorandMnemonicValid, bip39Valid, knownPhraseHits, knownPhrases, mnemonicHits, mnemonicWords, phraseKey } from '../src/mnemonic.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { hintOf } from '../src/report.ts';
import { keccak256, keccak256js } from '../src/wallets.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

// --- encoders (the formats' published definitions; the decoders under test are separate) ---

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const XRP58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const cat = (...parts: (Uint8Array | number[])[]) => Buffer.concat(parts.map((p) => Buffer.from(p)));

/** Deterministic bytes: the same tag always gives the same value. */
function bytes(n: number, tag: string): Buffer {
  const out: Buffer[] = [];
  for (let i = 0; out.length * 32 < n; i++) out.push(sha256(Buffer.from(`${tag}/${i}`)));
  return Buffer.concat(out).subarray(0, n);
}

function b58(b: Uint8Array, alphabet = B58): string {
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let s = '';
  for (; n > 0n; n /= 58n) s = alphabet[Number(n % 58n)] + s;
  for (const x of b) {
    if (x) break;
    s = alphabet[0] + s;
  }
  return s;
}
const b58check = (payload: Uint8Array, alphabet = B58) => b58(cat(payload, sha256(sha256(payload)).subarray(0, 4)), alphabet);

function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= G[i];
  }
  return chk;
}
function bech32(hrp: string, data: number[], m = false): string {
  const h = [...hrp].map((c) => c.charCodeAt(0));
  const mod = polymod([...h.map((c) => c >> 5), 0, ...h.map((c) => c & 31), ...data, 0, 0, 0, 0, 0, 0]) ^ (m ? 0x2bc830a3 : 1);
  const chk = [0, 1, 2, 3, 4, 5].map((i) => (mod >> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...chk].map((x) => BECH[x]).join('')}`;
}
function toWords(b: Uint8Array): number[] {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const x of b) {
    acc = ((acc << 8) | x) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >> bits) & 31);
    }
  }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
}
function base32(b: Uint8Array): string {
  let acc = 0;
  let bits = 0;
  let s = '';
  for (const x of b) {
    acc = ((acc << 8) | x) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      s += B32[(acc >> bits) & 31];
    }
  }
  return bits ? s + B32[(acc << (5 - bits)) & 31] : s;
}
function crc16(b: Uint8Array): number {
  let crc = 0;
  for (const x of b) {
    crc ^= x << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
function strkey(version: number, payload: Uint8Array): string {
  const body = cat([version], payload);
  const crc = crc16(body);
  return base32(cat(body, [crc & 255, crc >> 8]));
}
function ton(flag: number, workchain: number, hash: Uint8Array, urlSafe = true): string {
  const body = cat([flag, workchain], hash);
  const crc = crc16(body);
  const s = cat(body, [crc >> 8, crc & 255]).toString('base64');
  return urlSafe ? s.replace(/\+/g, '-').replace(/\//g, '_') : s;
}
function ss58(prefix: number, account: Uint8Array): string {
  const sum = createHash('blake2b512').update('SS58PRE').update(cat([prefix], account)).digest();
  return b58(cat([prefix], account, sum.subarray(0, 2)));
}
const algorand = (pk: Uint8Array) => base32(cat(pk, createHash('sha512-256').update(pk).digest().subarray(28)));

/** BIP39 words for the entropy. */
function bip39(entropy: Uint8Array): string[] {
  const cs = (entropy.length * 8) / 32;
  const bits = [...entropy].map((x) => x.toString(2).padStart(8, '0')).join('') + [...sha256(entropy)].map((x) => x.toString(2).padStart(8, '0')).join('').slice(0, cs);
  return bits.match(/.{11}/g)!.map((b) => WORDS[parseInt(b, 2)]);
}
/** Algorand's 25 words for a 32-byte key. */
function algorandWords(key: Uint8Array): string[] {
  const idx: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const x of key) {
    acc |= x << bits;
    bits += 8;
    if (bits >= 11) {
      idx.push(acc & 0x7ff);
      acc >>= 11;
      bits -= 11;
    }
  }
  if (bits) idx.push(acc & 0x7ff);
  const h = createHash('sha512-256').update(key).digest();
  return [...idx, (h[0] | (h[1] << 8)) & 0x7ff].map((i) => WORDS[i]);
}

/** Swap one character for another of the same alphabet: the shape still matches, the checksum fails. */
function corrupt(v: string, alphabet: string, at = Math.floor(v.length / 2)): string {
  const i = alphabet.indexOf(v[at]);
  return v.slice(0, at) + alphabet[(i + 1) % alphabet.length] + v.slice(at + 1);
}

// --- generated values of every format ---

interface Sample {
  name: string;
  kind: 'WALLET' | 'SECRET';
  value: string;
  alphabet: string;
  /** Where corrupt() changes a character (default: the middle). */
  at?: number;
}

const h20 = (t: string) => bytes(20, t);
const SAMPLES: Sample[] = [
  { name: 'Litecoin L', kind: 'WALLET', value: b58check(cat([0x30], h20('ltc'))), alphabet: B58 },
  { name: 'Litecoin M', kind: 'WALLET', value: b58check(cat([0x32], h20('ltc-m'))), alphabet: B58 },
  { name: 'Litecoin ltc1', kind: 'WALLET', value: bech32('ltc', [0, ...toWords(h20('ltc1'))]), alphabet: BECH },
  { name: 'Litecoin ltc1 taproot', kind: 'WALLET', value: bech32('ltc', [1, ...toWords(bytes(32, 'ltc1p'))], true), alphabet: BECH },
  { name: 'Dogecoin D', kind: 'WALLET', value: b58check(cat([0x1e], h20('doge'))), alphabet: B58 },
  { name: 'Dogecoin A', kind: 'WALLET', value: b58check(cat([0x16], h20('doge-p2sh'))), alphabet: B58 },
  { name: 'XRP classic', kind: 'WALLET', value: b58check(cat([0x00], h20('xrp')), XRP58), alphabet: XRP58 },
  { name: 'XRP X-address', kind: 'WALLET', value: b58check(cat([0x05, 0x44], h20('xrp-x'), [0x01, 7, 0, 0, 0, 0, 0, 0, 0]), XRP58), alphabet: XRP58 },
  { name: 'Cosmos', kind: 'WALLET', value: bech32('cosmos', toWords(h20('cosmos'))), alphabet: BECH },
  { name: 'Osmosis 32-byte', kind: 'WALLET', value: bech32('osmo', toWords(bytes(32, 'osmo'))), alphabet: BECH },
  { name: 'Injective', kind: 'WALLET', value: bech32('inj', toWords(h20('inj'))), alphabet: BECH },
  { name: 'Cardano addr', kind: 'WALLET', value: bech32('addr', toWords(cat([0x01], bytes(56, 'ada')))), alphabet: BECH },
  { name: 'Cardano stake', kind: 'WALLET', value: bech32('stake', toWords(cat([0xe1], bytes(28, 'ada-stake')))), alphabet: BECH },
  { name: 'Tezos tz1', kind: 'WALLET', value: b58check(cat([6, 161, 159], h20('tz1'))), alphabet: B58 },
  { name: 'Tezos KT1', kind: 'WALLET', value: b58check(cat([2, 90, 121], h20('kt1'))), alphabet: B58 },
  { name: 'Algorand', kind: 'WALLET', value: algorand(bytes(32, 'algo')), alphabet: B32, at: 20 },
  { name: 'Stellar G', kind: 'WALLET', value: strkey(6 << 3, bytes(32, 'xlm')), alphabet: B32 },
  { name: 'Stellar M', kind: 'WALLET', value: strkey(12 << 3, bytes(40, 'xlm-m')), alphabet: B32 },
  { name: 'Polkadot', kind: 'WALLET', value: ss58(0, bytes(32, 'dot')), alphabet: B58 },
  { name: 'Kusama', kind: 'WALLET', value: ss58(2, bytes(32, 'ksm')), alphabet: B58 },
  { name: 'Substrate', kind: 'WALLET', value: ss58(42, bytes(32, 'sub')), alphabet: B58 },
  { name: 'TON bounceable', kind: 'WALLET', value: ton(0x11, 0, bytes(32, 'ton')), alphabet: B58 },
  { name: 'TON non-bounceable masterchain', kind: 'WALLET', value: ton(0x51, 0xff, bytes(32, 'ton-m')), alphabet: B58 },
  { name: 'xpub', kind: 'WALLET', value: b58check(cat([0x04, 0x88, 0xb2, 0x1e], [0], [0, 0, 0, 0], [0, 0, 0, 0], bytes(32, 'cc'), [0x02], bytes(32, 'pub'))), alphabet: B58 },
  { name: 'zpub', kind: 'WALLET', value: b58check(cat([0x04, 0xb2, 0x47, 0x46], [3], bytes(4, 'fp'), [0x80, 0, 0, 0], bytes(32, 'cc2'), [0x03], bytes(32, 'pub2'))), alphabet: B58 },
  { name: 'xprv', kind: 'SECRET', value: b58check(cat([0x04, 0x88, 0xad, 0xe4], [0], [0, 0, 0, 0], [0, 0, 0, 0], bytes(32, 'cc'), [0x00], bytes(32, 'prv'))), alphabet: B58 },
  { name: 'Ltpv', kind: 'SECRET', value: b58check(cat([0x01, 0x9d, 0x9c, 0xfe], [1], bytes(4, 'fp'), [0, 0, 0, 1], bytes(32, 'cc3'), [0x00], bytes(32, 'prv3'))), alphabet: B58 },
  { name: 'WIF uncompressed', kind: 'SECRET', value: b58check(cat([0x80], bytes(32, 'wif'))), alphabet: B58 },
  { name: 'WIF compressed', kind: 'SECRET', value: b58check(cat([0x80], bytes(32, 'wif-c'), [0x01])), alphabet: B58 },
  { name: 'WIF Litecoin', kind: 'SECRET', value: b58check(cat([0xb0], bytes(32, 'wif-ltc'), [0x01])), alphabet: B58 },
  { name: 'WIF Dogecoin', kind: 'SECRET', value: b58check(cat([0x9e], bytes(32, 'wif-doge'))), alphabet: B58 },
  { name: 'WIF testnet', kind: 'SECRET', value: b58check(cat([0xef], bytes(32, 'wif-t'), [0x01])), alphabet: B58 },
  { name: 'BIP38', kind: 'SECRET', value: b58check(cat([0x01, 0x42, 0xe0], bytes(36, 'bip38'))), alphabet: B58 },
  { name: 'Nostr nsec', kind: 'SECRET', value: bech32('nsec', toWords(bytes(32, 'nsec'))), alphabet: BECH },
  { name: 'Cardano addr_xsk', kind: 'SECRET', value: bech32('addr_xsk', toWords(bytes(96, 'xsk'))), alphabet: BECH },
  { name: 'Cardano stake_shared_sk', kind: 'SECRET', value: bech32('stake_shared_sk', toWords(bytes(32, 'ssk'))), alphabet: BECH },
  { name: 'XRP family seed', kind: 'SECRET', value: b58check(cat([0x21], bytes(16, 'xrp-seed')), XRP58), alphabet: XRP58 },
  { name: 'XRP ed25519 seed', kind: 'SECRET', value: b58check(cat([0x01, 0xe1, 0x4b], bytes(16, 'xrp-ed')), XRP58), alphabet: XRP58 },
  { name: 'Tezos edsk seed', kind: 'SECRET', value: b58check(cat([13, 15, 58, 7], bytes(32, 'edsk'))), alphabet: B58 },
  { name: 'Tezos edsk key', kind: 'SECRET', value: b58check(cat([43, 246, 78, 7], bytes(64, 'edsk64'))), alphabet: B58 },
  { name: 'Tezos spsk', kind: 'SECRET', value: b58check(cat([17, 162, 224, 201], bytes(32, 'spsk'))), alphabet: B58 },
  { name: 'Tezos edesk', kind: 'SECRET', value: b58check(cat([7, 90, 60, 179, 41], bytes(56, 'edesk'))), alphabet: B58 },
  { name: 'Stellar S', kind: 'SECRET', value: strkey(18 << 3, bytes(32, 'xlm-s')), alphabet: B32 },
];

test('every wallet format is found alone, in text and in JSON', () => {
  for (const s of SAMPLES) {
    const want = [`${s.kind}:${s.value}`];
    assert.deepEqual(kinds(s.value), want, s.name);
    assert.deepEqual(kinds(`보낼 곳: ${s.value}\n`), want, `${s.name} in text`);
    assert.deepEqual(kinds(`{"to":"${s.value}","n":1}`), want, `${s.name} in JSON`);
  }
});

test('one changed character breaks every checksum', () => {
  for (const s of SAMPLES) {
    const alphabet = s.name.startsWith('TON') ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_' : s.alphabet;
    for (const at of [s.at ?? Math.floor(s.value.length / 2), s.value.length - 1]) {
      const bad = corrupt(s.value, alphabet, at);
      assert.deepEqual(
        kinds(bad).filter((k) => k.endsWith(bad)),
        [],
        `${s.name} changed at ${at}`,
      );
    }
  }
});

test('glued to other letters or digits, a value is not cut out', () => {
  for (const s of SAMPLES.filter((x) => !x.name.startsWith('TON'))) {
    assert.deepEqual(kinds(`a${s.value}`).filter((k) => k.includes(s.value)), [], `${s.name} after a letter`);
    assert.deepEqual(kinds(`${s.value}9`).filter((k) => k.includes(s.value)), [], `${s.name} before a digit`);
  }
});

test('Bitcoin Cash: published cashaddr vectors, with or without the prefix', () => {
  // github.com/bitcoincashorg/bitcoincash.org spec/cashaddr.md
  const p2pkh = 'qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a';
  const p2sh = 'ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq';
  assert.deepEqual(kinds(`bitcoincash:${p2pkh}`), [`WALLET:${p2pkh}`]);
  assert.deepEqual(kinds(`BITCOINCASH:${p2sh.toUpperCase()}`), [`WALLET:${p2sh.toUpperCase()}`]);
  assert.deepEqual(kinds(`send to ${p2sh} today`), [`WALLET:${p2sh}`]);
  assert.deepEqual(kinds(corrupt(p2pkh, BECH, 10)), []);
  assert.deepEqual(kinds(`bitcoincash:${p2pkh.slice(0, 20)}${p2pkh.slice(20).toUpperCase()}`), [], 'mixed case');
});

test('published vectors: BIP32, BIP38, NIP-19, CIP-19, SEP-23, XLS-5, TON, SS58, Monero, Tezos, WIF', () => {
  const vectors: [string, string][] = [
    // BIP32 test vector 1, chain m.
    ['SECRET', 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4' + 'stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'],
    ['WALLET', 'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9g' + 'SE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8'],
    // BIP38: no compression, no EC multiply.
    ['SECRET', '6PRVWUbkzzsbcVac2qwfssoU' + 'JAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg'],
    // NIP-19.
    ['SECRET', 'nsec1vl029mgpspedva04g90vltkh6fvh' + '240zqtv9k0t9af8935ke9laqsnlfe5'],
    // Bitcoin wiki WIF examples.
    ['SECRET', '5HueCGU8rMjxEXxiPuD5BDku4M' + 'kFqeZyd4dZ1jvhTVqvbTLvyTJ'],
    ['SECRET', 'KwdMAjGmerYanjeui5SHS7Jkmp' + 'ZvVipYvB2LJGU1ZxJwYvP98617'],
    // XRP Ledger genesis account seed ("masterpassphrase").
    ['SECRET', 'snoPBrXtMeMyMH' + 'UVTgbuqAfg1SUTb'],
    ['WALLET', 'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x'],
    ['WALLET', 'stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw'],
    ['WALLET', 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ'],
    ['WALLET', 'MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVAAAAAAAAAAAAAJLK'],
    ['WALLET', 'XVLhHMPHU98es4dbozjVtdWzVrDjtV8AqEL4xcZj5whKbmc'],
    ['WALLET', 'rGWrZyQqhTp9Xu7G5Pkayo7bXjH4k4QYpf'],
    ['WALLET', 'EQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPrHF'],
    ['WALLET', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'],
    ['WALLET', '44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A'],
    ['WALLET', '888tNkZrPN6JsEgekjMnABU4TBzc2Dt29EPAvkRxbANsAnjyPbb3iQ1YBRk1UXcdRsiKc9dhwMVgN5S9cQUiyoogDavup3H'],
    ['WALLET', 'tz1burnburnburnburnburnburnburjAYjjX'],
  ];
  for (const [kind, v] of vectors) assert.deepEqual(kinds(v), [`${kind}:${v}`], v.slice(0, 12));
});

test('published look-alikes that are not valid: SEP-23 invalid keys, testnet addresses', () => {
  for (const v of [
    'MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAACJUR', // unused trailing bit set
    'G47QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVP2I', // algorithm 7
    'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZA', // one character too many
    'kQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPgpP', // TON testnet
    b58check(cat([0x6f], h20('tb'))), // Bitcoin testnet m/n
    bech32('tltc', [0, ...toWords(h20('tltc'))]), // Litecoin testnet
    ton(0x11, 0x01, bytes(32, 'ton-wc')), // workchain 1
    ss58(5, bytes(32, 'astar')), // a network prefix outside Polkadot, Kusama, Substrate
    bech32('cosmosvaloper', toWords(h20('val'))), // a validator: public
    bech32('cosmos', toWords(bytes(25, 'cosmos-25'))), // neither 20 nor 32 bytes
  ]) {
    assert.deepEqual(kinds(v).filter((k) => k.endsWith(v)), [], v);
  }
});

/** How many of n deterministic random strings of a shape are detected. */
function randomHits(prefix: string, alphabet: string, len: number, n: number): string[] {
  const found: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = bytes(len, `${prefix}${len}/${i}`);
    const v = prefix + [...r].map((x) => alphabet[x % alphabet.length]).join('');
    if (kinds(v).some((k) => k.endsWith(v))) found.push(v);
  }
  return found;
}

test('random strings of every shape do not pass a 4-byte or longer checksum', () => {
  const shapes: [string, string, number[]][] = [
    ['', B58, [34, 51, 52, 111, 95]],
    ['r', B58, [33]],
    ['X', B58, [46]],
    ['s', B58, [28]],
    ['6P', B58, [56]],
    ['tz1', B58, [33]],
    ['edsk', B58, [50]],
    ['', B32, [58]],
    ['cosmos1', BECH, [38]],
    ['addr1', BECH, [98]],
    ['nsec1', BECH, [58]],
    ['ltc1q', BECH, [38]],
    ['q', BECH, [41]],
  ];
  for (const [prefix, alphabet, lengths] of shapes) {
    for (const len of lengths) assert.deepEqual(randomHits(prefix, alphabet, len, 3000), [], `${prefix}…${len}`);
  }
});

test('2-byte checksums (Stellar, TON, SS58) pass a random string of their exact shape rarely', () => {
  // With the version or network byte the expected rate is about 1 in 500,000 (Stellar) or less;
  // such strings (56 upper-case base32, 48 base64 after EQ, 47-48 base58) are rare in text anyway.
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const total = [randomHits('G', B32, 55, 3000), randomHits('S', B32, 55, 3000), randomHits('EQ', B64, 46, 3000), randomHits('1', B58, 46, 3000), randomHits('5', B58, 47, 3000)].flat();
  assert.ok(total.length <= 1, total.join(' '));
});

test('keccak-256: published digests, and the JavaScript fallback agrees across block boundaries', () => {
  for (const f of [keccak256, keccak256js]) {
    assert.equal(f(new Uint8Array()).toString('hex'), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    assert.equal(f(Buffer.from('abc')).toString('hex'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  }
  // Rate 136: one byte short of a block, a block, one past it, two blocks.
  for (const n of [135, 136, 137, 272, 300]) assert.ok(keccak256js(bytes(n, `k${n}`)).equals(keccak256(bytes(n, `k${n}`))), String(n));
});

// --- seed phrases ---

test('the BIP39 word list is the published one', () => {
  assert.equal(WORDS.length, 2048);
  assert.equal(createHash('sha256').update(WORDS.join('\n') + '\n').digest('hex'), '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
});

test('BIP39 checksum: Trezor vectors (entropy → words, matched by the hash of the published phrase)', () => {
  // github.com/trezor/python-mnemonic vectors.json: entropy and SHA-256 of the phrase.
  const vectors: [string, string][] = [
    ['9e885d952ad362caeb4efe34a8e91bd2', 'd6da54d12db9eac818868b841c1c9cc7c39f5294c8620ad24b7715b7820febc0'],
    ['6d9be1ee6ebd27a258115aad99b7317b9c8d28b6d76431c3', 'cc95a8a1b5e9bf130a4468b1b4857b6a7fc64979970a06b806cb879460d15348'],
    ['9f6a2878b2520799a44ef18bc7df394e7061a224d2c33cd015b157d746869863', '30452ba5605dd25289bc2ae7b1883a53b1cece62e2331fa105b88c9682dd37c7'],
  ];
  for (const [entropy, hash] of vectors) {
    const words = bip39(Buffer.from(entropy, 'hex'));
    const phrase = words.join(' ');
    assert.equal(sha256(Buffer.from(phrase)).toString('hex'), hash);
    assert.ok(bip39Valid(words.map((w) => WORDS.indexOf(w))));
    assert.deepEqual(kinds(`mnemonic: ${phrase}`), [`SECRET:${phrase}`]);
  }
});

test('Algorand checksum: the algosdk documentation phrase', () => {
  const words = ['advice pudding treat near rule blouse same whisper', 'inner electric quit surface sunny dismiss leader blood', 'seat clown cost exist hospital century reform able', 'sponsor'].join(' ').split(' ');
  assert.ok(algorandMnemonicValid(words.map((w) => WORDS.indexOf(w))));
  const phrase = words.join(' ');
  assert.deepEqual(kinds(phrase), [`SECRET:${phrase}`]);
  const swapped = [...words.slice(0, 24), 'able'].join(' ');
  assert.deepEqual(kinds(swapped), []);
});

const phrase24 = bip39(bytes(32, 'p24'));
const phrase12 = bip39(bytes(16, 'p12'));

test('24 and 25 words need no context, in any common layout', () => {
  const algo = algorandWords(bytes(32, 'algo-key'));
  const layouts = (w: string[]) => [
    w.join(' '),
    w.join('\n'),
    w.join(', '),
    w.map((x) => x.toUpperCase()).join(' '),
    w.map((x, i) => `${i + 1}. ${x}`).join('\n'),
    w.map((x) => `- ${x}`).join('\n'),
    `["${w.join('", "')}"]`,
    `const s = "${w.join('\\n')}";`,
    w.map((x, i) => `${String(i + 1).padStart(6)}→${x}`).join('\n'), // Read output, one word a line
  ];
  for (const w of [phrase24, algo]) {
    for (const text of layouts(w)) {
      const hits = d.detect(text).filter((h) => h.kind === 'SECRET');
      assert.equal(hits.length, 1, text);
      assert.match(hits[0].value, new RegExp(`^${w[0]}[^]*${w.at(-1)}$`, 'i'), text);
    }
  }
});

test('12 to 21 words need a word for a seed phrase nearby or a numbered list', () => {
  const p = phrase12.join(' ');
  assert.deepEqual(kinds(p), [], 'no context');
  assert.deepEqual(kinds(`seed data: ${p}`), [], 'a database seed');
  for (const text of [`mnemonic: ${p}`, `MNEMONIC="${p}"`, `SEED="${p}"`, `wallet seed phrase is\n${p}`, `시드 문구: ${p}`, `복구 구문은 ${p} 입니다`, `${p} ← my recovery phrase`]) {
    assert.deepEqual(kinds(text), [`SECRET:${p}`], text);
  }
  const numbered = phrase12.map((x, i) => `${i + 1}. ${x}`).join('\n');
  assert.deepEqual(
    d.detect(numbered).map((h) => h.kind),
    ['SECRET'],
  );
  const misnumbered = phrase12.map((x, i) => `${i + 2}. ${x}`).join('\n');
  assert.deepEqual(d.detect(misnumbered), []);
});

test('a remembered 12-word phrase written again another way, without a sign, is masked too', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  const req = (t: string) => ({ messages: [{ role: 'user', content: t }] });
  maskRequest(req(`mnemonic: ${phrase12.join(' ')}`), ctx);
  const cap = (x: string) => x[0].toUpperCase() + x.slice(1);
  const layouts = [
    `["${phrase12.join('", "')}"]`,
    phrase12.join('\n'),
    phrase12.map((x, i) => `${i + 1}) ${x}`).join('\n'),
    phrase12.map((x, i) => `(${i + 1}) ${x}`).join(' '),
    phrase12.map((x, i) => `#${i + 1} ${x}`).join(' '),
    `{${phrase12.map((x, i) => `"${i + 1}": "${x}"`).join(', ')}}`,
    `words: ${phrase12.map(cap).join(', ')} done`,
    `const s = "${phrase12.join('\\n')}";`,
    `"${phrase12.join('\\r\\n')}"`,
    `"[\\"${phrase12.join('\\", \\"')}\\"]"`,
    phrase12.join('+'),
    phrase12.join(' / '),
    `<ol>${phrase12.map((x) => `<li>${x}</li>`).join('')}</ol>`,
    `[&quot;${phrase12.join('&quot;, &quot;')}&quot;]`,
    encodeURIComponent(`["${phrase12.join('", "')}"]`),
    encodeURIComponent(phrase12.join('\n')), // %0A: the A is no part of the next word
    encodeURIComponent(encodeURIComponent(phrase12.join(', '))), // %252C%2520
  ];
  // A word is sent if it stands alone (not inside a label or a longer word) after the request is masked.
  const sent = (content: string, w: string) => new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'i').test(content.replace(/\\[nrt]|%(?:25)*[0-9A-F]{2}/g, ' '));
  for (const t of layouts) {
    assert.ok([phrase12[1], phrase12[6], phrase12[10]].every((w) => sent(t, w)), `the check sees the words in ${t}`);
    const content = (maskRequest(req(t), ctx).body as any).messages[0].content as string;
    for (const w of [phrase12[1], phrase12[6], phrase12[10]]) assert.ok(!sent(content, w), t);
  }
  // Not the same words in the same order: nothing to find.
  const known = knownPhrases([phrase12.join(' ')]);
  assert.deepEqual(knownPhraseHits([...phrase12.slice(1), phrase12[0]].join(' '), known), []);
  assert.deepEqual(knownPhraseHits(phrase12.slice(0, 11).join(' '), known), []);
  assert.deepEqual(knownPhraseHits(phrase12.join(' x '), known), [], 'a word not on the list between them');
  assert.equal(phraseKey('not a phrase'), null);
});

test('a remembered phrase the user exempts is not learned again from another layout', () => {
  const p = phrase12.join(' ');
  const req = (t: string) => ({ messages: [{ role: 'user', content: t }] });
  const vault = new Vault();
  maskRequest(req(`mnemonic: ${p}`), { vault, ledger: new Ledger(), detector: new Detector() });
  const array = `["${phrase12.join('", "')}"]`;
  maskRequest(req(array), { vault, ledger: new Ledger(), detector: new Detector() });
  // Exempted (allow) and forgotten, as the dashboard does; the array form stays remembered.
  const detector = new Detector({ allow: [p] });
  vault.reset(vault.slots().filter((x) => !('value' in x) || x.value !== p));
  const out = (maskRequest(req(`mnemonic: ${p}`), { vault, ledger: new Ledger(), detector }).body as any).messages[0].content as string;
  assert.ok(out.includes(p));
  assert.ok(!vault.has(p));
});

test('a phrase first found in a decoded copy covers another layout in the same request', () => {
  const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
  const body = { messages: [{ role: 'user', content: [
    { type: 'text', text: `mnemonic=${phrase12.join('%20')}` },
    { type: 'text', text: `["${phrase12.join('", "')}"]` },
  ] }] };
  const array = (maskRequest(body, ctx).body as any).messages[0].content[1].text as string;
  for (const w of [phrase12[1], phrase12[6]]) assert.ok(!array.includes(`"${w}"`), w);
});

test('keys with a number between the words (word1=, w1=) do not hide a remembered phrase', () => {
  const known = knownPhrases([phrase12.join(' ')]);
  for (const t of [`{${phrase12.map((x, i) => `"word${i + 1}": "${x}"`).join(', ')}}`, phrase12.map((x, i) => `w${i + 1}=${x}`).join('&')])
    assert.equal(knownPhraseHits(t, known).length, 1, t);
});

test('a phrase exempt in one layout is not learned in another', () => {
  const p = phrase12.join(' ');
  const vault = new Vault();
  vault.add(phrase12.join('", "'), 'SECRET', { basis: 'shape' }); // as learned from a JSON array: first word to last
  const detector = new Detector({ allow: [p] });
  const numbered = phrase12.join('\n'); // no sign: only the remembered words find it
  const out = (maskRequest({ messages: [{ role: 'user', content: numbered }] }, { vault, ledger: new Ledger(), detector }).body as any).messages[0].content;
  assert.equal(out, numbered);
  assert.equal(vault.size, 1);
});

test('allowing a phrase forgets its other remembered layouts at start', () => {
  const p = phrase12.join(' ');
  const array = phrase12.join('", "');
  const other = ['Zr5', 'hN8', 'cY2', 'wF6', 'pJ4'].join('');
  const slots = [{ value: array, kind: 'SECRET' as const }, { value: other, kind: 'SECRET' as const }];
  const tags = phrase12.map((x) => `<li>${x}</li>`).join('').slice(4, -5); // as learned: first word to last
  const proxy = createProxy({ upstream: 'https://api.example.test', log: () => {}, allow: [p], store: { load: () => [...slots, { value: tags, kind: 'SECRET' as const }], save() {} } });
  assert.ok(!proxy.vault.has(array));
  assert.ok(!proxy.vault.has(tags), 'a layout learned through tags has its words too');
  assert.ok(proxy.vault.has(other), 'another secret stays');
  // One layout allowed as written goes alone, as any value; the others stay masked.
  const one = createProxy({ upstream: 'https://api.example.test', log: () => {}, allow: [array], store: { load: () => [...slots, { value: tags, kind: 'SECRET' as const }], save() {} } });
  assert.ok(!one.vault.has(array));
  assert.ok(one.vault.has(tags));
});

test('an exempt layout stays exempt: in image text, and when it comes URL-encoded', () => {
  const array = phrase12.join('", "');
  const vault = new Vault();
  vault.add(phrase12.join(' '), 'SECRET', { basis: 'shape' });
  assert.deepEqual(inspectionHits(`["${array}"]`, new Detector({ allow: [array] }), vault), [], 'image text');
  // Allowed decoded (one word a line): its URL-encoded form is not learned again.
  const lines = phrase12.join('\n');
  const detector = new Detector({ allow: [lines] });
  const before = vault.size;
  const out = (maskRequest({ messages: [{ role: 'user', content: encodeURIComponent(lines) }] }, { vault, ledger: new Ledger(), detector }).body as any).messages[0].content;
  assert.equal(out, encodeURIComponent(lines));
  assert.equal(vault.size, before);
});

test('a phrase allowed by its words one space apart is not masked in a layout the detector finds alone', () => {
  const d2 = new Detector({ allow: [phrase12.join(' ')] });
  for (const t of [phrase12.map((x, i) => `${i + 1}. ${x}`).join('\n'), `mnemonic: ${phrase12.map((x) => x.toUpperCase()).join(' ')}`]) {
    // Not found at all (Detector drops allowed values), or found and allowed.
    assert.ok(d2.detect(t).every((h) => h.kind !== 'SECRET' || d2.allows(h.value)), t);
    const vault = new Vault();
    const out = (maskRequest({ messages: [{ role: 'user', content: t }] }, { vault, ledger: new Ledger(), detector: d2 }).body as any).messages[0].content;
    assert.equal(out, t);
    assert.equal(vault.size, 0);
  }
});

test('a remembered phrase in an image or PDF text, one word a line, is found', () => {
  const vault = new Vault();
  vault.add(phrase12.join(' '), 'SECRET', { basis: 'shape' });
  const hits = inspectionHits(phrase12.map((x, i) => `${i + 1}. ${x}`).join('\n').replace(/^\d+\. /gm, ''), new Detector(), vault);
  assert.deepEqual(hits.map((h) => h.kind), ['SECRET']);
});

test('with passwords not protected, a phrase in the dictionary is still found in another layout in an image', () => {
  const p = phrase12.join(' ');
  const vault = new Vault();
  vault.add(p, 'SECRET', { basis: 'shape' });
  const lines = phrase12.join('\n');
  assert.deepEqual(inspectionHits(lines, new Detector({ skipKinds: ['SECRET'], dictionary: [p] }), vault).map((h) => h.kind), ['SECRET']);
  assert.deepEqual(inspectionHits(lines, new Detector({ skipKinds: ['SECRET'] }), vault), []);
});

test('a phrase inside a longer run of list words is found by its checksum', () => {
  // "wallet" and "phrase" are list words too: the run is longer than the phrase.
  const p = phrase12.join(' ');
  assert.deepEqual(kinds(`my wallet seed phrase: ${p}`), [`SECRET:${p}`]);
  const q = phrase24.join(' ');
  assert.deepEqual(kinds(`able about ${q} actor`), [`SECRET:${q}`]);
});

test('word lists are not phrases: alphabetical, or a run longer than 40 words', () => {
  // A sorted 24-word run whose checksum happens to pass.
  const first = WORDS.slice(0, 230).filter((_, i) => i % 10 === 0);
  const last = WORDS.slice(300).find((w) => bip39Valid([...first, w].map((x) => WORDS.indexOf(x))))!;
  assert.ok(last);
  assert.deepEqual(kinds(`mnemonic: ${[...first, last].join(' ')}`), []);
  // The whole list, and a valid phrase within 30 more list words.
  assert.deepEqual(mnemonicHits(WORDS.join('\n')), []);
  assert.deepEqual(mnemonicHits(`${phrase24.join(' ')} ${WORDS.slice(500, 530).join(' ')}`), []);
  // The source file of the list (capitalized words run together) has no run at all.
  assert.deepEqual(mnemonicHits(WORDS.map((w) => w[0].toUpperCase() + w.slice(1)).join('')), []);
});

test('an animal list with a passing checksum is not a phrase without context', () => {
  const animals = ['cat', 'dog', 'horse', 'lion', 'tiger', 'zebra', 'monkey', 'rabbit', 'eagle', 'shark', 'whale'];
  const twelfth = WORDS.find((w) => bip39Valid([...animals, w].map((x) => WORDS.indexOf(x))))!;
  const list = [...animals, twelfth].join(', ');
  assert.deepEqual(kinds(`animals: ${list}`), []);
});

test('a broken word or separator ends the run', () => {
  const p = [...phrase24];
  assert.deepEqual(kinds([...p.slice(0, 12), 'notaword', ...p.slice(12)].join(' ')), []);
  assert.deepEqual(kinds(p.join('_')), []);
  assert.deepEqual(kinds(p.join('.')), []);
});

test('a public development phrase (one word filling it) is not a secret', () => {
  // Hardhat's and Foundry's default: "test" eleven times and a word that makes the checksum.
  const words = [...Array(11).fill('test')];
  const last = WORDS.find((w) => bip39Valid([...words, w].map((x) => WORDS.indexOf(x))))!;
  const dev = [...words, last].join(' ');
  for (const text of [`mnemonic: "${dev}"`, `MNEMONIC="${dev}"`, `anvil --mnemonic "${dev}"`]) assert.deepEqual(kinds(text), [], text);
});

test('several phrases next to each other: one a line, JSON arrays, numbered lists', () => {
  const a = bip39(bytes(32, 'two-a'));
  const b = bip39(bytes(32, 'two-b'));
  const c = bip39(bytes(32, 'two-c'));
  const want = [a, b, c].map((w) => `SECRET:${w.join(' ')}`);
  assert.deepEqual(kinds([a, b, c].map((w) => w.join(' ')).join('\n')), want, 'one a line');
  assert.deepEqual(kinds([a, b, c].map((w) => w.join(' ')).join('\n\n')), want, 'blank lines');
  assert.deepEqual(
    d.detect(JSON.stringify([a, b, c])).map((h) => h.kind),
    ['SECRET', 'SECRET', 'SECRET'],
    'JSON array of arrays',
  );
  const numbered = [a, b].map((w) => w.map((x, i) => `${i + 1}. ${x}`).join('\n')).join('\n');
  assert.deepEqual(d.detect(numbered).map((h) => h.kind), ['SECRET', 'SECRET'], 'two numbered lists');
  // A shuffled word list, a word a line, is still one long run.
  const shuffled = WORDS.slice(0, 300).map((w, i) => WORDS[(i * 7919) % 2048]);
  assert.deepEqual(mnemonicHits(shuffled.join('\n')), []);
});

test('a list word before the phrase does not shift it, even when a shifted window passes', () => {
  // Find a 12-word phrase whose window starting at "phrase" also passes its checksum.
  let p: string[] = [];
  for (let i = 0; !p.length; i++) {
    const w = bip39(bytes(16, `shift${i}`));
    if (bip39Valid(['phrase', ...w.slice(0, 11)].map((x) => WORDS.indexOf(x)))) p = w;
  }
  assert.deepEqual(kinds(`Backup seed phrase\n${p.join(' ')}`), [`SECRET:${p.join(' ')}`]);
  // The same for 24 words after a list word in the sentence.
  let q: string[] = [];
  for (let i = 0; !q.length; i++) {
    const w = bip39(bytes(32, `shift24-${i}`));
    if (bip39Valid(['able', ...w.slice(0, 23)].map((x) => WORDS.indexOf(x)))) q = w;
  }
  assert.deepEqual(kinds(`able: ${q.join(' ')}`), [`SECRET:${q.join(' ')}`]);
});

test('capitalized words: the first one, or every one', () => {
  const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
  for (const w of [[cap(phrase24[0]), ...phrase24.slice(1)], phrase24.map(cap)]) {
    const p = w.join(' ');
    assert.deepEqual(kinds(p), [`SECRET:${p}`], p.slice(0, 20));
  }
});

test('dashboard hints: a seed phrase shows its word count, a key its format marker', () => {
  assert.equal(hintOf(phrase24.join(' '), 'SECRET'), '24단어');
  assert.equal(mnemonicWords(phrase12.join('\\n')), 12);
  // The encoded forms learned beside it (URL, \u escapes): the tail would show part of a word.
  assert.equal(hintOf(phrase24.join('%2C%20'), 'SECRET'), '24단어');
  assert.equal(hintOf(phrase24.join('\\u0020'), 'SECRET'), '24단어');
  assert.equal(hintOf(phrase24.join('&nbsp;'), 'SECRET'), '24단어');
  const xprv = SAMPLES.find((s) => s.name === 'xprv')!.value;
  assert.match(hintOf(xprv, 'SECRET'), /^xprv[^•…]{0,2}•+(?:…•+)?[^•…]{1,4}$/);
  const nsec = SAMPLES.find((s) => s.name === 'Nostr nsec')!.value;
  assert.match(hintOf(nsec, 'SECRET'), /^nsec1[^•…]{0,2}•/);
});
