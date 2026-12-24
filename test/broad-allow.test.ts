import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROAD_NAMES, PROBES, checkBroadAllow, exempted } from '../src/broad-allow.ts';
import { createProxy } from '../src/proxy.ts';
import { DEFAULT_UPSTREAM } from '../src/settings.ts';
import { checkConfig, readTeamFiles } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import { ConfigError } from '../src/error-text.ts';
import { compileWholeRegex } from '../src/patterns.ts';
import { checkSettings } from '../src/settings.ts';
import { t } from '../hooks/i18n.mjs';

const rx = (pattern: string) => ({ pattern, regex: true });

test('broad allow: every fake value is still found by the Detector as its kind', () => {
  const d = new Detector();
  for (const p of PROBES) {
    for (const [value, found] of p.values) {
      const hits = d.detect(found.replace('{}', value));
      assert.ok(hits.some((h) => h.value === value && h.kind === p.kind), `${p.name} (${p.kind}) not found: ${found}`);
    }
  }
});

test('broad allow: no fake value is listed twice', () => {
  // A value one probe holds must not be the literal another holds: else a single-value entry counts twice.
  const values = PROBES.flatMap((p) => p.values.map(([v]) => v));
  assert.equal(new Set(values).size, values.length);
});

test('broad allow: a regex matching the empty value or values of many kinds is refused by place, never by its text', () => {
  const refused: [string, RegExp][] = [
    ['.*', /빈 값에도 맞습니다/],
    ['[\\s\\S]*', /빈 값에도 맞습니다/],
    ['(dev)?', /빈 값에도 맞습니다/],
    ['.+', /너무 넓습니다/],
    ['\\S+', /너무 넓습니다/],
    ['\\w+', /너무 넓습니다/],
    ['.{8,}', /너무 넓습니다/],
    ['(?:.|\\n)+', /너무 넓습니다/],
    ['a|.+', /너무 넓습니다/], // wrapped as ^(?:a|.+)$: the second branch takes any value
    ['\\d+', /한국 주민번호·카드번호·전화번호·한국 사업자번호 등/], // glued numbers of every kind
    ['\\d+(\\.\\d+)*', /너무 넓습니다/], // a version-number exemption that takes IP addresses and numbers too
    ['[A-Za-z0-9]{20,}', /너무 넓습니다/], // keys of several services
    ['[\\w.-]+', /너무 넓습니다/],
    ['(?i:[a-z0-9]+)', /너무 넓습니다/],
    ['[0-9a-f]+', /너무 넓습니다/], // a commit-hash exemption without a length takes every glued number
  ];
  for (const [pattern, re] of refused) {
    assert.throws(
      () => checkConfig({ allow: ['keep', rx(pattern)] }, ''),
      (e: Error) => e instanceof ConfigError && /^allow의 2번째 항목 정규식이/.test(e.message) && re.test(e.message) && !e.message.includes(pattern),
      pattern,
    );
  }
  // The settings page names the list as it shows it.
  assert.throws(() => checkSettings({ allow: [rx('.+')] }), (e: Error) => e instanceof ConfigError && /^마스킹 예외의 1번째 항목 정규식이 너무 넓습니다/.test(e.message));
});

test('broad allow: a regex for one shape, or one kind on purpose, passes', () => {
  const passed = [
    'test-.*',
    '.*@partner\\.example\\.com',
    '[0-9a-f]{40}', // commit hashes
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', // UUIDs
    '\\d{3}-\\d{4}-\\d{4}', // one kind written one way
    '[^@]+@[^@]+', // every email: one kind, exempted on purpose
    '[A-Z]{2,5}-\\d+', // issue keys
    'v?\\d+\\.\\d+\\.\\d+', // versions of three parts
    'sk-ant-.*', // one service's keys
    '\\d{3}-\\d{2}-\\d{5}', // one kind written one way
  ];
  for (const pattern of passed) assert.doesNotThrow(() => checkConfig({ allow: [rx(pattern)] }, ''), pattern);
  // A literal entry is a value whole: never judged here.
  assert.doesNotThrow(() => checkConfig({ allow: ['a', '1'] }, ''));
});

test('broad allow: the threshold counts names, so two forms of one kind count once', () => {
  const two = exempted(compileWholeRegex({ pattern: '\\d{6}-?\\d{7}' }, ''));
  assert.deepEqual(two, ['RRN']);
  // SSN and ITIN (one 3-2-4 shape) by one name: with a 3-2-5 BRN, two names, not refused.
  assert.deepEqual(exempted(compileWholeRegex({ pattern: '\\d{3}-\\d{2}-\\d{4,5}' }, '')), ['BRN', 'SSN']);
  // Both IP probes (private, public) by one name.
  assert.ok(exempted(compileWholeRegex({ pattern: '\\d+(\\.\\d+)*' }, ''))!.includes('IP'));
  assert.ok(BROAD_NAMES >= 3);
});

test('broad allow: the refusal has a word for every probe name', () => {
  for (const p of PROBES) assert.doesNotMatch(t('allow.broad', 1, [p.name]), /undefined/, p.name);
});

test('broad allow: a shared file with a broad entry is refused with its path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-broad-'));
  const file = join(dir, 'team.json');
  writeFileSync(file, JSON.stringify({ allow: [rx('\\S+')] }));
  assert.throws(() => readTeamFiles([file]), (e: Error) => e instanceof ConfigError && e.message.startsWith(`include ${file}: allow의 1번째 항목 정규식이 너무 넓습니다`));
});

test('broad allow: an invalid regex is left to the Detector, which refuses it', () => {
  assert.doesNotThrow(() => exempted(compileWholeRegex({ pattern: 'a' }, '')));
  const allow = checkConfig({ allow: [rx('x)|(.*')] }, '').allow!;
  assert.throws(() => new Detector({ allow }), ConfigError);
});

test('allow: label-shaped text is escaped whatever the allow list says', () => {
  const label = `${String.fromCodePoint(0x27e6)}EMAIL_1${String.fromCodePoint(0x27e7)}`;
  for (const allow of [[label], [rx('\\S{4,}')]]) {
    const hits = new Detector({ allow }).detect(`planted ${label} here`);
    assert.ok(hits.some((h) => h.kind === 'LITERAL' && h.value === label), JSON.stringify(allow));
  }
});

test('broad allow: a regex the probes take too long on is refused (the blocking side)', () => {
  const slow = [{ name: 'x', kind: 'SECRET' as const, values: [['a'.repeat(40), ''] as [string, string]] }];
  assert.equal(exempted(compileWholeRegex({ pattern: '(a+)+b' }, ''), slow), null);
  assert.throws(() => checkBroadAllow(['keep', rx('(a+)+b')], slow), (e: Error) => e instanceof ConfigError && /^allow의 2번째 항목 정규식이 어떤 값에 맞는지 확인하는 데 너무 오래 걸립니다/.test(e.message));
});

test('allow: remembered label-shaped text is not forgotten at start by an allow entry that matches it', () => {
  const label = `${String.fromCodePoint(0x27e6)}EMAIL_1${String.fromCodePoint(0x27e7)}`;
  const p = createProxy({
    upstream: DEFAULT_UPSTREAM, allow: [label, { pattern: '\\S{4,}x?', regex: true }], log: () => {},
    store: { load: () => [{ value: label, kind: 'LITERAL' }], save: () => {} },
  });
  assert.ok(p.vault.has(label));
});
