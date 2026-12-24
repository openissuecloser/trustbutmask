// 보호할 유형 (config "skipKinds", src/protect.ts): a kind left unprotected is not masked, remembered,
// left out of files or refused, while the user's own lists and every other kind stay protected.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkConfig, readTeamFiles } from '../src/config.ts';
import { pendingChange, weakenedSettings } from '../src/dashboard.ts';
import { Detector } from '../src/detect.ts';
import { inspectionHits } from '../src/inspect.ts';
import { guarded, setTiming, withinDeadline } from '../src/deadline.ts';
import { BlockedError, maskRequest } from '../src/mask.ts';
import { SKIPPABLE, skippedKinds, sortSkip } from '../src/protect.ts';
import { createProxy } from '../src/proxy.ts';
import { configFile, type Settings } from '../src/settings.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { skipNote } from '../hooks/session-status.mjs';
import { tempDir } from './tmp.ts';

const L = (kind: string, n: number) => `${String.fromCodePoint(0x27e6)}${kind}_${n}${String.fromCodePoint(0x27e7)}`;
const SECRET = 'Zq7fakePass91x';
const EMAIL = 'kim@mail.example.com';
const req = (text: string) => ({ model: 'claude-x', messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
const sent = (r: { body: unknown }) => JSON.stringify(r.body);
const ctx = (skipKinds: string[] = [], dictionary: string[] = [], vault = new Vault()) => ({ vault, ledger: new Ledger(), detector: new Detector({ skipKinds, dictionary }) });

test('skipKinds in the config: switches only, an array, never from a shared file', () => {
  assert.doesNotThrow(() => checkConfig({ skipKinds: ['SECRET', 'IP'] }, 'c'));
  assert.doesNotThrow(() => checkConfig({ skipKinds: [] }, 'c'));
  for (const bad of [['DICT'], ['LITERAL'], ['PRIVATE_IP'], ['secret']]) assert.throws(() => checkConfig({ skipKinds: bad }, 'c'), /"skipKinds"에 넣을 수 없는 유형/, String(bad));
  assert.throws(() => checkConfig({ skipKinds: 'SECRET' }, 'c'), /skipKinds/);
  const dir = tempDir('tbm-skip-team-');
  writeFileSync(join(dir, 't.json'), JSON.stringify({ skipKinds: ['SECRET'] }));
  assert.throws(() => readTeamFiles([join(dir, 't.json')]), /dictionary·domains·allow만/);
});

test('IP is its three kinds; a list is saved in the listed order, each once', () => {
  assert.deepEqual([...skippedKinds(['IP'])].sort(), ['IP', 'PRIVATE_IP', 'PUBLIC_IP']);
  assert.deepEqual([...skippedKinds(['DICT', 'EMAIL'])], ['EMAIL']);
  assert.deepEqual(sortSkip(['EMAIL', 'SECRET', 'EMAIL', 'DICT']), ['SECRET', 'EMAIL']);
});

test('the dashboard lists every switch once, in the listed order, each group named in both languages', () => {
  const page = (file: string) => readFileSync(new URL(`../src/dashboard/${file}`, import.meta.url), 'utf8');
  const found = /\nconst SKIP_GROUPS = (\[\n[^;]*\n\]);/.exec(page('app.js'));
  assert.ok(found, 'app.js SKIP_GROUPS not found');
  const groups = new Function(`return ${found[1]}`)() as [string, string[]][];
  assert.deepEqual(groups.flatMap(([, kinds]) => kinds), [...SKIPPABLE]);
  for (const file of ['text-ko.js', 'text-en.js']) {
    const names = /\n  const SKIP_GROUPS = (\{[^;]*\});/.exec(page(file));
    assert.ok(names, `${file} SKIP_GROUPS not found`);
    assert.deepEqual(Object.keys(new Function(`return ${names[1]}`)()), groups.map(([id]) => id), file);
  }
});

test('protects: an unskipped kind, LITERAL, or a value the user lists whole', () => {
  assert.equal(new Detector().protects('SECRET', SECRET), true);
  assert.equal(new Detector().keep, undefined);
  const d = new Detector({ skipKinds: ['SECRET'], dictionary: ['acmepass', { pattern: 'CUST-\\d{4}', regex: true }], domains: ['corp.example'] });
  assert.equal(d.protects('SECRET', SECRET), false);
  assert.equal(d.protects(['SECRET', 'EMAIL'], SECRET), true);
  assert.equal(d.protects('LITERAL', 'x'), true);
  assert.equal(d.protects('EMAIL', EMAIL), true);
  // Whole only, any case: a value holding a term is not the term.
  assert.equal(d.protects('SECRET', 'ACMEPASS'), true);
  assert.equal(d.protects('SECRET', 'acmepass-x'), false);
  assert.equal(d.protects('SECRET', 'CUST-1234'), true);
  assert.equal(d.protects('SECRET', 'CUST-12345'), false);
  assert.equal(d.protects('SECRET', 'corp.example'), true);
});

test('a skipped kind goes as written, is not remembered and refuses nothing; other kinds are masked', () => {
  const c = ctx(['SECRET']);
  const r = maskRequest(req(`DB_PASSWORD=${SECRET} mail ${EMAIL}`), c);
  assert.ok(sent(r).includes(`DB_PASSWORD=${SECRET}`));
  assert.ok(!sent(r).includes(EMAIL));
  assert.deepEqual(c.vault.entries().map((e) => e.kind), ['EMAIL']);
});

test('a value remembered while protected goes as written once its kind is skipped, and is masked again when turned back on', () => {
  const vault = new Vault();
  maskRequest(req(`DB_PASSWORD=${SECRET}`), ctx([], [], vault));
  assert.equal(vault.size, 1);
  // Where no rule fires: only the vault's string match would have masked it.
  const off = maskRequest(req(`the value was ${SECRET}`), ctx(['SECRET'], [], vault));
  assert.ok(sent(off).includes(`the value was ${SECRET}`));
  const on = maskRequest(req(`the value was ${SECRET}`), ctx([], [], vault));
  assert.ok(sent(on).includes(`the value was ${L('SECRET', 1)}`));
});

test('a token left unprotected is decoded: a value of a protected kind in it is still masked', () => {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: '42', email: EMAIL, name: 'Test User' })}.${'s1gnatureFAKEfakeFAKE0123456789abcdef'}`;
  const on = ctx();
  assert.ok(!sent(maskRequest(req(`Authorization: Bearer ${jwt}`), on)).includes(jwt.split('.')[1]));
  const c = ctx(['SECRET']);
  const r = sent(maskRequest(req(`Authorization: Bearer ${jwt}`), c));
  assert.ok(r.includes(jwt.split('.')[0]), r);
  assert.ok(!r.includes(jwt), r);
  assert.ok(c.vault.entries().some((e) => e.kind === 'EMAIL'));
});

const PHONE = ['010', '2345', '6789'].join('-');

test('a value of a skipped kind that is also a protected kind is masked: the protected kind decides', () => {
  // Found first as a password (SECRET comes before PHONE in the rules), it is a phone number too.
  assert.deepEqual(new Detector().detect(`ADMIN_PASSWORD=${PHONE}`).map((h) => h.kind), ['SECRET']);
  const d = new Detector({ skipKinds: ['SECRET'] });
  const [hit] = d.detect(`ADMIN_PASSWORD=${PHONE}`);
  assert.deepEqual([hit.kind, hit.kinds], ['SECRET', ['PHONE']]);
  const c = ctx(['SECRET']);
  const r = sent(maskRequest(req(`ADMIN_PASSWORD=${PHONE}`), c));
  assert.ok(!r.includes(PHONE), r);
  assert.deepEqual(c.vault.entries().map((e) => [e.kind, e.from]), [['SECRET', ['SECRET', 'PHONE']]]);
  // Both off: as written.
  assert.ok(sent(maskRequest(req(`ADMIN_PASSWORD=${PHONE}`), ctx(['SECRET', 'PHONE']))).includes(PHONE));
  // Nothing skipped: detection is as before (no other kinds looked for).
  assert.equal(new Detector().detect(`ADMIN_PASSWORD=${PHONE}`)[0].kinds, undefined);
});

test('a value first seen as a skipped kind does not settle the request: another string showing it as a protected kind masks both', () => {
  const body = { model: 'claude-x', messages: [{ role: 'user', content: [{ type: 'text', text: `password="${PHONE}"` }, { type: 'text', text: `call ${PHONE} now` }] }] };
  const r = sent(maskRequest(body, ctx(['SECRET'])));
  assert.ok(!r.includes(PHONE), r);
});

test('a remembered value found again as another kind keeps both: protected while either is', () => {
  // Remembered as a password with everything on, then the password switch off: still a phone number.
  const vault = new Vault();
  maskRequest(req(`ADMIN_PASSWORD=${PHONE}`), ctx([], [], vault));
  assert.deepEqual(vault.entries().map((e) => [e.kind, e.from]), [['SECRET', undefined]]);
  const r = sent(maskRequest(req(`my number is ${PHONE}`), ctx(['SECRET'], [], vault)));
  assert.ok(!r.includes(PHONE), r);
  assert.deepEqual(vault.entries().map((e) => e.from), [['SECRET', 'PHONE']]);
  // The other way: remembered as a phone number, then the phone switch off and the password one on.
  const v2 = new Vault();
  maskRequest(req(`call ${PHONE} now`), ctx([], [], v2));
  const r2 = sent(maskRequest(req(`ADMIN_PASSWORD=${PHONE}`), ctx(['PHONE'], [], v2)));
  assert.ok(!r2.includes(PHONE), r2);
  assert.deepEqual(v2.entries().map((e) => e.from), [['PHONE', 'SECRET']]);
});

test('another form of a skipped value (an unescaped Wi-Fi password) that is a protected kind is masked', () => {
  const text = `WIFI:T:WPA;S:net;P:${PHONE.replace(/-/g, '\\-')};; call ${PHONE}`;
  const r = sent(maskRequest(req(text), ctx(['SECRET'])));
  assert.ok(!r.includes(PHONE), r);
  assert.ok(inspectionHits(text, new Detector({ skipKinds: ['SECRET'] }), new Vault()).some((h) => h.kind === 'PHONE'));
});

test('another spelling of a remembered number follows every kind the number was found as', () => {
  const acc = ['110', '234', '567890'].join('-');
  const spaced = acc.replace(/-/g, ' ');
  const body = { model: 'claude-x', messages: [{ role: 'user', content: [{ type: 'text', text: `password=${acc}\n입금 계좌: ${acc}` }, { type: 'text', text: `see ${spaced} ok` }] }] };
  const c = ctx(['SECRET']);
  const r = sent(maskRequest(body, c));
  assert.ok(!r.includes(acc) && !r.includes(spaced), r);
  // Across requests: remembered with everything on (as a password: the first kind found), found
  // as an account number once the password switch is off, then written another way.
  const vault = new Vault();
  maskRequest(req(`password=${acc}\n입금 계좌: ${acc}`), ctx([], [], vault));
  maskRequest(req(`입금 계좌: ${acc}`), ctx(['SECRET'], [], vault));
  const r2 = sent(maskRequest(req(`see ${spaced} ok`), ctx(['SECRET'], [], vault)));
  assert.ok(!r2.includes(spaced), r2);
});

test('a spelling remembered before its number gained a kind gains it too when it shows up again', () => {
  const acc = ['110', '234', '567890'].join('-');
  const spaced = acc.replace(/-/g, ' ');
  const vault = new Vault();
  // Nothing skipped: the account number, then its spaced spelling (as BANK_ACCOUNT, no `from`).
  maskRequest(req(`입금 계좌: ${acc}`), ctx([], [], vault));
  maskRequest(req(`see ${spaced} ok`), ctx([], [], vault));
  assert.equal(vault.size, 2);
  // The account switch off; the number is found as a password too, then the spelling comes again.
  maskRequest(req(`password=${acc}`), ctx(['BANK_ACCOUNT'], [], vault));
  const r = sent(maskRequest(req(`see ${spaced} ok`), ctx(['BANK_ACCOUNT'], [], vault)));
  assert.ok(!r.includes(spaced), r);
  assert.deepEqual(vault.entries().map((e) => e.from), [['BANK_ACCOUNT', 'SECRET'], ['BANK_ACCOUNT', 'SECRET']]);
});

test('the decoded twin of a password that is a dictionary term stays masked with the password switch off', () => {
  const pw = ['Xy7', '%40', 'Qw9zLp2Rk'].join('');
  const twin = decodeURIComponent(pw);
  const c = ctx(['SECRET'], [pw]);
  maskRequest(req(`password=${pw}`), c);
  const r = sent(maskRequest(req(`the value ${twin} here`), c));
  assert.ok(!r.includes(twin), r);
});

test('at start, a twin remembered as a password alone gains the kinds of its value (the file first)', async () => {
  const pw = ['Xy7', '%40', 'Qw9zLp2Rk'].join('');
  const twin = decodeURIComponent(pw);
  let saved: unknown[] = [];
  const store = { load: () => [{ value: pw, kind: 'SECRET' as const, from: ['SECRET' as const, 'DICT' as const] }, { value: twin, kind: 'SECRET' as const }], save: (s: unknown[]) => void (saved = s) };
  const bodies: string[] = [];
  const fakeFetch = (async (_u: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
  }) as unknown as typeof fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, store, skipKinds: ['SECRET'], dictionary: [pw] });
  assert.deepEqual((saved.find((s) => (s as { value?: string }).value === twin) as { from?: string[] })?.from, ['SECRET', 'DICT']);
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req(`the value ${twin} here`), max_tokens: 10 }) }));
  assert.ok(!bodies.at(-1)!.includes(twin));
});

test('a value the lists alone keep protected passes it on to its twin and its other spellings (DICT)', async () => {
  // Remembered before this version (no `from`), kept only by the dictionary once the switch is off.
  const pw = ['Xy7', '%40', 'Qw9zLp2Rk'].join('');
  const twin = decodeURIComponent(pw);
  for (const known of [[], [{ value: twin, kind: 'SECRET' as const }]]) {
    const bodies: string[] = [];
    const fakeFetch = (async (_u: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
    }) as unknown as typeof fetch;
    const store = { load: () => [{ value: pw, kind: 'SECRET' as const }, ...known], save: () => {} };
    const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, store, skipKinds: ['SECRET'], dictionary: [pw] });
    await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req(`the value ${twin} here`), max_tokens: 10 }) }));
    assert.ok(!bodies.at(-1)!.includes(twin), `twin known: ${known.length > 0}`);
  }
  // A number kept by a regex term only: its spaced spelling too.
  const acc = ['110', '234', '567890'].join('-');
  const spaced = acc.replace(/-/g, ' ');
  const vault = new Vault();
  vault.add(acc, 'BANK_ACCOUNT', { basis: 'shape' });
  const detector = new Detector({ skipKinds: ['BANK_ACCOUNT'], dictionary: [{ pattern: '110-\\d{3}-567890', regex: true }] });
  const r = sent(maskRequest(req(`see ${spaced} ok`), { vault, ledger: new Ledger(), detector }));
  assert.ok(!r.includes(spaced), r);
});

test('an image showing a password that is a phone number is still left out with the password switch off, named as a phone number', () => {
  assert.deepEqual(inspectionHits(`ADMIN_PASSWORD=${PHONE}`, new Detector({ skipKinds: ['SECRET'] }), new Vault()).map((h) => h.kind), ['PHONE']);
  assert.deepEqual(inspectionHits(`ADMIN_PASSWORD=${PHONE}`, new Detector({ skipKinds: ['SECRET', 'PHONE'] }), new Vault()), []);
});

test('파일에서 가져오기 neither remembers nor counts a value of a skipped kind', async () => {
  const { scanForLearning } = await import('../src/learn.ts');
  const dir = tempDir('tbm-skip-learn-');
  const file = join(dir, 'app.env');
  writeFileSync(file, `DB_PASSWORD=${'Zq7' + 'fakeVal' + '91xQ!'}\n`);
  const on = scanForLearning([file], new Detector(), () => false);
  assert.equal(on.entries.length, 1);
  assert.equal(on.report.added.SECRET, 1);
  const off = scanForLearning([file], new Detector({ skipKinds: ['SECRET'] }), () => false);
  assert.deepEqual(off.entries, []);
  assert.deepEqual(off.report.added, {});
});

test('primeListed answers the lists for every value of a skipped kind ahead, so building the vault regexes makes no guarded call each', () => {
  const d = new Detector({ skipKinds: ['SECRET'], dictionary: ['acmepass'] });
  const entries = Array.from({ length: 300 }, (_, i) => ({ value: `fake-secret-${i}-Zq7`, kind: 'SECRET' as const }));
  d.primeListed([...entries, { value: 'ACMEPASS', kind: 'SECRET' }, { value: EMAIL, kind: 'EMAIL' }]);
  assert.equal(d.protects('SECRET', 'ACMEPASS'), true);
  assert.equal(d.protects('SECRET', entries[0].value), false);
});

test('listed: a value not tried because the request ran out of time is taken for that request only', () => {
  const was = setTiming({ baseMs: 200, perCharMs: 0.001 });
  try {
    const d = new Detector({ skipKinds: ['SECRET'], dictionary: ['acmepass'] });
    const value = 'fake-secret-Zq7';
    withinDeadline(150, () => {
      // Spend the request's time, then ask.
      guarded(10_000, () => /(a+)+b/.test('a'.repeat(40)));
      assert.equal(d.listed(value), true);
    });
    assert.equal(d.listed(value), false);
  } finally {
    setTiming(was);
  }
});

test('a dictionary term stays masked though the rule that found it first is skipped', () => {
  const c = ctx(['SECRET'], ['acmepass']);
  const r = maskRequest(req('DB_PASSWORD=acmepass'), c);
  assert.ok(!sent(r).includes('acmepass'), sent(r));
});

test('a protected value inside a longer skipped one is still masked (the longest match is not picked first)', () => {
  const vault = new Vault();
  vault.add(`tok:${EMAIL}`, 'SECRET', { basis: 'shape' });
  vault.add(EMAIL, 'EMAIL', { basis: 'shape' });
  const d = new Detector({ skipKinds: ['SECRET'] });
  assert.equal(vault.mask(`x tok:${EMAIL} y`, d.keep), `x tok:${L('EMAIL', 1)} y`);
  // Unfiltered, the longer value wins.
  assert.equal(vault.mask(`x tok:${EMAIL} y`), `x ${L('SECRET', 1)} y`);
  const r = maskRequest(req(`x tok:${EMAIL} y`), { vault, ledger: new Ledger(), detector: d });
  assert.ok(sent(r).includes(`x tok:${L('EMAIL', 1)} y`), sent(r));
  // The final check does not count the skipped one as a leak.
  assert.equal(vault.leaks(JSON.stringify(`tok:${L('EMAIL', 1)}`), d.keep), false);
  assert.deepEqual(vault.leakedSecrets(JSON.stringify(`tok:${L('EMAIL', 1)}`), undefined, d.keep), []);
});

test('a JSON number in tool input is left as a number when its kind is skipped', () => {
  const card = Number('4111' + '1111'.repeat(3)); // the usual test card number
  const body = (n: number) => ({
    messages: [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: { n } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
    ],
  });
  const vault = new Vault();
  vault.add(String(card), 'CARD', { basis: 'shape' });
  const on = maskRequest(body(card), { vault, ledger: new Ledger(), detector: new Detector() });
  assert.ok(!sent(on).includes(String(card)));
  const off = maskRequest(body(card), { vault, ledger: new Ledger(), detector: new Detector({ skipKinds: ['CARD'] }) });
  assert.ok(sent(off).includes(`"n":${card}`), sent(off));
});

test('an encoded form keeps its SECRET label and follows the kinds it stands for', () => {
  const vault = new Vault();
  const b64 = Buffer.from(`mail ${EMAIL} now`).toString('base64');
  maskRequest(req(`blob ${b64} end`), ctx([], [], vault));
  const form = vault.entries().find((e) => e.kind === 'SECRET');
  assert.ok(form, JSON.stringify(vault.entries().map((e) => e.kind)));
  assert.deepEqual(form.from, ['EMAIL']);
  // EMAIL skipped: the form goes as written. SECRET skipped: it still stands for an email.
  assert.ok(sent(maskRequest(req(`again ${b64}`), ctx(['EMAIL'], [], vault))).includes(b64));
  assert.ok(!sent(maskRequest(req(`again ${b64}`), ctx(['SECRET'], [], vault))).includes(b64));
});

test('a form remembered before `from` was kept learns it when it shows up again; the change is counted for saving', () => {
  const b64 = Buffer.from(`mail ${EMAIL} now`).toString('base64');
  const fresh = new Vault();
  maskRequest(req(`blob ${b64} end`), ctx([], [], fresh));
  const written = fresh.entries().find((e) => e.kind === 'SECRET')!.value; // the part of the run that holds the email
  const vault = new Vault();
  vault.add(EMAIL, 'EMAIL', { basis: 'shape' });
  vault.add(written, 'SECRET', { basis: 'shape' }); // as an older version remembered it
  const before = vault.fromChanges;
  maskRequest(req(`blob ${b64} end`), ctx([], [], vault));
  assert.ok(vault.fromChanges > before);
  const form = vault.entries().find((e) => e.value === written);
  // What it was before stays: what else the older form held is not known.
  assert.deepEqual(form?.from, ['SECRET', 'EMAIL']);
  // Saved as the slot: a restart reads it back.
  assert.deepEqual(vault.slots().find((s) => 'value' in s && s.value === written), form);
  // Learned once: the next sighting changes nothing to save.
  const after = vault.fromChanges;
  maskRequest(req(`blob ${b64} end`), ctx([], [], vault));
  assert.equal(vault.fromChanges, after);
});

test('an image or PDF showing only values of a skipped kind is not left out', () => {
  const vault = new Vault();
  vault.add(SECRET, 'SECRET', { basis: 'shape' });
  const text = `DB_PASSWORD=${SECRET} known ${SECRET}`;
  assert.ok(inspectionHits(text, new Detector(), vault).length > 0);
  assert.deepEqual(inspectionHits(text, new Detector({ skipKinds: ['SECRET'] }), vault), []);
  assert.ok(inspectionHits(`${text} ${EMAIL}`, new Detector({ skipKinds: ['SECRET'] }), vault).some((h) => h.kind === 'EMAIL'));
});

test('a request with a skipped kind is not refused for it', () => {
  // A value too long to be remembered refuses the request (canMask); a skipped one is never remembered.
  const long = `DB_PASSWORD=${'Zq7fake'.repeat(6000)}`;
  assert.throws(() => maskRequest(req(long), ctx()), BlockedError);
  assert.doesNotThrow(() => maskRequest(req(long), ctx(['SECRET'])));
});

const settings = (over: Partial<Settings> = {}): Settings => ({
  dictionary: [], domains: [], allow: [], allowBinary: false, binaryCleanFail: 'send', learnCredentials: false, learnProjects: false, shadowMode: false, upstream: 'https://api.example.test', skipKinds: [], inspectBinary: 'strip', inspectPdf: 'strip',
  ...over,
});

test('the overview names skipped kinds as weakened, and a hand edit skipping one as masking less', () => {
  assert.deepEqual(weakenedSettings({ dictionary: 0, domains: 0, allow: 0, include: 0, allowBinary: false, learnCredentials: false, learnProjects: false, customUpstream: false, skipKinds: ['SECRET', 'EMAIL'] }), [{ key: 'skipKinds', count: 2 }]);
  assert.deepEqual(pendingChange(settings(), [], settings({ skipKinds: ['SECRET'] }), []), { changed: ['skipKinds'], weaker: true });
  assert.deepEqual(pendingChange(settings({ skipKinds: ['SECRET'] }), [], settings(), []), { changed: ['skipKinds'], weaker: false });
  assert.equal(pendingChange(settings({ skipKinds: ['SECRET'] }), [], settings({ skipKinds: ['SECRET'] }), []), null);
});

test('the session line names the skipped kinds by their screen names', () => {
  assert.equal(skipNote(undefined), '');
  assert.equal(skipNote(''), '');
  const note = skipNote('SECRET,IP,NEWKIND');
  assert.match(note, /보호하지 않는 유형: 비밀번호·키, IP 주소, NEWKIND\./);
  assert.match(skipNote('bad value'), /^$/);
});

test('the proxy: skipKinds at the start, the health header, and a save that turns a kind off sends earlier-masked values as written', async () => {
  const bodies: string[] = [];
  const fakeFetch = (async (_u: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
  }) as unknown as typeof fetch;
  const post = (text: string) => new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req(text), max_tokens: 10 }) });
  const health = (p: ReturnType<typeof createProxy>) => p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/health'));

  const started = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, skipKinds: ['SECRET'] });
  assert.equal((await started.handle(post(`DB_PASSWORD=${SECRET}`))).status, 200);
  assert.ok(bodies.at(-1)!.includes(SECRET));
  assert.equal((await health(started)).headers.get('x-trustbutmask-skip'), 'SECRET');

  const TOKEN = 'b'.repeat(64);
  const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
  const path = join(tempDir('tbm-skip-save-'), 'config.json');
  writeFileSync(path, JSON.stringify({ upstream: 'https://api.example.test' }));
  const p = createProxy({ upstream: 'https://api.example.test', fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 9608 });
  assert.equal((await health(p)).headers.get('x-trustbutmask-skip'), null);
  const text = `DB_PASSWORD=${SECRET}`;
  await p.handle(post(text));
  assert.ok(!bodies.at(-1)!.includes(SECRET));
  const v = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers: page }))).json();
  const saved = await p.handle(
    new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version: v.version, settings: { ...v.settings, skipKinds: ['SECRET'] } }) }),
  );
  assert.equal(saved.status, 200, await saved.clone().text());
  // The same text: not the ledger's masked copy from before the save.
  await p.handle(post(text));
  assert.ok(bodies.at(-1)!.includes(SECRET));
  assert.equal((await health(p)).headers.get('x-trustbutmask-skip'), 'SECRET');
});
