// The screen text tables (docs/i18n.md "문구 표"): every t('…') names a key of the table, every key is
// used, and no Korean is left in code outside the tables (comments and regex literals aside), so a
// later English table covers everything a user sees.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as koServer from '../hooks/text-ko.mjs';
import * as enServer from '../hooks/text-en.mjs';
import { INSTALL_RUNS } from '../src/proxy.ts';

const ROOT = join(import.meta.dirname, '..');
const ko = koServer.default;
/** The server's tables (hooks/text-*.mjs) and the dashboard page's (src/dashboard/text-*.js), by language. */
const SERVER = { ko: koServer, en: enServer };
type Page = Record<string, unknown>;
const pageTable = (lang: 'ko' | 'en') => runInNewContext(`${readFileSync(join(ROOT, `src/dashboard/text-${lang}.js`), 'utf8')}\n;TEXT`) as Page;
const SCANNED = ['src', 'hooks', 'scripts'];
const CODE = /\.(?:ts|mjs|js)$/;
const HANGUL = /[ㄱ-ㆎ가-힣]/;

/** Files of the scanned folders, repo-relative with forward slashes. */
function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...files(rel));
    else out.push(rel);
  }
  return out;
}
const ALL = SCANNED.flatMap(files);

// Never moved: the tables themselves, the files of Korean detection words (place names, keywords: what
// is matched, not shown), and the developer tools (their output is for whoever maintains TrustButMask,
// docs/i18n.md "옮기지 않는 것").
const EXCLUDED = [
  'hooks/text-ko.mjs',
  'src/dashboard/text-ko.js',
  'src/korea.ts',
  'src/kr-address.ts',
  'scripts/bench/',
  'scripts/benchmark.ts',
  'scripts/binary-eval/',
  'scripts/binary-eval.ts',
  'scripts/build-icons.mjs',
  'scripts/en-docs.ts',
  'scripts/ci-linux-service.mjs',
  'scripts/fp-scan.ts',
  'scripts/leak-test.ts',
  'scripts/ner-eval/',
  'scripts/redos-scan.ts',
  'scripts/regex-check.ts',
  'scripts/secret-scan.mjs',
  'scripts/typecheck.ts',
  'scripts/variants.ts',
  'scripts/verify.ts',
];

// Not moved yet (docs/i18n.md 단계 3): taken off this list as each surface moves to the table. A file
// whose detection words are written as strings keeps them, with `// i18n-ignore` on those lines.
const PENDING: string[] = [];

const listed = (list: string[], f: string) => list.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p));

// Keywords after which a slash starts a regex literal rather than dividing.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);

/**
 * The source with comments and regex literals blanked (newlines kept, so line numbers hold): what is
 * left of Korean is in strings, template literals or code. Enough of JS/TS for this repo's files, not
 * a parser: a slash is a regex after an operator, an opening bracket, a keyword or the start.
 */
function stripCommentsAndRegex(src: string): string {
  const out = src.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  let prev = ''; // the last significant token: a punctuation character or a word
  const braces: ('code' | 'template')[] = []; // what each open { belongs to: code, or a template's ${
  const skipString = (q: string) => {
    i++;
    while (i < src.length && src[i] !== q && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
    i++;
  };
  // From inside a template literal up to its end or the next ${ (true when it stopped at ${).
  const skipTemplate = (): boolean => {
    while (i < src.length) {
      if (src[i] === '\\') i += 2;
      else if (src[i] === '`') return (i++, false);
      else if (src[i] === '$' && src[i + 1] === '{') return ((i += 2), true);
      else i++;
    }
    return false;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? src.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && (prev === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || BEFORE_REGEX.has(prev))) {
      const start = i++;
      let inClass = false;
      while (i < src.length && src[i] !== '\n') {
        if (src[i] === '\\') i += 2;
        else if (src[i] === '[') (inClass = true), i++;
        else if (src[i] === ']') (inClass = false), i++;
        else if (src[i] === '/' && !inClass) break;
        else i++;
      }
      i++;
      while (/[a-z]/.test(src[i] ?? '')) i++;
      blank(start, i);
      prev = 'regex';
    } else if (c === "'" || c === '"') {
      skipString(c);
      prev = 'string';
    } else if (c === '`') {
      i++;
      if (skipTemplate()) braces.push('template'), (prev = '{');
      else prev = 'string';
    } else if (c === '{') {
      braces.push('code');
      i++;
      prev = '{';
    } else if (c === '}') {
      i++;
      if (braces.pop() === 'template') {
        if (skipTemplate()) braces.push('template'), (prev = '{');
        else prev = 'string';
      } else prev = '}';
    } else if (/[A-Za-z0-9_$]/.test(c)) {
      const m = /^[A-Za-z0-9_$]+/.exec(src.slice(i, i + 64))!;
      prev = m[0];
      i += m[0].length;
    } else if (/\s/.test(c)) {
      i++;
    } else {
      prev = c;
      i++;
    }
  }
  return out.join('');
}

