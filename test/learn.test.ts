import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { checkConfig } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import { CREDENTIAL_FILES, describeLearning, MAX_BYTES, MAX_FILES, MAX_PROJECT_FILES, MAX_VISITS, scanForLearning, secretValues } from '../src/learn.ts';
import { strongEnough } from '../src/strength.ts';
import { createProxy } from '../src/proxy.ts';
import { MAX_REGEX, type Entry, type Slot } from '../src/vault.ts';
import { tempDir } from './tmp.ts';
import { assertLinear } from './linear.ts';

// Fake values, built from parts so no file holds them whole.
const STRONG = 'Zq7' + 'wLp2xVm9';
const STRONG2 = 'Rt4' + 'kP9sQ2nB7';
const ACCOUNT = '3847' + '2910' + '5627';
const DOC_ACCOUNT = '1234' + '5678' + '9012';
const ANT_KEY = 'sk-ant-' + 'api03-' + 'Ab3'.repeat(10);

function dir(files: Record<string, string | Buffer>): string {
  const d = tempDir('trustbutmask-learn-');
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(d, name, '..'), { recursive: true });
    writeFileSync(join(d, name), body);
  }
  return d;
}

const scan = (patterns: string[], known: (v: string) => boolean = () => false) => scanForLearning(patterns, new Detector(), known);

test('learn: keeps context-only values that are strong; skips what is caught on sight, weak or common', () => {
  const d = dir({
    '.env': [
      `DB_PASSWORD=${STRONG}`,
      'API_TOKEN=hunter' + '20240', // two kinds of characters, short
      'ADMIN_PASSWORD=Admin' + '12345x', // common words
      `ANTHROPIC_API_KEY=${ANT_KEY}`, // recognisable alone: caught on sight anyway
      'CONTACT=someone@' + 'example.org', // not a context kind: ignored
      'PASSWORD_MIN_LENGTH=12',
    ].join('\n'),
    'infra.json': JSON.stringify({ role: `arn:aws:iam::${ACCOUNT}:role/deploy`, sample: `arn:aws:iam::${DOC_ACCOUNT}:role/x` }),
  });
  const { entries, report } = scan([join(d, '.env'), join(d, 'infra.json')]);
  assert.deepEqual(entries, [
    { value: STRONG, kind: 'SECRET', basis: 'learned' },
    { value: ACCOUNT, kind: 'AWS_ACCOUNT', basis: 'learned' },
  ]);
  assert.deepEqual(report.added, { SECRET: 1, AWS_ACCOUNT: 1 });
  assert.equal(report.onSight, 1);
  assert.equal(report.weak, 3);
  assert.equal(report.files, 2);
  // Per file, each value counted once, in the first file it shows up in.
  assert.deepEqual(report.read.map((f) => [f.added, f.onSight, f.weak]), [[1, 1, 2], [1, 0, 1]]);
});

test('learn: doc example keys under secret keys are not learned', () => {
  const d = dir({
    '.env': ['API_SECRET=' + 'AKIA' + 'IOSFODNN7' + 'EXAMPLE', 'STRIPE_SECRET_KEY=' + 'sk' + '_live_' + 'x'.repeat(24), `DB_PASSWORD=${STRONG}`].join('\n'),
  });
  assert.deepEqual(scan([join(d, '.env')]).entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
});

test('learn: strength rules for values masked everywhere', () => {
  assert.equal(strongEnough(STRONG, 'SECRET'), true);
  assert.equal(strongEnough('Ab1' + 'cd', 'SECRET'), false); // short
  assert.equal(strongEnough('abcdefgh' + '12', 'SECRET'), false); // 10+ but two kinds and "abcd"
  assert.equal(strongEnough('k9x3q8w7' + 'e6r5t1y2u4i0p', 'SECRET'), true); // 20+, two kinds
  assert.equal(strongEnough('k9' + 'x'.repeat(10) + 'q8w7e6r5', 'SECRET'), false); // 20+ but mostly one letter (entropy)
  assert.equal(strongEnough('Test' + 'Pass99!', 'SECRET'), false); // common words under 20
  assert.equal(strongEnough(ACCOUNT, 'AWS_ACCOUNT'), true);
  assert.equal(strongEnough(DOC_ACCOUNT, 'AWS_ACCOUNT'), false); // ascending run
  assert.equal(strongEnough('1111' + '2222' + '3333', 'AWS_ACCOUNT'), false); // documentation style
  assert.equal(strongEnough('9876' + '5432' + '1098', 'AWS_ACCOUNT'), false); // descending run
  assert.equal(strongEnough('1234' + '1234' + '1234', 'AWS_ACCOUNT'), false); // repeated block
  assert.equal(strongEnough('5070' + '5070' + '5070', 'AWS_ACCOUNT'), false);
});

test('learn: setting-shaped values are not secrets, whatever key they sit under', () => {
  for (const v of [
    'eu-' + 'west-3', 'us-gov-' + 'west-1', // region
    'AES-' + '256-GCM', 'SHA-' + '512', 'pbkdf2-' + 'sha256', // algorithm
    'v2.3.1-' + 'rc1', '10.4.2+' + 'build77', // version
    '2024-03-11T' + '09:15:00Z', // ISO time
    'registry.example.com/' + 'token-svc:1.4.2', 'ghcr.io/acme/' + 'api:2024.03', // image:tag
    'prod-db-' + 'credentials-v2', 'Prod_App_' + 'Secret_2024', // words
  ]) assert.equal(strongEnough(v, 'SECRET'), false, v);
  assert.equal(strongEnough('Xk2-' + 'p9Lq-7vRt', 'SECRET'), true); // dashes alone do not make words
});

test('learn: the key must end in a secret word (the detector takes keys that merely contain one)', () => {
  const v = STRONG;
  for (const line of ['DB_PASSWORD=', 'dbPassword: ', '"client_secret": "', 'spring.datasource.password=', 'GITHUB_TOKEN=', 'SECRET_KEY_BASE=', 'AWS_SECRET_ACCESS_KEY = ', 'apikey=', 'DB_PASS2=', 'DB_PASSWORD_PROD=', 'stripeSecretKeyLive: ', 'PGPASSWORD=', '"identitytoken": "', 'authtoken: ', 'refresh_token=']) {
    assert.equal(secretValues(`${line}${v}`).has(v), true, line);
  }
  for (const line of ['SECRETS_MANAGER_REGION=', 'ENCRYPTION_KEY_ALGORITHM=', 'TOKEN_SERVICE_IMAGE=', 'DB_SECRET_NAME=', 'PASSWORD_CHANGED_AT=', 'API_KEY_ID=', 'TOKEN_TTL=', 'JWT_SECRET_VERSION=', 'BYPASS=', 'existingSecret: ', '"NextToken": "', 'page_token=', 'csrf_token=']) {
    assert.equal(secretValues(`${line}${v}`).has(v), false, line);
  }
  assert.equal(secretValues(`postgres://app:${v}@db.example.com/x`).has(v), true);
  assert.equal(secretValues(`관리자 비번: ${v}`).has(v), true);
  // Any one place with a good key is enough.
  assert.equal(secretValues(`DB_SECRET_NAME=${v}\nDB_PASSWORD=${v}`).has(v), true);
  // Only as a whole value: the start of a longer password elsewhere does not count.
  assert.equal(secretValues(`DB_SECRET_NAME=${v}\nADMIN_PASSWORD=${v}Ab`).has(v), false);
  assert.equal(secretValues(`Password=${v};Persist Security Info=True`).has(v), true);
});

test('learn: a setting in one file and the same value as a password in another is learned', () => {
  const d = dir({ a: `DB_SECRET_NAME=${STRONG}`, b: `DB_PASSWORD=${STRONG}` });
  assert.deepEqual(scan([join(d, 'a'), join(d, 'b')]).entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
});

test('learn: references under secret-ending keys are not learned', () => {
  for (const v of ['arn:aws:secretsmanager:' + 'eu-west-3:' + ACCOUNT + ':secret:prod/db-' + 'Ab3xYz', 'pg-auth-' + '5f7g8h9k2m']) {
    assert.equal(strongEnough(v, 'SECRET'), false, v);
  }
});

test('learn: a big file with many hits is scanned in one pass', () => {
  const file = (n: number) => join(dir({ '.env': Array.from({ length: n }, (_, i) => `SECRET_NAME_${i}=Zq7wLp${i}xVm9`).join('\n') }), '.env');
  assert.equal(scan([file(5000)]).entries.length, 0);
  assertLinear((n) => {
    const f = file(n);
    return () => scan([f]);
  }, 5000);
});

test('learn: lines the review reproduced are not learned from a file', () => {
  const d = dir({
    '.env': [
      `SECRETS_MANAGER_REGION=${'eu-' + 'west-3'}`,
      `ENCRYPTION_KEY_ALGORITHM=${'AES-' + '256-GCM'}`,
      `TOKEN_SERVICE_IMAGE=${'registry.example.com/' + 'token-svc:1.4.2'}`,
      `DB_SECRET_NAME=${'prod/app/' + 'Db-Credentials2'}`,
      `PASSWORD_CHANGED_AT=${'2024-03-11T' + '09:15:00Z'}`,
      `API_KEY_ID=${STRONG2}`,
      `DB_PASSWORD=${STRONG}`,
    ].join('\n'),
  });
  const { entries } = scan([join(d, '.env')]);
  assert.deepEqual(entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
});

test('learn: values the vault knows are not added again; nothing is returned twice', () => {
  const d = dir({ a: `DB_PASSWORD=${STRONG}\nSECRET_KEY=${STRONG2}`, b: `DB_PASSWORD=${STRONG}` });
  const { entries, report } = scan([join(d, '*')], (v) => v === STRONG2);
  assert.deepEqual(entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.equal(report.known, 1);
});

test('learn: globs, missing patterns, binary and big files, node_modules', () => {
  const d = dir({
    'p1/.env': `DB_PASSWORD=${STRONG}`,
    'p1/node_modules/x/.env': `DB_PASSWORD=${STRONG2}`,
    'p2/.env.local': Buffer.concat([Buffer.from(`DB_PASSWORD=${STRONG2}`), Buffer.from([0, 1, 2])]),
    'p3/.env': `DB_PASSWORD=${STRONG2}` + ' '.repeat(MAX_BYTES),
  });
  const { entries, report } = scan([join(d, '*/.env*'), join(d, '**/.env'), join(d, 'nope/.env'), '~/trustbutmask-no-such-file-here']);
  assert.deepEqual(entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.deepEqual(report.missing, [join(d, 'nope/.env'), '~/trustbutmask-no-such-file-here']);
  assert.equal(report.skippedFiles, 2); // binary, too big
});

test('learn: a glob leaves out samples and tests; a path named on purpose is read', () => {
  const d = dir({
    'a/.env': `DB_PASSWORD=${STRONG}`,
    'a/.env.example': `DB_PASSWORD=${STRONG2}`,
    'a/.env.test': `DB_PASSWORD=${STRONG2}`,
    'a/tests/.env': `DB_PASSWORD=${STRONG2}`,
    'b/.env.sample': `DB_PASSWORD=${STRONG2}`,
  });
  const globbed = scan([join(d, '**/.env*')]);
  // A folder of the user's own named like a sample (the pattern starts below it) is fine.
  const own = dir({ 'test/p/.env': `DB_PASSWORD=${STRONG}` });
  assert.deepEqual(scan([join(own, 'test/*/.env')]).entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.deepEqual(globbed.entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.equal(globbed.report.samples, 4);
  assert.deepEqual(scan([join(d, 'b/.env.sample')]).entries, [{ value: STRONG2, kind: 'SECRET', basis: 'learned' }]);
  // A glob whose only matches are samples did match: not "missing".
  assert.deepEqual(scan([join(d, 'b/.env*')]).report.missing, []);
});

test('learn: a wide glob stops after a bounded number of directory entries', () => {
  let listed = 0;
  const io = {
    home: '/h',
    claudeConfig: '/h/.claude.json',
    list: (path: string) => {
      listed++;
      return Array.from({ length: 50 }, (_, i) => ({ name: `d${i}`, dir: true, file: false })).concat(path.split('/').length > 4 ? [{ name: '.env', dir: false, file: true }] : []);
    },
    size: () => 10,
    read: () => Buffer.from(`DB_PASSWORD=${STRONG}`),
  };
  const { report } = scanForLearning(['~/**/.env'], new Detector(), () => false, { io });
  assert.equal(report.truncated, 1);
  assert.deepEqual(report.missing, []); // cut short is not "matched nothing"
  assert.ok(listed <= MAX_VISITS);
  assert.match(describeLearning(report), /에서 멈춘 패턴/);
  // Without **, no deeper than the pattern reaches.
  listed = 0;
  scanForLearning(['~/*/.env'], new Detector(), () => false, { io });
  assert.equal(listed, 51); // the home folder and its 50 folders, none below
});

test('learn: the log line has counts, never values or paths', () => {
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}\nAPI_TOKEN=hunter` + '20240' });
  const line = describeLearning(scan([join(d, '.env'), join(d, 'gone')]).report);
  assert.equal(line, '파일 1개, 맞는 파일 없는 패턴 1개: SECRET+1 (가져오지 않음: 너무 약함 1개)');
  assert.ok(!line.includes(STRONG) && !line.includes(d));
});

test('learn config: absolute or ~/ paths only', () => {
  assert.deepEqual(checkConfig({ learn: ['/etc/app/.env', '~/proj/.env'] }, 'c').learn, ['/etc/app/.env', '~/proj/.env']);
  for (const bad of [['.env'], ['proj/.env'], ['~'], [''], [3], '/x', 'auto', ['auto']]) {
    assert.throws(() => checkConfig({ learn: bad }, 'c'), /learn/);
  }
});

test('learn in the proxy: saved first, then known; a later bare value is masked on first sight', async () => {
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}` });
  const saved: Slot[][] = [];
  const sent: any[] = [];
  const logs: string[] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    learn: [join(d, '.env')],
    store: { load: () => [], save: (e) => saved.push(e) },
    log: (l) => logs.push(l),
    fetch: (async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ id: 'm', content: [] });
    }) as unknown as typeof fetch,
  });
  assert.deepEqual(saved, [[{ value: STRONG, kind: 'SECRET', basis: 'learned' }]]);
  assert.equal(p.vault.size, 1);
  assert.ok(logs.some((l) => l.startsWith('[learn] 파일 1개: SECRET+1')));
  assert.ok(!logs.join('\n').includes(STRONG));

  // The bare value, no key name around it: without learning this went out once.
  await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: `login failed for ${STRONG}` }] }) }));
  assert.ok(!JSON.stringify(sent[0]).includes(STRONG));
});

