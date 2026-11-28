// Crypto wallet keys and addresses: the decoders and checksums behind the WALLET and SECRET rules
// in detect.ts. Every format here carries a checksum (or a fixed version byte with one), so a
// random string of the same shape is rejected: no key word is needed next to the value.
import { createHash, getHashes } from 'node:crypto';

export const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** XRP Ledger's base58 alphabet (r is zero). */
export const XRP58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const startsWith = (b: Uint8Array, prefix: readonly number[]) => prefix.every((x, i) => b[i] === x);

const DIGITS = new Map<string, Int8Array>();
/** Character code → digit (-1 outside the alphabet). */
function digits(alphabet: string): Int8Array {
  let d = DIGITS.get(alphabet);
  if (!d) {
    d = new Int8Array(128).fill(-1);
    for (let i = 0; i < alphabet.length; i++) d[alphabet.charCodeAt(i)] = i;
    DIGITS.set(alphabet, d);
  }
  return d;
}

/** Base58 bytes, leading zero characters kept as zero bytes; null on a character outside the alphabet. */
export function b58decode(v: string, alphabet = B58): Uint8Array | null {
  const map = digits(alphabet);
  // Little-endian bytes, multiplied by 58 and added to per character (small numbers, no BigInt).
  const bytes = new Uint8Array(v.length);
  let len = 0;
  for (let i = 0; i < v.length; i++) {
    const code = v.charCodeAt(i);
    let carry = code < 128 ? map[code] : -1;
    if (carry < 0) return null;
    for (let j = 0; j < len; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 255;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes[len++] = carry & 255;
      carry >>= 8;
    }
  }
  let zeros = 0;
  while (zeros < v.length && v[zeros] === alphabet[0]) zeros++;
  const out = new Uint8Array(zeros + len);
  for (let j = 0; j < len; j++) out[zeros + j] = bytes[len - 1 - j];
  return out;
}

/** The Base58Check payload (checksum removed), or null when the double SHA-256 checksum fails. */
export function b58check(v: string, alphabet = B58): Uint8Array | null {
  const b = b58decode(v, alphabet);
  if (!b || b.length < 5) return null;
  const body = b.subarray(0, b.length - 4);
  const sum = sha256(sha256(body));
  for (let i = 0; i < 4; i++) if (sum[i] !== b[body.length + i]) return null;
  return body;
}

/** Base58Check with one of the prefixes followed by exactly `size` bytes. */
export function b58prefixed(v: string, prefixes: readonly (readonly number[])[], size: number, alphabet = B58): boolean {
  const b = b58check(v, alphabet);
  return b !== null && prefixes.some((p) => b.length === p.length + size && startsWith(b, p));
}

// --- bech32 (BIP173), bech32m (BIP350) ---

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;

function bech32Polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const x of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ x;
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= G[i];
  }
  return chk;
}

interface Bech32 {
  hrp: string;
  /** 5-bit groups, checksum removed. */
  data: number[];
  /** bech32m (BIP350) rather than bech32. */
  m: boolean;
}

/** One case only, any length (Cardano addresses pass BIP173's 90 characters); null on a bad checksum. */
export function bech32Decode(v: string): Bech32 | null {
  if (v !== v.toLowerCase() && v !== v.toUpperCase()) return null;
  const s = v.toLowerCase();
  const sep = s.lastIndexOf('1');
  if (sep < 1 || s.length - sep - 1 < 6) return null;
  const hrp = s.slice(0, sep);
  const data: number[] = [];
  for (const c of s.slice(sep + 1)) {
    const x = BECH32.indexOf(c);
    if (x < 0) return null;
    data.push(x);
  }
  const hrpValues = [...hrp].map((c) => c.charCodeAt(0));
  const chk = bech32Polymod([...hrpValues.map((c) => c >> 5), 0, ...hrpValues.map((c) => c & 31), ...data]);
  if (chk !== 1 && chk !== BECH32M_CONST) return null;
  return { hrp, data: data.slice(0, -6), m: chk === BECH32M_CONST };
}

/** 5-bit groups to bytes; null when the padding is longer than a group or not zero. */
function fromWords(words: number[]): Uint8Array | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const w of words) {
    acc = ((acc << 5) | w) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(out);
}

