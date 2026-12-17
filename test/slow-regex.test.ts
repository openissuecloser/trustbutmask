import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkConfig, readTeamFiles } from '../src/config.ts';
import { ConfigError } from '../src/error-text.ts';
import { checkSettings } from '../src/settings.ts';
import { literals, speed, trialInputs } from '../src/slow-regex.ts';

const rx = (pattern: string) => ({ pattern, regex: true });
// A slow machine may pass a quadratic or a cubic by design (step 2 stops at 8 s): those refusals
// are asserted on a machine at most 2.5 times slower than the one the times were set on.
const quick = speed() <= 2.5;

// A dictionary entry refused, given a second try: a run cut by the wall-clock budget passes by design,
// so a busy machine (npm test runs files side by side) can pass one once, and checkConfig keeps that
// verdict for the process by pattern. The second try goes through checkConfig again with a regex that
// matches the same text, spelled apart ((?:) matches nothing), so how it judges a dictionary entry is
// still tried.
function refused(pattern: string): boolean {
  for (const p of [pattern, `${pattern}(?:)`]) {
    try {
      checkConfig({ dictionary: [rx(p)] }, '');
    } catch (e) {
      if (e instanceof ConfigError && /^dictionary의 1번째 항목/.test(e.message)) return true;
      throw e;
    }
  }
  return false;
}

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
  if (quick) {
    assert.ok(refused('\\w+-test'));
    assert.ok(refused('.*-dev'));
  }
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
  for (const h of ['', 'CUST-', 'CUST--', 'CUST-1']) assert.ok(heads.includes(h), h);
  for (const u of ['C', '-', 'X', '1', 'a', ' ', '가', 'a-', '1 ', 'CUST-']) assert.ok(units.includes(u), u);
  assert.deepEqual(literals('CUST-(\\d+)+X'), ['CUST-']);
  // Two literal runs joined: the repeat starts after both.
  assert.ok(trialInputs('https?://(?:[\\w-]+\\.?)+corp\\.example').heads.includes('http://'));
  // A pattern spelling many characters keeps the stand-ins for \d \s and their pairs.
  const names = Array.from({ length: 45 }, (_, i) => String.fromCodePoint(0xac00 + i * 2, 0xac01 + i * 2)).join('|');
  const many = trialInputs(`${names}|(?:\\d+\\s?)+X`).units;
  for (const u of ['1', ' ', '1 ']) assert.ok(many.includes(u), JSON.stringify(u));
});

test('slow regex: a repeat after a literal and a mark, or after two literal runs, is caught', () => {
  for (const p of ['TKT[-_](?:[A-Z]+[-_]?)+\\d{4}', 'https?://(?:[\\w-]+\\.?)+corp\\.example']) {
    assert.throws(() => checkConfig({ dictionary: [rx(p)] }, ''), /dictionary의 1번째 항목/, p);
    assert.throws(() => checkConfig({ allow: [rx(p)] }, ''), /allow의 1번째 항목/, p);
  }
});

test('slow regex: a blowup behind heavy linear trials is still found (every trial input runs short first)', { skip: !quick && 'slow machine' }, () => {
  // The heavy trials spend most of the budget first, so a busy machine can run out of it once.
  assert.ok(refused('.{0,2000}secret|TKT[-_](?:[A-Z]+[-_]?)+\\d{4}'));
});

test('slow regex: a wide bounded window is linear and kept', () => {
  // 2000 → 8000 grows over 6x while the window fills; 8000 → 32000 grows 4x to 5x.
  assert.doesNotThrow(() => checkConfig({ dictionary: [rx('.{0,2000}secret'), rx('[^\\n]{0,1000}token')] }, ''));
  // Heavy steps in a wide window: a quadratic's growth while it fills, under the floor (scaled by the machine's speed).
  assert.doesNotThrow(() => checkConfig({ dictionary: [rx('(?:\\p{L}|\\p{N}|[-_]){0,3000}@corp')] }, ''));
});

test('slow regex: a cubic, too slow at 2000 characters to grow but under the blowup at 500, is caught', { skip: !quick && 'slow machine' }, () => {
  // 35 ms at 500 characters, over a second at 2000: tried at 500 → 1000 instead.
  for (const p of ['\\d+\\.?\\d+%', '\\w+\\s?\\w+@corp\\.example']) assert.ok(refused(p), p);
});

test('slow regex: a repeat before one Hangul syllable is tried on text that is not all Latin-1', () => {
  // V8 fails at once on an all-Latin-1 string a regex that needs a character beyond it.
  if (quick) assert.ok(refused('\\w+팀'));
  // Next to the line: bounded, it is kept.
  assert.doesNotThrow(() => checkConfig({ dictionary: [rx('\\w{1,30}팀'), rx('[가-힣]{2,4}님')] }, ''));
});

test('slow regex: the advice fits the list', () => {
  assert.throws(() => checkConfig({ dictionary: [rx('(\\w+\\s?)+@corp\\.example')] }, ''), (e: Error) => /길이 상한/.test(e.message) && /domains/.test(e.message));
  assert.throws(() => checkConfig({ allow: [rx('(\\w+\\s?)+$')] }, ''), (e: Error) => /안에 다시 반복을 두지 마세요\.$/.test(e.message) && !/길이 상한/.test(e.message));
});

test('slow regex: a repeat that grows only on a digit and a space in turn is caught', () => {
  // Both branches take "1 ": exponential on a run of them, fast on digits or spaces alone.
  assert.throws(() => checkConfig({ dictionary: [rx('CUST-(?:\\d+\\s|\\d\\s)+X')] }, ''), /dictionary의 1번째 항목/);
  // One branch only: linear, kept.
  assert.doesNotThrow(() => checkConfig({ dictionary: [rx('CUST-(?:\\d+\\s)+X')] }, ''));
});