test('learn in the proxy: if the vault file cannot be saved, nothing is learned and it still starts', () => {
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}` });
  const logs: string[] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    learn: [join(d, '.env')],
    store: { load: () => [], save: () => { throw new Error('disk full'); } },
    log: (l) => logs.push(l),
  });
  assert.equal(p.vault.size, 0);
  assert.ok(logs.some((l) => l.startsWith('[warn] 파일에서 가져오지 못해')));
});

test('learn in the proxy: values past the room left in the match regex (MAX_REGEX) are not learned at all', () => {
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}` });
  // A vault filled to 10 characters short of the limit (a value costs its length + 1, letters only).
  const fill = (i: number, cost: number) => `ZQX${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` + 'K'.repeat(cost - 1 - 5);
  const slots: Entry[] = Array.from({ length: 39 }, (_, i) => ({ value: fill(i, 25_000), kind: 'DICT' }));
  slots.push({ value: fill(39, MAX_REGEX - 10 - 39 * 25_000), kind: 'DICT' });
  const saved: Slot[][] = [];
  const logs: string[] = [];
  const p = createProxy({ upstream: 'https://api.example.test', learn: [join(d, '.env')], store: { load: () => slots, save: (e) => saved.push(e) }, log: (l) => logs.push(l) });
  assert.equal(p.vault.size, 40);
  assert.equal(saved.length, 0);
  assert.ok(logs.some((l) => l.startsWith('[warn] 파일에서 가져올 값 1개가')));
  assert.ok(!logs.join('\n').includes(STRONG));

  // This computer's name is remembered all the same (left out, a request holding it is refused;
  // not remembered, it would go out), with a warning.
  const user = 'qz' + 'testerlong'; // longer than the 10 characters left
  const machineLogs: string[] = [];
  const m = createProxy({ upstream: 'https://api.example.test', machine: { username: user }, store: { load: () => slots, save: () => {} }, log: (l) => machineLogs.push(l) });
  assert.ok(m.vault.has(user));
  assert.equal(m.vault.canMask(user), false);
  assert.ok(machineLogs.some((l) => l.startsWith('[warn] 기억한 값과 합쳐 100만 자를 넘어 이 컴퓨터의 이름을')));
  assert.ok(!machineLogs.join('\n').includes(user));
});

test('learn on the dashboard: counts always, the paths that matched nothing only with values', async () => {
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}` });
  const token = 'b'.repeat(64);
  const p = createProxy({ upstream: 'https://api.example.test', learn: [join(d, '.env'), join(d, 'gone')], dashboardToken: token, log: () => {} });
  const api = async (q = '') => (await p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api${q}`, { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }))).json();
  const hidden = (await api()).learned;
  assert.deepEqual([hidden.files, hidden.added, hidden.missingCount, hidden.missing], [1, { SECRET: 1 }, 1, undefined]);
  assert.ok(!JSON.stringify(hidden).includes(d));
  assert.deepEqual((await api('?values=1')).learned.missing, [join(d, 'gone')]);
  assert.equal(hidden.read, undefined); // the files read name projects too
  assert.deepEqual((await api('?values=1')).learned.read, [{ path: join(d, '.env'), added: 1, known: 0, onSight: 0, weak: 0 }]);
  assert.equal((await api()).learned === null, false);
  const none = createProxy({ upstream: 'https://api.example.test', dashboardToken: token, log: () => {} });
  const res = await none.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api', { headers: { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token } }));
  assert.equal((await res.json()).learned, null);
});

