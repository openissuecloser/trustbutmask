// Config checks shared by the server and scripts (src/config.ts), and the allow-regex warning.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkConfig, readConfig, readTeamFiles, resolvePort, teamDetector, withTeam } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import { ConfigError } from '../src/error-text.ts';
import { contextLookaround } from '../src/patterns.ts';
import { checkSettings, configFile, onScreen } from '../src/settings.ts';
import { refusedEntry, twoByteOnlyEntry } from './regex-limit.ts';
import { tempDir } from './tmp.ts';

test('config: unknown keys, wrong types and bad ports are rejected with the path', () => {
  const bad: [unknown, RegExp][] = [
    [{ dictonary: ['x'] }, /모르는 키입니다: "dictonary"/],
    [{ $schema: 'x' }, /모르는 키/],
    [{ allowBinary: 'false' }, /allowBinary/],
    [{ requireRequestToken: 'false' }, /"requireRequestToken"은 true나 false/],
    [{ port: 0 }, /port/],
    [{ port: '8787' }, /port/],
    [{ domains: 'acme.example.net' }, /domains/],
    [{ allow: [{ pattern: 'x', regex: 'true' }] }, /allow 항목이 잘못됐습니다/],
    [[], /JSON 객체/],
  ];
  for (const [c, re] of bad) assert.throws(() => checkConfig(c, '/cfg.json'), (e: Error) => re.test(e.message) && e.message.startsWith('/cfg.json:'), JSON.stringify(c));
  assert.doesNotThrow(() => checkConfig({ port: 8788, upstream: 'https://x', dictionary: ['a', { pattern: 'b\\d', regex: true }], allow: [], domains: ['acme.example.net'], allowBinary: false, requireRequestToken: false }, 'p'));
});

test('readConfig: missing file is defaults, malformed JSON names the file', () => {
  const dir = tempDir('trustbutmask-cfg-');
  assert.deepEqual(readConfig(join(dir, 'none.json')), {});
  writeFileSync(join(dir, 'bad.json'), '{"port": 8787,}');
  assert.throws(() => readConfig(join(dir, 'bad.json')), (e: Error) => e.message.startsWith(join(dir, 'bad.json')));
});

test('readConfig: a link to a file that is gone, or a folder that cannot be entered, is not a missing file', () => {
  // existsSync is false for both, and the proxy started on the defaults: no terms, no domains, no word of it.
  const dir = tempDir('trustbutmask-cfg-');
  const link = join(dir, 'config.json');
  symlinkSync(join(dir, 'dotfiles', 'config.json'), link); // the folder it points into is not there (yet)
  assert.throws(() => readConfig(link), (e: Error) => e instanceof ConfigError && e.message.startsWith(`${link}: `));
  // the target there: read through the link
  mkdirSync(join(dir, 'dotfiles'));
  writeFileSync(join(dir, 'dotfiles', 'config.json'), '{"domains": ["acme.example.net"]}');
  assert.deepEqual(readConfig(link), { domains: ['acme.example.net'] });
  // a parent folder that is not there at all is still a missing file
  assert.deepEqual(readConfig(join(dir, 'none', 'config.json')), {});

  if (process.getuid?.() === 0) return; // root enters any folder
  const closed = join(dir, 'closed');
  mkdirSync(closed);
  writeFileSync(join(closed, 'config.json'), '{"domains": ["acme.example.net"]}');
  chmodSync(closed, 0o000);
  try {
    assert.throws(() => readConfig(join(closed, 'config.json')), (e: Error) => e instanceof ConfigError && e.message.startsWith(`${join(closed, 'config.json')}: `));
  } finally {
    chmodSync(closed, 0o700);
  }
});

test('resolvePort: empty env is unset; only decimal 1-65535', () => {
  assert.equal(resolvePort(undefined, {}), 9608);
  assert.equal(resolvePort('', { port: 9000 }), 9000);
  assert.equal(resolvePort('8788', { port: 9000 }), 8788);
  for (const v of ['0', '65536', '0x2253', '8787.0', '1e3', ' 8787', 'abc']) assert.throws(() => resolvePort(v, {}), /TRUSTBUTMASK_PORT/, v);
});

