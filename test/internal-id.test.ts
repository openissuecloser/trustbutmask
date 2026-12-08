// INTERNAL_ID (an internal number remembered from a shadow-mode candidate): bounded by digits on a
// side it starts or ends with a digit, as IPs are, so a short number does not spread into others.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';

// Made up, assembled at run time.
const NUM = ['123', '45'].join('');
const CODE = ['CUST', '000123'].join('-');

test('INTERNAL_ID: a remembered number is masked beside letters and marks, not inside a longer number', () => {
  const v = new Vault();
  const n = v.add(NUM, 'INTERNAL_ID');
  const c = v.add(CODE, 'INTERNAL_ID');
  for (const [text, want] of [
    [`id ${NUM} done`, `id ${n} done`],
    [`id=${NUM};`, `id=${n};`],
    [`emp${NUM}x`, `emp${n}x`], // letters on both sides: the number all the same
    [`%20${NUM}`, `%20${n}`], // an escape ending in a digit is a separator
    [`${NUM}6`, `${NUM}6`], // a digit after: another number
    [`9${NUM}`, `9${NUM}`], // a digit before
    [`2026${NUM}0915`, `2026${NUM}0915`], // inside a timestamp
    [`${CODE} ok`, `${c} ok`],
    [`X${CODE}`, `X${c}`], // starts with a letter: not bounded in front
    [`${CODE}4`, `${CODE}4`], // ends with a digit: bounded behind
  ] as const) {
    assert.equal(v.mask(text), want, text);
  }
  // The egress check agrees: what mask leaves is no leak.
  for (const s of [`${NUM}6`, `9${NUM}`, `${CODE}4`]) assert.equal(v.leaks(JSON.stringify({ t: s })), false, s);
  assert.equal(v.leaks(JSON.stringify({ t: `id ${NUM}` })), true);
});

test('INTERNAL_ID: a request with the number inside a longer one goes out with it as it was, and the number alone masked', () => {
  const vault = new Vault([{ value: NUM, kind: 'INTERNAL_ID' }]);
  const ctx = { vault, ledger: new Ledger(), detector: new Detector() };
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: `order ${NUM}6 for customer ${NUM}` }] }, ctx);
  const text = (r.body as { messages: { content: string }[] }).messages[0].content;
  assert.equal(text, `order ${NUM}6 for customer ${vault.labelOf(NUM)}`);
});
