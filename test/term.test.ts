import './language.ts'; // Korean screen text, whatever the home or OS says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { keep, pad, report, shellArg, term, tilde, width } from '../scripts/term.mjs';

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

test('term: layout wraps paragraphs and table texts under their column, keeps commands whole, and cuts nothing when piped', () => {
  const blocks = [
    { indent: 0, gap: 1, rows: [['사용법:', 'trustbutmask install [옵션]']] },
    '설정을 합칩니다. 그 밖의 것은 그대로 둡니다.',
    { title: '옵션', rows: [['--harden', '프록시를 거치지 않는 통신과 자동 업데이트를 끄는 설정도 더합니다'], ['--dev', '저장소 폴더를 뺍니다']] },
  ];
  const lines = term(fake(true, 50)).layout(blocks).split('\n');
  for (const l of lines) assert.ok(width(l) <= 50, l);
  assert.equal(lines[0], '사용법: trustbutmask install [옵션]');
  const at = lines.indexOf('옵션');
  assert.equal(lines[at - 1], '', 'a blank line before the title, none after');
  assert.match(lines[at + 1], /^ {2}--harden {2}\S/);
  assert.match(lines[at + 2], /^ {12}\S/, 'the text goes on under its own column');
  // keep(): at 14 columns `aaaa claude update` would break between the two words of the command.
  assert.deepEqual(term(fake(true, 14)).layout(['aaaa claude update']).split('\n'), ['aaaa claude', 'update']);
  const kept = term(fake(true, 14)).layout([`aaaa ${keep('claude update')}`]);
  assert.deepEqual(kept.split('\n'), ['aaaa', 'claude update']);
  assert.ok(!kept.includes('\ue000'), 'the mark keep() puts in is gone');
  // In a table text's later lines too.
  // At 48 columns the command would break between its words without keep().
  const row = term(fake(true, 48)).layout([{ rows: [['--x', `aaaa bbbb cccc dddd eeee ffff gggg ${keep('claude update')} hhhh`]] }]);
  assert.ok(row.split('\n').length > 1 && row.split('\n').slice(1).some((l) => l.includes('claude update')), row);
  assert.ok(!row.includes('\ue000'), row);
  // 30 columns left for the text keeps the table; 29 puts the text under the name.
  const at30 = term(fake(true, 37)).layout([{ rows: [['--x', 'y']] }]);
  assert.equal(at30, '  --x  y');
  assert.equal(term(fake(true, 36)).layout([{ rows: [['--x', 'y']] }]), '  --x\n      y');
  // Under 30 columns left for the text: each text under its name, further in.
  const narrow = term(fake(true, 40)).layout([{ rows: [['--harden', '설정을 더합니다']] }]).split('\n');
  assert.deepEqual(narrow, ['  --harden', '      설정을 더합니다']);
  // A usage table that narrow: the second line's empty name is no blank line.
  const usage = term(fake(true, 20)).layout([{ indent: 0, gap: 1, rows: [['사용법:', keep('a b')], ['', keep('c d')]] }]).split('\n');
  assert.deepEqual(usage, ['사용법:', '    a b', '    c d']);
  // Piped: every paragraph and table text on one line, even past 100 columns.
  const long = '아주 긴 설명입니다. '.repeat(10).trim();
  const piped = term(fake(false)).layout([long, { rows: [['--x', long]] }]).split('\n');
  assert.deepEqual(piped, [long, '', `  --x  ${long}`]);
});

// The user commands' --help, as an 80- and a 50-column terminal shows it: no line runs past the edge
// (a word or a path longer than the room aside, or a usage command alone on its line), no keep() mark is left, the usage commands
// are whole, and the commands listed below are not cut at these two widths (a command kept but not
// listed, or cut only at another width, is the unit test's keep() case, not checked here).
const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const NOWHERE = { ...process.env, HOME: '/nonexistent-trustbutmask-home', TRUSTBUTMASK_CONFIG: '/nonexistent-trustbutmask-home/c.json', TRUSTBUTMASK_VAULT: 'memory', NO_COLOR: '1' };
for (const file of ['cli.mjs', 'install.mjs', 'update.ts', 'inspector-setup.mjs', 'shadow-setup.mjs', 'judge-setup.mjs', 'dashboard.ts']) {
  test(`${file} --help fits an 80- and a 50-column terminal`, () => {
    const script = fileURLToPath(new URL(`../scripts/${file}`, import.meta.url));
    const p = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8', timeout: 20_000, env: NOWHERE, cwd: tmpdir() });
    assert.equal(p.status, 0, p.stderr);
    const piped = p.stdout;
    for (const cols of [80, 50]) {
      const tty = `--import=data:text/javascript,process.stdout.isTTY=true;process.stdout.columns=${cols}`;
      const r = spawnSync(process.execPath, [tty, script, '--help'], { encoding: 'utf8', timeout: 20_000, env: NOWHERE, cwd: tmpdir() });
      assert.equal(r.status, 0, r.stderr);
      const [usage, ...rest] = r.stdout.trimEnd().split('\n\n');
      assert.ok(!r.stdout.includes('\ue000'), `${cols}: a keep() mark left`);
      // Each usage command (before its options) stays on one line even when longer than the room. HOME
      // is nowhere, so the commands are the npm or node forms. Only install's (`node /…/scripts/install.mjs
      // uninstall`: the folder is not the repo) and, when the clone path is long enough, update's would
      // break at 50 columns; the others fit at both widths, so their keep() is not checked here.
      // Taken from the piped output, where nothing is wrapped. A usage line wider than the room is only
      // such a command alone on it.
      const cmds = piped.split('\n\n')[0].split('\n').map((row) => row.replace(/^(사용법:)? +/, '').split(' [')[0]);
      const bare = usage.split('\n').map((l) => l.replace(/^(사용법:)? +/, ''));
      for (const l of usage.split('\n')) assert.ok(width(l) <= cols || cmds.includes(l.replace(/^(사용법:)? +/, '')), `${cols}: ${l}`);
      for (const cmd of cmds) {
        // That line holds the command alone or with its options: `uninstall`'s line holding the same path
        // further on does not stand for `install`'s.
        const held = bare.some((l) => l === cmd || l.startsWith(`${cmd} [`));
        assert.ok(held, `${cols}: ${cmd} cut in\n${usage}`);
      }
      // A wider line is one word or path alone (wrap puts it there): no space left once the repo path,
      // which may hold spaces, is taken out.
      for (const l of rest.join('\n').split('\n')) assert.ok(width(l) <= cols || !l.trim().split(REPO).join('').includes(' '), `${cols}: ${l}`);
      for (const cmd of ['claude update', 'install --help', 'systemd --user', 'npm run inspector-setup']) {
        if (r.stdout.replace(/\s+/g, ' ').includes(cmd)) assert.ok(r.stdout.includes(cmd), `${cols}: ${cmd} cut`);
      }
    }
  });
}