test('malformed JSON in the config, a shared file or the file the page saves names where, never the text around it', () => {
  const dir = tempDir('trustbutmask-cfg-');
  // A term next to the mistake: Node quotes the text around where it failed.
  const term = 'Proj' + 'ectFal' + 'con';
  const cases = [
    `{"dictionary": ["${term}" Acme]}`, // "Unexpected token": the text around it, no position
    `{"dictionary": ["${term}"\n  "Acme"]}`, // with a line and column
  ];
  for (const [i, raw] of cases.entries()) {
    const path = join(dir, `bad${i}.json`);
    writeFileSync(path, raw);
    for (const read of [() => readConfig(path), () => readTeamFiles([path]), () => configFile(path).read()]) {
      assert.throws(read, (e: Error) => e.message.includes(path) && !e.message.includes(term.slice(4, 10)) && !e.message.includes('Acme') && /JSON 문법이 틀렸습니다/.test(e.message), `${i} ${read}`);
    }
  }
  // Where: Node's line and column, or worked out from its quote when it gives none.
  assert.throws(() => readConfig(join(dir, 'bad1.json')), /2번째 줄 3번째 글자/);
  assert.throws(() => readConfig(join(dir, 'bad0.json')), /1번째 줄 33번째 글자/);
  const more: [string, RegExp][] = [
    ['{\n  "dictionary": [\n    "' + term + '",\n  ]\n}\n', /4번째 줄 3번째 글자/], // a trailing comma
    ['\ufeff{"dictionary": ["' + term + '"]}', /BOM/],
    ['', /비었습니다/],
    ['{"dictionary": ["' + term + '"', /1번째 줄 \d+번째 글자|중간에 끝났으니/],
  ];
  for (const [i, [raw, re]] of more.entries()) {
    const path = join(dir, `more${i}.json`);
    writeFileSync(path, raw);
    for (const read of [() => readConfig(path), () => readTeamFiles([path]), () => configFile(path).read()]) {
      assert.throws(read, (e: Error) => re.test(e.message) && !e.message.includes(term.slice(4, 10)), `${i} ${read}`);
    }
  }
  // Not a parse error: a file that cannot be read says so as before.
  assert.throws(() => readTeamFiles([join(dir, 'none.json')]), /ENOENT/);
});

