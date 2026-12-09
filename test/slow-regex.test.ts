import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkConfig, readTeamFiles } from '../src/config.ts';
import { ConfigError } from '../src/error-text.ts';
import { checkSettings } from '../src/settings.ts';
import { literals, trialInputs } from '../src/slow-regex.ts';

const rx = (pattern: string) => ({ pattern, regex: true });

test('slow regex: a nested repeat in dictionary or allow is refused by place, never by its text', () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ dictionary: ['Acme', rx('CUST-(\\d+)+X')] }, /^dictionary의 2번째 항목 정규식이 어떤 글에서는 아주 느려집니다/],
    [{ allow: [rx('([a-z0-9]+_?)+test')] }, /^allow의 1번째 항목 정규식이/],
  ];
  for (const [c, re] of cases) {
    assert.throws(() => checkConfig(c, ''), (e: Error) => e instanceof ConfigError && re.test(e.message) && !/CUST|a-z0-9/.test(e.message));
    // The settings page names the list as it shows it.
    assert.throws(() => checkSettings(c), (e: Error) => e instanceof ConfigError && /^(마스킹할 단어|마스킹 예외)의 \d번째 항목 정규식이/.test(e.message));
  }
});

test('slow regex: an unbounded repeat before a literal is refused in dictionary (searched from every position), not in allow (whole value)', () => {
  assert.throws(() => checkConfig({ dictionary: [rx('\\w+-test')] }, ''), /dictionary의 1번째 항목/);
  assert.throws(() => checkConfig({ dictionary: [rx('.*-dev')] }, ''), /dictionary의 1번째 항목/);
  // Next to the line: bounded, or after a literal, it stays linear and is kept.
  assert.doesNotThrow(() => checkConfig({ dictionary: [rx('\\w{1,64}-test'), rx('test-\\w+'), rx('.{0,100}-dev')] }, ''));
  // Tested against one value from its start, the same pattern is linear.
  assert.doesNotThrow(() => checkConfig({ allow: [rx('\\w+-test'), rx('.*@corp\\.example\\.net')] }, ''));
});

test('slow regex: the documented and usual patterns pass', () => {
  assert.doesNotThrow(() =>
    checkConfig(
      {
        dictionary: [rx('CUST-\\d{6}'), rx('(?i:cust)-\\d{6}'), rx('github\\.com/(?:my-org|my-user)\\b'), rx('[A-Z]{2}-\\d{4,8}'), rx('\\p{L}{2,10}전자'), rx('sk_live_[0-9a-zA-Z]{24}'), rx('https?://\\S+')],
        allow: [rx('qa\\d+@corp\\.example\\.com'), rx('[^@]+@users\\.noreply\\.github\\.com'), rx('(?!qa-admin)qa[\\w-]+@corp\\.example\\.com')],
      },
      '',
    ),
  );
});

test('slow regex: a shared file is refused naming the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-slow-'));
  const file = join(dir, 'team.json');
  writeFileSync(file, JSON.stringify({ dictionary: ['Falcon', rx('(\\w+\\s?)+$')] }));
  assert.throws(() => readTeamFiles([file]), (e: Error) => e instanceof ConfigError && e.message.startsWith(`include ${file}: dictionary의 2번째 항목 정규식이`));
});

test('slow regex: what a pattern is tried on comes from what it spells', () => {
  const { heads, units } = trialInputs('CUST-(\\d+)+X');
  assert.deepEqual(heads, ['', 'CUST-']);
  for (const u of ['C', '-', 'X', '1', 'a', ' ', '가', 'a-', 'CUST-']) assert.ok(units.includes(u), u);
  assert.deepEqual(literals('CUST-(\\d+)+X'), ['CUST-']);
});

test('slow regex: a repeat that grows only on a digit and a space in turn is caught', () => {
  // Both branches take "1 ": exponential on a run of them, fast on digits or spaces alone.
  assert.throws(() => checkConfig({ dictionary: [rx('CUST-(?:\\d+\\s|\\d\\s)+X')] }, ''), /dictionary의 1번째 항목/);
  // One branch only: linear, kept.
  assert.doesNotThrow(() => checkConfig({ dictionary: [rx('CUST-(?:\\d+\\s)+X')] }, ''));
});