test('learn on a dashboard save: a hand-edited "learn" is picked up and kept in the file', async () => {
  const { configFile } = await import('../src/settings.ts');
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}` });
  const path = join(d, 'config.json');
  writeFileSync(path, JSON.stringify({ dictionary: ['Acme'] }));
  const token = 'c'.repeat(64);
  const headers = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token, 'content-type': 'application/json' };
  const p = createProxy({ upstream: 'https://api.anthropic.com', dictionary: ['Acme'], configFile: configFile(path), dashboardToken: token, log: () => {} });
  assert.equal(p.vault.size, 0);

  writeFileSync(path, JSON.stringify({ dictionary: ['Acme'], learn: [join(d, '.env')] })); // edited by hand
  const view = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers }))).json();
  const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers, body: JSON.stringify({ version: view.version, settings: { ...view.settings, dictionary: ['Acme', 'Falcon'] } }) }));
  assert.equal(res.status, 200);
  assert.ok(p.vault.has(STRONG));
  assert.deepEqual(JSON.parse((await import('node:fs')).readFileSync(path, 'utf8')).learn, [join(d, '.env')]);
});

test('learn: each glob has its own budget, so a wide one does not starve the next', () => {
  const big = Array.from({ length: 30000 }, (_, i) => ({ name: `f${i}`, dir: false, file: true }));
  const io = {
    home: '/h',
    claudeConfig: '/h/.claude.json',
    list: (path: string) => (path === '/h/w' ? big : path === '/h/p' ? [{ name: '.env', dir: false, file: true }] : []),
    size: () => 10,
    read: () => Buffer.from(`DB_PASSWORD=${STRONG}`),
  };
  const { entries, report } = scanForLearning(['~/w/*/x', '~/p/.env*'], new Detector(), () => false, { io });
  assert.deepEqual(entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.equal(report.truncated, 1);
  assert.deepEqual(report.missing, []);
});

test('learn: a symlinked file is read, hidden folders only when the pattern names one', () => {
  const d = dir({ real: `DB_PASSWORD=${STRONG}`, '.cache/p/.env': `DB_PASSWORD=${STRONG2}` });
  mkdirSync(join(d, 'p'));
  symlinkSync('../real', join(d, 'p/.env'));
  assert.deepEqual(scan([join(d, '*/.env')]).entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.deepEqual(scan([join(d, '.cache/*/.env')]).entries, [{ value: STRONG2, kind: 'SECRET', basis: 'learned' }]);
});

test('learn from projects: .env and every .env.* in the folders Claude Code lists, no samples, nothing below', () => {
  const [S3, S4, S5, S6] = ['Mx8' + 'vT3qWz5', 'Hp2' + 'nR7cLk4', 'Jd6' + 'yF1sBq9', 'Kw3' + 'gN8tXe2'];
  const d = dir({
    'a/.env': `DB_PASSWORD=${STRONG}`,
    'a/.env.example': `DB_PASSWORD=${S5}`,
    'a/sub/.env': `DB_PASSWORD=${S5}`,
    'b/.env.local': `API_TOKEN=${STRONG2}`,
    'c/.env.production': `DB_PASSWORD=${S3}`,
    'c/.env.staging.local': `API_TOKEN=${S4}`,
    'c/.env.test': `DB_PASSWORD=${S5}`,
    'c/.env.local.template': `DB_PASSWORD=${S5}`,
    'c/.env.d/x': `DB_PASSWORD=${S5}`,
    'c/.envrc.bak': `DB_PASSWORD=${S5}`,
    'c/x.env': `DB_PASSWORD=${S5}`,
    shared: `API_TOKEN=${S6}`,
  });
  symlinkSync('../shared', join(d, 'c/.env.development')); // a link to a file counts
  symlinkSync('../gone', join(d, 'c/.env.old')); // a dangling one does not
  const cfg = join(d, '.claude.json');
  writeFileSync(cfg, JSON.stringify({ projects: { [join(d, 'a')]: {}, [join(d, 'b')]: {}, [join(d, 'c')]: {}, [join(d, 'gone')]: {}, 'relative/x': {} } }));
  const list = (p: string) => {
    try {
      return readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory(), file: e.isFile(), link: e.isSymbolicLink() }));
    } catch {
      return undefined;
    }
  };
  const io = { home: d, claudeConfig: cfg, list, size: (p: string) => { try { return statSync(p).isFile() ? 1 : undefined; } catch { return undefined; } }, read: (p: string) => readFileSync(p) };
  const { entries, report } = scanForLearning([], new Detector(), () => false, { projects: true, io });
  assert.deepEqual(entries.map((e) => e.value).sort(), [STRONG, STRONG2, S3, S4, S6].sort());
  assert.ok(entries.every((e) => e.kind === 'SECRET'));
  assert.equal(report.projects, 4);
  assert.equal(report.files, 5);
  assert.equal(report.samples, 0); // samples in projects are not counted: nearly every project has one
  assert.deepEqual(report.missing, []); // a project without .env is normal
  assert.equal(scanForLearning([], new Detector(), () => false, { io }).report.projects, undefined); // only when asked
  assert.match(describeLearning(report), /^프로젝트 4개, 파일 5개: SECRET\+5/);
  // No project list: 0 projects, nothing read.
  const none = scanForLearning([], new Detector(), () => false, { projects: true, io: { ...io, claudeConfig: join(d, 'nope.json') } });
  assert.deepEqual([none.report.missing, none.report.projects, none.entries], [[], 0, []]);
});

test('learn from projects: at most MAX_PROJECT_FILES per project, .env and .env.local first, the rest by name, whatever the listing order', () => {
  const extra = MAX_PROJECT_FILES + 3; // .env.f00 … beyond what one project may use
  const value = (i: number) => 'Vb8' + 'rT' + String.fromCharCode(65 + i) + 'n4Wq7';
  const files: Record<string, string> = { 'many/.env': `DB_PASSWORD=${value(40)}`, 'many/.env.local': `DB_PASSWORD=${value(41)}`, 'other/.env': `DB_PASSWORD=${value(42)}` };
  for (let i = 0; i < extra; i++) files[`many/.env.f${String(i).padStart(2, '0')}`] = `DB_PASSWORD=${value(i)}`;
  const d = dir(files);
  // The same project again through a symlinked folder: its files past the limit still show once.
  symlinkSync(join(d, 'many'), join(d, 'link'));
  const cfg = join(d, '.claude.json');
  writeFileSync(cfg, JSON.stringify({ projects: { [join(d, 'many')]: {}, [join(d, 'link')]: {}, [join(d, 'other')]: {} } }));
  // Listed backwards: the order read must not follow the listing.
  const list = (p: string) => {
    try {
      return readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory(), file: e.isFile() })).reverse();
    } catch {
      return undefined;
    }
  };
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const io = { home: d, claudeConfig: cfg, list, real, size: (p: string) => { try { return statSync(p).isFile() ? 1 : undefined; } catch { return undefined; } }, read: (p: string) => readFileSync(p) };
  // The last file past the limit is also named in "learn": read there, not shown as cut.
  const last = `.env.f${String(extra - 1).padStart(2, '0')}`;
  const { entries, report } = scanForLearning([join(d, 'many', last)], new Detector(), () => false, { projects: true, io });
  const kept = MAX_PROJECT_FILES - 2;
  const expected = [value(40), value(41), ...Array.from({ length: kept }, (_, i) => value(i)), value(extra - 1), value(42)];
  assert.deepEqual(entries.map((e) => e.value).sort(), expected.sort());
  assert.equal(report.files, MAX_PROJECT_FILES + 2);
  const over = report.read.filter((f) => f.skipped === 'project').map((f) => f.path.slice(f.path.lastIndexOf('/') + 1));
  assert.deepEqual(over, Array.from({ length: extra - kept - 1 }, (_, i) => `.env.f${String(kept + i).padStart(2, '0')}`));
  assert.equal(report.skippedFiles, extra - kept - 1);
});

test('learn from projects: every project\'s .env and .env.local before any other file, so MAX_FILES cuts extras, not main files', () => {
  // Fake folders, nothing on disk: enough projects with extra files to pass MAX_FILES, and a
  // last one with only a .env.
  const extras = Math.ceil(MAX_FILES / MAX_PROJECT_FILES);
  const dirs = Array.from({ length: extras }, (_, i) => `/p${i}`);
  const names = (dir: string) => (dir === '/last' ? ['.env'] : Array.from({ length: MAX_PROJECT_FILES }, (_, i) => `.env.x${String(i).padStart(2, '0')}`));
  const io = {
    home: '/home',
    claudeConfig: '/claude.json',
    list: (dir: string) => (dir.endsWith('/config/credentials') ? undefined : names(dir).map((name) => ({ name, dir: false, file: true }))),
    size: (p: string) => (p.endsWith('/config/master.key') ? undefined : 1),
    read: (p: string) => Buffer.from(p === '/claude.json' ? JSON.stringify({ projects: Object.fromEntries([...dirs, '/last'].map((d) => [d, {}])) }) : p === '/last/.env' ? `DB_PASSWORD=${STRONG}` : 'X=1'),
  };
  const { entries, report } = scanForLearning([], new Detector(), () => false, { projects: true, io });
  assert.deepEqual(entries, [{ value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  assert.equal(report.files, MAX_FILES);
  assert.equal(report.read.find((f) => f.path === '/last/.env')?.skipped, undefined);
  assert.equal(report.read.filter((f) => f.skipped === 'limit').length, extras * MAX_PROJECT_FILES + 1 - MAX_FILES);
});

/** A real folder as the projects Claude Code lists (each name under `d`), read through links. */
function projectIo(d: string, projects: string[]) {
  const cfg = join(d, '.claude.json');
  writeFileSync(cfg, JSON.stringify({ projects: Object.fromEntries(projects.map((p) => [join(d, p), {}])) }));
  const list = (p: string) => {
    try {
      return readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory(), file: e.isFile(), link: e.isSymbolicLink() }));
    } catch {
      return undefined;
    }
  };
  const size = (p: string) => {
    try {
      return statSync(p).isFile() ? statSync(p).size : undefined;
    } catch {
      return undefined;
    }
  };
  return { home: d, claudeConfig: cfg, list, size, read: (p: string) => readFileSync(p), real: (p: string) => { try { return realpathSync(p); } catch { return p; } } };
}

test('learn from projects: direnv, Wrangler and the tfvars Terraform loads, by key names; samples and folders below are not read', () => {
  const [V1, V2, V3, V4, V5, V6, NO] = ['Ev1' + 'kR8mQ2xL', 'Dv2' + 'pT7nW4zK', 'Dv3' + 'sB9cY1qM', 'Tf4' + 'hL6vX3rN', 'Tf5' + 'jP2wZ8kQ', 'Tf6' + 'mC5tR9xB', 'No7' + 'gK3vW8pL'];
  const d = dir({
    'p/.envrc': `export DB_PASSWORD=${V1}\nexport API_TOKEN=$(op read op://vault/item/token)\nuse flake\n`,
    'p/.dev.vars': `API_TOKEN="${V2}"\n`,
    'p/.dev.vars.staging': `CLIENT_SECRET=${V3}\n`,
    'p/.dev.vars.example': `CLIENT_SECRET=${NO}\n`,
    'p/terraform.tfvars': `region      = "eu-west-3"\ndb_password = "${V4}"\n`,
    'p/terraform.tfvars.json': JSON.stringify({ api_token: V5 }),
    'p/prod.auto.tfvars': `admin_password = "${V6}"\n`,
    'p/terraform.tfvars.example': `db_password = "${NO}"\n`,
    'p/infra/terraform.tfvars': `db_password = "${NO}"\n`,
    // A .env.* that ends in .key is still read by key names, not taken for a Rails key.
    'p/.env.key': `SIGNING_KEY=${STRONG}\n`,
  });
  const { entries, report } = scanForLearning([], new Detector(), () => false, { projects: true, io: projectIo(d, ['p']) });
  assert.deepEqual(entries.map((e) => e.value).sort(), [V1, V2, V3, V4, V5, V6, STRONG].sort());
  assert.equal(report.files, 7);
});

