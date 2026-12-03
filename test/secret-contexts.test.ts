// Secrets found by where they are written: npm _auth, presigned URL signatures, HMAC/AES/cipher
// key names, .netrc entries and session cookies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { assertLinear } from './linear.ts';

const d = new Detector();
const secrets = (s: string) => d.detect(s).filter((h) => h.kind === 'SECRET').map((h) => h.value);

// Fake values assembled at runtime so scanners and the proxy running this session don't learn them.
const PW = 'q7' + 'Lm2xZ9' + 'Tk4';
const HEX64 = ('a1b2' + 'c3d4' + 'e5f6' + '0789').repeat(4);
const HEX512 = HEX64.repeat(8);
const b64 = (s: string) => Buffer.from(s).toString('base64');
const AUTH = b64('builder:' + PW);
const SESS = 'k3' + 'v9q' + 'x7m2' + 'p4t8' + 'w1z6' + 'r5n0';

test('npm _auth: base64 user:password in an .npmrc or the environment', () => {
  for (const line of [`_auth=${AUTH}`, `_auth = "${AUTH}"`, `//registry.example.com/:_auth=${AUTH}`, `NPM_CONFIG__AUTH=${AUTH}`, `npm_config__auth=${AUTH}`])
    assert.deepEqual(secrets(line), [AUTH], line);
  assert.deepEqual(secrets(`_auth=${b64('user:password')}`), [], 'doc example pair');
  assert.deepEqual(secrets(`_auth=${b64('not a pair')}`), [], 'not user:password');
  assert.deepEqual(secrets(`my_auth=${AUTH}`), [], 'another key ending in _auth');
  assert.deepEqual(secrets(`npm config set _auth ${AUTH}`), [AUTH], 'npm config set');
  assert.deepEqual(secrets(`{"_auth": "${AUTH}"}`), [AUTH], 'JSON');
});

test('S3 POST policy signatures', () => {
  assert.deepEqual(secrets(`fields = {'key': 'up/a.pdf', 'x-amz-signature': '${HEX64}'}`), [HEX64], 'boto3');
  assert.deepEqual(secrets(`<input type="hidden" name="X-Amz-Signature" value="${HEX64}" />`), [HEX64], 'HTML form');
  assert.deepEqual(secrets(`"X-Amz-Signature": "${HEX64.slice(2)}"`), [], '62 hex');
});

test('presigned URL signatures', () => {
  const s3 = `https://bucket.s3.amazonaws.com/a.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=3600&X-Amz-Signature=${HEX64}`;
  assert.deepEqual(secrets(s3), [HEX64]);
  assert.deepEqual(secrets(`?X-Amz-Signature=${HEX64}&x=1`), [HEX64], 'more parameters after it');
  assert.deepEqual(secrets(`&amp;X-Amz-Signature=${HEX64}`), [HEX64], 'HTML-escaped ampersand');
  const gcs = `https://storage.googleapis.com/b/o?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=${HEX512}`;
  assert.deepEqual(secrets(gcs), [HEX512]);
  assert.deepEqual(secrets(`X-Goog-Signature=${HEX64}`), [HEX64], 'GOOG4-HMAC');
  assert.deepEqual(secrets(`X-Amz-Signature=${HEX64.slice(1)}`), [], '63 hex');
  assert.deepEqual(secrets(`X-Amz-Signature=${HEX64}0`), [], '65 hex');
  assert.deepEqual(secrets(`X-Amz-SignedHeaders=host`), []);
});

test('HMAC, AES and cipher key names', () => {
  for (const key of ['HMAC_KEY', 'hmacKey', 'webhook_hmac_key', 'AES_KEY', 'aes-key', 'aesKey', 'CIPHER_KEY', 'cipherKey'])
    assert.deepEqual(secrets(`${key}=${HEX64}`), [HEX64], key);
  // Without "key" after it the word names an algorithm or a cipher list.
  for (const line of [`hmac=${HEX64}`, 'ssl_ciphers=ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384', 'cipher=aes-256-cbc', 'hmac_algorithm=HmacSHA256', 'aes_mode=GCM256'])
    assert.deepEqual(secrets(line), [], line);
  assert.deepEqual(secrets(`hmac_key_id=${HEX64}`), [], 'about a key, not the key');
});