/** Plain bech32 (not m) with this prefix and a payload of one of these byte sizes (or that passes the size test). */
export function bech32Bytes(v: string, hrp: string, sizes: readonly number[] | ((n: number) => boolean)): boolean {
  const d = bech32Decode(v);
  if (!d || d.m || d.hrp !== hrp) return false;
  const bytes = fromWords(d.data);
  return bytes !== null && (typeof sizes === 'function' ? sizes(bytes.length) : sizes.includes(bytes.length));
}

/** A segwit address (bc1, ltc1): witness v0 is bech32 with a 20 or 32 byte program, v1+ bech32m. */
export function segwitValid(v: string, hrp: string): boolean {
  const d = bech32Decode(v);
  if (!d || d.hrp !== hrp || d.data.length < 1 || d.data[0] > 16) return false;
  if (d.m !== (d.data[0] !== 0)) return false;
  const program = fromWords(d.data.slice(1));
  if (!program || program.length < 2 || program.length > 40) return false;
  return d.data[0] !== 0 || program.length === 20 || program.length === 32;
}

// --- cashaddr (Bitcoin Cash) ---

function cashPolymod(values: number[]): bigint {
  let c = 1n;
  for (const d of values) {
    const c0 = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    if (c0 & 0x01n) c ^= 0x98f2bc8e61n;
    if (c0 & 0x02n) c ^= 0x79b76d99e2n;
    if (c0 & 0x04n) c ^= 0xf33e5fb3c4n;
    if (c0 & 0x08n) c ^= 0xae2eabe2a8n;
    if (c0 & 0x10n) c ^= 0x1e4f43e470n;
  }
  return c ^ 1n;
}

/** A Bitcoin Cash address without its `bitcoincash:` prefix (the checksum covers it either way): P2PKH or P2SH, 20 bytes. */
export function cashaddrValid(payload: string): boolean {
  if (payload !== payload.toLowerCase() && payload !== payload.toUpperCase()) return false;
  const data: number[] = [];
  for (const c of payload.toLowerCase()) {
    const x = BECH32.indexOf(c);
    if (x < 0) return false;
    data.push(x);
  }
  if (data.length !== 42) return false;
  const prefix = [...'bitcoincash'].map((c) => c.charCodeAt(0) & 31);
  if (cashPolymod([...prefix, 0, ...data]) !== 0n) return false;
  const bytes = fromWords(data.slice(0, -8));
  // Version byte: type 0 (P2PKH) or 1 (P2SH) in bits 3-6, size 0 (160 bits) in bits 0-2.
  return bytes !== null && bytes.length === 21 && (bytes[0] === 0x00 || bytes[0] === 0x08);
}

// --- base32 (RFC 4648, no padding): Stellar, Algorand ---

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Bytes, or null on a character outside the alphabet or leftover bits that are not zero. */
function b32decode(v: string): Uint8Array | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const c of v) {
    const x = B32.indexOf(c);
    if (x < 0) return null;
    acc = ((acc << 5) | x) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(out);
}