const RAILS_KEY = '7c4e9a1f' + '3b8d2e6a' + '0f5c7b9d' + '4a1e8c3f';
const RAILS_KEY_256 = RAILS_KEY + '9d2b6f0a' + '5e3c8a1d' + '7f4b0e9c' + '2a6d8f1b';

test('learn from projects: Rails keys by their format, the whole file 32 or 64 hex digits', () => {
  const d = dir({
    'r/config/master.key': `${RAILS_KEY}\n`,
    'r/config/credentials/production.key': RAILS_KEY_256,
    'r/config/credentials/test.key': `${RAILS_KEY_256.slice(1)}a`, // a sample by name
    'r/config/credentials/staging.key': RAILS_KEY.toUpperCase(),
    'r/config/credentials/two.key': `${RAILS_KEY}\n${RAILS_KEY_256.slice(32)}\n`,
    'r/config/credentials/short.key': RAILS_KEY.slice(0, 31),
    'r/config/other.key': RAILS_KEY_256.slice(16, 48),
    'r/config/credentials.yml.enc': 'x'.repeat(40),
  });
  const io = projectIo(d, ['r']);
  const { entries, report } = scanForLearning([], new Detector(), () => false, { projects: true, io });
  assert.deepEqual(entries.map((e) => e.value).sort(), [RAILS_KEY, RAILS_KEY_256].sort());
  assert.ok(entries.every((e) => e.kind === 'SECRET'));
  // Counted as the project's files, not as credential files.
  assert.deepEqual([report.files, report.credentials], [5, undefined]);
  // Not without learnProjects; not when allowed; named in "learn" too, still read by its format, once.
  assert.deepEqual(scanForLearning([], new Detector(), () => false, { io }).entries, []);
  assert.deepEqual(scanForLearning([], new Detector({ allow: [RAILS_KEY] }), () => false, { projects: true, io }).entries.map((e) => e.value), [RAILS_KEY_256]);
  const both = scanForLearning([join(d, 'r/config/master.key')], new Detector(), () => false, { projects: true, io });
  assert.deepEqual(both.entries.map((e) => e.value).sort(), [RAILS_KEY, RAILS_KEY_256].sort());
  assert.equal(both.report.files, 5);
});

test('learn from projects: within MAX_PROJECT_FILES the Rails key and .env come first, then .env.*, then the other files', () => {
  const value = (i: number) => 'Ob8' + 'rT' + String.fromCharCode(65 + i) + 'n4Wq7';
  const files: Record<string, string> = { 'm/.env': `DB_PASSWORD=${value(30)}`, 'm/config/master.key': RAILS_KEY, 'm/.envrc': `DB_PASSWORD=${value(31)}` };
  for (let i = 0; i < MAX_PROJECT_FILES; i++) files[`m/.env.f${String(i).padStart(2, '0')}`] = `DB_PASSWORD=${value(i)}`;
  const d = dir(files);
  const { entries, report } = scanForLearning([], new Detector(), () => false, { projects: true, io: projectIo(d, ['m']) });
  const values = entries.map((e) => e.value);
  assert.ok(values.includes(RAILS_KEY) && values.includes(value(30)));
  assert.ok(!values.includes(value(31)));
  const over = report.read.filter((f) => f.skipped === 'project').map((f) => f.path.slice(f.path.lastIndexOf('/') + 1));
  assert.deepEqual(over, ['.env.f18', '.env.f19', '.envrc']);
  // Many per-environment keys are held to the same limit: the rest are shown as skipped, not read.
  // The main key (sorting after config/credentials by name) is kept before them.
  const many: Record<string, string> = { 'k/.env': `DB_PASSWORD=${value(30)}`, 'k/config/master.key': RAILS_KEY_256 };
  for (let i = 0; i < MAX_PROJECT_FILES + 4; i++) many[`k/config/credentials/e${String(i).padStart(2, '0')}.key`] = RAILS_KEY;
  const k = scanForLearning([], new Detector(), () => false, { projects: true, io: projectIo(dir(many), ['k']) });
  assert.equal(k.report.files, MAX_PROJECT_FILES);
  assert.equal(k.report.read.filter((f) => f.skipped === 'project').length, 6);
  assert.ok(k.entries.some((e) => e.value === RAILS_KEY_256));
});

test('learn: Claude Code projects only when learnProjects is on, at startup and on the button', async () => {
  const home = dir({ 'proj/.env': `DB_PASSWORD=${STRONG}` });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [join(home, 'proj')]: {} } }));
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const token = 'd'.repeat(64);
    const h = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token };
    const off = createProxy({ upstream: 'https://api.example.test', dashboardToken: token, log: () => {} });
    assert.equal(off.vault.size, 0);
    // Nothing turned on and no "learn" paths: the button refuses rather than reading the projects.
    const res = await off.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/learn', { method: 'POST', headers: h }));
    assert.equal(res.status, 409);
    assert.match(await res.text(), /nothing to read/);
    assert.equal(off.vault.size, 0);
    const on = createProxy({ upstream: 'https://api.example.test', dashboardToken: token, learnProjects: true, log: () => {} });
    assert.ok(on.vault.has(STRONG)); // read at startup
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prev;
  }
});