/** Lines of `file` still holding Korean outside comments, regex literals and `// i18n-ignore` lines. */
function koreanLines(file: string): number[] {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const original = src.split('\n');
  const stripped = (file.endsWith('.html') ? src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' ')) : stripCommentsAndRegex(src)).split('\n');
  const lines: number[] = [];
  stripped.forEach((l, n) => {
    if (HANGUL.test(l) && !original[n].includes('i18n-ignore')) lines.push(n + 1);
  });
  return lines;
}

test('i18n: the comment and regex stripping keeps strings and templates, blanks the rest', () => {
  const s = stripCommentsAndRegex;
  const kept = (src: string) => HANGUL.test(s(src));
  assert.equal(kept('const a = 1; // 주석'), false);
  assert.equal(kept('/* 주석\n 둘째 줄 */ x()'), false);
  assert.equal(kept("const re = /비밀번호|암호/u;"), false);
  assert.equal(kept("if (/[/가]/.test(x)) y();"), false);
  assert.equal(kept("return /한글/.test(x);"), false);
  assert.equal(kept("const a = '한글';"), true);
  assert.equal(kept('const a = "한글";'), true);
  assert.equal(kept('const a = `x ${y} 한글`;'), true);
  assert.equal(kept('const a = `x ${f({ k: 1 })} ${`안 ${z}`}`;'), true);
  // A regex right after ${ is a regex, not a division (nor, with its \/\/, a comment hiding the rest).
  assert.equal(kept('const a = `${/https?:\\/\\//.test(u) ? 1 : 2} 한글`;'), true);
  assert.equal(kept('const a = `${/한글/.test(u)}`;'), false);
  assert.equal(kept('const a = b / c; // 나누기 뒤 주석'), false);
  assert.equal(kept("const a = b / c / '한글'.length;"), true);
  // A division is not taken for a regex: the string after it is still seen.
  assert.equal(kept("const a = (b) / 2; const k = '한글';"), true);
  // Lines stay where they were.
  assert.equal(s('a\n// 주석\nb').split('\n').length, 3);
});