test('.netrc entries on one line or across lines', () => {
  const lines = [
    `machine api.example.com login bob password ${PW}`,
    `machine api.example.com\n  login bob\n  password ${PW}\n`,
    `machine h password ${PW} login bob`,
    `machine h login bob account acct password ${PW}`,
    `default login anonymous password ${PW}`,
    `machine h login bob password "${PW}"`,
    `     1→machine h\n     2→login bob\n     3→password ${PW}`, // Read's line numbers
    `"machine h\\n  login bob\\n  password ${PW}\\n"`, // inside a JSON string
  ];
  for (const s of lines) assert.deepEqual(secrets(s), [PW], JSON.stringify(s));
  assert.deepEqual(secrets('machine h login bob password hunter2x'), ['hunter2x'], 'a digit makes it strong enough');
  assert.deepEqual(secrets('machine h login bob password YOUR_TOKEN'), [], 'placeholder');
  assert.deepEqual(secrets('machine h login bob password guest'), [], 'weak word');
  assert.deepEqual(secrets(`the machine password ${PW}`), [], 'no host after machine');
  assert.deepEqual(secrets(`machine h\n# work account\nlogin bob\npassword ${PW}`), [PW], 'a comment line between');
});

test('session cookies', () => {
  const UP = SESS.toUpperCase();
  for (const [s, v] of [
    [`Cookie: PHPSESSID=${SESS}`, SESS],
    [`Cookie: theme=dark; JSESSIONID=${UP}; lang=ko`, UP],
    [`Set-Cookie: connect.sid=s%3A${SESS}.sig; Path=/; HttpOnly`, `s%3A${SESS}.sig`],
    [`GET /app;jsessionid=${SESS}?x=1`, SESS],
    [`laravel_session=${SESS}`, SESS],
    [`ASP.NET_SessionId=${SESS}`, SESS],
  ])
    assert.deepEqual(secrets(s), [v], s);
  // Any name with sess or sid, but only in a cookie header or curl's cookie argument.
  assert.deepEqual(secrets(`Cookie: _myapp_session=${SESS}`), [SESS]);
  assert.deepEqual(secrets(`-H 'Cookie: sid=${SESS}'`), [SESS]);
  assert.deepEqual(secrets(`curl -b "app_sess=${SESS}" https://x.example`), [SESS]);
  assert.deepEqual(secrets(`curl --cookie=sid=${SESS} https://x.example`), [SESS]);
  assert.deepEqual(secrets(`"headers":{"cookie":"_x_session=${SESS}"}`), [SESS], 'JSON header');
  // Elsewhere such a name is code or a setting.
  for (const s of [`user_session=${SESS}`, `sid=${SESS}`, `side_by_side=${SESS}`, `sessionid = request.COOKIES`, `PHPSESSID=short1`])
    assert.deepEqual(secrets(s), [], s);
  assert.deepEqual(secrets(`Cookie: theme=${SESS}`), [], 'not a session cookie name');
  assert.deepEqual(secrets(`log line\nsid=${SESS}`), [], 'cookie header on another line');
  // Glued to a word, "cookie:" is no header, for the second candidate on the line too (the line cache).
  const v2 = SESS.split('').reverse().join('');
  assert.deepEqual(secrets(`Xcookie:abcdefgh appsid=${SESS} othersid=${v2}`), [], 'no header, two candidates');
  assert.deepEqual(secrets(`Cookie: my_session="${SESS}"`), [SESS], 'quoted value');
  assert.deepEqual(secrets(`Cookie: sid=${SESS.slice(0, 16)}`), [SESS.slice(0, 16)], 'exactly 16 characters');
  assert.deepEqual(secrets(`Cookie: sid=${SESS.slice(0, 15)}`), [], '15 characters');
});

