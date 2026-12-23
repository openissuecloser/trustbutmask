import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { Detector } from '../src/detect.ts';
import { assertLinear } from './linear.ts';

const d = new Detector({ dictionary: ['Project Falcon', 'acme-internal.example.com'], allow: ['allowed@corp.example.com'] });
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

// Fake secrets are assembled at runtime so scanners don't flag this file.
const GH = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const AWS = 'AKIA' + 'IOSFODNN7EXAMPLQ';

test('secrets', () => {
  assert.deepEqual(kinds(`token: ${GH}`), [`SECRET:${GH}`]);
  assert.deepEqual(kinds(`aws_access_key_id = ${AWS}`), [`SECRET:${AWS}`]);
  assert.deepEqual(kinds('DB_PASSWORD=s3cr3t-Pa55word'), ['SECRET:s3cr3t-Pa55word']);
  assert.deepEqual(kinds('3\towner=x\n4\tDB_PASSWORD=Canary-Pw-7731xq\n'), ['SECRET:Canary-Pw-7731xq'], 'Read tool line prefix');
  assert.deepEqual(kinds('db:\n  password: hunter2-prod-9\n'), ['SECRET:hunter2-prod-9']);
  assert.deepEqual(kinds('postgres://app:hunter22x@db.local/app'), ['SECRET:hunter22x']);
  const pem = [
    '-----BEGIN RSA ' + 'PRIVATE KEY-----',
    'MIIBOgIBAAJBAK' + 'j34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu',
    'KUpRKfFLfRYC9AIKjbJTWit' + '+CqvjWYzvQwECAwEAAQ==',
    '-----END RSA ' + 'PRIVATE KEY-----',
  ].join('\n');
  assert.deepEqual(kinds(`key:\n${pem}\n`), [`SECRET:${pem}`]);
});

test('secret placeholders and code are ignored', () => {
  assert.deepEqual(kinds('API_KEY=${API_KEY}'), []);
  assert.deepEqual(kinds('password = os.getenv("DB_PASSWORD")'), []);
  assert.deepEqual(kinds('const password = "changeme"'), []);
  assert.deepEqual(kinds('API_KEY=your_api_key_here'), []);
  assert.deepEqual(kinds("'secret': 'YOUR_API_SECRET_2'"), []);
  assert.deepEqual(kinds('API_KEY=<YOUR_KEY_2>'), []);
  assert.deepEqual(kinds('password: <%= ENV["DB_PASSWORD"] %>'), []);
  assert.deepEqual(kinds('TOKEN=xxxx-xxxx-xxxx'), []);
  assert.deepEqual(kinds("'password' => 'required|string|min:8'"), []);
  assert.deepEqual(kinds('SECRET_FILE=/run/secrets/db2'), []);
  assert.deepEqual(kinds('KEY_DIR=/data2'), []);
  assert.deepEqual(kinds('TOKEN=xxxxxxxxxxxx'), []);
  assert.deepEqual(kinds('token_type: bearer_token'), []);
  assert.deepEqual(kinds('password: config.db.password'), []);
  assert.deepEqual(kinds('const token = getToken(user1);'), []);
  assert.deepEqual(kinds('max_tokens: 4096'), []);
  assert.deepEqual(kinds('DB_PASSWORD=yourpassword'), []);
  assert.deepEqual(kinds('postgres://app:yourpassword@db.local/app'), []);
  assert.deepEqual(kinds('API_TOKEN=REPLACE_ME'), []);
  assert.deepEqual(kinds('"api_key": "[REDACTED:generic-api-key]"'), [], "another tool's redaction");
  assert.deepEqual(kinds('STRIPE_SECRET=[REDACTED:stripe-access-token]'), []);
});

