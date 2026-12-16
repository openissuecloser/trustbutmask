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
  const n = v.add(NUM, 'INTERNAL_ID', { basis: 'shape' });
  const c = v.add(CODE, 'INTERNAL_ID', { basis: 'shape' });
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

test('INTERNAL_ID: beside other remembered values and escapes, masking and the egress check agree (nothing blocked, nothing out)', () => {
  const word = ['Zent', 'rix', '7'].join(''); // a DICT entry ending in a digit
  const lead = ['8', 'Quor', 'nel'].join(''); // a DICT entry starting with a digit
  const vault = new Vault([
    { value: NUM, kind: 'INTERNAL_ID' },
    { value: word, kind: 'DICT' },
    { value: lead, kind: 'DICT' },
  ]);
  const n = vault.labelOf(NUM)!;
  const send = (content: string) => {
    const r = maskRequest({ model: 'm', messages: [{ role: 'user', content }] }, { vault, ledger: new Ledger(), detector: new Detector() });
    return (r.body as { messages: { content: string }[] }).messages[0].content;
  };
  // A value ending in a digit just before: a separator, the number masked.
  assert.equal(send(`${word}${NUM} x`), `${vault.labelOf(word)}${n} x`);
  // A value starting with a digit just after: the number left as it is, the value masked, not blocked.
  assert.equal(send(`x ${NUM}${lead}`), `x ${NUM}${vault.labelOf(lead)}`);
  // A control character before (\u0001 in the JSON sent, an escape ending in a digit) or %20: masked.
  assert.equal(send(`\u0001${NUM}`), `\u0001${n}`);
  assert.equal(send(`a%20${NUM}`), `a%20${n}`);
  // The egress check alone (masking already replaced the number above): the escape before is a separator there too.
  assert.equal(vault.leaks(JSON.stringify({ t: `\u0001${NUM}` })), true);
  // A number ending in a control character: its JSON form ends in a hex digit (\u0001), but the
  // bound is the value's own last character, so a digit after it does not refuse it. Masking sees
  // the value itself either way; the leaks line is what tells the egress form's bound apart.
  const odd = ['77', '881', '\u0001'].join('');
  const oddVault = new Vault([{ value: odd, kind: 'INTERNAL_ID' }]);
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: `${odd}9 x` }] }, { vault: oddVault, ledger: new Ledger(), detector: new Detector() });
  assert.equal((r.body as { messages: { content: string }[] }).messages[0].content, `${oddVault.labelOf(odd)}9 x`);
  assert.equal(oddVault.leaks(JSON.stringify({ t: `${odd}9` })), true, 'the egress check bounds it by the value too');
});

test('INTERNAL_ID: a request with the number inside a longer one goes out with it as it was, and the number alone masked', () => {
  const vault = new Vault([{ value: NUM, kind: 'INTERNAL_ID' }]);
  const ctx = { vault, ledger: new Ledger(), detector: new Detector() };
  const r = maskRequest({ model: 'm', messages: [{ role: 'user', content: `order ${NUM}6 for customer ${NUM}` }] }, ctx);
  const text = (r.body as { messages: { content: string }[] }).messages[0].content;
  assert.equal(text, `order ${NUM}6 for customer ${vault.labelOf(NUM)}`);
});