test('i18n: every t() in the code names a key of the Korean table, and every key is used', () => {
  const used = new Set<string>();
  const bad: string[] = [];
  for (const f of ALL.filter((f) => CODE.test(f))) {
    const src = stripCommentsAndRegex(readFileSync(join(ROOT, f), 'utf8'));
    // i18n.mjs itself: its calls count (languageNote), its own definition of t is no call.
    const own = f === 'hooks/i18n.mjs';
    if (!own && !src.includes('i18n.mjs')) continue;
    // One shape only, so every call is seen: no alias, namespace or dynamic import.
    if (!own && (!/^import \{ (?:\w+, )*t(?:, \w+)* \} from '(?:\.\/|(?:\.\.\/)+hooks\/)i18n\.mjs';$/m.test(src) || /i18n\.mjs['"]\)/.test(src) || (src.match(/i18n\.mjs/g) ?? []).length !== 1)) {
      bad.push(`${f}: import t as \`import { t } from '…/i18n.mjs';\` (other names beside it, none renamed) and nothing else from it`);
      continue;
    }
    // Not an escape in a string or template (\t( in a regex source: a tab, then a group).
    for (const m of src.matchAll(/(?<![\w$.\\])t\(\s*(?:'([^']*)')?/g)) {
      if (m[1] === undefined) {
        if (!own) bad.push(`${f}: t() without a quoted key`);
      }
      else if (!(m[1] in ko)) bad.push(`${f}: no text for ${m[1]}`);
      else used.add(m[1]);
    }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(Object.keys(ko).filter((k) => !used.has(k)), [], 'keys no code uses');
});

test('i18n: the Korean table holds text or functions making it', () => {
  for (const [k, v] of Object.entries(ko)) assert.ok(typeof v === 'string' || typeof v === 'function', k);
});

test('i18n: no Korean outside the tables, but in the files not moved yet', () => {
  const left: string[] = [];
  const done: string[] = [];
  for (const f of ALL.filter((f) => CODE.test(f) || f.endsWith('.html'))) {
    if (listed(EXCLUDED, f)) continue;
    const lines = koreanLines(f);
    if (listed(PENDING, f)) {
      if (lines.length === 0) done.push(f);
    } else if (lines.length) left.push(`${f}:${lines.join(',')}`);
  }
  assert.deepEqual(left, [], 'Korean outside the table: move it to hooks/text-ko.mjs, or mark a detection word // i18n-ignore');
  assert.deepEqual(done, [], 'no Korean left: take it off PENDING');
  for (const p of [...EXCLUDED, ...PENDING]) assert.ok(ALL.some((f) => listed([p], f)), `${p} is not there`);
});

test('i18n: the table and what loads it parse without the newer regex syntax, so check-node.mjs can say to upgrade', (t) => {
  // check-node.mjs loads term.mjs, hooks/i18n.mjs and the table: a regex modifier group or a
  // duplicate group name there would be a SyntaxError on an old Node before the check runs.
  // A newer V8 drops the switch once the feature ships for good (Node 27): use the ones this one has.
  const v8 = spawnSync(process.execPath, ['--v8-options'], { encoding: 'utf8' }).stdout;
  const all = ['--no-js-regexp-modifiers', '--no-js-regexp-duplicate-named-groups'];
  const flags = all.filter((f) => v8.includes(`--${f.slice('--no-'.length)} `));
  // Node 24 and 26 have both: not finding them there means this lookup broke, not that the switch went.
  if (Number(process.versions.node.split('.')[0]) < 27) assert.deepEqual(flags, all, 'node --v8-options does not list the regex switches');
  if (flags.length < all.length) t.diagnostic(`this Node has no ${all.filter((f) => !flags.includes(f)).join(', ')}`);
  if (flags.length === 0) return t.skip('this Node cannot turn the newer regex syntax off');
  const url = new URL('../scripts/check-node.mjs', import.meta.url).href;
  const r = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', `await import(${JSON.stringify(url)}); console.log('loaded')`], { encoding: 'utf8' });
  assert.equal(r.stdout, 'loaded\n', r.stderr);
});

test('i18n: every t() in the dashboard page names a key of its Korean table, and every key is used', () => {
  // A plain script, as the browser loads it: TEXT is its one global.
  const table = runInNewContext(`${readFileSync(join(ROOT, 'src/dashboard/text-ko.js'), 'utf8')}\n;TEXT`) as Record<string, unknown>;
  // Text, a function making it, or parts (app.js rich: a string, or a one-item array shown as code).
  const part = (p: unknown) => typeof p === 'string' || (Array.isArray(p) && p.length === 1 && typeof p[0] === 'string');
  for (const [k, v] of Object.entries(table)) assert.ok(typeof v === 'string' || typeof v === 'function' || (Array.isArray(v) && v.every(part)), k);
  const src = stripCommentsAndRegex(readFileSync(join(ROOT, 'src/dashboard/app.js'), 'utf8'));
  const used = new Set<string>();
  const bad: string[] = [];
  // Not its own definition (function t(key, ...args)). fillText takes index.html's keys, checked below.
  const PAGE_KEYS = ['t(node.dataset.t)', 't(node.getAttribute(`data-t-${attr}`))'];
  for (const m of src.matchAll(/(?<![\w$.\\]|function )t\(\s*(?:'([^']*)')?/g)) {
    if (PAGE_KEYS.some((call) => src.startsWith(call, m.index))) continue;
    if (m[1] === undefined) bad.push('t() without a quoted key');
    else if (!Object.hasOwn(table, m[1])) bad.push(`no text for ${m[1]}`);
    else used.add(m[1]);
  }
  // index.html's words (app.js fillText): data-t, and the two attributes it fills, whose text is one string
  const html = readFileSync(join(ROOT, 'src/dashboard/index.html'), 'utf8');
  for (const m of html.matchAll(/ data-t-(?!(?:aria-label|placeholder)=)[\w-]+=/g)) bad.push(`fillText does not fill ${m[0].trim()} (index.html)`);
  for (const m of html.matchAll(/ data-t(-aria-label|-placeholder)?="([^"]*)"/g)) {
    if (!Object.hasOwn(table, m[2])) bad.push(`no text for ${m[2]} (index.html)`);
    else if (m[1] && typeof table[m[2]] !== 'string') bad.push(`${m[2]} is an attribute's text, not one string (index.html)`);
    else used.add(m[2]);
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(Object.keys(table).filter((k) => !used.has(k)), [], 'keys app.js does not use');
});

for (const lang of ['ko', 'en'] as const) {
  test(`i18n: the dashboard table names the kinds, the unclean reasons and the install command as the server table does (${lang})`, () => {
    const { KIND_NAMES, UNCLEAN, installAt, default: server } = SERVER[lang];
    const page = pageTable(lang) as Record<string, (...a: unknown[]) => string>;
    const kinds = [...(/export type Kind = ([^;\n]*)/.exec(readFileSync(join(ROOT, 'src/detect.ts'), 'utf8'))?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
    assert.ok(kinds.length > 20 && kinds.includes('IP'), 'src/detect.ts Kind not found');
    // Every kind but the old IP by one name; IP as the 보호할 유형 switch names it (the dashboard's own name for it says it is old).
    assert.deepEqual(Object.keys(KIND_NAMES).sort(), kinds.filter((k) => k !== 'IP').sort());
    for (const k of kinds) {
      if (k !== 'IP') assert.equal(page['kind.name'](k), KIND_NAMES[k as keyof typeof KIND_NAMES], k);
      // The switch's name, as a saved change says it; under its group's title the same name, or its
      // end where the title already says the country (미국 사회보장번호 under 미국, Korean resident ID under Korea).
      const name = (server['kind.skipName'] as (kind: string) => string)(k);
      assert.ok((page['change.skipOff'] as unknown as (kinds: string[]) => string)([k]).endsWith(`: ${name}`), k);
      const label = page['skip.label'](k);
      assert.ok(label === name || (label.length > 3 && name.toLowerCase().endsWith(` ${label.toLowerCase()}`)), `${k}: ${label}`);
    }
    for (const [code, why] of Object.entries(UNCLEAN)) assert.ok(page['reason.unclean'](code).includes(why), code);
    assert.ok(page['reason.tokenMissingFix'](true).includes(installAt(INSTALL_RUNS.cli)));
    assert.ok(page['reason.tokenMissingFix'](false).includes(installAt(INSTALL_RUNS.repo)));
  });
}

/** What a value is: text, a function making it, or parts (the dashboard's: text and code). */
const shape = (v: unknown) => (typeof v === 'function' ? 'function' : Array.isArray(v) ? 'parts' : typeof v);

test('i18n: the English tables have the Korean tables\' keys, in the same order, each the same kind of value', () => {
  const pairs: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ['hooks/text-*.mjs', koServer.default, enServer.default],
    ['src/dashboard/text-*.js', pageTable('ko'), pageTable('en')],
  ];
  for (const [name, k, e] of pairs) {
    assert.deepEqual(Object.keys(e), Object.keys(k), `${name}: keys`);
    const differ = Object.keys(k).filter((key) => shape(k[key]) !== shape(e[key]));
    assert.deepEqual(differ, [], `${name}: a string, function or parts in one language and not the other`);
  }
  for (const name of Object.keys(koServer)) assert.ok(name in enServer, `hooks/text-en.mjs does not export ${name}`);
});

test('i18n: a function that makes Korean text from some arguments makes English text from them too', () => {
  // Not every caller's arguments (the tests of each surface run the Korean ones, and the English ones
  // ran with the default language set to en before merging, docs/i18n.md 단계 4): plain arguments
  // most functions take, so a function that breaks on them in English only shows.
  const probes: unknown[][] = [[], ['x'], [0], [1], [2], [true], [false], ['x', 'y'], [1, 2], [['x']], [['x', 'y']], ['x', 1], [1, 'x'], ['x', true], ['x', false], [true, true], [false, false]];
  const tables: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ['hooks/text-*.mjs', koServer.default, enServer.default],
    ['src/dashboard/text-*.js', pageTable('ko'), pageTable('en')],
  ];
  const bad: string[] = [];
  const outcome = (f: unknown, args: unknown[]) => {
    try {
      const r = (f as (...a: unknown[]) => unknown)(...args);
      return r === undefined ? 'undefined' : typeof r === 'string' || Array.isArray(r) ? 'text' : typeof r;
    } catch {
      return 'throws';
    }
  };
  for (const [name, k, e] of tables) {
    for (const key of Object.keys(k)) {
      if (typeof k[key] !== 'function' || typeof e[key] !== 'function') continue;
      for (const args of probes) {
        const a = outcome(k[key], args);
        const b = outcome(e[key], args);
        if (a === 'text' && b !== 'text') bad.push(`${name} ${key}(${JSON.stringify(args).slice(1, -1)}): Korean makes text, English ${b}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
