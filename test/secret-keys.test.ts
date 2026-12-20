// Secret key names beyond password/secret/token: pass, credential, APP_KEY, Azure keys.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { inspectionFindings } from '../src/inspect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

// Fake values assembled at runtime so scanners don't flag this file.
const PW = 'q7' + 'Lm2xZ9';
const B64 = 'Zk9x' + 'Q2t1' + 'V3pM' + 'b0hS' + 'a2Jj' + 'ZFlE' + 'cE1u' + 'QWJ4' + 'Rw==';

test('"pass" as its own word in a key name', () => {
  for (const key of ['DB_PASS', 'dbPass', 'pass', 'SMTP-PASS', 'mail.pass', 'REDIS_PASSPHRASE', 'PASSCODE']) {
    assert.deepEqual(kinds(`${key}=${PW}`), [`SECRET:${PW}`], key);
  }
  assert.deepEqual(kinds(`'db_pass' => '${PW}',`), [`SECRET:${PW}`]);
  // The exclusions are whole words: failover and counter are other key names.
  for (const key of ['DB_PASS_FAILOVER', 'PASS_COUNTER']) assert.deepEqual(kinds(`${key}=${PW}`), [`SECRET:${PW}`], key);
  // mini and pre are left out only glued on at the start of a word: a separated word, or one
  // that merely ends in mini (Gemini), is still a name.
  for (const key of ['MINI_PASS', 'mini-pass', 'pre_pass', 'PRE_PASS', 'prepassword', 'miniPassword', 'geminiPass', 'GEMINIPASS', 'adminipass', 'fooMinipass', 'dbPrepass', 'pre.pass']) assert.deepEqual(kinds(`${key}=${PW}`), [`SECRET:${PW}`], key);
});

test('words that merely contain "pass" are not secret keys', () => {
  for (const key of ['passport_no', 'bypass_id', 'compass_v2', 'PASSIVE_PORT', 'surpass', 'overpass_url', 'passthrough', 'pass_rate', 'PASS_THROUGH', 'passCount', 'pass_count', 'pass_fail', 'PASS_THRU', 'Minipass', 'P.Minipass', 'prepass', 'PREPASS', 'miniPass', 'foo_prepass', 'db2prepass', 'prepassphrase', 'minipasscode']) {
    assert.deepEqual(kinds(`${key}=${PW}`), [], key);
  }
});

test('"pw" as its own word or a camelCase tail', () => {
  for (const key of ['pw', 'PW', 'Pw', 'DB_PW', 'db_pw', 'admin-pw', 'dbPw', 'dbPW', 'PW2']) {
    assert.deepEqual(kinds(`${key}=${PW}`), [`SECRET:${PW}`], key);
  }
  assert.deepEqual(kinds(`pw: ${PW}`), [`SECRET:${PW}`]);
  assert.deepEqual(kinds(`"pw": "${PW}"`), [`SECRET:${PW}`]);
});