test('learn on the dashboard button: a project .env added after startup is read now', async () => {
  const home = dir({ 'proj/.keep': '' });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [join(home, 'proj')]: {} } }));
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const token = 'd'.repeat(64);
    const sent: string[] = [];
    const p = createProxy({
      upstream: 'https://api.example.test',
      dashboardToken: token,
      learnProjects: true,
      log: () => {},
      fetch: (async (_u: string, init: RequestInit) => {
        sent.push(String(init.body));
        return Response.json({ id: 'm', content: [] });
      }) as unknown as typeof fetch,
    });
    assert.equal(p.vault.size, 0); // nothing to read at startup yet
    writeFileSync(join(home, 'proj/.env'), `DB_PASSWORD=${STRONG}`);
    // A conversation under way: the bare value went out before the button knew it.
    const turn = JSON.stringify({ messages: [{ role: 'user', content: `login failed for ${STRONG}` }] });
    const send = () => p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', body: turn }));
    await send();
    assert.ok(sent[0].includes(STRONG));
    const post = (path: string, h: Record<string, string>) => p.handle(new Request(`http://127.0.0.1:8787/_trustbutmask/api/${path}`, { method: 'POST', headers: h }));
    assert.equal((await post('learn', { 'sec-fetch-site': 'same-origin' })).status, 403); // the token guards it
    const res = await post('learn', { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual([body.projects, body.files, body.added, body.missing], [1, 1, { SECRET: 1 }, undefined]);
    assert.ok(!JSON.stringify(body).includes(home));
    assert.ok(p.vault.has(STRONG));
    // The same turn again: masked now, not resent as recorded.
    await send();
    assert.ok(!sent[1].includes(STRONG));
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prev;
  }
});

test('learn: one file found by several paths is read once, the config path first', () => {
  const d = dir({ 'a/.env': `DB_PASSWORD=${STRONG}` });
  symlinkSync(join(d, 'a'), join(d, 'link'));
  const cfg = join(d, '.claude.json');
  writeFileSync(cfg, JSON.stringify({ projects: { [join(d, 'a')]: {}, [join(d, 'a') + '/']: {}, [join(d, 'link')]: {} } }));
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = d;
  try {
    const { report } = scanForLearning([join(d, 'a/.env')], new Detector(), () => false, { projects: true });
    assert.deepEqual([report.projects, report.files, report.read.length, report.read[0].path, report.read[0].added], [1, 1, 1, join(d, 'a/.env'), 1]);
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prev;
  }
});

test('learn: an oversized Claude Code config is not parsed', () => {
  const d = dir({ 'a/.env': `DB_PASSWORD=${STRONG}` });
  const cfg = join(d, '.claude.json');
  writeFileSync(cfg, JSON.stringify({ projects: { [join(d, 'a')]: {} } }));
  const size = (p: string) => (p === cfg ? 65 * 1024 * 1024 : statSync(p).isFile() ? 1 : undefined);
  const io = { home: d, claudeConfig: cfg, list: () => [], size, read: (p: string) => readFileSync(p) };
  const { report, entries } = scanForLearning([], new Detector(), () => false, { projects: true, io });
  assert.deepEqual([report.projects, entries], [0, []]);
});

test('learn in the proxy after a single value was forgotten: the file and memory number alike', () => {
  const d = dir({ '.env': `DB_PASSWORD=${STRONG}` });
  const saved: unknown[][] = [];
  const p = createProxy({
    upstream: 'https://api.example.test',
    learn: [join(d, '.env')],
    store: { load: () => [{ kind: 'SECRET', gone: true }, { value: STRONG2, kind: 'SECRET', basis: 'learned' }], save: (s) => saved.push(s) },
    log: () => {},
  });
  const label = p.vault.labelOf(STRONG)!;
  assert.ok(label.includes('SECRET_3'), 'after the forgotten place and the kept value');
  assert.deepEqual(saved.at(-1), [{ kind: 'SECRET', gone: true }, { value: STRONG2, kind: 'SECRET', basis: 'learned' }, { value: STRONG, kind: 'SECRET', basis: 'learned' }]);
  const reloaded = createProxy({ upstream: 'https://api.example.test', store: { load: () => saved.at(-1) as never, save: () => {} }, log: () => {} });
  assert.equal(reloaded.vault.labelOf(STRONG), label);
  assert.equal(reloaded.vault.labelOf(STRONG2), p.vault.labelOf(STRONG2));
});

// --- well-known credential files (config "learnCredentials"), in a fake home only ---

const AWS_SECRET = 'Kq3vR8' + 'tY2pLm9WzX' + '4bN7cQ1dF6' + 'hJ0sA/eG5uI3oP';
const AWS_KEY_ID = 'AKIA' + 'Q3VZ7XJ2' + 'M5LP8RTW';
const GH_LEGACY = '9f3a7c1e' + '5b2d8f4a' + '6c0e9b7d' + '3a1f5e8c' + '2d4b6a90';
const GH_NEW = 'gho_' + 'Ab3Xk9Lm2Pq7'.repeat(3);
const NPM_TOKEN = 'Np7xQ2' + 'vL9mKz4R' + 'tW8bY3cF';
const NPM_PW = 'Hx4mP9' + 'qL2vRz7T';
const DOCKER_PW = 'Dk8sW3' + 'nB6pXq1Z';
const NETRC_PW = 'Nt5gH8' + 'kM2wQz9V';
const PG_PW = 'Pq8:rT5' + 'wZ2mK7';
const GIT_PW = 'Gt5@vB8' + 'nQ3zX';
const b64 = (s: string) => Buffer.from(s).toString('base64');

function credentialHome(): string {
  return dir({
    '.aws/credentials': `[default]\naws_access_key_id = ${AWS_KEY_ID}\naws_secret_access_key = ${AWS_SECRET}\nregion = eu-west-3\n`,
    '.config/gh/hosts.yml': `github.com:\n    oauth_token: ${GH_NEW}\n    user: bob\ngithub.example.com:\n    oauth_token: "${GH_LEGACY}"\n`,
    '.npmrc': `//npm.example.com/:_authToken=${NPM_TOKEN}\n//registry.example.org/:_authToken=\${NPM_TOKEN}\n_auth=${b64(`bob:${NPM_PW}`)}\nregistry=https://npm.example.com/\n`,
    '.docker/config.json': JSON.stringify({ auths: { 'registry.example.com': { auth: b64(`alice:${DOCKER_PW}`) }, 'other.example.com': {} }, credsStore: 'desktop' }),
    '.netrc': `machine api.example.com\n  login bob\n  password ${NETRC_PW}\nmacdef init\n  password Mc9vK2xQ7wLz\n\n`,
    '.pgpass': `# host:port:db:user:password\ndb.example.com:5432:*:app:${PG_PW.replace(':', '\\:')}\nlocalhost:5432:*:postgres:postgres\n`,
    '.git-credentials': `https://bob:${encodeURIComponent(GIT_PW)}@git.example.com\n`,
  });
}

const homeIo = (home: string) => ({
  home,
  claudeConfig: join(home, 'none.json'),
  list: () => [],
  size: (p: string) => {
    try {
      return statSync(p).isFile() ? statSync(p).size : undefined;
    } catch {
      return undefined;
    }
  },
  read: (p: string) => readFileSync(p),
});

test('learn credentials: each file by its format; on-sight, weak and references are not learned', () => {
  const home = credentialHome();
  const { entries, report } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  const values = entries.map((e) => e.value);
  for (const v of [AWS_SECRET, GH_LEGACY, NPM_TOKEN, b64(`bob:${NPM_PW}`), NPM_PW, b64(`alice:${DOCKER_PW}`), DOCKER_PW, NETRC_PW, PG_PW, GIT_PW, encodeURIComponent(GIT_PW)]) {
    assert.ok(values.includes(v), `learned ${v.slice(0, 4)}`);
  }
  assert.ok(entries.every((e) => e.kind === 'SECRET'));
  // Caught on sight anyway (gho_, and the key id is not a secret field), a weak default, a ${VAR}, macdef text.
  for (const v of [GH_NEW, AWS_KEY_ID, 'postgres', '${NPM_TOKEN}', 'Mc9vK2xQ7wLz', 'eu-west-3']) assert.ok(!values.includes(v));
  assert.equal(report.onSight, 1);
  assert.equal(report.weak, 1);
  assert.equal(report.credentials, 7);
  assert.equal(report.files, 7);
  assert.deepEqual(report.missing, []);
  assert.match(describeLearning(report), /^자격증명 파일 7개, 파일 7개: SECRET\+11/);
  assert.ok(!describeLearning(report).includes(AWS_SECRET));
});

