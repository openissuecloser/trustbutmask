import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pad, report, shellArg, term, tilde, width } from '../scripts/term.mjs';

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

test('tilde: home as ~ only at a folder boundary; shellArg quotes only what the shell would change', () => {
  assert.equal(tilde('/home/u/.config/x and /home/u/y', '/home/u'), '~/.config/x and ~/y');
  assert.equal(tilde('/home/user2/x', '/home/u'), '/home/user2/x');
  assert.equal(tilde('/x', '/'), '/x');
  assert.equal(shellArg('/opt/node/bin/node'), '/opt/node/bin/node');
  assert.equal(shellArg("/a b/it's"), `'/a b/it'\\''s'`);
});

test('report: ✗ and ! lines with text, a command alone, and a labelled command under them', () => {
  let out = '';
  const stream = { isTTY: false, write: (s: string) => (out += s) } as unknown as NodeJS.WriteStream;
  report(stream).warn('경고입니다.', '할 일을 하세요.', ['npm start'], ['로그', 'tail -f x.log']);
  assert.equal(out, '! 경고입니다.\n  할 일을 하세요.\n    npm start\n  로그      tail -f x.log\n');
});

test('term: ~ only where a path starts; ~ is quoted in commands; lines in a text stay lines', () => {
  assert.equal(tilde('로그 /h/me/a.log (/h/me/b) /mnt/h/me/c', '/h/me'), '로그 ~/a.log (~/b) /mnt/h/me/c');
  assert.equal(shellArg('/a/b-c.d'), '/a/b-c.d');
  assert.equal(shellArg('/a:~b'), "'/a:~b'");
  assert.deepEqual(term(fake(false)).wrap('첫 줄\n둘째 줄', 2), ['첫 줄', '둘째 줄']);
  assert.deepEqual(term(fake(true, 40)).wrap('첫 줄\n둘째 줄', 2), ['첫 줄', '둘째 줄']);
});