test('placeholder words with digits added are real passwords', () => {
  for (const v of ['changeme123', 'my_Secret2024', 'your-Prod-Pw-77', 'xxxHunter29', 'Sec|ret2024', '/k9Qz+e2']) {
    assert.deepEqual(kinds(`DB_PASSWORD=${v}`), [`SECRET:${v}`], v);
  }
  // Without a separator only after "your": "mysqlrootpass" may be a real password.
  assert.deepEqual(kinds('postgres://app:mysqlrootpass@db.local/app'), ['SECRET:mysqlrootpass']);
  // "your" with no separator only before a secret noun: other words are real passwords.
  for (const v of ['Your' + 'CompanySecretKeyABC', 'your' + 'TurnToGuessThisOne']) {
    assert.deepEqual(kinds(`DB_PASSWORD=${v}`), [`SECRET:${v}`], v);
  }
  assert.deepEqual(kinds('postgres://app:' + 'YOUR' + 'COMPANYPASS' + '@db.local/app'), ['SECRET:' + 'YOUR' + 'COMPANYPASS']);
  // Brackets only around a REDACTED mark.
  const bracketed = '[' + 'AbcDefGhiJklMnoPqrStuV' + ']';
  assert.deepEqual(kinds(`postgres://app:${bracketed}@db.local/app`), [`SECRET:${bracketed}`]);
  assert.deepEqual(kinds('password: "[Abc12345]"'), ['SECRET:[Abc12345]'], 'brackets with a digit');
  // A single path segment only when it is lower case like a directory name.
  assert.deepEqual(kinds('DB_PASSWORD=/Xk9mQ2pL7v'), ['SECRET:/Xk9mQ2pL7v']);
});

test('a long x run is checked in linear time', () => {
  assertLinear((n) => {
    const s = `TOKEN=${'x'.repeat(n)}1`;
    return () => kinds(s);
  }, 200_000);
});

test('주민등록번호', () => {
  assert.deepEqual(kinds('주민번호 900101-1234567'), ['RRN:900101-1234567']);
  assert.deepEqual(kinds('9001011234568'), ['RRN:9001011234568'], 'no hyphen, valid checksum');
  assert.deepEqual(kinds('9001011234567'), [], 'no hyphen, bad checksum');
  assert.deepEqual(kinds('901301-1234567'), [], 'month 13');
  assert.deepEqual(kinds('ts=1731830400000'), []);
});

test('사업자번호 / phone / email / card', () => {
  assert.deepEqual(kinds('사업자 220-81-62517'), ['BRN:220-81-62517']);
  assert.deepEqual(kinds('220-81-62518'), []);
  assert.deepEqual(kinds('연락처 010-1234-5678'), ['PHONE:010-1234-5678']);
  assert.deepEqual(kinds('+82 10 1234 5678'), ['PHONE:+82 10 1234 5678']);
  assert.deepEqual(kinds('02-123-4567'), ['PHONE:02-123-4567']);
  assert.deepEqual(kinds('v1.2.3 build 20241117'), []);
  assert.deepEqual(kinds('mail hong.gildong@corp.example.com now'), ['EMAIL:hong.gildong@corp.example.com']);
  assert.deepEqual(kinds('a@example.com git@github.com icon@2x.png allowed@corp.example.com'), []);
  // GitHub noreply carries the account id and username, so it identifies a person.
  assert.deepEqual(kinds('by 123+octo@users.noreply.github.com'), ['EMAIL:123+octo@users.noreply.github.com']);
  assert.deepEqual(kinds('Author: Zed <zed@users.noreply.github.com>'), ['EMAIL:zed@users.noreply.github.com']);
  // Bot accounts are not people; the bracket keeps them out of the EMAIL pattern.
  assert.deepEqual(kinds('49699333+dependabot[bot]@users.noreply.github.com'), []);
  assert.deepEqual(kinds('Co-Authored-By: Claude <noreply@anthropic.com>'), []);
  assert.deepEqual(kinds('card 4111 1111 1111 1111'), ['CARD:4111 1111 1111 1111']);
  assert.deepEqual(kinds('4111 1111 1111 1112'), []);
});

