import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { ibanValid } from '../src/iban.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

const d = new Detector();
const banks = (s: string) => d.detect(s).filter((h) => h.kind === 'BANK_ACCOUNT').map((h) => h.value);

// IBANs built at runtime from a made-up account part, with the check digits computed, so the
// proxy running this session does not learn them from the file.
function mod97(s: string): number {
  let rest = 0;
  for (const c of s) {
    const n = c <= '9' ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55;
    rest = (n < 10 ? rest * 10 + n : rest * 100 + n) % 97;
  }
  return rest;
}
function iban(country: string, bban: string): string {
  const check = 98 - mod97(bban + country + '00');
  return country + String(check).padStart(2, '0') + bban;
}
const grouped = (v: string) => v.match(/.{1,4}/g)!.join(' ');
// Account parts of each country's length (letters where that country's banks use them).
const DE = iban('DE', '1234' + '5678' + '9012' + '3456' + '78');
const GB = iban('GB', 'ABCD' + '1234' + '5612' + '3456' + '78');
const FR = iban('FR', '1234' + '5123' + '4512' + '3456' + '7890' + '1' + '23');
const BE = iban('BE', '1234' + '5678' + '9012');
const NO = iban('NO', '1234' + '5678' + '901');
const RU = iban('RU', '1234' + '5678' + '9012' + '3456' + '7890' + '1234' + '5678' + '9');
const LC = iban('LC', 'ABCD' + '1234' + '5678' + '9012' + '3456' + '7890' + '1234');

test('IBAN: valid check digits and lengths', () => {
  for (const v of [DE, GB, FR, BE, NO, RU, LC]) assert.ok(ibanValid(v), v.slice(0, 2));
  const wrong = DE.slice(0, 2) + String((Number(DE.slice(2, 4)) % 97) + 1).padStart(2, '0') + DE.slice(4);
  assert.equal(ibanValid(wrong), false, 'check digits off by one');
  assert.equal(ibanValid(DE + '0'), false, 'one character too long for DE');
  assert.equal(ibanValid(iban('XX', '1234' + '5678' + '9012' + '3456' + '78')), false, 'unknown country');
});

test('IBAN: written whole or in groups, no key word needed', () => {
  for (const v of [DE, GB, FR, BE, NO, RU, LC]) {
    assert.deepEqual(banks(v), [v], v.slice(0, 2));
    assert.deepEqual(banks(`IBAN: ${grouped(v)}`), [grouped(v)], `${v.slice(0, 2)} grouped`);
  }
  // Next to an account word the Korean spaced-account rule also takes the digit groups (the
  // domestic account inside the IBAN); the IBAN itself is found whole, and masked longest first.
  assert.equal(banks(`해외송금 받을 계좌 ${grouped(GB)}`)[0], grouped(GB), 'Korean context');
  assert.deepEqual(banks(`"iban":"${DE}"`), [DE], 'JSON value');
  assert.deepEqual(banks(`a\\n${DE}\\n`), [DE], 'after an escaped newline in a JSON string');
  assert.deepEqual(banks(`(${DE}).`), [DE], 'in brackets, before a full stop');
  assert.deepEqual(banks(`계좌:${DE}입니다`), [DE], 'Korean right after it');
});

test('IBAN: a word after the last group is not part of it', () => {
  // BE ends on a full group, so a four-letter word after it fits the pattern too.
  assert.deepEqual(banks(`${grouped(BE)} EUR 송금`), [grouped(BE)]);
  assert.deepEqual(banks(`${grouped(BE)} ABCD`), [grouped(BE)]);
  assert.deepEqual(banks(`${grouped(DE)} EUR`), [grouped(DE)], 'last group shorter');
});

test('IBAN: a token before it, or another IBAN right after one', () => {
  // RF18 is an ISO 11649 payment reference: shaped like a first group, it starts the match.
  assert.deepEqual(banks(`RF18 ${grouped(DE)}`), [grouped(DE)]);
  assert.deepEqual(banks(`ID42 ${grouped(GB)} EUR`), [grouped(GB)]);
  // BE ends on a full group, so the next IBAN's groups continue the match.
  const BE2 = iban('BE', '9876' + '5432' + '1098');
  assert.deepEqual(banks(`${grouped(BE)} ${grouped(BE2)}`), [grouped(BE), grouped(BE2)]);
  assert.deepEqual(banks(`${grouped(BE)} ${grouped(DE)}`), [grouped(BE), grouped(DE)]);
  assert.deepEqual(banks(`${BE} ${DE}`), [BE, DE], 'written whole');
});

test('IBAN: other separators, the same one throughout', () => {
  const nbsp = grouped(DE).replaceAll(' ', '\u00a0');
  assert.deepEqual(banks(nbsp), [nbsp], 'no-break space');
  const hyphen = grouped(FR).replaceAll(' ', '-');
  assert.deepEqual(banks(hyphen), [hyphen], 'hyphen');
  assert.deepEqual(banks(`IBAN${DE}`), [DE], 'glued to the word IBAN');
  const mixed = grouped(DE).replace(' ', '-');
  assert.deepEqual(banks(mixed), [], 'one hyphen among spaces');
});

test('IBAN look-alikes', () => {
  const bad = DE.slice(0, 2) + String((Number(DE.slice(2, 4)) % 97) + 1).padStart(2, '0') + DE.slice(4);
  for (const s of [
    bad, // check digits wrong
    DE.toLowerCase(), // lower case
    DE + '0', // too long for its country
    DE.slice(0, -1), // too short
    'X' + DE, // inside a longer run
    DE + 'A',
    iban('US', '1234' + '5678' + '9012' + '3456' + '78'), // not an IBAN country
    'DE12' + 'ABCDEF0123456789'.repeat(4), // a long upper-case hex run starting like one
  ])
    assert.deepEqual(banks(s), [], s);
});

test('IBAN: masked whole, so no digits of it go out', () => {
  const vault = new Vault();
  const ctx = { detector: d, vault, ledger: new Ledger() };
  for (const v of [DE, grouped(BE)]) {
    const sent = (maskRequest({ messages: [{ role: 'user', content: `해외송금 ${v} EUR` }] }, ctx).body as any).messages[0].content as string;
    assert.ok(!sent.includes(v), v);
    assert.ok(!/\d{4}/.test(sent), `no group of digits left: ${sent}`);
  }
});

test('IBAN: linear on long runs', () => {
  assertLinear((n) => {
    const text = ('DE12 ' + 'ABCD '.repeat(8)).repeat(n);
    return () => d.detect(text);
  }, 4000, 'grouped look-alikes');
  assertLinear((n) => {
    const text = 'DE12' + 'A1'.repeat(n);
    return () => d.detect(text);
  }, 20000, 'one long run');
  assertLinear((n) => {
    const text = 'AB12 '.repeat(n);
    return () => d.detect(text);
  }, 4000, 'every token a possible start');
  assertLinear((n) => {
    const text = '\\nDE12'.repeat(n);
    return () => d.detect(text);
  }, 4000, 'after escaped breaks');
});