test('learn credentials: off by default; missing files are passed over quietly; a listed one is read once by its format', () => {
  const home = credentialHome();
  const off = scanForLearning([], new Detector(), () => false, { io: homeIo(home) });
  assert.equal(off.entries.length, 0);
  assert.equal(off.report.credentials, undefined);

  const empty = tempDir('trustbutmask-learn-');
  const none = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(empty) });
  assert.deepEqual([none.entries.length, none.report.credentials, none.report.files, none.report.missing.length, none.report.skippedFiles], [0, 0, 0, 0, 0]);

  // Also in "learn": not read a second time by the generic scan.
  const both = scanForLearning(['~/.aws/credentials'], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  assert.equal(both.report.read.filter((f) => f.path.endsWith('/.aws/credentials')).length, 1);
});

test('learn credentials: an unreadable or malformed file is skipped, the rest still learned', () => {
  const home = dir({ '.docker/config.json': '{not json', '.netrc': `machine h login u password ${NETRC_PW}\n` });
  const io = { ...homeIo(home), read: (p: string) => { if (p.endsWith('.netrc')) throw new Error('EACCES'); return readFileSync(p); } };
  const r = scanForLearning([], new Detector(), () => false, { credentials: true, io });
  assert.equal(r.entries.length, 0);
  assert.equal(r.report.skippedFiles, 1);
  assert.equal(r.report.credentials, 1);
});

test('learn credentials: a value in allow is not learned (the dashboard let it go)', () => {
  const home = dir({ '.netrc': `machine h login u password ${NETRC_PW}\n` });
  const learned = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  assert.deepEqual(learned.entries.map((e) => e.value), [NETRC_PW]);
  const allowed = scanForLearning([], new Detector({ allow: [NETRC_PW] }), () => false, { credentials: true, io: homeIo(home) });
  assert.deepEqual(allowed.entries, []);
});

const parse = (path: string, text: string) => CREDENTIAL_FILES.find((c) => c.path === path)!.values(text);

test('learn credentials: the XDG git credential file and the AWS config file are read too', () => {
  const home = dir({
    '.config/git/credentials': `https://bob:${encodeURIComponent(GIT_PW)}@git.example.com\n`,
    '.aws/config': `[profile dev]\nregion = eu-west-3\naws_secret_access_key = ${AWS_SECRET}\n`,
  });
  const { entries, report } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  const values = entries.map((e) => e.value);
  assert.ok(values.includes(GIT_PW) && values.includes(AWS_SECRET));
  assert.equal(report.credentials, 2);
});

test('learn credentials: end-of-line and whole-line comments in .npmrc, AWS INI and gh', () => {
  assert.deepEqual(parse('~/.npmrc', `; _authToken=${STRONG2}\n# _authToken=${STRONG2}\n//r.example.com/:_authToken=${NPM_TOKEN} ; work\n//s.example.com/:_authToken=${STRONG} # home\n_authToken="${STRONG2} #x"\n`), [NPM_TOKEN, STRONG, `${STRONG2} #x`]);
  assert.deepEqual(parse('~/.aws/credentials', `# aws_secret_access_key = ${STRONG2}\n;aws_session_token=${STRONG2}\naws_secret_access_key = ${AWS_SECRET} # rotated\naws_session_token = ${STRONG} ;x\n`), [AWS_SECRET, STRONG]);
  assert.deepEqual(parse('~/.config/gh/hosts.yml', `# oauth_token: ${STRONG2}\nh:\n    oauth_token: ${GH_LEGACY} # old\n    oauth_token: "${STRONG} #in"\n`), [GH_LEGACY, `${STRONG} #in`]);
  // A mark not after white space is part of the value.
  assert.deepEqual(parse('~/.npmrc', `_authToken=${STRONG}#1\n`), [`${STRONG}#1`]);
});

test('learn credentials: .netrc read token by token', () => {
  const netrc = (t: string) => parse('~/.netrc', t);
  // The token right after "password" only, whatever it reads like.
  assert.deepEqual(netrc(`machine h login password password ${STRONG}\n`), [STRONG]);
  assert.deepEqual(netrc(`machine password login u password ${STRONG}`), [STRONG]);
  assert.deepEqual(netrc(`machine h\nlogin u\npassword\n${STRONG}\n`), [STRONG]);
  assert.deepEqual(netrc(`default login u password ${STRONG}\naccount password\n`), [STRONG]);
  // Quoted, with escapes.
  assert.deepEqual(netrc(`machine h login u password "a b ${STRONG}"\nmachine i password "q\\"${STRONG2}"`), [`a b ${STRONG}`, `q"${STRONG2}`]);
  // A comment line; a macdef mid-line runs to the next blank line.
  assert.deepEqual(netrc(`# password ${STRONG2}\nmachine h login u macdef init password ${STRONG2}\n  echo password ${STRONG2}\n\nmachine i password ${STRONG}\n`), [STRONG]);
});

test('learn credentials: a Docker auth with an empty password adds no empty value', () => {
  const blob = b64('alice:');
  const values = parse('~/.docker/config.json', JSON.stringify({ auths: { 'r.example.com': { auth: blob } } }));
  assert.ok(!values.includes(''));
  const home = dir({ '.docker/config.json': JSON.stringify({ auths: { 'r.example.com': { auth: blob } } }) });
  const { entries } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  assert.ok(entries.every((e) => e.value !== ''));
});

const NOVA_KEY = 'nV4kQ8' + 'xL2mR7pZ' + '9bT3wY6c';
const BEARER_TOKEN = 'Br7mX2' + 'kQ9vL4tZ';
const LAB_TOKEN = 'Lb3pW8' + 'nR5xK2qM';
const FORGE_TOKEN = 'Fg6tY1' + 'mV8zQ3wP';
const BB_SECRET = 'Bb9cX4' + 'rT7nL2kW';
const CERT_PASS = 'Cp2wM7' + 'qZ5xR9vK';
const HEADER_TOKEN = 'Hd8kP3' + 'vW6mQ1zX';
const AUTH_HEADER = 'Ah5rN9' + 'tL3xK7wQ';
const NCP_KEY_ID = 'Ak1' + 'B2c3D4e5F6g7H8i9J0k';
const NCP_SECRET = 'Xq7Lm2' + 'Np9Rs4Tv' + '6Wy8Za1B' + 'c3De5Fg7' + 'Hj9Kk2Mn';
const RANCHER_SECRET = 'q8w7e6r5t4y3' + 'u2i1o0p9l8k7' + 'j6h5g4f3d2s1' + 'zx9cv8bn7m6a'; // gitleaks:allow
const RANCHER_TOKEN = 'kubeconfig-user-' + 'ab3cd:' + RANCHER_SECRET;
const OIDC_REFRESH = 'Or4tK8' + 'mW2xQ7vZ' + '5nL9pR3c';
const LAB_OAUTH = 'Lo2vN7' + 'kX4mQ9wR';
const BB_ACCESS = 'Ba6zT1' + 'pW3nK8xV';
const BASIC_PW = 'Bp4qR9' + 'mL7xW2tZ';

test('learn credentials: Composer auth.json, each kind of credential by its shape', () => {
  const auth = {
    'http-basic': { 'nova.example.com': { username: 'bob', password: NOVA_KEY }, 'none.example.com': { username: 'u' } },
    bearer: { 'repo.example.com': BEARER_TOKEN },
    'github-oauth': { 'github.com': GH_NEW },
    'gitlab-token': { 'gitlab.example.com': { username: 'bob', token: LAB_TOKEN } },
    'gitlab-oauth': { 'gitlab.example.org': LAB_OAUTH },
    'forgejo-token': { 'forgejo.example.com': { username: 'bob', token: FORGE_TOKEN } },
    'bitbucket-oauth': { 'bitbucket.org': { 'consumer-key': 'Ck3xR8mW2qL7', 'consumer-secret': BB_SECRET, 'access-token': BB_ACCESS, 'access-token-expiration': 1765000000 } }, // gitleaks:allow
    'client-certificate': { 'repo.example.org': { local_cert: '/home/bob/cert.pem', passphrase: CERT_PASS } },
    'custom-headers': { 'repo.example.org': [`API-TOKEN: ${HEADER_TOKEN}`, 'X-CUSTOM-HEADER: Vx7kR2mQ9wL', `Authorization: Bearer ${AUTH_HEADER}`], 'basic.example.org': [`authorization:  Basic ${b64(`bob:${BASIC_PW}`)}  `, 'Authorization: token-only'] },
  };
  const values = parse('~/.composer/auth.json', JSON.stringify(auth));
  assert.deepEqual(new Set(values), new Set([NOVA_KEY, BEARER_TOKEN, GH_NEW, LAB_TOKEN, LAB_OAUTH, FORGE_TOKEN, BB_SECRET, BB_ACCESS, CERT_PASS, HEADER_TOKEN, AUTH_HEADER, b64(`bob:${BASIC_PW}`), BASIC_PW]));
  // gitlab-token as a plain string too; broken JSON and odd shapes give nothing.
  assert.deepEqual(parse('~/.composer/auth.json', JSON.stringify({ 'gitlab-token': { 'gitlab.example.com': LAB_TOKEN } })), [LAB_TOKEN]);
  // A header line ending in a line break, or with another header after one, gives its own value only;
  // an empty value does not take the next line's header for it.
  const headers = (...h: string[]) => parse('~/.composer/auth.json', JSON.stringify({ 'custom-headers': { h } }));
  assert.deepEqual(headers(`API-TOKEN: ${HEADER_TOKEN}\r\n`, `Authorization: Bearer ${AUTH_HEADER}\n`), [HEADER_TOKEN, AUTH_HEADER]);
  assert.deepEqual(headers(`API-TOKEN: ${HEADER_TOKEN}\r\nX-Other: 1`), [HEADER_TOKEN]);
  assert.deepEqual(headers('API-TOKEN:\nX-Requested-With: XMLHttpRequest', 'API-TOKEN: \r\nAccept: application/json', 'Authorization:\nX-Foo bar', 'Authorization: Bearer\nabc'), []);
  for (const t of ['{not json', 'null', '[]', '{"http-basic": "x", "bearer": null, "custom-headers": {"h": "API-TOKEN: x"}}']) assert.deepEqual(parse('~/.composer/auth.json', t), []);

  // Both of Composer's homes are read; gho_ is caught on sight, the rest learned.
  const home = dir({ '.composer/auth.json': JSON.stringify(auth), '.config/composer/auth.json': JSON.stringify({ bearer: { h: STRONG2 } }) });
  const { entries, report } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  const learned = entries.map((e) => e.value);
  for (const v of [NOVA_KEY, BEARER_TOKEN, LAB_TOKEN, FORGE_TOKEN, BB_SECRET, CERT_PASS, HEADER_TOKEN, AUTH_HEADER, STRONG2]) assert.ok(learned.includes(v), `learned ${v.slice(0, 4)}`);
  assert.ok(!learned.includes(GH_NEW));
  assert.equal(report.credentials, 2);
});