test('session cookies in long headers, curl -v, HAR, Python and cookie files', () => {
  // A Copy-as-cURL cookie header of several KB: the session cookie at its end is still in the header.
  const filler = Array.from({ length: 120 }, (_, i) => `pref${i}=v${i}x`).join('; ');
  assert.deepEqual(secrets(`curl https://x.example -H 'cookie: ${filler}; my_session=${SESS}'`), [SESS]);
  assert.deepEqual(secrets(`> GET / HTTP/1.1\n> Cookie: app_sid=${SESS}\n< Set-Cookie: app_sid=${SESS.toUpperCase()}; Path=/`), [SESS, SESS.toUpperCase()]);
  // HAR: the header's name and value on two lines, or a cookie entry.
  assert.deepEqual(secrets(`{\n  "name": "cookie",\n  "value": "theme=a; my_session=${SESS}"\n}`), [SESS], 'HAR header');
  assert.deepEqual(secrets(`{"name": "set-cookie", "value": "my_session=${SESS}; Path=/"}`), [SESS], 'HAR header, one line');
  assert.deepEqual(secrets(`{"name": "sessionid",\n "value": "${SESS}"}`), [SESS], 'HAR cookie entry');
  assert.deepEqual(secrets(`{\n  "name": "accept",\n  "value": "my_session=${SESS}"\n}`), [], 'another header');
  // Python and JSON keys, well-known names only.
  assert.deepEqual(secrets(`cookies = {'sessionid': '${SESS}', 'csrftoken': 'x'}`), [SESS]);
  assert.deepEqual(secrets(`{"PHPSESSID": "${SESS}"}`), [SESS]);
  assert.deepEqual(secrets(`{'user_session': '${SESS}'}`), [], 'not a well-known name');
  // Netscape cookie file (curl -c).
  assert.deepEqual(secrets(`# Netscape HTTP Cookie File\n#HttpOnly_.x.example\tTRUE\t/\tTRUE\t0\tsessionid\t${SESS}\n`), [SESS]);
  assert.deepEqual(secrets(`x.example\tFALSE\t/\tFALSE\t1767225600\tapp_session\t${SESS}`), [SESS]);
  assert.deepEqual(secrets(`x.example\tFALSE\t/\tFALSE\t0\ttheme\t${SESS}`), [], 'not a session cookie');
  // The same read with Read's or cat -n's line numbers.
  assert.deepEqual(secrets(`     6→.app.example\tTRUE\t/\tTRUE\t0\tsessionid\t${SESS}`), [SESS], 'cookie file, Read');
  assert.deepEqual(secrets(`     6\t.app.example\tTRUE\t/\tTRUE\t0\tsessionid\t${SESS}`), [SESS], 'cookie file, cat -n');
  assert.deepEqual(secrets(`   120→  "name": "cookie",\n   121→  "value": "a=b; my_session=${SESS}"`), [SESS], 'HAR header, Read');
  assert.deepEqual(secrets(`    40→  {"name": "sessionid",\n    41→   "value": "${SESS}"}`), [SESS], 'HAR cookie entry, Read');
});

test('session cookies: Flask values and analytics cookies', () => {
  // Flask's session: base64 JSON, a timestamp and a signature, each part maybe starting with a letter.
  const flask = 'eyJ1c2VyIjoiYm9iIn0' + '.' + 'Zx' + 'Yq9A' + '.' + 'abcDEFghiJKLmnoPQRstu';
  assert.deepEqual(secrets(`Cookie: session=${flask}`), [flask]);
  assert.deepEqual(secrets(`Cookie: session=.${flask.replace('eyJ', 'eJ')}`), [`.${flask.replace('eyJ', 'eJ')}`], 'compressed');
  // Visit counters log no one in.
  for (const name of ['_uetsid', 'ai_session', '_hjSession_123456', '_hjSessionUser_123456', 's_sess'])
    assert.deepEqual(secrets(`Cookie: ${name}=${SESS}`), [], name);
  // Real login cookies with similar names are still caught.
  for (const name of ['__Secure-next-auth.session-token', '__Secure-1PSID', 'SID', 'SSID', '_hj_session_app'])
    assert.deepEqual(secrets(`Cookie: ${name}=${SESS}`), [SESS], name);
});

test('new context rules stay linear', () => {
  assertLinear((n) => {
    const text = 'machine h ' + 'login x '.repeat(n);
    return () => d.detect(text);
  }, 4000, '.netrc without password');
  assertLinear((n) => {
    const text = 'Cookie: ' + `a_sess=${'x'.repeat(15)}; `.repeat(n);
    return () => d.detect(text);
  }, 4000, 'cookie header of short values');
  assertLinear((n) => {
    const text = 'x'.repeat(n * 30) + ' ' + `a_sess=${'k3v9qx7m2p4t8w1'.repeat(2)} `.repeat(n);
    return () => d.detect(text);
  }, 2000, 'many candidates on one long line, no header');
  assertLinear((n) => {
    const text = `a_sess=${'k3v9qx7m2p4t8w1'.repeat(2)}\n`.repeat(n);
    return () => d.detect(text);
  }, 4000, 'one candidate per line');
  assertLinear((n) => {
    const text = 'sess'.repeat(n) + 'x';
    return () => d.detect(text);
  }, 20000, 'long name run without =');
  assertLinear((n) => {
    // A cookie file line whose name holds sid again and again and no tab after it.
    const text = 'x.example\tTRUE\t/\tTRUE\t0\t' + 'SIDR'.repeat(n) + '\x00';
    return () => d.detect(text);
  }, 8000, 'cookie file line, long name with sid in it');
  assertLinear((n) => {
    const text = 'X-Goog-Signature=' + 'a'.repeat(n);
    return () => d.detect(text);
  }, 20000, 'over-long signature');
});