test('config: an entry too large to run as a regex is refused at start and on save, by its place; one that runs is kept', () => {
  const at = (n: number, s = 'x') => s.repeat(Math.ceil(n / s.length)).slice(0, n);
  // Each compiles, and failed every request: a literal run past V8's limit, and under the u flag
  // far shorter patterns ("." or a class repeated), whose length depends on the CPU (regex-limit.ts).
  const dots = refusedEntry('.');
  const letters = refusedEntry('\\p{L}', 'allow');
  const refused: [object, RegExp][] = [
    [{ dictionary: ['Acme', at(40000)] }, /^dictionary의 2번째 항목\(40000자\)이 너무 커서/],
    [{ dictionary: [{ pattern: dots, regex: true }] }, new RegExp(`^dictionary의 1번째 항목\\(${dots.length}자\\)`)],
    [{ allow: [{ pattern: letters, regex: true }] }, new RegExp(`^allow의 1번째 항목\\(${letters.length}자\\)`)],
    [{ allow: [{ pattern: refusedEntry('(?i:\\p{L})', 'allow'), regex: true }] }, /^allow의 1번째 항목/],
  ];
  // Runs on one-byte text, fails on two-byte text only: refused too (where this CPU has such a length).
  const twoByte = twoByteOnlyEntry('.');
  if (twoByte) refused.push([{ dictionary: [{ pattern: twoByte, regex: true }] }, new RegExp(`^dictionary의 1번째 항목\\(${twoByte.length}자\\)`)]);
  for (const [c, re] of refused) {
    const what = JSON.stringify(c).slice(0, 40);
    assert.throws(() => new Detector(c), (e: Error) => e instanceof ConfigError && re.test(e.message) && !/xxxxxxxx|\.\.\.\.|p\{L\}/.test(e.message), what);
    // The page names the lists as it shows them.
    assert.throws(() => checkSettings(c), (e: Error) => e instanceof ConfigError && /^(마스킹할 단어|마스킹 예외)의 \d번째 항목/.test(e.message), what);
  }
  // Merged with shared entries, an own entry keeps its own place (own duplicates are not dropped).
  const huge = { pattern: dots, regex: true };
  const merged = withTeam({ dictionary: ['ab', 'ab', huge] }, [{ path: 't', dictionary: ['ab', 'Falcon'], domains: [], allow: [] }]);
  assert.throws(() => new Detector(merged), (e: Error) => e.message.startsWith('dictionary의 3번째 항목'));
  // A shared file's entry is refused by its file and its place there, not its place among the merged lists.
  const dir = tempDir('trustbutmask-team-');
  const team = join(dir, 'team.json');
  writeFileSync(team, JSON.stringify({ dictionary: ['Acme', { pattern: dots, regex: true }] }));
  // Read without compiling (the settings page reads the shared files each time); refused when merged.
  const files = readTeamFiles([team]);
  assert.throws(() => teamDetector({ dictionary: ['Bolt', 'Cobalt'] }, files), (e: Error) => e instanceof ConfigError && e.message === `include ${team}: dictionary의 2번째 항목(${dots.length}자)이 너무 커서 정규식으로 돌릴 수 없습니다. 짧게 줄이거나 여러 항목으로 나누세요.`);
  // An own entry: its place in the own list, before any shared file is tried.
  assert.throws(() => teamDetector({ dictionary: ['Bolt', at(40000)] }, files), (e: Error) => e instanceof ConfigError && e.message.startsWith('dictionary의 2번째 항목(40000자)'));
  writeFileSync(team, JSON.stringify({ allow: [{ pattern: '(', regex: true }] }));
  assert.throws(() => teamDetector({}, readTeamFiles([team])), (e: Error) => e instanceof ConfigError && e.message.startsWith(`include ${team}: allow 정규식`));
  // On the page, a shared file's refusal names the list as the page does too, after the file.
  assert.equal(onScreen(new ConfigError(`include ${team}: dictionary의 2번째 항목(2000자)이 너무 커서 돌릴 수 없습니다.`)).message, `include ${team}: 마스킹할 단어의 2번째 항목(2000자)이 너무 커서 돌릴 수 없습니다.`);
  assert.equal(onScreen(new ConfigError('allow 정규식 "(" 이(가) 잘못됐습니다')).message, '마스킹 예외 정규식 "(" 이(가) 잘못됐습니다.');
  assert.throws(() => new Detector({ domains: [`${at(250, 'a')}.com`] }), /도메인 모양이 아닙니다: a{20}…\(254자\)/);
  // Long as written only: marks IDNA drops (U+034F) leave a short xn-- form.
  assert.throws(() => new Detector({ domains: [`ex${at(300, '͏')}ample.com`] }), /도메인 모양이 아닙니다: .*\(311자\)/);
  // What ran before still runs: a long plain term, the characters that grow most in case and
  // Unicode forms, a long repeat. On a one-byte and a two-byte text. A literal allow entry is
  // looked up, never compiled: any length.
  const terms = [at(30000), at(3000, '.'), at(3000, 'ﬃ'), at(3000, 'ᾂ'), at(3000, 'ΐ'), at(3000, '한')];
  const regex = { pattern: 'x{100000}', regex: true };
  const d = new Detector({ dictionary: [...terms, regex], allow: [regex, at(60000)], domains: [`${at(249, 'a')}.com`] });
  for (const text of ['plain text', 'plain 한 text']) assert.deepEqual(d.detect(text), [], text);
  assert.deepEqual(d.detect(`a ${terms[3]} b`).map((h) => h.kind), ['DICT']);
});

test('contextLookaround: lookbehind at the start or lookahead closing at the end', () => {
  for (const p of ['(?<=ID:)\\d+', '(?<!x)a', 'a(?=b)', 'a(?!b)']) assert.ok(contextLookaround(p), p);
  for (const p of ['(?!qa-admin)qa\\w+', '(?=.*\\d)\\w+', 'a(?=b)c', 'a\\(?=b\\)', '[(?=]x', 'a[)](?=b)x', '(?<n>a)']) assert.ok(!contextLookaround(p), p);
});