test('learn credentials: a Composer header line is read in linear time', () => {
  // A long run of spaces inside the value: a lazy value before \s*$ went quadratic here.
  assertLinear((n) => {
    const text = JSON.stringify({ 'custom-headers': { h: [`API-TOKEN: a${' '.repeat(n)}b`, `Authorization: ${' '.repeat(n)}x`] } });
    return () => parse('~/.composer/auth.json', text);
  }, 200000);
});

test('learn credentials: Naver Cloud configure, the secret key of every profile', () => {
  const text = `[DEFAULT]\nncloud_access_key_id = ${NCP_KEY_ID}\nncloud_secret_access_key = ${NCP_SECRET}\nncloud_api_url = https://ncloud.apigw.example.com\n\n[project]\nncloud_access_key_id=${NCP_KEY_ID}\nncloud_secret_access_key=${STRONG} # rotated\n# ncloud_secret_access_key = ${STRONG2}\n`;
  assert.deepEqual(parse('~/.ncloud/configure', text), [NCP_SECRET, STRONG]);
  const { entries } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(dir({ '.ncloud/configure': text })) });
  assert.deepEqual(entries.map((e) => e.value).sort(), [NCP_SECRET, STRONG].sort());
});

test('learn credentials: kubeconfig, the user fields that hold secrets only', () => {
  const jwt = ['eyJhbGciOiJSUzI1NiJ9', 'eyJzdWIiOiJzeXN0ZW06c2VydmljZWFjY291bnQ6ZGVmYXVsdDp4In0', 'Q2s3vR8tY2pLm9WzX4bN7cQ1dF6hJ0sAeG5uI3oP'].join('.');
  const text = [
    'apiVersion: v1',
    'clusters:',
    '- cluster:',
    '    certificate-authority-data: TFMwdExTMUNSVWRKVGlCRFJWSlVTVVpKUTBGVVJTMHRMUzB0Q2c9PQ==',
    '    server: https://k8s.example.com:6443',
    '  name: onprem',
    'users:',
    '- name: rancher',
    '  user:',
    `    token: ${RANCHER_TOKEN}`,
    '- name: sa',
    '  user:',
    `    token: "${jwt}"`,
    '- name: oidc',
    '  user:',
    '    auth-provider:',
    '      config:',
    `        client-secret: '${STRONG}'`,
    `        refresh-token: ${OIDC_REFRESH} # renewed`,
    `        id-token: ${jwt}`,
    '      name: oidc',
    '- name: basic',
    '  user:',
    '    username: admin',
    `    password: ${STRONG2}`,
    '    token-file: /var/run/secrets/token',
    '- name: eks',
    '  user:',
    '    exec:',
    '      env:',
    '      - name: AWS_PROFILE',
    '        value: Pr0d-Acct-7xQ2',
    `# token: ${NCP_SECRET}`,
    // Not Rancher's shape (upper case in the secret part, too short a secret): taken whole only.
    `    token: svc-a:${STRONG}x${STRONG2}`,
    '    token: name-b:q8w7e6r5t4',
    '- token: |',
    `    ${NCP_SECRET}`,
  ].join('\n');
  assert.deepEqual(parse('~/.kube/config', text), [RANCHER_TOKEN, RANCHER_SECRET, jwt, STRONG, OIDC_REFRESH, STRONG2, `svc-a:${STRONG}x${STRONG2}`, 'name-b:q8w7e6r5t4']);
  const { entries, report } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(dir({ '.kube/config': text })) });
  // The service account's JWT is caught on sight; Rancher's whole token reads like image:tag (weak),
  // its secret part is learned and masks it inside the token too (the two name:value tokens that are
  // not Rancher's are weak whole for the same reason, and not split).
  assert.deepEqual(entries.map((e) => e.value).sort(), [RANCHER_SECRET, STRONG, OIDC_REFRESH, STRONG2].sort());
  assert.deepEqual([report.onSight, report.weak], [1, 3]);
});

const S3_SECRET = 'S3k9Wq' + '2xLm7Rv4' + 'Tz8Pn1Bc' + '6Yd3Hf5J' + 'g0Ks';
const MY_PW = 'My7qL2' + 'xR9vKz4T';
const CIO_TOKEN = 'cio' + 'Rk4mQ8xL' + '2vP9tZ7w' + 'B3nY6cH1' + 'd5Fs0Gj';
const ADC_REFRESH = '1//0' + 'gKx7Lm2Qv9' + 'Rt4Wz8Pn1B' + '-c6Yd3Hf5Jk' + '0Ms2Na7Qe4';
const ADC_CLIENT_SECRET = 'Cs5vN2' + 'qK8xW4mZ' + '7tR1pL9b';

test('learn credentials: s3cmd, the secret fields only, no end-of-line comments, quotes only around the whole value', () => {
  const text = `[default]\naccess_key = ${AWS_KEY_ID}\nsecret_key = ${S3_SECRET}\naccess_token = ${STRONG}\ngpg_passphrase = ${STRONG2}\nhost_base = s3.example.com\n# secret_key = ${NCP_SECRET}\n`;
  assert.deepEqual(parse('~/.s3cfg', text), [S3_SECRET, STRONG, STRONG2]);
  // s3cmd reads " #" as part of the value: not cut to a prefix (the whole has a space and is not taken).
  assert.deepEqual(parse('~/.s3cfg', `secret_key = ${STRONG} #x\nsecret_key = ${STRONG2}#y\n`), [`${STRONG2}#y`]);
  // A quote inside is part of the value: not cut at it (that left a prefix of the secret).
  assert.deepEqual(parse('~/.s3cfg', `secret_key = "${STRONG}"\nsecret_key = "${STRONG}"x${STRONG2}"\nsecret_key = "${STRONG2}"x\n`), [STRONG, `${STRONG}"x${STRONG2}`, `"${STRONG2}"x`]);
});

test('learn credentials: MySQL option file, password and password1..3; a bare password asks; comments, quotes and escapes as mysys reads them', () => {
  const text = [
    '[client]',
    'user = bob',
    `password = ${MY_PW} # the app's`,
    'password',
    '[mysql]',
    `password2="${STRONG}"`,
    `; password = ${NCP_SECRET}`,
    `password3 = ${STRONG2}\\sx`,
    `password_history = ${NCP_KEY_ID}`,
  ].join('\n');
  assert.deepEqual(parse('~/.my.cnf', text), [MY_PW, STRONG, `${STRONG2}\\sx`, `${STRONG2} x`]);
  // Only # starts a mid-line comment, with or without a space before it, and not in quotes.
  assert.deepEqual(parse('~/.my.cnf', `password = ${STRONG};x\n`), [`${STRONG};x`]);
  assert.deepEqual(parse('~/.my.cnf', `password=${STRONG}#old\npassword1 = '${STRONG2}#x'\n`), [STRONG, `${STRONG2}#x`]);
  // An escaped quote in quotes does not end the value; undone, it is the value MySQL uses.
  assert.deepEqual(parse('~/.my.cnf', `password1 = "${STRONG}\\"${STRONG2}"\n`), [`${STRONG}\\"${STRONG2}`, `${STRONG}"${STRONG2}`]);
});