test('a dictionary regex that matches nothing goes on past an emoji (it looped forever before one)', () => {
  // A stray '|' at the end, or every part optional: an empty match before each character.
  const loose = new Detector({ dictionary: [{ pattern: 'CUST-\\d{6}|', regex: true }, { pattern: '[A-Z]*-?\\d*', regex: true }] });
  // In a vm with a timeout: the test runner cannot stop a synchronous loop, so a regression would hang.
  const detect = () => loose.detect('hello \u{1F600} world CUST-123456 \u{1F600}').map((h) => h.value);
  const values = vm.runInNewContext('detect()', { detect }, { timeout: 5000 }) as string[];
  assert.ok(values.includes('CUST-123456'), JSON.stringify(values));
});

test('dictionary and literal labels', () => {
  assert.deepEqual(kinds('see Project Falcon at acme-internal.example.com').sort(), ['DICT:Project Falcon', 'DICT:acme-internal.example.com']);
  assert.deepEqual(kinds('planted ⟦SECRET_1⟧ here'), ['LITERAL:⟦SECRET_1⟧']);
});

test('Bearer tokens (opaque, not a known format)', () => {
  const tok = '8f3a9c2e1b7d4f6a' + '0e5c3b9d8a7f6e5d4c3b2a1f9e8d';
  assert.deepEqual(kinds(`curl -H "Authorization: Bearer ${tok}" https://api.internal`), [`SECRET:${tok}`]);
  for (const s of ['Authorization: Bearer YOUR_ACCESS_TOKEN', 'Bearer ${TOKEN}', 'Bearer <token>', 'the bearer of this letter']) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('international phone numbers', () => {
  for (const p of ['+1 415-555-2671', '+1 (415) 555-2671', '+12025550123', '+49 30 12345678', '+33 1 42 68 53 00', '+44 20 7946 0958', '+351 21 123 4567', '+82 2-1234-5678']) {
    assert.deepEqual(kinds(`call ${p}.`), [`PHONE:${p}`], p);
  }
  assert.deepEqual(kinds('+82 10-1234-5678'), ['PHONE:+82 10-1234-5678'], 'Korean mobile: one hit');
  for (const s of ['@@ -12,7 +12,8 @@', 'UTC+09:00', 'v1.0.0+20130313144700', 'retry +30 days', 'x = y + 12345678']) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('well-known public DNS resolvers are not masked', () => {
  // Built at runtime so this file survives IP masking.
  const ip = (...o: number[]) => o.join('.');
  assert.deepEqual(kinds(`nameserver ${ip(1, 1, 1, 1)}\nnameserver ${ip(8, 8, 8, 8)}`), []);
  assert.deepEqual(kinds(`${ip(9, 9, 9, 9)} ${ip(8, 8, 4, 4)} ${ip(208, 67, 222, 222)} 2606:4700:4700::1111 2001:4860:4860::8888`), []);
  assert.deepEqual(kinds(`${['2620', '119', '35', '', '35'].join(':')} ${['2620', '119', '53', '', '53'].join(':')}`), []);
  // Only the exact address: neighbors and zero-padded forms are still masked.
  const near = ip(8, 8, 8, 9);
  const padded = '008.008.008.008';
  assert.deepEqual(kinds(`${near} ${padded}`), [`PUBLIC_IP:${near}`, `PUBLIC_IP:${padded}`]);
  // A user dictionary entry still wins.
  assert.deepEqual(new Detector({ dictionary: [ip(1, 1, 1, 1)] }).detect(ip(1, 1, 1, 1)).map((h) => h.kind), ['DICT']);
});

// Assembled at runtime so the source holds no secret-shaped literal.
const PW = 'Tr0ub4' + 'dor&x9Q';
const KEY = '9f2c7a1e' + '4b8d3f6a' + '0c5e9b2d' + '7a4f1c8e';

test('curl -u / --user: the password only', () => {
  for (const s of [
    `curl -u admin:${PW} https://api.example.com`,
    `curl -s --user "admin:${PW}" https://api.example.com`,
    `curl --user=admin:${PW} https://api.example.com`,
    `curl -X POST \\\n  -u admin:${PW} \\\n  https://api.example.com`,
    `curl -X POST \\\n-u admin:${PW} https://api.example.com`, // continuation, no indent
    `curl -su admin:${PW} https://api.example.com`,
    `curl -uadmin:${PW} https://api.example.com`,
    `out=$(curl -s https://api.example.com -u admin:${PW})`,
    `curl https://api.example.com -u admin:${PW}; echo done`,
    `curl -u a:b https://x.example -u admin:${PW}`, // a failed first -u does not hide the next
    `curl --proxy-user proxy:${PW} -x http://proxy.example.com:3128 https://api.example.com`,
    `curl -x http://proxy.example.com:3128 -U proxy:${PW} https://api.example.com`,
    `curl -sU "proxy:${PW}" https://api.example.com`,
    `curl -U \\\n  proxy:${PW} https://api.example.com`, // continuation between option and value
    `curl --proxy-user \\\n  proxy:${PW} https://api.example.com`,
    `curl -u \\\n  admin:${PW} https://api.example.com`,
    `curl.exe -U proxy:${PW} https://api.example.com`,
    `curl https://api.example.com $(cat opts) -u admin:${PW}`, // a closed $(…) before
    `curl -u "\${API_USER}:${PW}" https://api.example.com`, // a closed expansion as the user
    `curl -u "\${{secrets.USER}}:${PW}" https://api.example.com`,
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${PW}`], s);
  }
  // A shell default in the user part: the rule splits at the ":" inside it and masks the rest with
  // the password. A default on both sides (betterleaks' nested bash expansion) is masked the same way.
  for (const [s, v] of [
    [`curl -u "\${USER:-admin}:${PW}" https://api.example.com`, `-admin}:${PW}`],
    [`curl -u \${USER:-admin}:${PW} https://api.example.com`, `-admin}:${PW}`],
    [`curl -u "\${U:-\${X}}:${PW}" https://api.example.com`, `-\${X}}:${PW}`],
    [`curl -u "\${AUTH:-svc:${PW}}" https://api.example.com`, `-svc:${PW}}`], // user:password as one default
    [`curl -u "\${ENV:-prod}-admin:${PW}" https://api.example.com`, `-prod}-admin:${PW}`],
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  }
  for (const s of [
    'curl -u user:password https://api.example.com', // doc example
    'curl -u admin:admin https://api.example.com', // weak default: masked everywhere once learned
    'curl -u "$API_USER:$API_PASS" https://api.example.com',
    'curl -u admin https://api.example.com', // curl prompts
    'docker run -u 1000:1000 node', // user:group
    'docker run --user www-data:www-data-group2 node',
    'curl -s https://x.example && docker run -u 1000:' + '204817 img', // another command
    'curl https://x.example | sudo -u deploy:' + 'deploy42x sh',
    'curl --user-agent "Mozilla:5.0" https://x.example',
    'curl -U proxy:password https://x.example', // doc example
    'ssh -U admin:' + 'Zq81mxRv02 host', // not curl
    'curl -HUser-Agent:' + 'Agent5x0y https://x.example', // the -H value
    'curl -oUsers:' + 'report5x0y.txt https://x.example', // the -o value
    'curl -ouser:' + 'report5x0y.txt https://x.example',
    'curl https://x.example $(psql -U postgres:' + 'db5x0yz1)', // another command inside $(
    // GitHub Actions expressions (betterleaks' curl-auth-user examples).
    'curl -XGET -i -u "${{needs.vault.outputs.account_id}}:${{needs.vault.outputs.account_password}}" https://x.example',
    'curl -u ${{env.U}}:${{secrets.API_TOKEN2}} https://x.example',
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Authorization header without a scheme or with a token scheme', () => {
  for (const s of [
    `Authorization: ${KEY}`,
    `curl -H "Authorization: ${KEY}" https://api.example.com`,
    `{"Authorization": "${KEY}"}`,
    `Authorization: Token ${KEY}`,
    `Proxy-Authorization: ${KEY}`,
    `Authorization: SSWS ${KEY}`,
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${KEY}`], s);
  }
  for (const s of [
    'Authorization: required',
    'authorizationUrl: https://auth.example.com/oauth/authorize',
    'Authorization: ${AUTH_HEADER_VALUE_FROM_ENV}',
    'headers: { Authorization: ' + 'buildRequestAuthHeader() }',
    'headers: { Authorization: ' + 'sessionAuthorizationValue }',
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Bearer keeps its own rule: one hit, not two.
  assert.deepEqual(kinds(`Authorization: Bearer ${KEY}${KEY}`), [`SECRET:${KEY}${KEY}`]);
});

test('XML: secret-named elements and key/value attribute pairs', () => {
  for (const s of [
    `<password>${PW}</password>`,
    `<password>\n    ${PW}\n</password>`,
    `<password><![CDATA[${PW}]]></password>`,
    `<password>\n  <![CDATA[${PW}]]>\n</password>`,
    `<password><![CDATA[ ${PW}\n]]></password>`,
    `<password><![CDATA[ab]]></password><password><![CDATA[${PW}]]></password>`, // a short first value stops at its ]]>
    `<password\n    type="text">${PW}</password>`,
    `<db:secretKey type="text">${PW}</db:secretKey>`,
    `<add key="ClearTextPassword" value="${PW}" />`,
    `<add key="DbPassword" value="${PW}"/>`,
    `<property name="password" value="${PW}"/>`,
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${PW}`], s);
  }
  for (const s of [
    '<password>${DB_PASS}</password>',
    '<password><![CDATA[${DB_PASS}]]></password>',
    '<password>\n</password>\n<user>admin-account-1</user>',
    '<passwordPolicy>strict</passwordPolicy>',
    '<token>{{ token }}</token>',
    '<PasswordHint>\n  {user.secrets[1]}\n</PasswordHint>', // a JSX expression child
    '<add key="PasswordLength" value="12" />',
    '<add key="TokenEndpoint" value="https://auth.example.com/token" />',
    '<password>abc</password><other>x1y2z3w4v5</other>', // the closing tag must match
    '<privateKeyFile>' + 'config/signer/server2.pem</privateKeyFile>', // a key file, as under a key name
    '<add key="SigningKeyPath" value="' + 'deploy/keys/app-signing.p12"/>',
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('XML CDATA: unclosed openers stay linear', () => {
  assertLinear((n) => {
    const s = ('<password><![CDATA[' + 'A'.repeat(200)).repeat(n); // 1.9MB at 9000
    return () => kinds(s);
  }, 9000);
});

test('a rejected key name does not hide a secret in its value; name:version only under a package key', () => {
  for (const s of [`token_url=https://api.example.com/cb?token=${KEY}`, `TOKEN_HOST=https://x.example.com/?api_key=${KEY}`]) {
    assert.deepEqual(kinds(s), [`SECRET:${KEY}`], s);
  }
  const tagged = 'word:1.0-' + KEY;
  for (const s of [`password: ${tagged}`, `DB_PASSWORD=${tagged}`, `<password>${tagged}</password>`]) assert.deepEqual(kinds(s), [`SECRET:${tagged}`], s);
  assert.deepEqual(kinds('spring.datasource.password=' + 'app:1.2.3x9'), ['SECRET:app:1.2.3x9']);
  for (const s of [`secret_ids=${KEY}`, `private_key_ids: ${KEY}`]) assert.deepEqual(kinds(s), [`SECRET:${KEY}`], s);
});

test('names for something about a secret are not secret keys', () => {
  const uuid = '3f2a9c1e' + '-4b8d-4f6a-9c5e-' + '0b2d7a4f1c8e';
  for (const s of [
    'dev.credentials.url=db-01.example.com:5432',
    'LLM_SECRET_NAME = "llm-api-key-prod2"',
    `api_key_id: ${uuid}`,
    `credentialsId: '${uuid}'`,
    `<credentialsId>${uuid}</credentialsId>`,
    `<add key="TokenType" value="jwt-v2-rs256" />`,
    'secret_length=64bytes',
    'minisat-master-keying:' + 'pr1-abc=defg2', // keying is not a *_key name
    'notes = "Maven - io.jsonwebtoken:' + 'jjwt-api' + ':0.11.2"', // name:version
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // Public by design: the public half of a key pair, publishable keys, key metadata.
  for (const s of [
    `public_key: ${KEY}`,
    `PUBLISHABLE_KEY=${KEY}`,
    `stripe.publishableKey = "${KEY}"`,
    `"pubKey": "${KEY}"`,
    `PublicKey = ${KEY}`,
    `<publicKey>${KEY}</publicKey>`,
    `key_alias: ${KEY}`,
    `dkim_key_selector=${KEY}`,
    `ssh_key_fingerprint: ${KEY}`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // "public" not right before the key word, or a word that only contains "pub": still secret names.
  for (const s of [`NEXT_PUBLIC_API_KEY=${KEY}`, `public_api_secret: ${KEY}`, `epubkey_secret=${KEY}`, `pubsub_api_key=${KEY}`, `public_token=${KEY}`, `PLAID_PUBLIC_TOKEN=${KEY}`]) {
    assert.deepEqual(kinds(s), [`SECRET:${KEY}`], s);
  }
  for (const s of [`secret_id: ${KEY}`, `SECRET_ID=${KEY}`, `api_key: ${KEY}`, `master_key=${KEY}`, `SECRET_KEY_BASE=${KEY}`, `"private_key_id": "${KEY}"`]) {
    assert.deepEqual(kinds(s), [`SECRET:${KEY}`], s);
  }
});

test('tokenizer is not a secret name; token names next to it still are', () => {
  const kinds = (t: string) => new Detector().detect(t).map((h) => h.kind);
  for (const t of ['tokenizer: "cl100k' + '_base"', 'TOKENIZER=o200k' + '_base', '"tokenizer_name": "bert-base-uncased"', 'tokenizers: "word' + 'piece_v2"'])
    assert.deepEqual(kinds(t), [], t);
  const v = ['Zr5', 'hN8', 'cY2', 'wF6', 'pJ4', 'gD7'].join('');
  for (const t of [`token: "${v}"`, `tokens=${v}`, `tokenSecret: ${v}`, `GITHUB_TOKEN=${v}`, `tokenizer_secret: ${v}`, `tok_api_token=${v}`, `tokenizer_key=${v}`, `tokenizers_key=${v}`, `tokenizersAuth: ${v}`, `TOKENIZATION_KEY=${v}`, `tokenizationKey: '${v}'`])
    assert.deepEqual(kinds(t), ['SECRET'], t);
});

test('a secret labelled in a document: markdown bold, a name in words', () => {
  const pw = 'Zq' + 'wert@4821';
  const key = 'Qm7' + 'xR2vT9kLp4Wz8Hn3Bd6Fy1Jc5';
  for (const [s, v] of [
    [`**Password:** ${pw}`, pw],
    [`- **Password**: ${pw}`, pw],
    [`**API Key:** \`${key}\``, key],
    [`API Key: ${key}`, key],
    [`Secret Key: ${key}`, key],
    [`**Access Key:** ${key}`, key],
    [`**비밀번호:** ${pw}`, pw],
    [`**비밀번호**: ${pw}`, pw],
    // Next to the new forms, the plain ones still.
    [`password: ${pw}`, pw],
    [`api_key: ${key}`, key],
    // Stars right after = or : with no space are the value's, kept whole.
    [`DB_PASSWORD=*${pw}`, `*${pw}`],
    [`password:**${pw}`, `**${pw}`],
    [`DB_PASSWORD=*${'8301' + '5527'}`, `*${'8301' + '5527'}`],
    [`비번:**${pw}`, `**${pw}`],
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  }
  // A rule in words, a placeholder, a word that only ends in key, a key id, the name without a
  // colon, a table cell (table.ts is not widened).
  for (const s of [
    '**Password:** must be at least 8 characters',
    '**API Key:** see below',
    'API Key: YOUR_API_KEY_HERE',
    'Primary key: user_id_column',
    `monkey: ${key}`,
    `Turkey key: ${key}`,
    '**비밀번호:** 8자 이상',
    `the API key ${key}`,
    `| API Key | ${key} |`,
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});