test('"pw" inside another word, or a value that is code, is not a secret', () => {
  for (const key of ['pwm', 'npw', 'pwa_id', 'UPW', 'kwPwm']) assert.deepEqual(kinds(`${key}=${PW}`), [], key);
  for (const s of [
    'const pw = await chromium.launch()',
    'pw.close()',
    'pw = getpass.getpass()',
    'pw = bcrypt.hash(pw, 10)',
    'pw=$(openssl rand -hex 16)',
    'pw: ${DB_PASSWORD}',
    'pw: required|min:8',
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Go := (and Python, make): a value assigned to a secret name is a secret', () => {
  const v = 'Gxw1IjiD' + 'EP29dWm9DanuE2XhIKKz';
  for (const s of [`apiKey := "${v}"`, `\tpassword := "${v}"`, `SNYK_TOKEN := "${v}"`, `API_TOKEN := ${v}`, `token:="${v}"`, `if (secret := "${v}"):`]) {
    assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  }
  // As before: = : => around the name.
  for (const s of [`apiKey = "${v}"`, `password: ${v}`, `'token' => '${v}'`]) assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  // Code on the right is no value; a name that is no secret word is not either.
  for (const s of [
    'token := req.Header.Get("Authorization")',
    'password := c.PostForm("password")',
    'secret := []byte(os.Getenv("JWT_SECRET"))',
    'apiKey := cfg.APIKey',
    'token, err := auth.NewToken(user)',
    `name := "${v}"`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('a host under the .pw domain is not a "pw" key', () => {
  for (const s of [`curl https://foo.pw:${PW}`, `git clone git@example.pw:${PW}`, `mail.pw=${PW}`]) {
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('SECRET')), [], s);
  }
});

test('test runner output "PASS: <name>" is not a password', () => {
  const name = 'TestParse' + 'Header2';
  for (const s of [`--- PASS: ${name} (0.01s)`, `PASS: ${name}`, `PASS:  ${name}`, `ok 3 - PASS: ${name}`]) {
    assert.deepEqual(kinds(s), [], s);
  }
  assert.deepEqual(kinds(`PASS: tests/parse${'2'}.sh`), [], 'autotools test script');
  assert.deepEqual(kinds(`PASS: ${name} (0.25s)`), [], 'timing after the name');
  // Upper-case PASS: with a value that is not a test is still a password.
  assert.deepEqual(kinds(`USER: bob\nPASS: ${PW}`), [`SECRET:${PW}`], 'YAML or notes');
  assert.deepEqual(kinds(`PASS: "${PW}"`), [`SECRET:${PW}`], 'quoted');
  assert.deepEqual(kinds(`pass: ${PW}`), [`SECRET:${PW}`], 'lower case is still a key');
  assert.deepEqual(kinds(`DB_PASS: ${PW}`), [`SECRET:${PW}`], 'a prefixed key is still a key');
});

test('credential and secret-holding *_key names', () => {
  for (const key of ['APP_KEY', 'AccountKey', 'SharedAccessKey', 'ACCESS_KEY', 'signing_key', 'ENCRYPTION_KEY', 'master-key', 'client_key', 'authKey', 'GOOGLE_CREDENTIAL']) {
    assert.deepEqual(kinds(`${key}=${PW}`), [`SECRET:${PW}`], key);
  }
  assert.deepEqual(kinds(`APP_KEY=base64:${B64}`), [`SECRET:base64:${B64}`], 'Laravel');
});

test('bare or ordinary *_key names are not secret keys', () => {
  for (const key of ['cache_key', 'sort_key', 'primary_key', 'KEY', 'foreign_key', 'keyboard']) {
    assert.deepEqual(kinds(`${key}=${PW}`), [], key);
  }
});

test('connection strings: the key value ends before the next ;Name=', () => {
  const azure = `DefaultEndpointsProtocol=https;AccountName=acct1;AccountKey=${B64};EndpointSuffix=core.windows.net`;
  assert.deepEqual(kinds(azure), [`SECRET:${B64}`]);
  const bus = `Endpoint=sb://ns1.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=${B64}`;
  assert.deepEqual(kinds(bus), [`SECRET:${B64}`]);
  assert.deepEqual(kinds(`Server=db1;User Id=app;Password=${PW};Database=app`), [`SECRET:${PW}`]);
  // ADO.NET key names contain spaces.
  assert.deepEqual(kinds(`Password=${PW};Persist Security Info=True`), [`SECRET:${PW}`]);
  assert.deepEqual(kinds(`Server=db1;Password=${PW};Initial Catalog=app`), [`SECRET:${PW}`]);
  // A ";" not followed by Name= is still part of the value.
  assert.deepEqual(kinds(`DB_PASS=ab;cd${PW}`), [`SECRET:ab;cd${PW}`]);
});

test('values that are not secrets stay unmasked under the new key names', () => {
  for (const s of [
    "credentials: 'same-origin'",
    'GOOGLE_APPLICATION_CREDENTIALS=/etc/gcp/sa1.json',
    'APP_KEY=${APP_KEY}',
    'client_key: certs/client2024.key', // a file name, even with a digit
    'APP_KEY_FILE=keys/app2.pem',
    'access_key = config.aws.access_key',
    `SIGNING_KEY_PATH=signing${'2'}.pem`, // *path key: a file name without a directory
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('a value ending in a file extension is still a secret unless it is a path or under a *file key', () => {
  for (const v of [`${PW}-x.Key`, `${PW}-x.json`]) assert.deepEqual(kinds(`password=${v}`), [`SECRET:${v}`], v);
  const bearer = 'a1B2' + 'c3D4'.repeat(10) + '-x.json';
  assert.deepEqual(kinds(`Authorization: Bearer ${bearer}`), [`SECRET:${bearer}`], 'Bearer is unaffected');
});

test('GCP service account JSON: private_key_id is caught by the key-name rule', () => {
  const id = '3f9a' + '0c1e'.repeat(9);
  assert.deepEqual(kinds(`  "private_key_id": "${id}",`), [`SECRET:${id}`]);
});

// Korean values assembled at runtime; technical words split so they are not learned as one.
const KPW = 'Zq' + '9#xw7L'; // three kinds of characters
const KWEAK = 'zq9x' + 'w7lp'; // lower + digits only

test('Korean password keywords after ":", "=", an arrow or a particle + ":"', () => {
  for (const s of [
    `주소: a.example 아이디: bob91 비번: ${KWEAK}  이 사이트에`,
    `임시비밀번호:${KWEAK}.`,
    `비밀 번호 = "${KWEAK}"`,
    `비밀  번호: ${KWEAK}`,
    `암호: ${KWEAK}`,
    `비번：${KWEAK}`, // full-width colon
    `비번은: ${KWEAK}`,
    `비번 -> ${KWEAK}`,
    `비번→${KWEAK}`,
    `비번 - ${KWEAK}`,
    `비밀번호: ${KWEAK})`,
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${KWEAK}`], s);
  }
  const digits = '1991' + '0523';
  assert.deepEqual(kinds('비번: ' + digits), ['SECRET:' + digits], 'all digits after ":"');
  // No digit: letters + two kinds of ! @ # $ % & *, or one of them with both cases.
  const letters = 'zqx' + 'wvk!@#';
  const mixed = 'Zqx' + 'wv#k';
  for (const [s, v] of [[`비번: ${letters}`, letters], [`아이디/비번: admin / ${letters}`, letters], [`비밀번호: ${mixed}`, mixed]]) {
    assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  }
});

test('Korean password keywords before a space take only a strong value', () => {
  for (const s of [`새 비밀번호는 ${KPW} 입니다`, `패스워드 ${KPW}`, `비번　${KPW}`]) {
    assert.deepEqual(kinds(s), [`SECRET:${KPW}`], s);
  }
  for (const s of [`비밀번호 ${KWEAK} 입니다`, '비밀번호 ' + '2024' + '0115']) assert.deepEqual(kinds(s), [], s);
});

test('Korean id/password pairs: the second token is the password', () => {
  for (const s of [`아이디/비번: admin / ${KWEAK}`, `ID/PW: admin ${KWEAK}`, `아이디 비번 admin ${KWEAK}`]) {
    assert.deepEqual(kinds(s), [`SECRET:${KWEAK}`], s);
  }
});

test('Korean password keywords: prose, technical words and placeholders are skipped', () => {
  for (const s of [
    '암호 aes' + '256', // 암호 = cipher: needs ":" or "="
    `암호화 ${KPW}`,
    '비밀번호: 8자 이상',
    '비밀번호는 서버에 저장되지 않아',
    '비밀번호 qwerty',
    '비번: 1234',
    '비번: abc!', // letters + symbol: too short
    '비번: snake' + '_case', // only - _ . as symbols
    '비번: none' + '.given',
    '비번: a-z' + '/A-Z', // choice lists, schemes, prose
    '비번: yes' + '/no',
    '비번: on' + '/off',
    '비번: http' + ':abc',
    '비번: see' + '+above',
    '비번: ***' + 'hidden', // masked display, N/A
    '비번: ab' + '***cd',
    '비번: N/A' + '!!!',
    '비번: zqx' + 'wvk#', // one symbol, one case: a selector or variable
    '비밀번호: #user' + 'name',
    '비밀번호: %APP' + 'DATA%',
    '비밀번호: @user' + 'pw',
    '비밀번호: &anch' + 'or',
    '비밀번호: !imp' + 'ortant',
    '비밀번호: Nope' + '!!', // trailing "!": a sentence
    '비밀번호: Ad' + '**Min', // masked display
    '비밀번호: C:' + '\\Users\\Bob!',
    '비밀번호 = type' + '=Pass&x',
    '암호: HIGH' + ':!aNULL', // 암호 = cipher: cipher lists
    '암호: zqx' + 'wvk!@#', // 암호 keeps the digit rule
    '아이디 비번 admin login' + '&out',
    '비밀번호: @Json' + 'Ignore', // a leading symbol is code
    '비밀번호: #login' + 'UserId',
    '비밀번호: %User' + 'Profile%',
    '비밀번호: !Imp' + 'ortant',
    '비밀번호: &amp' + '#quot',
    '비밀번호: Passw' + 'ord*', // a lone symbol at the end: a required-field mark
    'grid pw tok Sh' + 'ow&Hide', // "id" inside a word is not 아이디/ID
    '비밀번호: ${DB_PASSWORD}',
    '비밀번호: your-password',
    `비밀번호(${KPW})`,
    '비밀번호 sha' + '256으로 저장',
    '비밀번호 arg' + 'on2id',
    '비밀번호: AES' + '-256-GCM',
    '비밀번호 bcr' + 'ypt(cost=12)',
    '비밀번호 20' + '24-01-15',
    '비밀번호: 12' + ':30:00',
    '비밀번호 PR' + 'OJ-4521 수정',
    '비밀번호: req' + 'uired,min:8',
    '비밀번호 40' + '96bit',
    '비밀번호 v2' + '.3.1 이후',
    '비밀번호: IS' + 'O-27001',
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('a phone, email or IP after a Korean keyword keeps its own kind', () => {
  assert.deepEqual(d.detect('비번은 010-' + '2345-6789').map((h) => h.kind), ['PHONE']);
  assert.equal(d.detect('비밀번호: bob' + '@example.com').some((h) => h.kind === 'SECRET'), false, 'an email is not a password');
});

test('SQL passwords: PASSWORD \'…\' and IDENTIFIED BY', () => {
  for (const sql of [
    `ALTER USER app PASSWORD '${PW}';`,
    `CREATE ROLE app WITH LOGIN ENCRYPTED PASSWORD '${PW}'`,
    `create user app password "${PW}"`,
    `CREATE USER 'app'@'%' IDENTIFIED BY '${PW}';`,
    `ALTER USER app IDENTIFIED WITH mysql_native_password BY '${PW}'`,
    `CREATE USER app IDENTIFIED BY ${PW};`, // Oracle, unquoted
    `mysql -u root --password '${PW}'`,
    `mysql -e "CREATE USER u IDENTIFIED BY \\"${PW}\\""`, // escaped quotes
    `psql -c "ALTER USER app PASSWORD \\"${PW}\\""`,
    `{"sql": "ALTER USER app PASSWORD \\"${PW}\\""}`,
    `GRANT ALL ON db.* TO app IDENTIFIED BY ${PW}, then`, // trailing comma
    `ALTER USER app IDENTIFIED BY ${PW}.`, // end of a sentence
    `(CREATE USER app IDENTIFIED BY ${PW})`,
  ]) {
    assert.deepEqual(kinds(sql), [`SECRET:${PW}`], sql);
  }
  // A SCRAM verifier is long and full of $ : + /.
  const scram = 'SCRAM-SHA-256$4096:' + B64.slice(0, 24) + '$' + B64 + B64.slice(0, 4) + ':' + B64 + B64.slice(0, 4);
  assert.deepEqual(kinds(`ALTER ROLE app PASSWORD '${scram}'`), [`SECRET:${scram}`]);
});

test('SQL passwords: prose, variables and keywords are skipped', () => {
  for (const s of [
    'Enter the password field2 below', // unquoted after PASSWORD
    "ALTER USER app PASSWORD 'secret'", // a plain word
    'ALTER USER app IDENTIFIED BY :new_pw2', // bind variable
    'ALTER USER app IDENTIFIED BY &pw2;', // SQL*Plus substitution
    "ALTER USER app PASSWORD '$1'",
    'CREATE USER app IDENTIFIED BY RANDOM PASSWORD',
    "ALTER USER app IDENTIFIED BY VALUES 'S:ABCDEF'",
    "ALTER USER app PASSWORD 'my password 2'", // spaces: prose in quotes
    "grep -rn password 'config2.yml'",
    // Unquoted IDENTIFIED BY only after CREATE/ALTER USER|ROLE or GRANT.
    'Each row is identified by ' + 'tenant_id1' + ' and a hash',
    'The digest is identified by ' + 'sha' + '256' + ' here',
    'Dates are identified by ' + 'ISO' + '8601' + ' strings',
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

// An authenticator export as Google Authenticator makes it: a protobuf with one account (field 1)
// holding a made-up key, a name and an issuer, base64, URL-encoded.
const field = (n: number, b: Buffer) => Buffer.concat([Buffer.from([(n << 3) | 2, b.length]), b]);
const account = field(1, Buffer.concat([field(1, Buffer.from('fake-totp-key-0123', 'latin1')), field(2, Buffer.from('Example:tester')), field(3, Buffer.from('Example'))]));
const EXPORT = encodeURIComponent(Buffer.concat([account, Buffer.from([0x10, 0x01, 0x18, 0x01])]).toString('base64'));

test('authenticator export: the data of an otpauth-migration link is a key', () => {
  assert.deepEqual(kinds(`otpauth-migration://offline?data=${EXPORT}`), [`SECRET:${EXPORT}`]);
  // Unencoded, URL-safe, after other parameters, in a JSON string.
  const plain = decodeURIComponent(EXPORT);
  assert.deepEqual(kinds(`otpauth-migration://offline?data=${plain}`), [`SECRET:${plain}`]);
  const safe = plain.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.deepEqual(kinds(`otpauth-migration://offline?data=${safe}`), [`SECRET:${safe}`]);
  assert.deepEqual(kinds(`otpauth-migration://offline?v=1&data=${EXPORT}`), [`SECRET:${EXPORT}`]);
  assert.deepEqual(kinds(`{"uri":"otpauth-migration://offline?data=${EXPORT}"}`), [`SECRET:${EXPORT}`]);
});

test('authenticator export: data that is no account list is not a key', () => {
  for (const s of [
    'otpauth-migration://offline?data=YOUR_EXPORT_DATA_HERE',
    'otpauth-migration://offline?data=<data>',
    'otpauth-migration://offline?data=...',
    `otpauth-migration://offline?data=${encodeURIComponent(Buffer.from('just some text, not a protobuf').toString('base64'))}`,
    // Long enough for the pattern, too short to hold an account (12 bytes starting 0x0A).
    `otpauth-migration://offline?data=${Buffer.from([0x0a, 10, ...Buffer.from('Example:ab')]).toString('base64')}`,
    // An escape that is no UTF-8 (decodeURIComponent throws).
    'otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8S' + '%FF%FE',
    `see otpauth-migration://offline for the format; data=${EXPORT}`, // not its query
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Wi-Fi QR content: the password, whatever the field order and escapes', () => {
  const pw = 'Hx7' + 'qLm29v';
  assert.deepEqual(kinds(`WIFI:T:WPA;S:HomeNet;P:${pw};;`), [`SECRET:${pw}`]);
  assert.deepEqual(kinds(`WIFI:S:HomeNet;T:WPA;P:${pw};H:false;;`), [`SECRET:${pw}`]);
  assert.deepEqual(kinds(`WIFI:P:${pw};S:HomeNet;;`), [`SECRET:${pw}`]);
  // WPA2-Enterprise: identity and password.
  assert.deepEqual(kinds(`WIFI:T:WPA2-EAP;S:Corp;E:PEAP;PH2:MSCHAPV2;I:tester;P:${pw};;`), [`SECRET:${pw}`]);
  // An escaped ; in the password or the SSID: as written, and as typed elsewhere.
  const esc = 'ab\\;cd' + '9xQ2';
  assert.deepEqual(kinds(`WIFI:S:My\\;Net;T:WPA;P:${esc};;`), [`SECRET:${esc}`, `SECRET:${esc.replace('\\', '')}`]);
  // A long letters-only passphrase.
  const phrase = 'correct' + 'horsebattery';
  assert.deepEqual(kinds(`WIFI:T:WPA;S:Home;P:${phrase};;`), [`SECRET:${phrase}`]);
  // In quotes (a password that reads as hex): the password inside.
  for (const q of ['2048' + '1632', 'deadbeef' + '00']) assert.deepEqual(kinds(`WIFI:T:WPA;S:Home;P:"${q}";;`), [`SECRET:${q}`], q);
  // A password with one character repeated is a password, not a key format's filler.
  for (const q of ['aaaaaaa' + 'x9Kz', '0000000' + '0a1']) assert.deepEqual(kinds(`WIFI:T:WPA;S:Home;P:${q};;`), [`SECRET:${q}`], q);
  // Quotes inside a password are plain characters (only \ ; , : are escaped).
  for (const q of ["Janes'-Wifi-" + '2024', 'Tr0ub4dor"x' + '3']) assert.deepEqual(kinds(`WIFI:T:WPA;S:Home;P:${q};;`), [`SECRET:${q}`], q);
  // After an escaped line break (a JSON log line) or a color code.
  assert.deepEqual(kinds(`{"t":"scan:\\nWIFI:T:WPA;S:Home;P:${pw};;"}`), [`SECRET:${pw}`]);
  assert.deepEqual(kinds(`\x1b[32mWIFI:T:WPA;S:Home;P:${pw};;`), [`SECRET:${pw}`]);
});

// Wi-Fi content around a password, assembled so no test line reads as one itself.
const wifi = (p: string) => 'WIFI:T:WPA;S:Home;' + 'P:' + p + ';;';
const PW2 = 'Nq4' + 'vRt82w';

test('Wi-Fi QR content: open networks, examples and other text are not passwords', () => {
  for (const s of [
    'WIFI:T:nopass;S:Guest;P:;;',
    'WIFI:T:WPA;S:Guest;;',
    'WIFI:T:WPA;S:Home;P:pass;;', // shorter than WPA allows
    'WIFI:T:WPA;S:Home;P:password;;', // a word, no digit
    'WIFI:T:WPA;S:Home;P:<password>;;',
    'WIFI:T:WPA;S:Home;P:${WIFI_PASSWORD};;',
    'WIFI:T:WPA;S:Home;P:your_password;;',
    `WIFI:T:WPA;S:x${'P:' + PW2};;`, // "P:" inside the SSID is no password field
    `WIFI:T:WPA;S:Home;${'P:' + PW2}`, // not closed by ";"
    `MYWIFI:T:WPA;S:Home;${'P:' + PW2};;`,
    `Connect to WIFI: ${'P:' + PW2};`,
    // Code that builds one (as QR libraries do).
    'var result = "WIFI:S:" + ssid + ";P:" + password + ";H:" + hidden + ";";',
    "const s = 'WIFI:T:WPA;S:' + ssid + ';P:' + wifiPass2 + ';;';",
    'f"WIFI:T:WPA;S:{ssid};P:{wifi_password_2};;"',
    'WIFI:T:WPA;S:Home;P:`${pw}`;;',
    'strings.Join([]string{"WIFI:S:", ssid, ";P:", wifiPassword, ";;"}, "")', // Go
    '"".join(["WIFI:S:", ssid, ";P:", password, ";;"])', // Python
    'fmt.Sprint("WIFI:S:", ssid, ";P:", netPassword, ";;")',
    '"WIFI:S:".concat(ssid, ";P:", wifiPassword, ";;")',
    'ss << "WIFI:S:" << ssid << ";P:" << password << ";;";', // C++, Ruby
    '"WIFI:S:" & ssid & ";P:" & wifiPassword & ";;"', // VB
    '="WIFI:T:WPA;S:"&A2&";P:"&WifiPasswords!B2&";;"', // a spreadsheet formula
    'sb.append("WIFI:S:").append(ssid).append(";P:").append(password).append(";;")', // Java, Kotlin
    `return "WIFI:T:WPA;S:\\(ssid);${'P:'}\\(${'wifi' + 'Password'});;"`, // Swift
    `return "WIFI:T:WPA;S:\\(ssid);${'P:'}\\(${'self.network' + 'Password'});;"`,
    '"WIFI:T:WPA;S:#{ssid};P:#{wifi_password};;"', // Ruby, Elixir
    '"WIFI:T:WPA;S:#{ssid};P:#{escape(password)};;"',
    'WIFI:T:WPA;S:[SSID];P:[WIFI_PASSWORD];;',
    // Doc examples.
    'WIFI:T:WPA;S:Home;P:SuperSecretPassword;;',
    'WIFI:T:WPA;S:Home;P:MyWifiPassword1;;',
    'WIFI:T:WPA;S:Home;P:' + 'password' + '123;;',
    // Shell, CI and template variables, a regex group, a character class: each long and mixed
    // enough to pass the length floor, and without a common word. The first two $( also read as a
    // call; the nested one only $( stops.
    ...['$(cat /etc/wlan_psk)', '$(security find-generic-password -wa Home)', '$(cat $(ls /etc/wlan))', '${{ secrets.WIFI_PSK }}', '%WIFI_PSK_HOME_NET%', '@Model.Psk2',
      '[[*{router.psk}]]', '(?<wifiPskValue>.+)', 'pskValueHere[^', '`' + 'mainRouterCode' + '`'].map(wifi),
    `WIFI:T:WPA;S:Home;${'P:'}(?P<psk>[^;]+);;`,
    // Code reading one: a call or an index, other languages' members and fallbacks.
    ...['getPsk()', 'getenv("WIFI_PSK")', 'os.getenv("WIFI_PSK")', "config.get('psk')", 'ENV.fetch("WIFI_PSK")', "ENV['WIFI_PSK']",
      'Environment.GetEnvironmentVariable("PSK")', 'getenv("WIFI_PSK_5G")', 'sys.argv[2]', 'data.get("psk", "")', 'getattr(cfg, "psk")',
      'ENV["WIFI_PSK"] || ""', 'ENV["WIFI_PSK"] ?? ""', 'env::var("WIFI_PSK").unwrap()', 'pskEdit->text()', 'readRouterCode()', 'getPsk()!',
      'getList()[0]', '$.cookie("WifiPsk")', 'Config()::Psk', 'getCfg()->psk', 'env::var("PSK")?', 'cfg\\:\\:get("psk")',
      // Below the floor once its escapes are read: 10 characters of one case.
      'abc\\:def\\:gh',
      // A placeholder.
      'xxxx-xxxx-xxxx'].map(wifi),
    // Weak examples docs and other projects' tests use, dates and repeated digits.
    ...['1234' + '5678', '8765' + '4321', 'P@ss' + 'w0rd', 'Passw' + '0rd!', 'qwer' + 'ty123', 'abcd' + '1234', 'secret' + '123456', 'wifi-pass' + 'word-123',
      '2024' + '0101', '1212' + '1212', '0101' + '0101', '1122' + '3344', '1357' + '1357', '1112' + '2211', '1231' + '2312', 'Abc' + '12345', 'abcde' + '12345', 'zyx' + 'w9876',
      // Example words written in camelCase or with digits and symbols between letters, a short other word.
      'Change' + 'Me123', 'Let' + 'MeIn!', 'Guest' + 'WiFi1', 'MyWiFi' + 'Password!', 'P@ss' + 'W0rd!', 'Pa$$' + 'Word1', 'Adm1n' + '@123', 'L3tm' + '31n!',
      'Super' + 'Home99', 'Home' + 'Net2024', 'Adm!n' + '2024',
      // Read as written and with digits read as letters, each way on its own; three other letters.
      'Demo1' + 'User', 'H0me' + 'Net24', 'Home1' + 'Net24', 'P4ss' + 'word9', 'Pa55' + 'word1',
      // Each example word.
      ...['passphrase', 'passwd', 'password', 'changeme', 'letmein', 'welcome', 'wireless', 'network', 'default', 'example', 'sample', 'qwerty', 'secret',
        'admin', 'guest', 'token', 'local', 'hello', 'super', 'wifi', 'pass', 'test', 'demo', 'root', 'user', 'home', 'abcd', 'your', 'my'].map((w) => 'Your' + w[0].toUpperCase() + w.slice(1) + '99!'),
      'MyHome' + '99!', 'YourWi-Fi' + 'Password', 'Wi-Fi-Pass' + 'word-1', 'home-wi-fi' + '-pass', 'MyWifiPassword' + 'Admin', 'SuperWifiPassword' + 'Ab', '1999' + '1231', '2024' + '0115', '2024' + '0125'].map(wifi),
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Wi-Fi QR content: quotes inside a random password, and the other form of an escaped one', () => {
  // Quotes and operators away from the ends, or a quote at an end with a letter beside it.
  for (const q of ['ab".cd' + '12x4Q', "'k7vr" + 'QmXz9', 'Kx9' + "'+mQ7" + 'zT']) assert.deepEqual(kinds(wifi(q)), [`SECRET:${q}`], q);
  // No digit: both cases are enough from 8 characters (a symbol or not), not 7; one case needs 12, not 11.
  for (const gen of ['Kx!m' + 'Q@rT', 'Kxm' + 'QrTzw']) {
    assert.deepEqual(kinds(wifi(gen)), [`SECRET:${gen}`], gen);
    assert.deepEqual(kinds(wifi(gen.slice(0, 7))), [], gen);
  }
  assert.deepEqual(kinds(wifi('kx!m' + 'q@rtzw')), []);
  const lower = 'kxmqrtzwvbn' + 'p';
  assert.deepEqual(kinds(wifi(lower)), [`SECRET:${lower}`]);
  assert.deepEqual(kinds(wifi(lower.slice(0, 11))), []);
  // An example word with four letters of another word: a password. A digit or symbol at the start is
  // read as written, not as a letter (4dmin is no "admin"). From 20 characters example words are a
  // password; runs of two, or a run turning back, are no example run; a month 13 is no date; four
  // kinds of digits, no pattern. Only a whole value is a call: one ending or starting like one is not.
  for (const q of ['Home' + 'Tree2024', '4dmin' + '2024', 'SkiLift' + 'Pass', 'Season' + 'Pass', 'MyWifiPassword' + 'Secret123', 'MyWifiPassword' + 'Admins',
    'ab12' + 'cd34', 'abcba' + '123', 'CHUNKY' + 'MONKEY', '2024' + '1301', '2047' + '4027',
    // A password word with a year or digits after it, the way people write them, and a year inside.
    'BluePass' + 'word2024', 'bluepass' + 'word2024', 'OurFamily' + 'Passphrase2023', 'Garden' + 'Passwd77', 'Summer' + '2024Key', 'Qx7!vm' + 'Key', 'Kx7mQr' + 'Key', 'SuperWifiPassword' + 'Abc', '2024' + '0132', '2024' + '0100', 'Kx7!mQ' + 'Aa(9)', 'Ab' + 'cde(9)Xk7']) {
    assert.deepEqual(kinds(wifi(q)), [`SECRET:${q}`], q);
  }
  // Dots in a password, with camelCase in its words: a name and a year, random ones.
  for (const q of ['Kim.' + 'MinSu1987', 'aB.cD' + '9eFgH', 'Xq7.Lm' + 'Rt.Vz2']) assert.deepEqual(kinds(wifi(q)), [`SECRET:${q}`], q);
  // A password word with a number after it is a password.
  for (const q of ['MyRouter' + 'Key2024', 'BLUE_HOUSE' + '_42', 'Garden' + 'Pwd77']) assert.deepEqual(kinds(wifi(q)), [`SECRET:${q}`], q);
  // A bare name in the password field is taken as a password: names are not told from passwords by
  // their shape (docs/detection.md). Only a call or an index reads as code (above).
  // So is one with a fallback alone, and a password holding || or ?? is one.
  for (const q of ['routerPsk', 'WIFI_PSK_5G', 'cfg.wifiKey', 'props.wifiPsk!', 'cfg.psk || ""', 'Me||' + 'You2024', 'Kx7mQr' + '||Tz9', 'Why??' + 'Because1']) {
    assert.deepEqual(kinds(wifi(q)), [`SECRET:${q}`], q);
  }
  // A common word inside another one, a passphrase of plain words: real passwords.
  for (const q of ['Badmin' + 'ton2024!', 'Root' + 'beer2024', 'Com' + 'pass77', 'Ho' + 'mer1987', 'Happy' + 'Network', 'sunny' + 'homewifi',
    // Words ending in a password word's letters, words joined by dots, a name with a year.
    'Chunky' + 'Monkey', 'ilovemy' + 'monkey', 'Purple.' + 'Monkey.Dish', 'purple.' + 'monkey.dish', 'Correct.' + 'Horse.Battery', 'Kim.' + 'Minsu1987', 'blue_sky_' + 'house']) {
    assert.deepEqual(kinds(wifi(q)), [`SECRET:${q}`], q);
  }
  // The unescaped form follows allow on its own.
  const esc = 'ab\\;cd' + '9xQ2';
  const plain = esc.replace('\\', '');
  assert.deepEqual(new Detector({ allow: [plain] }).detect(wifi(esc)).map((h) => h.value), [esc]);
  // Remembered both ways, but one value: counted once (in the stats and in an image's verdict).
  const vault = new Vault();
  const r = maskRequest({ messages: [{ role: 'user', content: `join ${wifi(esc)}` }] }, { vault, ledger: new Ledger(), detector: new Detector({}) });
  assert.equal(r.stats.found.SECRET, 1);
  assert.deepEqual(vault.entries().map((e) => e.value).sort(), [esc, plain].sort());
  assert.deepEqual(inspectionFindings('', new Detector({}), new Vault(), [wifi(esc)]), { SECRET: 1 });
});

test('Wi-Fi QR content: a percent-encoded password is remembered decoded too, so it is masked typed plainly later', () => {
  // ; written as %3B (the WPA3 form): the decoded copy of the text cannot find it, ; ends the field.
  for (const plain of ['ab;cd' + '9xQ2', 'Kx7' + '$mQ2r', 'Ab:cd' + '9xQ2z']) {
    const enc = plain.replace(/[;:$]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    const vault = new Vault();
    const detector = new Detector({});
    const first = maskRequest({ messages: [{ role: 'user', content: wifi(enc) }] }, { vault, ledger: new Ledger(), detector });
    assert.equal(first.stats.found.SECRET, 1, enc);
    assert.ok(vault.entries().some((e) => e.value === plain), enc);
    // Later, with no key word near it: masked by memory alone.
    const later = maskRequest({ messages: [{ role: 'user', content: `the code on the fridge is ${plain} now` }] }, { vault, ledger: new Ledger(), detector });
    assert.ok(!JSON.stringify(later.body).includes(plain), enc);
  }
  // Escaped and encoded: both undone. A % that decodes to no UTF-8 is left as written, the ASCII
  // escapes next to it still decode.
  const both = 'ab\\%3Bcd' + '9xQ2';
  assert.deepEqual(kinds(wifi(both)).sort(), [`SECRET:${both}`, `SECRET:${both.replace('\\', '')}`, `SECRET:${'ab;cd' + '9xQ2'}`].sort());
  const bad = 'Kx7%FFm' + 'Q2rT';
  assert.deepEqual(kinds(wifi(bad)), [`SECRET:${bad}`]);
  const mixed = 'Kx7%3B%FFm' + 'Q2rT';
  assert.deepEqual(kinds(wifi(mixed)).sort(), [`SECRET:${mixed}`, `SECRET:${'Kx7;%FFm' + 'Q2rT'}`].sort());
  // Decoded, an example, a placeholder, an interpolation or code: not a password, in any form.
  // Each decoded form is past the length floor, so only what it says stops it.
  const pct = (s: string) => [...s].map((c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('');
  for (const enc of ['p%40ss' + 'word123', pct('1234' + '5678'), pct('<router_' + 'secret_value>'), pct('@Model.Wifi' + 'Pass1'), pct('getenv("WIFI_' + 'PSK")')]) {
    assert.deepEqual(kinds(wifi(enc)), [], enc);
  }
  // Decoded below this rule's length floor: the decoded form is not remembered, the password is
  // caught as written (Aa%41aA9b: a random password with %41 in it; an 8-letter one-case password
  // encoded, as it would be written plainly).
  for (const lit of ['Aa%4' + '1aA9b', 'Ab' + '%3B%3B%3Bc1', pct('QWXZ' + 'RTPL')]) assert.deepEqual(kinds(wifi(lit)), [`SECRET:${lit}`], lit);
  // Decoded short, but a placeholder or an example: not a password in any form either.
  for (const enc of [pct('<pass' + 'word>'), pct('chan' + 'geme'), pct('{WIFI_' + 'PASS}')]) assert.deepEqual(kinds(wifi(enc)), [], enc);
  // Runs decoded one by one: a UTF-8 run next to a run that is no UTF-8; in that run the ASCII
  // escapes up to %7F decode, lower-case hex too.
  const runs = 'Caf%C3%A9-%FF' + '-x9Q2';
  assert.deepEqual(kinds(wifi(runs)).sort(), [`SECRET:${runs}`, `SECRET:${'Café-%FF' + '-x9Q2'}`].sort());
  const ascii = 'Kx7%7e%FFm' + 'Q2rT';
  assert.deepEqual(kinds(wifi(ascii)).sort(), [`SECRET:${ascii}`, `SECRET:${'Kx7~%FFm' + 'Q2rT'}`].sort());
});

test('Wi-Fi QR content in a source string: a code escape is read as the string reads it, so the password is masked typed plainly later', () => {
  const B = '\\';
  const tail = 'cd' + '9xQ2';
  const real = 'ab;' + tail;
  // ; as \x3b, \073, \u003b, \u{3b}, \U0000003B: the decoded copy of the text ends the field at
  // that ;, so only the form read here remembers the password. The Wi-Fi reading (\x → x) stays.
  for (const e of ['x3b', 'x3B', '073', 'u003b', 'u{3b}', 'U0000003B']) {
    const raw = 'ab' + B + e + tail;
    assert.deepEqual(kinds(wifi(raw)).sort(), [`SECRET:${raw}`, `SECRET:${'ab' + e + tail}`, `SECRET:${real}`].sort(), e);
    const vault = new Vault();
    const detector = new Detector({});
    const first = maskRequest({ messages: [{ role: 'user', content: `const s = "${wifi(raw)}";` }] }, { vault, ledger: new Ledger(), detector });
    assert.equal(first.stats.found.SECRET, 1, e);
    const later = maskRequest({ messages: [{ role: 'user', content: `the code on the fridge is ${real} now` }] }, { vault, ledger: new Ledger(), detector });
    assert.ok(!JSON.stringify(later.body).includes(real), e);
  }
  // Left to right: \\x3b is an escaped \ then x3b, not ; (as a string, then as Wi-Fi content: x3b).
  const dbl = 'ab' + B + B + 'x3b' + tail;
  assert.deepEqual(kinds(wifi(dbl)).sort(), [`SECRET:${dbl}`, `SECRET:${'ab' + B + 'x3b' + tail}`, `SECRET:${'abx3b' + tail}`].sort());
  // Wi-Fi content written by the standard in a string (\, as \\, and \; as \\\x3b): read as the
  // string, then as Wi-Fi content.
  // Percent-encoded as well: every escape undone.
  for (const [esc, sep, t = tail, typedTail = tail] of [[B + B + ',', ','], [B + B + ':', ':'], [B + B + B + 'x3b', ';'], [B + B + ',', ',', 'c%3Bd' + '9xQ2', 'c;d' + '9xQ2']]) {
    const raw = 'ab' + esc + t;
    const typed = 'ab' + sep + typedTail;
    const vault = new Vault();
    const detector = new Detector({});
    maskRequest({ messages: [{ role: 'user', content: `const s = "${wifi(raw)}";` }] }, { vault, ledger: new Ledger(), detector });
    const later = maskRequest({ messages: [{ role: 'user', content: `the code on the fridge is ${typed} now` }] }, { vault, ledger: new Ledger(), detector });
    assert.ok(!JSON.stringify(later.body).includes(typed), esc);
  }
  // With no code escape, a \ taken out of \\ is no reason to drop the password: Wi-Fi content
  // with a backslash in its password (pass\word2024, written pass\\word2024) is caught, as written
  // and read as Wi-Fi content; the form read as a string, an example or a call, is not remembered.
  for (const [raw, plain] of [['pass' + B + B + 'word2024', 'pass' + B + 'word2024'], ['cfg' + B + B + '.get(psk1)', 'cfg' + B + '.get(psk1)']]) {
    assert.deepEqual(kinds(wifi(raw)).sort(), [`SECRET:${raw}`, `SECRET:${plain}`].sort(), raw);
  }
  // \\; for \; ends the field at that ; (docs/detection.md).
  assert.deepEqual(kinds(wifi('ab' + B + B + ';' + tail)), []);
  // The length floor on the Wi-Fi reading alone: read as a string below it, that form is not
  // remembered.
  const short = 'ab' + B + 'x3b' + 'c9xQ';
  assert.deepEqual(kinds(wifi(short)).sort(), [`SECRET:${short}`, `SECRET:${'abx3b' + 'c9xQ'}`].sort());
  // decodeView's grammar: \x and octal bytes in one run, octal from \0 to \377, \u{…} up to six digits.
  const caf = 'Caf' + B + 'xc3' + B + '251-' + 'x9Q2rT';
  assert.ok(kinds(wifi(caf)).includes(`SECRET:${'Café-' + 'x9Q2rT'}`));
  for (const e of ['473', 'u{0000003b}']) {
    const raw = 'Kx7' + B + e + 'mQ2rT';
    assert.deepEqual(kinds(wifi(raw)).sort(), [`SECRET:${raw}`, `SECRET:${'Kx7' + e + 'mQ2rT'}`].sort(), e);
  }
  // A run of byte escapes is one UTF-8 sequence; in a run that is none only the ASCII ones decode.
  // A leading BOM stays.
  const utf = 'Caf' + B + 'xc3' + B + 'xa9-' + B + 'xff-' + 'x9Q2';
  assert.ok(kinds(wifi(utf)).includes(`SECRET:${'Café-' + B + 'xff-' + 'x9Q2'}`));
  const mixed = 'Kx7' + B + 'x3b' + B + 'xffm' + 'Q2rT';
  assert.ok(kinds(wifi(mixed)).includes(`SECRET:${'Kx7;' + B + 'xffm' + 'Q2rT'}`));
  const bom = B + 'xef' + B + 'xbb' + B + 'xbfKx7m' + 'Q2rT';
  assert.ok(kinds(wifi(bom)).includes(`SECRET:${String.fromCharCode(0xfeff) + 'Kx7m' + 'Q2rT'}`));
  // Escaped and percent-encoded both: every form.
  const both = 'ab' + B + 'x253B' + tail;
  assert.deepEqual(kinds(wifi(both)).sort(), [`SECRET:${both}`, `SECRET:${'abx253B' + tail}`, `SECRET:${'ab%3B' + tail}`, `SECRET:${real}`].sort());
  const apart = 'Kx' + B + 'x41%3Bm' + 'Q2rT9';
  assert.deepEqual(kinds(wifi(apart)).sort(), [apart, 'Kxx41%3Bm' + 'Q2rT9', 'Kxx41;m' + 'Q2rT9', 'KxA%3Bm' + 'Q2rT9', 'KxA;m' + 'Q2rT9'].map((v) => `SECRET:${v}`).sort());
  // Read as a string, an example or a placeholder: not a password in any form. Out of range: as
  // the Wi-Fi reading.
  const hx = (s: string) => [...s].map((c) => B + 'x' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  for (const enc of [hx('p@ss' + 'word123'), hx('<router_' + 'secret_value>'), B + 'u0024{WIFI_' + 'PASS}x']) assert.deepEqual(kinds(wifi(enc)), [], enc);
  for (const cp of ['110000', 'd800']) {
    const far = 'Kx7' + B + 'u{' + cp + '}mQ2rT';
    assert.deepEqual(kinds(wifi(far)).sort(), [`SECRET:${far}`, `SECRET:${'Kx7u{' + cp + '}mQ2rT'}`].sort(), cp);
  }
  const top = 'Kx7' + B + 'u{10ffff}mQ2rT';
  assert.ok(kinds(wifi(top)).includes(`SECRET:${'Kx7' + String.fromCodePoint(0x10ffff) + 'mQ2rT'}`));
  const farMixed = 'Kx7' + B + 'u{110000}' + B + 'x41mQ2';
  assert.deepEqual(kinds(wifi(farMixed)).sort(), [farMixed, 'Kx7u{110000}x41mQ2', 'Kx7u{110000}AmQ2'].map((v) => `SECRET:${v}`).sort());
  // An HTML entity for ; is missed (docs/detection.md): &#59; ends the field as written; &#59 is
  // caught as written only, the decoded copy ending the field at its ;.
  assert.deepEqual(kinds(wifi('ab&#59;' + tail)), []);
  assert.deepEqual(kinds(wifi('ab&#59' + tail)), [`SECRET:${'ab&#59' + tail}`]);
});

test('psk names a Wi-Fi pre-shared key: wpa_supplicant, NetworkManager, env', () => {
  const v = PW + 'Ab';
  for (const s of [`psk="${v}"`, `[wifi-security]\npsk=${v}`, `WIFI_PSK=${v}`, `802-11-wireless-security.psk:${v}`, `wifiPsk: ${v}`, `wifiPSK: ${v}`])
    assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  // Not inside another word.
  for (const s of [`pskx=${v}`, `upsk=${v}`, `UPSK=${v}`]) assert.deepEqual(kinds(s), [], s);
});

test('a Bearer token from 20 characters; under 40 it needs a digit or token punctuation', () => {
  const tok36 = 'Qx7mZ4pL9vR2kT8wN3s'.repeat(2).slice(0, 36);
  const hex = 'a1b2c3d4'.repeat(4);
  // One case: lower-case letter runs look like words, so it is judged by its parts instead. A
  // token mixes letters and digits in a part (a word-like one too: the word test would drop it).
  const lower = 'kq7wzv3rnbt8xm2pldfy';
  const wordy = 'stack' + 'roomd3' + 'monkeyquest';
  const uuid = ['9f3a7c21', '4b8e', '41d4', 'a716', '2c5e9b0f8a13'].join('-');
  // A key printed in groups of one length, even when its letter groups read like name parts.
  const grouped = ['QWPX', 'MRTA', 'ZK4B', 'HNVE', 'JDSL'].join('-');
  for (const t of [tok36, hex, lower, wordy, wordy.toUpperCase(), uuid, grouped, grouped.toLowerCase().replace(/-/g, '_'), 'kq-proj-' + 'testkeyvalue4test'])
    assert.deepEqual(kinds(`Authorization: Bearer ${t}`), [`SECRET:${t}`], t);
  // A one-case name made of word, number and version parts.
  const names = ['user_profile' + '_cache_v2', 'postgres-replica' + '-01-prod', 'token-for-staging' + '-env2', 'ci-runner-token' + '-2024', 'USER_PROFILE' + '_CACHE_V2'];
  for (const t of names) assert.deepEqual(kinds(`Authorization: Bearer ${t}`), [], t);
  // Trade-offs pinned (docs/detection.md): a name of equal-length parts or with a digit inside a
  // part is masked; an unequal-group key whose parts read like name parts is missed.
  for (const t of ['user-test-data' + '-prod-0001', 'k8s-prod' + '-east-cluster'])
    assert.deepEqual(kinds(`Authorization: Bearer ${t}`), [`SECRET:${t}`], t);
  assert.deepEqual(kinds('Authorization: Bearer ' + ['QWPXMRTA', 'ZKBH', 'NVEJ', 'DSLC4'].join('-')), []);
  // Identifiers and doc text with a digit or a hyphen read as words.
  const ids = ['AuthenticationProvider', 'getAccessTokenFromStore', 'Base64' + 'EncodedCredentialValue', 'Your' + 'AccessTokenGoesHere1', 'OAuth' + '2-Access-Token-Flow', 'fetchAccessTokenFromCache2', 'My' + 'ApiTokenForGitHub2', 'GitHub' + 'ActionsRunner2024', 'Insert' + 'YourApiKeyHere1'];
  for (const t of ids) assert.deepEqual(kinds(`Authorization: Bearer ${t}`), [], t);
  assert.deepEqual(kinds('Authorization: Bearer access_token-v2-' + 'ExampleOnly'), []);
});

test('a Bearer token in dotted parts, or base64 starting with /, is no identifier or path', () => {
  // An opaque token in two dotted parts and a base64 one that starts with / read to secretValue
  // as a dotted identifier (config.db.password) and a path (/tmp/x).
  const dotted = 'Kq7wZv3RnB' + '.' + 'tX8mP2lDfYa9sQw4EjHc';
  const short = 'a9Xk2' + 'mQ7pZ' + '.' + 'Lw3sR8' + 'tVb4';
  const slash = '/aB3x' + 'Kq9z/Lm7+' + 'Qw2RtY8pZs' + '4N==';
  // Mixed-case parts of letters (one with a digit, one without past 20): random, not name parts.
  const mixedParts = 'QwErTyUiOp7' + '.' + 'ZxCvBnMaSdFgHjKlPoIuYtReWqLk';
  const noDigit = 'QwErTyUiOpAs' + '.' + 'ZxCvBnMaSdFgHjKlPoIuYtReWqLk';
  for (const t of [dotted, short, slash, dotted + '.' + 'Zr5Yx2Wq', mixedParts, noDigit])
    assert.deepEqual(kinds(`Authorization: Bearer ${t}`), [`SECRET:${t}`], t);
  // Names and paths of words, number and version parts stay readable.
  for (const t of ['config.db.' + 'password2', 'this.access' + 'Token2x', 'settings.EXTERNAL_SERVICE' + '_API_ACCESS_TOKEN', 'process.env.' + 'API_TOKEN_2', '/opt/app/v2/' + 'token_file', '/var/lib/app2/' + 'secrets/token.txt', 'com.example.app2.' + 'TokenProvider'])
    assert.deepEqual(kinds(`Authorization: Bearer ${t}`), [], t);
});

test('key names after an escaped line break or tab in a JSON string', () => {
  const tok = 'Qx7mZ4pL9vR2kT8wN3s'.repeat(2).slice(0, 30);
  const v = PW + 'Ab';
  assert.deepEqual(kinds(`{"h":"Host: x\\nAuthorization: Token ${tok}"}`), [`SECRET:${tok}`]);
  assert.deepEqual(kinds(`{"h":"Host: x\\tAuthorization: ${tok}"}`), [`SECRET:${tok}`]);
  assert.deepEqual(kinds(`{"log":"start\\npw=${v}"}`), [`SECRET:${v}`]);
  assert.deepEqual(kinds(`{"log":"start\\tpsk=${v}"}`), [`SECRET:${v}`]);
  assert.deepEqual(kinds(`{"q":"BEGIN;\\nPASSWORD '${v}'"}`), [`SECRET:${v}`]);
});

test('a value that is the key name itself is a variable passed on, not a secret', () => {
  // Names assembled at runtime: written out, the assignment would be masked on its way in.
  const name = ['sep', 'token', 'id2'].join('_');
  const camel = 'Extra' + 'Token' + 'Ids' + 'ForModel' + 'Input3';
  for (const s of [
    `f(${name}=${name}, x=1)`,
    `f(\n    ${name}=${name},\n)`,
    `{"${name}": ${name}}`,
    `${camel}=${camel}`,
    `<${name}>${name}</${name}>`,
    `<add key="${name}" value="${name}" />`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Only exactly the same text: a longer value, another case or another name is looked at.
  for (const v of [`${name}9`, name.toUpperCase(), `x${name}`, PW]) {
    assert.deepEqual(kinds(`${name}=${v}`), [`SECRET:${v}`], v);
    assert.deepEqual(kinds(`{"${name}": "${v}"}`), [`SECRET:${v}`], v);
    assert.deepEqual(kinds(`<add key="${name}" value="${v}" />`), [`SECRET:${v}`], v);
  }
  assert.deepEqual(kinds(`${name.toUpperCase()}=${name}`), [`SECRET:${name}`]);
  // The key is the name as found: a CLI flag does not compare equal, so its value is still looked at.
  assert.deepEqual(kinds(`--${name}=${name}`), [`SECRET:${name}`]);
  // A secret-named key with the name as its value ahead of a real one still finds the real one.
  assert.deepEqual(kinds(`f(${name}=${name}, password="${PW}")`), [`SECRET:${PW}`]);
});

// A Python f-string or str.format field written where a URL password goes (seen in public Python
// packages): the template of a URL built in code, not a value.
test('a whole single-brace format field in the URL password place is a template, not a password', () => {
  const name = ['secret', 'key'].join('_');
  // Values the URL rule took before: 12+ letters, or a digit and 6+ characters.
  for (const v of [`{${name}}`, '{db_pass2}', '{pw:>12}', '{0:>12}', '{cfg.db_pass}', '{creds[pw2]}', '{db_pass2!r}', '{aws_secret_access_key}'])
    assert.deepEqual(kinds(`uri = f"s3://{user}:${v}@bucket.example/data"`), [], v);
  // Next to the boundary: a brace inside a longer value, two fields, punctuation in the name, or a
  // name that starts with a digit is a value.
  const pw = 'Tr0ub4' + 'dor-x9';
  for (const v of [`{${pw}`, `${pw}}`, `{a}${pw}`, `x{${name}}`, `{${name}}x`, '{abc}{def123}', '{pass-word99}', `{${pw}}`, '{abcdefghijkl$}', '{9abcdefghijk}'])
    assert.deepEqual(kinds(`uri = "redis://u:${v}@cache.example/0"`), [`SECRET:${v}`], v);
  // Only the URL place: the same shape assigned to a secret key or after curl -u is still a value.
  for (const s of ['password = "{db_pass2}"', 'DB_PASSWORD="{db_pass2}"', '{"password": "{db_pass2}"}', 'curl -u admin:{db_pass2} https://api.example.com'])
    assert.deepEqual(kinds(s), ['SECRET:{db_pass2}'], s);
});

test("a private key's name, with the key as a PEM block on the next line, is not the key (OpenSSL's test data)", () => {
  // Names as OpenSSL's evppkey_*.txt write them, built from parts; a fake PEM body.
  const names = ['KAS-ECC-' + 'CDH_P-192_C0', 'ALICE_cf_' + 'secp112r1', 'RSA-' + '2048'];
  const body = ['MIIBVAIBADANBgkqhkiG9w0BAQEFAASC' + 'AT4wggE6AgEAAkEAq7Lm2xZ9w4Kd8Rt3', 'Vn6Hb1JpQ2t1V3pMb0hSa2JjZFlEcE1u' + 'QWJ4Rwq7Lm2xZ9w4Kd8Rt3Vn6Hb1Jp=='];
  const pem = (h: string) => [`-----BEGIN ${h}PRIVATE KEY-----`, ...body, `-----END ${h}PRIVATE KEY-----`];
  const numbered = (lines: string[], mark = '\t') => lines.map((l, i) => `${String(i + 5).padStart(6)}${mark}${l}`).join('\n');
  for (const name of names)
    for (const h of ['', 'RSA ', 'EC ', 'ENCRYPTED ']) {
      for (const s of [`PrivateKey=${name}\n${pem(h).join('\n')}\n`, `PrivateKey = ${name}\r\n${pem(h).join('\r\n')}\r\n`, numbered([`PrivateKey=${name}`, ...pem(h)]), numbered([`PrivateKey=${name}`, ...pem(h)], '→')]) {
        const found = d.detect(s).map((x) => x.value);
        assert.ok(!found.includes(name), s);
        assert.ok(found.some((v) => v.includes('-----BEGIN ')), `the PEM block is still masked: ${s}`);
      }
    }
  // Next to it, still a secret: the same name with no PEM below it, a line between them, a public
  // key's PEM below it, and a passphrase for the key (not a private key's name) above its PEM.
  const name = names[0];
  assert.deepEqual(kinds(`PrivateKey=${name}\nResult = OK\n`), [`SECRET:${name}`]);
  assert.ok(d.detect(`PrivateKey=${name}\n\n${pem('').join('\n')}\n`).some((x) => x.value === name));
  assert.ok(d.detect(`PrivateKey=${name}\n-----BEGIN PUBLIC KEY-----\n${body.join('\n')}\n-----END PUBLIC KEY-----\n`).some((x) => x.value === name));
  const pass = 'Q7m2xZ9' + 'kLp3';
  assert.ok(d.detect(`PRIVATE_KEY_PASSPHRASE=${pass}\n${pem('ENCRYPTED ').join('\n')}\n`).some((x) => x.value === pass));
});