test('learn credentials: .pypirc password; a PyPI token is caught on sight anyway', () => {
  const pypi = 'pypi-' + 'AgEIcHlwaS5vcmc' + 'Ab3Xk9Lm2Pq7'.repeat(5);
  const text = `[distutils]\nindex-servers =\n    pypi\n    private\n\n[pypi]\nusername = __token__\npassword = ${pypi}\n\n[private]\nrepository = https://pypi.example.com/simple\nusername = bob\npassword = ${STRONG}\n`;
  assert.deepEqual(parse('~/.pypirc', text), [pypi, STRONG]);
  // configparser keeps quotes and has no end-of-line comment: the password is all of it.
  assert.deepEqual(parse('~/.pypirc', `password = "${STRONG}"x\npassword = ${STRONG2};y\n`), [`"${STRONG}"x`, `${STRONG2};y`]);
  const { entries, report } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(dir({ '.pypirc': text })) });
  assert.deepEqual(entries.map((e) => e.value), [STRONG]);
  assert.equal(report.onSight, 1);
});

test('learn credentials: Cargo registry tokens, both file names', () => {
  const text = `registries.other.token = "${STRONG2}"\n\n[registry]\ntoken = "${CIO_TOKEN}"\n\n[registries.internal]\nindex = "sparse+https://crates.example.com/"\ntoken = '${STRONG}' # rotated\ncredential-provider = "cargo:token"\n# token = "${NCP_SECRET}"\n`;
  assert.deepEqual(parse('~/.cargo/credentials.toml', text), [STRONG2, CIO_TOKEN, STRONG]);
  const { entries, report } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(dir({ '.cargo/credentials': text })) });
  assert.deepEqual(entries.map((e) => e.value).sort(), [CIO_TOKEN, STRONG, STRONG2].sort());
  assert.equal(report.credentials, 1);
});

test('learn credentials: the containers auth.json like Docker\'s, read once when it is a link to it', () => {
  const docker = JSON.stringify({ auths: { 'registry.example.com': { auth: b64(`alice:${DOCKER_PW}`) } } });
  const home = dir({ '.config/containers/auth.json': docker });
  assert.deepEqual(parse('~/.config/containers/auth.json', docker), [b64(`alice:${DOCKER_PW}`), DOCKER_PW]);
  const one = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(home) });
  assert.deepEqual(one.entries.map((e) => e.value).sort(), [b64(`alice:${DOCKER_PW}`), DOCKER_PW].sort());
  mkdirSync(join(home, '.docker'));
  symlinkSync(join(home, '.config/containers/auth.json'), join(home, '.docker/config.json'));
  const linked = scanForLearning([], new Detector(), () => false, { credentials: true, io: { ...homeIo(home), real: (p: string) => realpathSync(p) } });
  assert.equal(linked.report.credentials, 1);
});

test('learn credentials: gcloud ADC, a user login\'s refresh token, never the SDK\'s public client secret', () => {
  const path = '~/.config/gcloud/application_default_credentials.json';
  const user = { client_id: '1000-fake.apps.googleusercontent.com', client_secret: ADC_CLIENT_SECRET, refresh_token: ADC_REFRESH, type: 'authorized_user' };
  assert.deepEqual(parse(path, JSON.stringify(user)), [ADC_REFRESH]);
  assert.deepEqual(parse(path, JSON.stringify({ ...user, type: 'external_account_authorized_user' })), [ADC_REFRESH]);
  assert.deepEqual(parse(path, JSON.stringify({ type: 'impersonated_service_account', service_account_impersonation_url: 'https://iam.example.com/x', source_credentials: user })), [ADC_REFRESH]);
  // A service account (its private key is caught on sight) and anything else: nothing.
  assert.deepEqual(parse(path, JSON.stringify({ type: 'service_account', client_secret: ADC_CLIENT_SECRET, refresh_token: ADC_REFRESH })), []);
  assert.deepEqual(parse(path, 'not json'), []);
  const { entries } = scanForLearning([], new Detector(), () => false, { credentials: true, io: homeIo(dir({ '.config/gcloud/application_default_credentials.json': JSON.stringify(user) })) });
  assert.deepEqual(entries.map((e) => e.value), [ADC_REFRESH]);
});

test('learn credentials config: a boolean only', () => {
  assert.equal(checkConfig({ learnCredentials: true }, 'c').learnCredentials, true);
  assert.throws(() => checkConfig({ learnCredentials: 'true' }, 'c'), /learnCredentials/);
  assert.equal(checkConfig({ learnProjects: true }, 'c').learnProjects, true);
  assert.throws(() => checkConfig({ learnProjects: 'true' }, 'c'), /learnProjects/);
});

test('learn credentials in the proxy: at startup when on, and turned on from the dashboard', async () => {
  const { configFile } = await import('../src/settings.ts');
  const home = credentialHome();
  const was = process.env.HOME;
  process.env.HOME = home; // never the real home folder
  try {
    const on = createProxy({ upstream: 'https://api.example.test', learnCredentials: true, log: () => {} });
    assert.ok(on.vault.has(AWS_SECRET));

    const path = join(home, 'config.json');
    writeFileSync(path, '{}');
    const token = 'd'.repeat(64);
    const headers = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token, 'content-type': 'application/json' };
    const p = createProxy({ upstream: 'https://api.anthropic.com', configFile: configFile(path), dashboardToken: token, log: () => {} });
    assert.equal(p.vault.size, 0);
    const view = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers }))).json();
    assert.equal(view.settings.learnCredentials, false);
    const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers, body: JSON.stringify({ version: view.version, settings: { ...view.settings, learnCredentials: true } }) }));
    assert.equal(res.status, 200);
    assert.ok(p.vault.has(AWS_SECRET));
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).learnCredentials, true);
  } finally {
    if (was === undefined) delete process.env.HOME;
    else process.env.HOME = was;
  }
});

test('learn projects in the proxy: the button with only "learn" paths leaves projects alone; turning learnProjects on reads them now', async () => {
  const { configFile } = await import('../src/settings.ts');
  const other = `${STRONG}X9`;
  const home = dir({ 'proj/.env': `DB_PASSWORD=${STRONG}`, 'secrets/.env': `API_TOKEN=${other}` });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [join(home, 'proj')]: {} } }));
  const path = join(home, 'config.json');
  writeFileSync(path, '{}');
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const token = 'd'.repeat(64);
    const headers = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': token, 'content-type': 'application/json' };
    const p = createProxy({ upstream: 'https://api.anthropic.com', configFile: configFile(path), dashboardToken: token, learn: [join(home, 'secrets/.env')], log: () => {} });
    assert.ok(p.vault.has(other)); // the "learn" path, at startup
    const learnNow = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/learn', { method: 'POST', headers }));
    assert.equal(learnNow.status, 200);
    assert.equal((await learnNow.json()).projects, undefined);
    assert.ok(!p.vault.has(STRONG)); // both switches off: the project .env is not read
    const view = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers }))).json();
    assert.equal(view.settings.learnProjects, false);
    const res = await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers, body: JSON.stringify({ version: view.version, settings: { ...view.settings, learnProjects: true } }) }));
    assert.equal(res.status, 200);
    assert.ok(p.vault.has(STRONG)); // read on the save that turned it on
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).learnProjects, true);
    const v2 = await (await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { headers }))).json();
    assert.equal((await p.handle(new Request('http://127.0.0.1:8787/_trustbutmask/api/config', { method: 'POST', headers, body: JSON.stringify({ version: v2.version, settings: { ...v2.settings, learnProjects: false } }) }))).status, 200);
    assert.equal('learnProjects' in JSON.parse(readFileSync(path, 'utf8')), false); // off is the default: left out
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prev;
  }
});

test('the dashboard line names where every CREDENTIAL_FILES file is, and nothing else', () => {
  // The settings tab's line (src/dashboard/text-ko.js learn.credWhere), read from the table as it ships.
  const text = runInNewContext(`${readFileSync(new URL('../src/dashboard/text-ko.js', import.meta.url), 'utf8')}\n;TEXT`) as Record<string, unknown>;
  const line = text['learn.credWhere'];
  assert.equal(typeof line, 'string', 'learn.credWhere not found in text-ko.js');
  const places = (line as string).split(' · ');
  // A place covers a file under it (~/.aws: ~/.aws/credentials), or a named tool its files (two folders each).
  const named: Record<string, RegExp> = { 'Git 자격증명': /git-credentials|\/git\/credentials$/, Composer: /composer\/auth\.json$/, Podman: /\/containers\/auth\.json$/, gcloud: /\/gcloud\// };
  const covers = (place: string, path: string) => (named[place] ? named[place].test(path) : path === place || path.startsWith(`${place}/`));
  for (const { path } of CREDENTIAL_FILES) assert.ok(places.some((p) => covers(p, path)), `${path} is not on the dashboard line`);
  for (const p of places) assert.ok(CREDENTIAL_FILES.some(({ path }) => covers(p, path)), `${p} is read by nothing`);
});
