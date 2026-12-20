// Fixed-format service tokens (subset of gitleaks rules).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';
import { assertLinear } from './linear.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

// Fake tokens are generated at runtime (deterministic) so scanners don't flag this file.
let seed = 7;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function rand(n: number, chars = ALNUM): string {
  let s = '';
  for (let i = 0; i < n; i++) {
    // 32-bit LCG in integer math (a plain * loses precision past 2^53 and repeats one character).
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    s += chars[(seed >>> 16) % chars.length];
  }
  return s;
}
const HEX = '0123456789abcdef';
const URLSAFE = ALNUM + '_-';
const LETTERS = ALNUM.slice(0, 52);
const UPPER = ALNUM.slice(0, 26);
const DIGITS = ALNUM.slice(52);
const BASE58 = ALNUM.replace(/[0OIl]/g, '');

// Bedrock short-term key: base64 of a presigned URL (fake credential and signature). botocore puts
// the signature last; the JS generator sorts the query, so `X-Amz-SignedHeaders` follows it.
const BEDROCK_URL = 'bedrock.amazonaws.com/?Action=CallWithBearerToken&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=';
function bedrockShortKey(sorted = false): string {
  const head = BEDROCK_URL + 'AKIA' + rand(16, UPPER) + '%2F20260101%2Fus-east-1%2Fbedrock%2Faws4_request&X-Amz-Date=20260101T000000Z&X-Amz-Expires=43200';
  const sig = '&X-Amz-Signature=' + rand(64, HEX);
  const tail = sorted ? sig + '&X-Amz-SignedHeaders=host' : '&X-Amz-SignedHeaders=host' + sig;
  return 'bedrock' + '-api-key-' + Buffer.from(head + tail + '&Version=1').toString('base64');
}

const tokens: Record<string, string> = {
  telegram: '7123456789:' + 'AA' + rand(33, URLSAFE),
  discord: 'https://discord.com/api/webhooks/' + '1234567890123456789/' + rand(68, URLSAFE),
  sendgrid: 'SG' + '.' + rand(22, URLSAFE) + '.' + rand(43, URLSAFE),
  huggingface: 'hf' + '_' + 'Qx' + rand(32, LETTERS),
  huggingfaceOrg: 'api' + '_org_' + 'Qx' + rand(32, LETTERS),
  shopify: 'shpat' + '_' + rand(32, HEX),
  pypi: 'pypi-' + 'AgEIcHlwaS5vcmc' + rand(60, URLSAFE),
  docker: 'dckr' + '_pat_' + rand(27, URLSAFE),
  vault: 'hvs' + '.' + rand(90, URLSAFE),
  digitalocean: 'dop' + '_v1_' + rand(64, HEX),
  toss: 'live' + '_sk_' + 'a1' + rand(22),
  tossWidget: 'test' + '_gsk_' + 'z9' + rand(22),
  twilio: 'SK' + rand(32, HEX),
  awsAbia: 'ABIA' + rand(16, UPPER),
  gitlabDeploy: 'gldt' + '-' + rand(20, URLSAFE),
  gitlabRunner: 'glrt' + '-' + rand(20, URLSAFE),
  gitlabCiJob: 'glcbt' + '-' + '64_' + rand(20, URLSAFE),
  gitlabTrigger: 'glptt' + '-' + rand(40, HEX),
  gitlabRegistration: 'GR1348941' + rand(20, URLSAFE),
  slackWorkflow: 'https://hooks.slack.com/' + 'workflows/T0' + rand(8) + '/A0' + rand(8) + '/' + rand(24),
  slackApp: 'xapp' + '-1-A0' + rand(9, UPPER) + '-' + rand(13, DIGITS) + '-' + rand(64, HEX),
  slackConfig: 'xoxe' + '.xoxp-1-' + rand(150),
  bedrock: 'ABSK' + rand(130),
  bedrockShort: bedrockShortKey(),
  linear: 'lin' + '_api_' + rand(40),
  notion: 'ntn' + '_' + rand(11, DIGITS) + rand(35),
  sentryUser: 'sntryu' + '_' + rand(64, HEX),
  sentryOrg: 'sntrys' + '_eyJpYXQiO' + rand(60) + '_' + rand(43),
  grafanaCloud: 'glc' + '_' + rand(60),
  grafanaSa: 'glsa' + '_' + rand(32) + '_' + rand(8, HEX),
  grafanaKey: 'eyJrIjoi' + rand(80),
  doppler: 'dp' + '.pt.' + rand(43),
  postman: 'PMAK' + '-' + rand(24, HEX) + '-' + rand(34, HEX),
  perplexity: 'pplx' + '-' + rand(48),
  planetscale: 'pscale' + '_pw_' + rand(43, URLSAFE),
  pulumi: 'pul' + '-' + rand(40, HEX),
  onepasswordSa: 'ops' + '_eyJ' + rand(260),
  onepasswordKey: 'A3' + '-' + rand(6, UPPER) + '-' + rand(11, UPPER) + '-' + rand(5, UPPER) + '-' + rand(5, UPPER) + '-' + rand(5, UPPER),
  databricks: 'dapi' + rand(32, HEX),
  heroku: 'HRKU' + '-AA' + rand(58, URLSAFE),
  cloudflareOrigin: 'v1.0' + '-' + rand(24, HEX) + '-' + rand(146, HEX),
  flyio: 'fo1' + '_' + rand(43, URLSAFE),
  rubygems: 'rubygems' + '_' + rand(48, HEX),
  alibaba: 'LTAI' + rand(20),
  facebookPage: 'EAAM' + rand(120),
  square: 'sq0atp' + '-' + rand(22, URLSAFE),
  squareSecret: 'sq0csp' + '-' + rand(43, URLSAFE),
  age: 'AGE-SECRET-KEY-' + '1' + rand(58, 'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L'),
  newrelic: 'NRAK' + '-' + rand(27, UPPER + DIGITS),
  brevo: 'xkeysib' + '-' + rand(64, HEX) + '-' + rand(16),
  prefect: 'pnu' + '_' + rand(36),
  readme: 'rdme' + '_' + rand(70, HEX),
  sourcegraph: 'sgp' + '_' + rand(16, HEX) + '_' + rand(40, HEX),
  dynatrace: 'dt0c01' + '.' + rand(24) + '.' + rand(64),
  easypost: 'EZAK' + rand(54),
  shippo: 'shippo' + '_live_' + rand(40, HEX),
  duffel: 'duffel' + '_test_' + rand(43),
  artifactory: 'AKCp' + rand(69),
  airtable: 'pat' + rand(14) + '.' + rand(64, HEX),
  openshift: 'sha256' + '~' + rand(43, URLSAFE),
  stripeWebhook: 'whsec' + '_' + rand(32),
  svixWebhook: 'whsec' + '_' + rand(43) + '=',
  googleOAuth: 'GOCSPX' + '-' + rand(28, URLSAFE),
  teams: 'https://acme.webhook.office.com/' + 'webhookb2/' + rand(36, HEX) + '@' + rand(36, HEX) + '/IncomingWebhook/' + rand(32, HEX) + '/' + rand(36, HEX),
  googleAccess: 'ya29' + '.' + 'a0' + rand(150, URLSAFE),
  groq: 'gsk' + '_' + rand(52),
  xai: 'xai' + '-' + rand(80),
  openrouter: 'sk-or' + '-v1-' + rand(64, HEX),
  tailscale: 'tskey' + '-auth-k' + rand(10) + 'CNTRL-' + rand(30),
  tailscaleScim: 'tskey' + '-scim-' + rand(16) + '-' + rand(32),
  supabase: 'sbp' + '_' + rand(40, HEX),
  supabaseSecret: 'sb' + '_secret_' + rand(31),
  langsmith: 'lsv2' + '_sk_' + rand(32, HEX) + '_' + rand(10, HEX),
  replicate: 'r8' + '_' + rand(37),
  resend: 're' + '_' + rand(8, BASE58) + '_' + rand(24, BASE58),
  vercel: 'vcp' + '_' + rand(56, URLSAFE),
  atlassian: 'ATATT3' + 'xFfGF0' + rand(170, URLSAFE) + '=' + rand(8, HEX.toUpperCase()),
};