function crc16xmodem(b: Uint8Array): number {
  let crc = 0;
  for (const x of b) {
    crc ^= x << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** A Stellar strkey (SEP-23) with this version byte and payload size; the CRC16 is little-endian. */
export function strkeyValid(v: string, version: number, size: number): boolean {
  const b = b32decode(v);
  if (!b || b.length !== 1 + size + 2 || b[0] !== version) return false;
  const crc = crc16xmodem(b.subarray(0, 1 + size));
  return b[1 + size] === (crc & 255) && b[2 + size] === crc >> 8;
}

/** An Algorand address: a 32-byte public key and the last 4 bytes of its SHA-512/256. */
export function algorandValid(v: string): boolean {
  const b = b32decode(v);
  if (!b || b.length !== 36) return false;
  const sum = createHash('sha512-256').update(b.subarray(0, 32)).digest();
  return sum.subarray(28).equals(b.subarray(32));
}

// --- TON ---

/**
 * A TON user-friendly address: flags (0x11 bounceable, 0x51 not; testnet ones are left out),
 * workchain 0 or -1, a 32-byte account ID and a big-endian CRC16, in either base64 alphabet.
 */
export function tonValid(v: string): boolean {
  if (v.length !== 48 || (/[+/]/.test(v) && /[-_]/.test(v))) return false;
  const b = Buffer.from(v.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (b.length !== 36 || (b[0] !== 0x11 && b[0] !== 0x51) || (b[1] !== 0x00 && b[1] !== 0xff)) return false;
  const crc = crc16xmodem(b.subarray(0, 34));
  return b[34] === crc >> 8 && b[35] === (crc & 255);
}

// --- SS58 (Polkadot, Kusama, generic Substrate) ---

const SS58_PREFIXES = [0, 2, 42];
const SS58PRE = Buffer.from('SS58PRE');

/** A 32-byte account with a one-byte network prefix (Polkadot 0, Kusama 2, Substrate 42) and two blake2b-512 checksum bytes. */
export function ss58Valid(v: string): boolean {
  const b = b58decode(v);
  if (!b || b.length !== 35 || !SS58_PREFIXES.includes(b[0])) return false;
  const sum = createHash('blake2b512').update(SS58PRE).update(b.subarray(0, 33)).digest();
  return sum[0] === b[33] && sum[1] === b[34];
}

// --- Monero ---

/** Encoded length of a block of 0..8 bytes in Monero's base58 (8-byte blocks, 11 characters each). */
const XMR_BLOCK = [0, 2, 3, 5, 6, 7, 9, 10, 11];

function xmrDecode(v: string): Uint8Array | null {
  const full = Math.floor(v.length / 11);
  const restBytes = XMR_BLOCK.indexOf(v.length % 11);
  if (restBytes < 0) return null;
  const out: number[] = [];
  for (let i = 0; i <= full; i++) {
    const chunk = v.slice(i * 11, i * 11 + 11);
    const size = i < full ? 8 : restBytes;
    if (!chunk) break;
    let n = 0n;
    for (const c of chunk) {
      const x = B58.indexOf(c);
      if (x < 0) return null;
      n = n * 58n + BigInt(x);
    }
    if (n >> BigInt(size * 8) !== 0n) return null;
    for (let k = size - 1; k >= 0; k--) out.push(Number((n >> BigInt(k * 8)) & 255n));
  }
  return Uint8Array.from(out);
}

// Network bytes on mainnet: standard address, integrated address, subaddress.
const XMR_NET = new Map([
  [0x12, 69],
  [0x13, 77],
  [0x2a, 69],
]);

/** A Monero mainnet address: network byte, keys (and a payment ID), the first 4 bytes of keccak-256. */
export function moneroValid(v: string): boolean {
  const b = xmrDecode(v);
  if (!b || XMR_NET.get(b[0]) !== b.length) return false;
  const sum = keccak256(b.subarray(0, b.length - 4));
  return sum.subarray(0, 4).equals(Buffer.from(b.subarray(b.length - 4)));
}

// Keccak-256 (the original padding, not SHA3-256's). Node has it only with OpenSSL 3.2+, and a
// system OpenSSL can be older, so it is also computed here. Round constants and rotations come from
// their definitions rather than typed-in tables.
const MASK64 = (1n << 64n) - 1n;
const rotl = (x: bigint, n: number) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK64);
const ROT: number[] = (() => {
  const r = new Array<number>(25).fill(0);
  let x = 1;
  let y = 0;
  for (let t = 0; t < 24; t++) {
    r[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64;
    [x, y] = [y, (2 * x + 3 * y) % 5];
  }
  return r;
})();
const RC: bigint[] = (() => {
  const bit = (t: number) => {
    let r = 1;
    for (let i = 0; i < t % 255; i++) {
      r <<= 1;
      if (r & 0x100) r ^= 0x171;
    }
    return r & 1;
  };
  return Array.from({ length: 24 }, (_, i) => {
    let rc = 0n;
    for (let j = 0; j < 7; j++) if (bit(j + 7 * i)) rc |= 1n << BigInt(2 ** j - 1);
    return rc;
  });
})();

function keccakF(s: bigint[]): void {
  for (let round = 0; round < 24; round++) {
    const c = Array.from({ length: 5 }, (_, x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) s[x + y] ^= d;
    }
    const b = new Array<bigint>(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
    for (let y = 0; y < 25; y += 5) for (let x = 0; x < 5; x++) s[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & MASK64 & b[((x + 2) % 5) + y]);
    s[0] ^= RC[round];
  }
}

const NATIVE_KECCAK = getHashes().includes('keccak-256');

/** Keccak-256: OpenSSL's when Node has it (about 50 times faster), else keccak256js. */
export const keccak256 = (data: Uint8Array): Buffer => (NATIVE_KECCAK ? createHash('keccak-256').update(data).digest() : keccak256js(data));

export function keccak256js(data: Uint8Array): Buffer {
  const rate = 136;
  const padded = new Uint8Array((Math.floor(data.length / rate) + 1) * rate);
  padded.set(data);
  padded[data.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const s = new Array<bigint>(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let k = 7; k >= 0; k--) lane = (lane << 8n) | BigInt(padded[off + i * 8 + k]);
      s[i] ^= lane;
    }
    keccakF(s);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) for (let k = 0; k < 8; k++) out[i * 8 + k] = Number((s[i] >> BigInt(8 * k)) & 255n);
  return out;
}

// --- Keys ---

// WIF versions: Bitcoin 0x80, Litecoin 0xB0, Dogecoin 0x9E, testnet 0xEF.
const WIF_VERSIONS = [0x80, 0xb0, 0x9e, 0xef];

/** A WIF private key: version, 32 bytes, and 0x01 when the public key is compressed. */
export function wifValid(v: string): boolean {
  const b = b58check(v);
  if (!b || !WIF_VERSIONS.includes(b[0])) return false;
  return b.length === 33 || (b.length === 34 && b[33] === 0x01);
}

/**
 * A BIP32 extended key of any coin or network (xprv, zpub, Ltub, tpub...): 78 bytes whose key
 * field (from byte 45) is 0x00 + a private key, or a compressed public key.
 */
export function extendedKeyKind(v: string): 'SECRET' | 'WALLET' | null {
  const b = b58check(v);
  if (!b || b.length !== 78) return null;
  if (b[45] === 0x00) return 'SECRET';
  return b[45] === 0x02 || b[45] === 0x03 ? 'WALLET' : null;
}

/** An XRP Ledger address: classic r… (version 0) or an X-address (mainnet, flags 0 or 1, unused tag bytes zero). */
export function xrpAddressValid(v: string): boolean {
  const b = b58check(v, XRP58);
  if (!b) return false;
  if (b.length === 21) return b[0] === 0x00;
  if (b.length !== 31 || b[0] !== 0x05 || b[1] !== 0x44) return false;
  const tag = b.subarray(23);
  if (b[22] === 0x00) return tag.every((x) => x === 0);
  return b[22] === 0x01 && tag.subarray(4).every((x) => x === 0);
}

/** An XRP Ledger seed: secp256k1 family seed (s…, version 0x21) or ed25519 (sEd…), 16 bytes. */
export function xrpSeedValid(v: string): boolean {
  return b58prefixed(v, [[0x21], [0x01, 0xe1, 0x4b]], 16, XRP58);
}

// Tezos base58 prefixes (octez src/lib_crypto/base58.ml).
const TEZOS_ADDRESS = [
  [6, 161, 159], // tz1
  [6, 161, 161], // tz2
  [6, 161, 164], // tz3
  [6, 161, 166], // tz4
  [6, 161, 169], // tz5
  [2, 90, 121], // KT1
];
const TEZOS_SECRET: [number[], number][] = [
  [[13, 15, 58, 7], 32], // edsk (seed)
  [[43, 246, 78, 7], 64], // edsk (secret key)
  [[17, 162, 224, 201], 32], // spsk
  [[16, 81, 238, 189], 32], // p2sk
  [[3, 150, 192, 40], 32], // BLsk
  [[7, 90, 60, 179, 41], 56], // edesk
  [[9, 237, 241, 174, 150], 56], // spesk
  [[9, 48, 57, 115, 171], 56], // p2esk
  [[2, 5, 30, 53, 25], 56], // BLesk
];

export const tezosAddressValid = (v: string): boolean => b58prefixed(v, TEZOS_ADDRESS, 20);
export const tezosSecretValid = (v: string): boolean => TEZOS_SECRET.some(([p, size]) => b58prefixed(v, [p], size));

/** A BIP38 encrypted private key (6P…): non-EC (0x0142) or EC-multiplied (0x0143). */
export const bip38Valid = (v: string): boolean => b58prefixed(v, [[0x01, 0x42], [0x01, 0x43]], 37);

// --- One pass for every base58 format ---

type WalletKind = 'WALLET' | 'SECRET';

// Shape (first characters and length) → check. Tried in order; the first shape that fits and
// passes decides. Mainnet addresses only; keys of any network.
const BASE58_FORMATS: [RegExp, (v: string) => boolean, WalletKind][] = [
  [/^[13].{25,34}$/, (v) => b58prefixed(v, [[0x00], [0x05]], 20), 'WALLET'], // Bitcoin P2PKH, P2SH
  [/^T.{33}$/, (v) => b58prefixed(v, [[0x41]], 20), 'WALLET'], // TRON
  [/^[LM].{26,33}$/, (v) => b58prefixed(v, [[0x30], [0x32]], 20), 'WALLET'], // Litecoin
  [/^[DA9].{25,33}$/, (v) => b58prefixed(v, [[0x1e], [0x16]], 20), 'WALLET'], // Dogecoin
  [/^(?:r.{24,34}|X.{46})$/, xrpAddressValid, 'WALLET'], // XRP Ledger classic, X-address
  [/^(?:tz[1-5]|KT1).{33}$/, tezosAddressValid, 'WALLET'],
  [/^(?:[48].{94}|4.{105})$/, moneroValid, 'WALLET'], // standard, subaddress; integrated
  [/^.{47,48}$/, ss58Valid, 'WALLET'], // Polkadot, Kusama, Substrate
  [/^[5KL69cQT].{50,51}$/, wifValid, 'SECRET'],
  [/^6P.{56}$/, bip38Valid, 'SECRET'],
  [/^s.{28,30}$/, xrpSeedValid, 'SECRET'],
  [/^(?:(?:edsk|spsk|p2sk|BLsk).{50}|edsk.{94}|(?:edesk|spesk|p2esk|BLesk).{83})$/, tezosSecretValid, 'SECRET'],
];

/** The kind of a base58 word of 25 to 111 characters that is a wallet address or key, else null. */
export function base58Kind(v: string): WalletKind | null {
  // A BIP32 extended key (xpub, zprv, Ltub...): its key field says which.
  if (v.length === 111) return extendedKeyKind(v);
  for (const [shape, check, kind] of BASE58_FORMATS) if (shape.test(v) && check(v)) return kind;
  return null;
}

/** An upper-case base32 word: Stellar account G…, muxed account M…, secret seed S… (SEP-23), or an Algorand address. */
export function base32Kind(v: string): WalletKind | null {
  if (v.length === 58) return algorandValid(v) ? 'WALLET' : null;
  if (v.length === 56 && v[0] === 'G') return strkeyValid(v, 6 << 3, 32) ? 'WALLET' : null;
  if (v.length === 56 && v[0] === 'S') return strkeyValid(v, 18 << 3, 32) ? 'SECRET' : null;
  return v.length === 69 && v[0] === 'M' && strkeyValid(v, 12 << 3, 40) ? 'WALLET' : null;
}

// SLIP-0173 prefixes of Cosmos SDK chains whose accounts are 20 or 32 bytes.
const COSMOS = new Set('akash axelar band celestia cosmos cro dydx dym evmos init inj juno kava kujira neutron noble osmo persistence regen secret sei stars stride terra thor'.split(' '));
// CIP-5 secret key prefixes (and the older ed25519 ones): every one ends in _sk or _xsk.
const CARDANO_SECRET = /^(?:(?:acct|addr|root|stake)(?:_shared)?|cc_cold|cc_hot|cvote|drep|gen|gen_deleg|gen_utxo|kes|policy|pool|vrf|ed25519e?|ed25519_bip32)_x?sk$/;

/** A bech32 word: segwit (bc1, ltc1), Cosmos account, Cardano address (CIP-19), Nostr nsec, Cardano secret key (CIP-5). */
export function bech32Kind(v: string): WalletKind | null {
  const hrp = v.slice(0, v.lastIndexOf('1')).toLowerCase();
  if (hrp === 'bc' || hrp === 'ltc') return segwitValid(v, hrp) ? 'WALLET' : null;
  if (v !== v.toLowerCase()) return null; // upper case is valid bech32, but only segwit addresses are written so
  if (COSMOS.has(hrp)) return bech32Bytes(v, hrp, [20, 32]) ? 'WALLET' : null;
  // A header byte and at least one 28-byte credential.
  if (hrp === 'addr' || hrp === 'stake') return bech32Bytes(v, hrp, (n) => n >= 29) ? 'WALLET' : null;
  if (hrp === 'nsec') return bech32Bytes(v, hrp, [32]) ? 'SECRET' : null;
  return CARDANO_SECRET.test(hrp) && bech32Bytes(v, hrp, (n) => n >= 32) ? 'SECRET' : null;
}
