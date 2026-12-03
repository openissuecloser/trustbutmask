import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pad, term, width } from '../scripts/term.mjs';

const fake = (isTTY: boolean, columns = 30) => ({ isTTY, columns }) as unknown as NodeJS.WriteStream;

test('term: Hangul counts two columns, so padded labels line up', () => {
  assert.equal(width('설정'), 4);
  assert.equal(width('abc'), 3);
  assert.equal(width('상시 실행'), 9);
  assert.equal(pad('설정', 12), '설정        ');
  assert.equal(pad('--harden', 12), '--harden    ');
  assert.equal(pad('아주 긴 이름표입니다', 4), '아주 긴 이름표입니다 ', 'at least one space');
});

test('term: wraps at spaces to the terminal width, and not at all when piped', () => {
  const text = '열려 있는 Claude Code 세션을 다시 시작합니다. 그래야 설정이 적용됩니다.';
  const lines = term(fake(true, 30)).wrap(text, 4);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(width(l) <= 26 || !l.includes(' '), l);
  assert.equal(lines.join(' '), text);
  assert.deepEqual(term(fake(false)).wrap(text, 4), [text]);
  // A word longer than the line stays whole on its own line.
  const long = term(fake(true, 20)).wrap('경로 /a/very/long/path/that/does/not/fit 끝', 2);
  assert.deepEqual(long, ['경로', '/a/very/long/path/that/does/not/fit', '끝']);
});

test('term: color only on a terminal without NO_COLOR', () => {
  const saved = process.env.NO_COLOR;
  const savedTerm = process.env.TERM;
  try {
    delete process.env.NO_COLOR;
    process.env.TERM = 'xterm-256color';
    assert.equal(term(fake(true)).green('✓'), '\x1b[32m✓\x1b[39m');
    assert.equal(term(fake(false)).green('✓'), '✓');
    process.env.NO_COLOR = '1';
    assert.equal(term(fake(true)).green('✓'), '✓');
  } finally {
    if (saved === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = saved;
    if (savedTerm === undefined) delete process.env.TERM;
    else process.env.TERM = savedTerm;
  }
});