test('each token format is masked as a secret, standalone and in context', () => {
  for (const [name, t] of Object.entries(tokens)) {
    assert.deepEqual(kinds(t), [`SECRET:${t}`], name);
    assert.deepEqual(kinds(`export X=${t}\n`), [`SECRET:${t}`], `${name} in env`);
    assert.deepEqual(kinds(`client = Client("${t}")`), [`SECRET:${t}`], `${name} quoted`);
  }
});

test('Telegram token inside the bot API URL', () => {
  const t = tokens.telegram;
  assert.deepEqual(kinds(`curl https://api.telegram.org/bot${t}/sendMessage`), [`SECRET:${t}`]);
});

test('Discord webhook with an API version in the path', () => {
  const t = 'https://discord.com/api/v10/webhooks/' + '1234567890123456789/' + rand(68, URLSAFE);
  assert.deepEqual(kinds(t), [`SECRET:${t}`]);
});

test('doc examples with a filler body are not keys', () => {
  for (const s of [
    'ghp' + '_' + 'x'.repeat(36),
    'GITLAB_TOKEN=' + 'glpat' + '-' + 'x'.repeat(20),
    'xoxb' + '-' + 'x'.repeat(9) + '-' + 'x'.repeat(10) + '-' + 'x'.repeat(12),
    'xoxb' + '-' + rand(12, DIGITS) + '-' + rand(12, DIGITS) + '-' + 'x'.repeat(24),
    'sk' + '_live_' + '0'.repeat(24),
    'https://hooks.slack.com/' + 'services/T00000000/B00000000/' + 'X'.repeat(24),
    'AKIA' + 'IOSFODNN7' + 'EXAMPLE', // AWS documentation key
    ['-----BEGIN ' + 'PRIVATE KEY-----', '...', '-----END ' + 'PRIVATE KEY-----'].join('\n'),
    ['-----BEGIN ' + 'RSA PRIVATE KEY-----', 'MIIEpAIBAAKCAQEA...', '-----END ' + 'RSA PRIVATE KEY-----'].join('\n'),
    // Under a secret name too (betterleaks' examples), not only alone.
    'STRIPE_SECRET_KEY=' + 'sk' + '_live_' + '0'.repeat(24),
    'api_key = "' + 'sk' + '_live_' + '0'.repeat(24) + '"',
    'GITHUB_TOKEN: ' + 'ghp' + '_' + '0'.repeat(36),
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
  // A real key under a secret name is still one, also with filler next to its random part.
  for (const live of ['sk' + '_live_' + rand(24), 'sk' + '_live_' + '0'.repeat(12) + rand(16)]) {
    assert.deepEqual(kinds('STRIPE_SECRET_KEY=' + live), [`SECRET:${live}`], live);
  }
  // Filler next to a real key does not hide it: an all-zero tenant GUID, a key glued to xxxx.
  const g = (n: number) => rand(n, HEX);
  const guid = () => `${g(8)}-${g(4)}-${g(4)}-${g(4)}-${g(12)}`;
  const teams = 'https://acme.webhook.office.com/' + 'webhookb2/' + guid() + '@' + '00000000-0000-0000-0000-000000000000' + '/IncomingWebhook/' + g(32) + '/' + guid();
  assert.deepEqual(kinds(teams), [`SECRET:${teams}`]);
  const glued = 'ghp' + '_' + rand(36) + 'x'.repeat(12);
  assert.deepEqual(kinds(glued), [`SECRET:${glued}`]);
  // A real OpenSSH key has long runs of A: still a key.
  const ssh = ['-----BEGIN ' + 'OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW' + rand(40, URLSAFE.slice(0, 62)), '-----END ' + 'OPENSSH PRIVATE KEY-----'].join('\n');
  assert.deepEqual(kinds(ssh), [`SECRET:${ssh}`]);
});

test('token boundaries: base64 runs, truncated Slack config tokens, trailing punctuation', () => {
  // A binary in base64 has EAAA… runs after / or +: not a Square or Facebook token.
  for (const s of ['AAAB/' + 'EAAA' + rand(30) + '/BBBB', 'QUJD+' + 'EAAM' + rand(110) + '+x']) assert.deepEqual(kinds(s), [], s);
  // A short or truncated token after xoxe. (a log, head) is still a Slack token.
  const short = 'xoxp' + '-1-' + rand(100);
  assert.deepEqual(kinds('xoxe.' + short), [`SECRET:${short}`]);
  // Sentence punctuation after a token is not part of it.
  const ps = 'pscale' + '_pw_' + rand(43);
  assert.deepEqual(kinds(`${ps}. next`), [`SECRET:${ps}`]);
  const teams = tokens.teams;
  assert.deepEqual(kinds(`[hook](${teams}), 끝`), [`SECRET:${teams}`]);
});

test('Docker config as base64 (Kubernetes image pull secret)', () => {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
  const login = b64({ auths: { 'registry.example.com': { username: 'bot', password: 'Zq81' + 'mxRv02kP', auth: Buffer.from('bot:' + 'Zq81mxRv02kP').toString('base64') } } });
  const token = b64({ auths: { 'r.example.com': { identitytoken: 'tok' + rand(24) } } });
  for (const v of [login, token]) {
    for (const s of [`  .dockerconfigjson: ${v}`, `{"data":{".dockerconfigjson":"${v}"}}`]) assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  }
  // ~/.docker/config.json is indented; other key orders, the legacy .dockercfg; wrapped at 76/64.
  const cfg = { auths: { 'registry.example.com': { auth: Buffer.from('bot:' + 'Zq81' + 'mxRv02kP').toString('base64') } } };
  const enc = (t: string) => Buffer.from(t).toString('base64');
  for (const v of [
    enc(JSON.stringify(cfg, null, '\t')),
    enc(JSON.stringify(cfg, null, 2)),
    enc('{ "auths": ' + JSON.stringify(cfg.auths) + ' }'),
    enc(JSON.stringify({ credsStore: 'pass', ...cfg })),
    enc(JSON.stringify(cfg.auths)),
  ]) {
    assert.deepEqual(kinds(`  .dockerconfigjson: ${v}`), [`SECRET:${v}`], v);
  }
  const long = enc(JSON.stringify(cfg, null, '\t'));
  for (const width of [76, 64]) {
    const wrapped = long.match(new RegExp(`.{1,${width}}`, 'g'))!.join('\n    ');
    assert.deepEqual(kinds(`data:\n  config: |\n    ${wrapped}\ntype: kubernetes.io/dockerconfigjson`), [`SECRET:${wrapped}`], String(width));
  }
  // No login in it: a credential helper, an empty registry entry, other base64 JSON.
  for (const v of [b64({ auths: { 'r.example.com': {} } }), b64({ auths: {}, credsStore: 'desktop' }), b64({ kind: 'Secret', metadata: { name: 'regcred-' + rand(20) } })]) assert.deepEqual(kinds(`.dockerconfigjson: ${v}`), []);
});

test('look-alikes are not tokens', () => {
  for (const s of [
    'hf_' + 'modelconfigurationloaderinstance12', // one case only: an identifier
    'api' + '_org_' + 'modelconfigurationloaderinstance12', // same for the organization prefix
    'bedrock' + '-api-key-' + 'YmVkcm9jay5hbWF6b25hd3MuY29t', // the bare marker (docs), no key after it
    'bedrock' + '-api-key-' + Buffer.from(BEDROCK_URL).toString('base64'), // cut after the fixed public part
    'def test_sk_parsesEveryFieldCorrectlyForAllCases():', // test name, no digit
    'test_ck_' + 'a1' + rand(22), // Toss client key: public
    'SK' + rand(31, HEX), // too short
    '12:30:00 AA meeting',
    'hvs.short',
    'https://discord.com/channels/123/456',
    'gldt-short', // too short
    'whsec_' + 'short123', // too short
    'GOCSPX-' + 'abc', // too short
    'pul-' + rand(39, HEX),
    'sha256~abc',
    'dapi' + rand(31, HEX),
    'LTAI' + rand(19),
    'https://hooks.slack.com/' + 'services',
    'AAAA/' + 'ya29' + '.' + rand(40), // inside a base64 run
    'gsk' + '_' + rand(51), // too short
    'xai' + '-' + rand(60), // too short
    'sk-or' + '-v1-' + rand(63, HEX),
    'tskey' + '-auth-' + rand(30), // no key id and CNTRL part
    'sbp' + '_' + rand(39, HEX),
    'lsv2' + '_pt_' + rand(32, HEX) + '_' + rand(9, HEX),
    'my-r8' + '_' + rand(37), // inside a longer name
    're' + '_' + rand(8, BASE58) + '_' + '0' + rand(23, BASE58), // 0 is not base58
    'vcp' + '_' + rand(55),
    'ATATT3' + rand(150), // no checksum
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('PGP, SSH2 and PuTTY private keys, with or without the END line', () => {
  const B64 = ALNUM + '+/';
  const body = [rand(64, B64), rand(64, B64), rand(30, B64) + '=='];
  const block = (begin: string, headers: string[], end: string) => [begin, ...headers, '', ...body, '=' + rand(4, B64), end].join('\n');
  const pgp = block('-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----', ['Version: GnuPG v2', 'Comment: work key'], '-----END ' + 'PGP PRIVATE KEY BLOCK-----');
  const ssh2 = block('---- BEGIN ' + 'SSH2 ENCRYPTED PRIVATE KEY ----', ['Comment: "rsa-key-20240101"'], '---- END ' + 'SSH2 ENCRYPTED PRIVATE KEY ----');
  for (const k of [pgp, ssh2]) {
    assert.deepEqual(kinds(`key:\n${k}\nnext`), [`SECRET:${k}`]);
    // Cut before END (head, Read with a limit): the headers do not stop it at the first colon.
    const cut = k.split('\n').slice(0, -2).join('\n');
    assert.deepEqual(kinds(`${cut}\n`), [`SECRET:${cut}`]);
    // A JSON-escaped block, and Read's line numbers.
    const esc = cut.split('\n').join('\\n');
    assert.deepEqual(kinds(esc), [`SECRET:${esc}`]);
    const read = cut.split('\n').map((l, i) => `${String(i + 1).padStart(6)}→${l}`).join('\n');
    const hits = d.detect(read);
    assert.ok(hits.length === 1 && body.every((l) => hits[0].value.includes(l)));
  }
  // An encrypted PEM cut before END: Proc-Type/DEK-Info headers used to leave the body out.
  const enc = ['-----BEGIN ' + 'RSA PRIVATE KEY-----', 'Proc-Type: 4,ENCRYPTED', 'DEK-Info: AES-128-CBC,' + rand(32, HEX.toUpperCase()), '', ...body].join('\n');
  assert.deepEqual(kinds(enc), [`SECRET:${enc}`]);
  // A doc example with headers and no key in it is not a key.
  assert.deepEqual(kinds(['-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----', 'Version: GnuPG v2', '', '...', '-----END ' + 'PGP PRIVATE KEY BLOCK-----'].join('\n')), []);

  const ppk = [
    'PuTTY-User-Key-File-3: ssh-ed25519',
    'Encryption: aes256-cbc',
    'Comment: ed25519-key-20240101',
    'Public-Lines: 2',
    rand(64, B64),
    rand(4, B64),
    'Key-Derivation: Argon2id',
    'Argon2-Salt: ' + rand(32, HEX),
    'Private-Lines: 1',
    rand(64, B64),
  ];
  const secret = ppk.join('\n');
  const mac = 'Private-MAC: ' + rand(64, HEX);
  assert.deepEqual(kinds(`${secret}\n${mac}\n`), [`SECRET:${secret}`]);
  assert.deepEqual(kinds(secret.split('\n').join('\\n') + '\\n' + mac), [`SECRET:${secret.split('\n').join('\\n')}`]);
  // Cut before Private-Lines: only the public part was shown.
  assert.deepEqual(kinds(ppk.slice(0, 6).join('\n')), []);
});

test('Microsoft Entra ID client secret', () => {
  const az = rand(3) + '8Q~' + rand(34, URLSAFE + '~.');
  for (const s of [az, `"ClientSecret": "${az}"`, `see ${az}.`]) assert.ok(kinds(s).length === 1 && kinds(s)[0] === `SECRET:${az}`);
  // Inside a longer run it is not one.
  for (const s of ['x' + az + 'abcdef', 'a~' + az]) assert.ok(!kinds(s).includes(`SECRET:${az}`));
});

test('a private key block as base64 (Kubernetes tls.key, Helm value)', () => {
  const B64 = ALNUM + '+/';
  const pem = (type: string) => ['-----BEGIN ' + type + '-----', rand(64, B64), rand(64, B64), rand(64, B64), '-----END ' + type + '-----', ''].join('\n');
  const key = Buffer.from(pem('RSA ' + 'PRIVATE KEY')).toString('base64');
  const wrap = (s: string, n: number, indent = '') => s.match(new RegExp(`.{1,${n}}`, 'g'))!.join('\n' + indent);
  for (const s of [`  tls.key: ${key}`, `{"data":{"ssh-privatekey":"${key}"}}`, key, `see ${key}.`]) {
    const hits = kinds(s);
    assert.ok(hits.length === 1 && hits[0] === `SECRET:${key}`);
  }
  // Wrapped at 76 (GNU base64) or 64 (openssl), maybe indented under a YAML block.
  for (const w of [wrap(key, 76), wrap(key, 64, '    ')]) {
    const hits = kinds(`value: |\n    ${w}\nnext: 1`);
    assert.ok(hits.length === 1 && hits[0] === `SECRET:${w}`);
  }
  // kubeconfig client-key-data: the key name rule and this one agree on the value.
  const kc = kinds(`    client-key-data: ${key}\n`);
  assert.ok(kc.length === 1 && kc[0] === `SECRET:${key}`);
  // A certificate is public; a doc example has no key in it; other base64 text is not decoded as one.
  const cert = Buffer.from(pem('CERTIFICATE')).toString('base64');
  const doc = Buffer.from(['-----BEGIN ' + 'PRIVATE KEY-----', '...', '-----END ' + 'PRIVATE KEY-----'].join('\n')).toString('base64');
  for (const s of [`  tls.crt: ${cert}`, `  tls.key: ${doc}`, Buffer.from('-----BEGIN something else, long enough to pass the length floor').toString('base64')]) {
    assert.deepEqual(kinds(s), []);
  }
});

test('key blocks: code naming the markers, escaped and numbered shapes, PGP 2, PuTTY next to Read numbers', () => {
  const B64 = ALNUM + '+/';
  const body = [rand(64, B64), rand(64, B64), rand(40, B64)];
  const begin = '-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----';
  const end = '-----END ' + 'PGP PRIVATE KEY BLOCK-----';
  // An armor writer names both marker lines with code between them: not a key.
  const code = [`if (!armored.startsWith('${begin}')) throw new Error('bad armor');`, `const out = ['${begin}', '', base64.encode(body), '${end}'].join('\\n');`, `return armored.endsWith('${end}');`].join('\n');
  assert.deepEqual(kinds(code), []);
  // A cut SSH2 block in JSON with an escaped quoted Comment.
  const ssh2 = ['---- BEGIN ' + 'SSH2 ENCRYPTED PRIVATE KEY ----', 'Comment: \\"rsa-key-2024\\"', ...body].join('\\n');
  assert.ok(kinds(ssh2).length === 1 && kinds(ssh2)[0] === `SECRET:${ssh2}`);
  // cat -n numbers (a tab after the number) on a cut block with headers.
  const catn = [begin, 'Version: GnuPG v2', '', ...body].map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n');
  const hit = d.detect(catn);
  assert.ok(hit.length === 1 && body.every((l) => hit[0].value.includes(l)));
  // PGP 2's SECRET KEY BLOCK.
  const pgp2 = ['-----BEGIN ' + 'PGP SECRET KEY BLOCK-----', '', ...body, '-----END ' + 'PGP SECRET KEY BLOCK-----'].join('\n');
  assert.ok(kinds(pgp2).length === 1 && kinds(pgp2)[0] === `SECRET:${pgp2}`);
  // PuTTY as Read shows it: the value stops before the next line's number.
  const ppk = ['PuTTY-User-Key-File-2: ssh-rsa', 'Encryption: none', 'Comment: k', 'Public-Lines: 1', rand(64, B64), 'Private-Lines: 1', rand(64, B64), 'Private-MAC: ' + rand(40, HEX)];
  const read = ppk.map((l, i) => `${String(i + 1).padStart(6)}→${l}`).join('\n');
  const ph = d.detect(read);
  assert.ok(ph.length === 1 && ph[0].value.endsWith(ppk[6]));
});

// Detection time on make(n) grows linearly with n (test/linear.ts).
const linear = (make: (n: number) => string, n: number) =>
  assertLinear((m) => {
    const s = make(m);
    return () => d.detect(s);
  }, n, JSON.stringify(make(1).slice(0, 24)));

test('key block rules stay linear on hostile input', () => {
  linear((n) => 'PuTTY-User-Key-File-2: ssh-rsa\n'.repeat(n), 40000);
  linear((n) => ('-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----\n').repeat(n), 20000);
  linear((n) => ('---- BEGIN ' + 'SSH2 ENCRYPTED PRIVATE KEY ----\nComment: x\n').repeat(n), 20000);
});

test('Entra ID client secret after a JSON-escaped newline', () => {
  const az = rand(3) + '7Q~' + rand(34, URLSAFE + '~.');
  const s = 'A=1\\nAZURE_X=' + az + '\\n' + az;
  assert.ok(kinds(s).every((h) => h === `SECRET:${az}`) && kinds(s).length >= 1);
  const plain = 'x\\n' + az + ' end';
  assert.ok(kinds(plain).length === 1 && kinds(plain)[0] === `SECRET:${az}`);
});

test('base64 key blocks: numbered or escaped wraps, CRLF, a key after its certificate', () => {
  const B64 = ALNUM + '+/';
  const pem = (type: string) => ['-----BEGIN ' + type + '-----', rand(64, B64), rand(64, B64), rand(64, B64), '-----END ' + type + '-----', ''].join('\n');
  const key = Buffer.from(pem('EC ' + 'PRIVATE KEY')).toString('base64');
  const lines = key.match(/.{1,76}/g)!;
  // Read's line numbers, cat -n's tabs, JSON-escaped newlines, CRLF.
  const shapes = [
    lines.map((l, i) => `${String(i + 3).padStart(6)}→    ${l}`).join('\n'),
    lines.map((l, i) => `${String(i + 3).padStart(6)}\t${l}`).join('\n'),
    lines.join('\\n'),
    lines.join('\r\n'),
  ];
  for (const s of shapes) {
    const hits = d.detect(s);
    assert.ok(hits.length === 1 && hits[0].kind === 'SECRET' && lines.every((l) => hits[0].value.includes(l)));
  }
  // A bundle with the certificate first (HAProxy, MongoDB).
  const bundle = Buffer.from(pem('CERTIFICATE') + pem('PRIVATE ' + 'KEY')).toString('base64');
  assert.ok(kinds(`  tls.pem: ${bundle}`).length === 1 && kinds(`  tls.pem: ${bundle}`)[0] === `SECRET:${bundle}`);
});

test('Bedrock short-term key hints differ between keys of the same length', async () => {
  const { hintOf } = await import('../src/report.ts');
  for (const sorted of [false, true]) {
    const [a, b] = [bedrockShortKey(sorted), bedrockShortKey(sorted)];
    assert.equal(a.length, b.length);
    assert.deepEqual(kinds(a), [`SECRET:${a}`], `sorted=${sorted}`);
    assert.ok(hintOf(a, 'SECRET').startsWith('bedrock' + '-api-key-•'), `sorted=${sorted}`);
    assert.notEqual(hintOf(a, 'SECRET'), hintOf(b, 'SECRET'), `sorted=${sorted}`);
  }
});

test('base64 key block hints differ between keys', async () => {
  const { hintOf } = await import('../src/report.ts');
  const B64 = ALNUM + '+/';
  const make = () => Buffer.from(['-----BEGIN ' + 'RSA PRIVATE KEY-----', rand(64, B64), rand(64, B64), '-----END ' + 'RSA PRIVATE KEY-----', ''].join('\n')).toString('base64');
  const [a, b] = [make(), make()];
  assert.ok(hintOf(a, 'SECRET').startsWith('LS0tLS1CRUdJTi•'));
  assert.notEqual(hintOf(a, 'SECRET'), hintOf(b, 'SECRET'));
});

test('key blocks: cat -n output cut before END stays fast; wrapped lines (diff, grep, comments, literals)', () => {
  const B64 = ALNUM + '+/';
  const body = Array.from({ length: 30 }, () => rand(64, B64));
  const begin = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
  const end = '-----END ' + 'RSA PRIVATE KEY-----';
  // cat -n | head: numbered lines, no END. Each line used to double the work.
  const numbered = (lines: string[]) => lines.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n');
  const hit = d.detect(numbered([begin, ...body]));
  assert.ok(hit.length === 1 && body.every((l) => hit[0].value.includes(l)));
  linear((n) => numbered([begin, ...body.slice(0, n)]), 30);
  // The same with a stray line before END (the END branch fails, the fallback runs).
  linear((n) => numbered([begin, ...body.slice(0, n), 'not base64 here!', end]), 30);

  const wrapped: [string, (l: string, i: number) => string][] = [
    ['diff', (l) => '-' + l],
    ['grep -A', (l, i) => `certs/key.pem-${i + 1}-${l}`],
    ['grep -n', (l, i) => `certs/key.pem:${i + 1}:${l}`],
    ['comment', (l) => '# ' + l],
    ['quote', (l) => '> ' + l],
    ['Go literal', (l) => `\t"${l}\\n" +`],
    ['Python literal', (l) => `    '${l}',`],
  ];
  for (const [, wrap] of wrapped) {
    const text = [begin, ...body.slice(0, 5), end].map(wrap).join('\n');
    const hits = d.detect(text);
    assert.ok(hits.length === 1 && hits[0].kind === 'SECRET' && body.slice(0, 5).every((l) => hits[0].value.includes(l)));
  }
});

test('key block rules stay fast on prose after a PuTTY marker and on quote-semicolon runs', () => {
  linear((n) => 'PuTTY-User-Key-File-3: ssh-ed25519\n' + 'Note: this line will fail here\n'.repeat(n) + '!', 30);
  linear((n) => 'PuTTY-User-Key-File-3: ssh-ed25519 ' + 'Ab: x '.repeat(n) + '!', 40);
  linear((n) => '-----BEGIN ' + 'RSA PRIVATE KEY-----\n' + 'QUJDRA" ; '.repeat(n) + '!', 40);
  linear((n) => 'C: z PuTTY-User-Key-File-2: ssh-rsa '.repeat(n), 20000);
  // A JS literal ending in "…\n"; is still a key.
  const B64 = ALNUM + '+/';
  const body = [rand(64, B64), rand(64, B64)];
  const js = ['"-----BEGIN ' + 'RSA PRIVATE KEY-----\\n" +', ...body.map((l) => `"${l}\\n" +`), '"-----END ' + 'RSA PRIVATE KEY-----\\n";'].join('\n');
  const hits = d.detect(js);
  assert.ok(hits.length === 1 && body.every((l) => hits[0].value.includes(l)));
});

test('key block body counting stays linear on a long letter run; big PuTTY keys and long comments', () => {
  for (const begin of ['-----BEGIN ' + 'RSA PRIVATE KEY-----', '---- BEGIN ' + 'SSH2 ENCRYPTED PRIVATE KEY ----']) linear((n) => begin + '\n' + 'Abcd'.repeat(n), 50000);
  const B64 = ALNUM + '+/';
  // RSA-16384: 44 public lines before Private-Lines; a comment longer than 512 characters.
  for (const [pub, comment] of [[44, 'k'], [2, 'c'.repeat(800)]] as const) {
    const ppk = ['PuTTY-User-Key-File-2: ssh-rsa', 'Encryption: none', 'Comment: ' + comment, `Public-Lines: ${pub}`, ...Array.from({ length: pub }, () => rand(64, B64)), 'Private-Lines: 1', rand(64, B64)];
    const hits = d.detect(ppk.join('\n'));
    assert.ok(hits.length === 1 && hits[0].value.endsWith(ppk.at(-1)!));
  }
});

test('PuTTY rule stays fast with markers in the middle of lines', () => {
  const marker = 'PuTTY-User-' + 'Key-File-2: x Q: ';
  // Markers along one line: the line grows, the line count stays.
  for (const unit of [marker, '\\' + marker, 'Q' + marker]) linear((n) => ('Q: ' + unit.repeat(n) + '\n').repeat(100), 100);
});

test('key block header and PuTTY marker edge cases stay fast; colored or tab-escaped markers still match', () => {
  for (const run of [' ', '\t', '\\\\']) linear((n) => '-----BEGIN ' + 'RSA PRIVATE KEY-----\nC: ' + run.repeat(n) + '!', 40000);
  // The header scan reads to the end of each line: the line grows.
  linear((n) => ('a-PuTTY-User-' + 'Key-File-2: x ' + 'q'.repeat(n) + '\n').repeat(300), 4000);
  const B64 = ALNUM + '+/';
  const ppk = ['PuTTY-User-Key-File-2: ssh-rsa', 'Encryption: none', 'Comment: k', 'Public-Lines: 1', rand(64, B64), 'Private-Lines: 1', rand(64, B64)];
  for (const s of ['\x1b[0m' + ppk.join('\n'), '{"c":"\\t' + ppk.join('\\n') + '"}']) {
    const hits = d.detect(s);
    assert.ok(hits.some((h) => h.kind === 'SECRET' && h.value.includes(ppk[6])));
  }
});

// Formats added from GitHub's secret scanning list. Generated here, in the last test, so the
// values of the tests above (one shared seed) stay as they were.
test('more service tokens (GitHub secret scanning list): standalone, in context, look-alikes', () => {
  const LOWER = ALNUM.slice(26);
  const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
  const g = (n: number) => rand(n, HEX);
  const more: Record<string, string> = {
    dockerOrg: 'dckr' + '_oat_' + rand(32, URLSAFE),
    swarmJoin: 'SWMTKN' + '-1-' + rand(50, LOWER) + '-' + rand(25, LOWER),
    swarmUnlock: 'SWMKEY' + '-1-' + rand(43, ALNUM + '+/'),
    bitbucketDC: 'BBDC' + '-' + 'Ab3' + rand(41, ALNUM + '+/'),
    buildkiteUser: 'bkua' + '_' + rand(40, LOWER),
    buildkiteCluster: 'bkct' + '_' + rand(73, URLSAFE),
    circleci: 'CCIPAT' + '_' + rand(22) + '_' + rand(40, LOWER),
    cloudflare: 'cfut' + '_' + rand(40) + g(8),
    deno: 'ddp' + '_' + '4' + rand(35),
    figma: 'figd' + '_' + 'Ab3' + rand(37, URLSAFE),
    gemini: 'AQ.' + 'Ab8RN6' + rand(44, URLSAFE),
    langfuse: 'sk-lf' + '-' + `${g(8)}-${g(4)}-${g(4)}-${g(4)}-${g(12)}`,
    mapbox: 'sk' + '.eyJ1Ijoi' + rand(60, URLSAFE) + '.' + rand(21, URLSAFE) + 'A',
    neon: 'napi' + '_' + rand(64),
    nuget: 'oy2' + 'k' + rand(15, B32) + 'q' + rand(25, B32) + 'm',
    pinecone: 'pcsk' + '_' + rand(5) + '_' + rand(63),
    polar: 'polar' + '_oat_' + '7Ab' + rand(40, URLSAFE),
    posthog: 'phx' + '_' + '3Ab' + rand(40),
    render: 'rnd' + '_' + '4' + rand(27),
    rootly: 'rootly' + '_' + g(64),
    runpod: 'rpa' + '_' + rand(40, UPPER + DIGITS) + rand(6),
    tavily: 'tvly' + '-' + rand(32),
    nvidia: 'nvapi' + '-' + 'Ab3' + rand(61, URLSAFE),
    minimax: 'sk-api' + '-' + rand(119, URLSAFE),
    clojars: 'CLOJARS' + '_' + rand(60, LOWER),
    adobe: 'p8e' + '-' + rand(32),
    infracost: 'ico' + '-' + '5' + rand(31),
    octopus: 'API' + '-' + '7' + rand(25, UPPER + DIGITS),
    jfrogReference: 'cmVmdGtuOjAxO' + 'j' + rand(50),
    terraform: rand(14, LOWER) + '.atlasv1.' + rand(67, URLSAFE),
    maxmind: rand(6) + '_' + '9' + rand(28) + '_mmk',
  };
  for (const [name, t] of Object.entries(more)) {
    assert.deepEqual(kinds(t), [`SECRET:${t}`], name);
    assert.deepEqual(kinds(`export X=${t}\n`), [`SECRET:${t}`], `${name} in env`);
    assert.deepEqual(kinds(`client = Client("${t}")`), [`SECRET:${t}`], `${name} quoted`);
  }
  for (const s of [
    // Names that fill a body: no digit, or one case only (snake_case, kebab-case, camelCase).
    'phx' + '_channel_join_reply_handler_for_presence_ok', // 41 characters, no digit
    'phx' + '_channel_join_reply_handler_v2_for_presence', // a digit, one case
    'polar' + '_at_90_degrees_latitude_north_pole',
    'figd' + '_design_system_tokens_export_v2_final_x',
    'nvapi' + '-client-library-for-python-version-2-documentation-site-xyzabc',
    'rnd' + '_seedFromSystemClockMillisXyz', // camelCase, no digit
    'ddp' + '_' + rand(36, LETTERS),
    'API' + '-AUTHENTICATIONREQUIREDXYZW', // 26 characters, no digit
    'see BBDC' + '-Server/Administration/Guide/Configuring/Tokens',
    'BBDC' + '-AdministrationGuideConfiguringHTTPTokens',
    Buffer.from('refund_policy_' + rand(40, LOWER)).toString('base64').slice(0, 64), // base64 of "ref…", not reftkn:01:
    'abcdef' + '_' + rand(29, LETTERS.slice(26)) + '_mmk', // snake_case, no digit
    'ico' + '-' + rand(32, LETTERS),
    'napi' + '_' + rand(63), // too short
    'xnapi' + '_' + rand(64), // inside a longer name
    'napi' + '_' + 'x'.repeat(64), // filler
    'QUJD+' + 'cmVmdGtuOjAxO' + 'j' + rand(50), // inside a base64 run
    'pk' + '.eyJ1Ijoi' + rand(60, URLSAFE) + '.' + rand(21, URLSAFE) + 'A', // Mapbox public token
    'pk-lf' + '-' + `${g(8)}-${g(4)}-${g(4)}-${g(4)}-${g(12)}`, // Langfuse public key
    rand(6) + '_' + rand(28) + '_mmk',
    rand(13, LOWER) + '.atlasv1.' + rand(67, URLSAFE),
    'oy2' + 'z' + rand(15, B32) + 'q' + rand(25, B32) + 'm', // z is not in the first set
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

// About 250 KB each at full size.
test('new token formats stay fast on runs of their prefixes', () => {
  linear((n) => ('phx_' + 'a'.repeat(60) + ' ').repeat(n), 4000);
  linear((n) => ('polar_at_' + 'a_'.repeat(30) + ' ').repeat(n), 4000);
  linear((n) => ('x_mmk ' + 'a'.repeat(35) + '_mmk ').repeat(n), 4000);
  linear((n) => ('a.atlasv1.' + 'b'.repeat(80)).repeat(n), 2000);
  linear((n) => 'BBDC-' + 'A'.repeat(n), 100000);
});

test('Azure SAS signature: Storage URL and az output, Logic Apps, Service Bus, HTML, connection string', () => {
  // An HMAC-SHA256: 32 bytes, as base64 (URL-encoded in a query) or unpadded base64url.
  const mac = (s: string) => createHash('sha256').update(s).digest();
  const b64 = mac('a').toString('base64');
  const enc = encodeURIComponent(b64);
  const url = mac('b').toString('base64url');
  assert.ok(enc.includes('%'), 'the fixture should need URL encoding');
  const lowerEsc = enc.replace(/%[0-9A-F]{2}/g, (e) => e.toLowerCase());
  // A signature with no digit (about one in 1500): the first such HMAC, as base64 with + and / (so
  // the encoded one has %2B and %2F) and as unpadded base64url.
  const noDigit = (as: 'base64' | 'base64url', has = /(?:)/) => {
    for (let i = 0; ; i++) {
      const s = mac(`n${i}`).toString(as);
      if (!/\d/.test(s) && has.test(s)) return s;
    }
  };
  const encNoDigit = encodeURIComponent(noDigit('base64', /\+.*\/|\/.*\+/));
  assert.ok(/%2B/.test(encNoDigit) && /%2F/.test(encNoDigit), 'the fixture should have both escapes');
  const urlNoDigit = noDigit('base64url');
  const storage = 'https://acct.blob.core.windows.net/c/b.txt';
  for (const [s, sig] of [
    [`${storage}?sv=2022-11-02&ss=b&srt=co&sp=rl&se=2026-12-01T00:00:00Z&spr=https&sig=${enc}`, enc],
    [`"se=2026-12-01T00%3A00Z&sp=r&sv=2022-11-02&sr=b&sig=${enc}"`, enc], // az storage blob generate-sas
    [`sig=${enc}&se=2026-12-01&sp=r&sv=2022-11-02`, enc], // sig first, at the start of the string
    [`${storage}?sv=2022-11-02&sp=r&sig=${b64}`, b64], // not encoded
    ['https://prod-12.westus.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke' + `?api-version=2016-10-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=${url}`, url],
    [`SharedAccessSignature sr=https%3A%2F%2Fns.servicebus.windows.net&sig=${enc}&se=1735689600&skn=RootManageSharedAccessKey`, enc],
    [`<a href="${storage}?sv=2022-11-02&amp;sp=r&amp;sig=${enc}">`, enc],
    [`BlobEndpoint=https://acct.blob.core.windows.net/;SharedAccessSignature=sv=2022-11-02&ss=b&sig=${enc}`, enc],
    [`${storage}?sig=${lowerEsc}#frag`, lowerEsc], // first parameter, lower-case escapes
    [`${storage}?sv=2022-11-02&sp=r&sig=${encNoDigit}`, encNoDigit],
    [`${storage}?sv=1.0&sig=${urlNoDigit}`, urlNoDigit],
    [`[upload](${storage}?sp=r&sv=2022-11-02&sig=${url})`, url],
    [JSON.stringify(`${storage}?sv=2022-11-02&sp=r&sig=${b64}`).replace(/\//g, '\\/'), b64.replace(/\//g, '\\/')], // PHP json_encode
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${sig}`], s);
  }
  for (const s of [
    `sig=${'X'.repeat(43)}`, // doc example
    `sig=Ab1${'0'.repeat(40)}`, // filler after a few characters
    `sig=${b64.slice(0, -2)}`, // not 43 characters (regex length)
    `sig=${b64}A`,
    `mysig=${enc}`, // another parameter
    `sig=${createHash('sha512').update('e').digest('base64').replace(/\//g, '\\/')}`, // longer, JSON-escaped: not cut at a \/
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Azure SAS signature after a JSON-escaped & or with a double-encoded value is masked (decoded copy)', () => {
  const sig = createHash('sha256').update('d').digest('base64');
  const enc = encodeURIComponent(sig);
  const storage = 'https://acct.blob.core.windows.net/c/b.txt';
  for (const text of [
    `{"url":"${storage}?sv=2022-11-02\\u0026sp=r\\u0026sig=${enc}"}`, // Go, Terraform state
    `${storage}?sv=2022-11-02&sp=r&sig=${encodeURIComponent(enc)}`, // encoded twice
    `https://example.com/redirect?to=${encodeURIComponent(`${storage}?sv=2022-11-02&sp=r&sig=${enc}`)}`, // a URL inside a URL
  ]) {
    const ctx = { vault: new Vault(), ledger: new Ledger(), detector: new Detector() };
    const out = JSON.stringify(maskRequest({ messages: [{ role: 'user', content: text }] }, ctx).body);
    assert.ok(!out.includes(enc) && !out.includes(sig) && !out.includes(encodeURIComponent(enc)), text);
  }
});

test('Azure identifiable keys and NAVER Cloud IAM keys', () => {
  const B64 = ALNUM + '+/';
  const keys: Record<string, string> = {
    // Common annotated security key: 52, JQQJ99, one, A-L, 16, a letter, 7 (and 2 + == in the 88 form).
    caskAdoPat: rand(52) + 'JQQJ99' + 'a' + 'C' + rand(12) + 'AAAAAZDO' + rand(4), // as Azure DevOps issues it
    caskOpenAI: rand(52) + 'JQQJ99' + 'B' + 'A' + rand(16) + 'Z' + rand(7) + 'Ab==',
    storage: rand(76, B64) + '+ASt' + rand(5, B64) + 'Q==',
    cosmos: rand(76, B64) + 'ACDb' + rand(5, B64) + 'g==',
    serviceBus: rand(33, B64) + '+ASb' + 'K' + rand(5, B64) + '=',
    redis: rand(33, B64) + 'AzCa' + 'P' + rand(5, B64) + '=',
    search: rand(42) + 'AzSe' + 'B' + rand(5),
    registry: rand(42, B64) + '+ACR' + 'D' + rand(5, B64),
    functions: rand(44, URLSAFE) + 'AzFu' + rand(5, URLSAFE) + 'w==',
    naverAccess: 'ncp_iam_' + 'BPAMKR' + '4' + rand(13),
    naverSecret: 'ncp_iam_' + 'BPKMKR' + '7' + rand(27),
  };
  for (const [name, t] of Object.entries(keys)) {
    assert.deepEqual(kinds(t), [`SECRET:${t}`], name);
    assert.deepEqual(kinds(`export X=${t}\n`), [`SECRET:${t}`], `${name} in env`);
    assert.deepEqual(kinds(`client = Client("${t}")`), [`SECRET:${t}`], `${name} quoted`);
  }
  for (const s of [
    rand(51) + 'JQQJ99' + 'a' + 'C' + rand(16) + 'Z' + rand(8), // 84 characters, signature one place early
    rand(52) + 'JQQJ99' + 'a' + 'M' + rand(24), // M is past A-L
    rand(75, B64) + '+ASt' + rand(5, B64) + 'Q==', // one short
    rand(33, B64) + '+ASb' + 'Q' + rand(5, B64) + '=', // Q is past A-P
    rand(42) + 'AzSe' + 'E' + rand(5),
    'x' + rand(76, B64) + '+ASt' + rand(5, B64) + 'Q==' + 'x', // inside a longer run
    'Contoso-APIM is Azure API Management; ' + rand(30), // the gate opens, nothing matches
    'ncp_iam_access_key = os.environ["NCP_KEY"]', // a name
    'resource "ncloud_iam" "' + 'ncp_iam_role2forserviceaccount"', // a name with a digit, lower case
    'ncp_iam_' + rand(16, LETTERS), // no digit
    'ncp_iam_' + 'X'.repeat(19) + '1', // filler
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('Azure identifiable key rule stays linear on base64 runs and signature words', () => {
  linear((n) => ('APIM ' + 'A'.repeat(100) + '+ASt ').repeat(n), 5000);
  linear((n) => ('JQQJ99' + 'a'.repeat(60) + '/').repeat(n), 5000);
  linear((n) => 'AzFu' + '-'.repeat(n), 300000);
});

test('Discord bot token: alone, under a key name, in code; look-alikes are not', () => {
  // The bot's user ID in base64url (no padding), a timestamp, an HMAC (27 or 38 characters).
  const id = (digits: string) => Buffer.from(digits).toString('base64url');
  const bots = [
    id('1' + rand(17, DIGITS)) + '.' + rand(6, URLSAFE) + '.' + rand(38, URLSAFE),
    id('9' + rand(18, DIGITS)) + '.' + rand(6, URLSAFE) + '.' + rand(27, URLSAFE),
  ];
  for (const t of bots) {
    for (const s of [t, `DISCORD_TOKEN=${t}`, `client.run("${t}")`, `{"env":"A=1\\nDISCORD_TOKEN=${t}"}`, `{"env":"A=1\\n${t}"}`, `my token is ${t}.`]) {
      assert.deepEqual(kinds(s), [`SECRET:${t}`], s);
    }
  }
  for (const s of [
    // The shape matches; the ID part does not decode to digits.
    'NodeJSModuleResolutionV2' + '.Fields.' + 'ExportsConditionsResolverDefault', // a dotted name
    id('3x' + rand(16, DIGITS)) + '.' + rand(6, URLSAFE) + '.' + rand(38, URLSAFE), // a letter in the ID
    'a.' + id('1' + rand(17, DIGITS)) + '.' + rand(6, URLSAFE) + '.' + rand(38, URLSAFE), // part of a longer dotted name
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('keys at the start of a line or cell of a JSON string (a list of keys, a tab-separated table)', () => {
  const keys = [
    'npm' + '_' + rand(36),
    'ghp' + '_' + rand(36),
    'AKIA' + rand(16, UPPER + DIGITS),
    'napi' + '_' + rand(64), // SERVICE_TOKENS
    'sk-ant' + '-api03-' + rand(93, URLSAFE) + 'AA',
    'xoxb' + '-' + rand(12, DIGITS) + '-' + rand(24),
    'whsec' + '_' + rand(32),
  ];
  for (const k of keys) {
    for (const s of [`{"keys":"old\\n${k}\\nnew"}`, `{"keys":"old\\r\\n${k}"}`, `{"cols":"x\\t${k}"}`]) {
      assert.deepEqual(kinds(s), [`SECRET:${k}`], s);
    }
  }
  // A context rule too: the token after Bearer in a tab-separated cell.
  const bearer = 'Zt8' + rand(45, URLSAFE);
  assert.deepEqual(kinds(`{"row":"svc\\tBearer ${bearer}"}`), [`SECRET:${bearer}`]);
  // A word character before the key still blocks it, as before.
  assert.deepEqual(kinds('xnpm' + '_' + rand(36)), []);
});

test('Azure Functions key in a function URL; code= on other hosts is not', () => {
  // An older function key: base64, 54 characters and ==.
  const key = 'Zq3' + rand(51, ALNUM + '+/') + '==';
  const enc = encodeURIComponent(key);
  const fn = 'https://' + 'orders-app.azurewebsites.net/api/HttpTrigger1';
  for (const [s, v] of [
    [`curl "${fn}?code=${key}"`, key],
    [`${fn}?code=${enc}`, enc], // URL-encoded
    [`${fn}?name=kim&code=${enc}&clientId=default`, enc], // after other parameters
    [`POST ${fn}/orders/42?code=${enc}`, enc], // a route under the function
    [`<a href="${fn}?name=kim&amp;code=${enc}">`, enc],
    // Durable Functions status URL (in the HTTP start response), Event Grid webhook; a government cloud host.
    [`"statusQueryGetUri": "https://orders-app.azurewebsites.net/runtime/webhooks/durabletask/instances/abc123?taskHub=Hub&connection=Storage&code=${enc}"`, enc],
    [`https://orders-app.azurewebsites.us/runtime/webhooks/eventgrid?functionName=OnBlob&code=${enc}`, enc],
  ]) {
    assert.deepEqual(kinds(s), [`SECRET:${v}`], s);
  }
  for (const s of [
    `https://app.example.com/callback?code=${key}`, // OAuth on another host
    `https://orders-app.azurewebsites.net/.auth/login/aad/callback?code=${key}`, // App Service sign-in, not /api/
    `${fn}?code=` + 'aB3' + 'x'.repeat(51) + '==', // doc example: filler with every character class
    `${fn}?code=` + 'a1b2c3', // too short
    `${fn}?code=` + 'thisisnotakeybutalongenoughvalueforthelengthcheck', // one case, no digit
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('JWT: found where a token starts, not glued after a hyphen inside a run (kept linear)', () => {
  const d = new Detector();
  const jwt = ['eyJ' + 'hbGciOiJIUzI1NiJ9', 'eyJ' + 'zdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'].join('.');
  // A "-" that starts the run itself is a removed line in a diff (-eyJ…): still a token start.
  for (const t of [jwt, `Bearer ${jwt}`, `"token":"${jwt}"`, `a\\n${jwt}`, `?t=${jwt}&x`, `@@ -1 +1 @@\n-${jwt}`, `a\\n-${jwt}`, `\x1b[32m${jwt}`])
    assert.deepEqual(d.detect(t).map((h) => h.value), [jwt], t);
  // Inside a base64url run (glued after a letter, or a "-" inside the run) it is not a token start.
  for (const t of [`x-${jwt}`, `_${jwt}`, `abc${jwt}`]) assert.deepEqual(d.detect(t), [], t);
});

test('Google API key ending in "-": found in quotes, before a space and at the end; the rest as before', () => {
  const d = new Detector();
  const dash = 'AI' + 'za' + rand(34, URLSAFE) + '-';
  const word = 'AI' + 'za' + rand(34, URLSAFE) + 'Q';
  for (const t of [dash, `key = "${dash}"`, `key=${dash} next`, `'${dash}'`, `?key=${dash}&x=1`])
    assert.deepEqual(d.detect(t).map((h) => h.value), [dash], t);
  // A key ending in a word character, and one ending in "-" before a word character, as before.
  for (const t of [word, `"${word}"`, `${word}-suffix`]) assert.deepEqual(d.detect(t).map((h) => h.value), [word], t);
  assert.deepEqual(d.detect(`${dash}x`).map((h) => h.value), [dash]);
  // A key-shaped run that goes on with more key characters is no key: still not found.
  assert.deepEqual(d.detect(`${dash}-more`), []);
  assert.deepEqual(d.detect(`${word}_more`), []);
});
