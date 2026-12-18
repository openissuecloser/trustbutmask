// The screen language (hooks/i18n.mjs, docs/i18n.md "언어 설정"): the state folder's language file,
// else Korean for a folder with install records, else the fallback (a test's TRUSTBUTMASK_TEST_LANGUAGE,
// else the OS language). And what writes it (writeLanguage, `trustbutmask language`).

import { inLanguage } from './language.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chosenLanguage, inLanguage as inLanguageNow, language, languageNote, osLanguage, t, useLanguageSource, writeLanguage } from '../hooks/i18n.mjs';

function withState(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'tbm-lang-'));
  try {
    fn(dir);
  } finally {
    useLanguageSource({ stateDir: null, fallback: () => 'ko' });
    rmSync(dir, { recursive: true, force: true });
  }
}

test('language: the file decides, read again when it changes; a bad or missing one falls back', () => {
  withState((dir) => {
    useLanguageSource({ stateDir: dir, fallback: () => 'en' });
    assert.equal(language(), 'en', 'no file, no records: the fallback');
    const file = join(dir, 'language');
    writeFileSync(file, 'ko\n');
    assert.equal(language(), 'ko');
    writeFileSync(file, 'en');
    utimesSync(file, new Date(), new Date(Date.now() + 5000)); // a later mtime, as a real change would give
    assert.equal(language(), 'en', 'changed while running');
    writeFileSync(file, 'fr');
    utimesSync(file, new Date(), new Date(Date.now() + 10000));
    assert.equal(language(), 'en', 'not ko/en: the fallback');
  });
});

test('language: install records without a file mean Korean (installed before there was a choice)', () => {
  withState((dir) => {
    writeFileSync(join(dir, 'installed-run.json'), '{}');
    useLanguageSource({ stateDir: dir, fallback: () => 'en' });
    assert.equal(language(), 'ko');
    writeFileSync(join(dir, 'language'), 'en');
    assert.equal(language(), 'en', 'the file still wins');
  });
  withState((dir) => {
    mkdirSync(join(dir, 'models'));
    writeFileSync(join(dir, 'vault.bin'), '');
    useLanguageSource({ stateDir: dir, fallback: () => 'en' });
    assert.equal(language(), 'en', 'other files are not install records');
  });
});

test('language: a state folder that cannot be read gives Korean, not remembered; a language "file" that is a folder falls back', () => {
  withState((dir) => {
    const state = join(dir, 'state');
    writeFileSync(state, ''); // a file where the folder should be: reading it fails with ENOTDIR
    useLanguageSource({ stateDir: state, fallback: () => 'en' });
    assert.equal(language(), 'ko', 'cannot tell: Korean, the language of every user before the choice');
    rmSync(state);
    mkdirSync(state);
    assert.equal(language(), 'en', 'asked again once it can be read');
    mkdirSync(join(state, 'language'));
    assert.equal(language(), 'en', 'not a plain file: as if there were none');
  });
});

test('language: a file written through a new file and rename is seen at the same size and mtime; a long file is not read', () => {
  withState((dir) => {
    useLanguageSource({ stateDir: dir, fallback: () => 'en' });
    const file = join(dir, 'language');
    const at = new Date(Date.now() - 60_000);
    // How the writers are to write it (docs/i18n.md): the new file exists beside the old one, so it has
    // another inode. The same mtime stands for a write within one coarse tick; ctime is not relied on
    // (it can tick as coarsely as the mtime, as on Linux before 6.13).
    const write = (value: string) => {
      writeFileSync(`${file}.tmp`, value);
      utimesSync(`${file}.tmp`, at, at);
      renameSync(`${file}.tmp`, file);
    };
    write('ko');
    assert.equal(language(), 'ko');
    write('en');
    assert.equal(language(), 'en');
    writeFileSync(file, `ko${' '.repeat(100)}`);
    assert.equal(language(), 'en', 'longer than a value: as if there were none');
  });
});

test('language: a language file or state folder without read permission gives Korean, not remembered', { skip: process.getuid?.() === 0 || process.platform === 'win32' }, () => {
  withState((dir) => {
    useLanguageSource({ stateDir: dir, fallback: () => 'en' });
    const file = join(dir, 'language');
    writeFileSync(file, 'en');
    chmodSync(file, 0o000);
    assert.equal(language(), 'ko', 'cannot read the file');
    chmodSync(file, 0o600);
    assert.equal(language(), 'en', 'read once it can be');
    rmSync(file);
    chmodSync(dir, 0o300); // can reach a file by name, cannot list the folder
    try {
      assert.equal(language(), 'ko', 'cannot list the folder');
    } finally {
      chmodSync(dir, 0o700);
    }
    assert.equal(language(), 'en', 'asked again once it can be listed');
  });
});

test('language: t() makes the text in the language now', () => {
  const ko = t('server.noArgs');
  const en = inLanguage('en', () => t('server.noArgs'));
  assert.notEqual(ko, en);
  assert.equal(t('server.noArgs'), ko, 'back to Korean after');
});

test('language: without a file or records, TRUSTBUTMASK_TEST_LANGUAGE picks, else the OS language', () => {
  const home = mkdtempSync(join(tmpdir(), 'tbm-lang-home-'));
  try {
    const url = new URL('../hooks/i18n.mjs', import.meta.url).href;
    // macOS reads its language list (by full path, whatever PATH and HOME are), so there LANG does not
    // count and the OS language is this machine's; elsewhere LANG stands for it.
    // Asked with the child's variables, so a Mac whose list cannot be read falls back to them too.
    const os = (extra: Record<string, string>) => osLanguage({ env: extra });
    const run = (extra: Record<string, string>) => {
      const env: Record<string, string> = { HOME: home, PATH: '', ...extra };
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const { language } = await import(${JSON.stringify(url)}); console.log(language())`], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    assert.equal(run({ LANG: 'ko_KR.UTF-8' }), os({ LANG: 'ko_KR.UTF-8' }));
    assert.equal(run({ LANG: 'C.UTF-8' }), os({ LANG: 'C.UTF-8' }));
    assert.equal(run({}), os({}), 'nothing set: English (on macOS, its list)');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'en', LANG: 'ko_KR.UTF-8' }), 'en');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'ko', LANG: 'C.UTF-8' }), 'ko');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'xx', LANG: 'ko_KR.UTF-8' }), os({ LANG: 'ko_KR.UTF-8' }), 'not ko/en: the OS');
    mkdirSync(join(home, '.local', 'state', 'trustbutmask'), { recursive: true });
    writeFileSync(join(home, '.local', 'state', 'trustbutmask', 'installed-run.json'), '{}');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'en' }), 'ko', 'the variable stands only for the OS language: records still win');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('osLanguage: macOS first preferred language, else LC_ALL, LC_MESSAGES, LANG; ko only when it starts with ko', () => {
  const none = () => undefined;
  assert.equal(osLanguage({ platform: 'darwin', env: { LANG: 'en_US.UTF-8' }, apple: () => 'ko-KR' }), 'ko', 'macOS: its list, not LANG');
  assert.equal(osLanguage({ platform: 'darwin', env: { LANG: 'ko_KR.UTF-8' }, apple: () => 'en-KR' }), 'en');
  assert.equal(osLanguage({ platform: 'darwin', env: { LANG: 'ko_KR.UTF-8' }, apple: none }), 'ko', 'list unreadable: the variables');
  assert.equal(osLanguage({ platform: 'linux', env: { LANG: 'en_US.UTF-8' }, apple: () => 'ko' }), 'en', 'Linux never asks defaults');
  assert.equal(osLanguage({ platform: 'linux', env: { LC_ALL: 'ko_KR.UTF-8', LANG: 'en_US.UTF-8' }, apple: none }), 'ko', 'LC_ALL first');
  assert.equal(osLanguage({ platform: 'linux', env: { LC_ALL: '', LC_MESSAGES: 'ko_KR', LANG: 'C' }, apple: none }), 'ko', 'an empty value is not set');
  for (const v of ['ko', 'ko_KR', 'ko-KR', 'ko.UTF-8', 'ko@x', 'KO_kr']) assert.equal(osLanguage({ platform: 'linux', env: { LANG: v }, apple: none }), 'ko', v);
  for (const v of ['C', 'POSIX', 'C.UTF-8', 'kok_IN', 'en_KR.UTF-8', '']) assert.equal(osLanguage({ platform: 'linux', env: { LANG: v }, apple: none }), 'en', v);
  assert.equal(osLanguage({ platform: 'linux', env: {}, apple: none }), 'en');
});

test('osLanguage: on macOS reads defaults when there is one', { skip: process.platform !== 'darwin' && 'macOS only' }, () => {
  assert.match(osLanguage(), /^(?:ko|en)$/);
});

test('chosenLanguage: says why (file, installed, os, unread)', () => {
  withState((dir) => {
    useLanguageSource({ stateDir: dir, fallback: () => 'en' });
    assert.deepEqual(chosenLanguage(), { language: 'en', why: 'os' });
    writeFileSync(join(dir, 'installed-run.json'), '{}');
    useLanguageSource({});
    assert.deepEqual(chosenLanguage(), { language: 'ko', why: 'installed' });
    writeFileSync(join(dir, 'language'), 'en\n');
    assert.deepEqual(chosenLanguage(), { language: 'en', why: 'file' });
    rmSync(dir, { recursive: true });
    writeFileSync(dir, 'not a folder');
    useLanguageSource({});
    assert.deepEqual(chosenLanguage(), { language: 'ko', why: 'unread' });
  });
});

test('writeLanguage: through a new file and rename into a 0700 folder it makes; seen at once; nothing left behind', () => {
  withState((root) => {
    const dir = join(root, 'deep', 'state');
    useLanguageSource({ stateDir: dir, fallback: () => 'ko' });
    assert.equal(language(), 'ko');
    writeLanguage('en');
    assert.equal(language(), 'en', 'no restart: the cached "no file" is forgotten');
    assert.equal(readFileSync(join(dir, 'language'), 'utf8'), 'en\n');
    if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o777, 0o700);
    writeLanguage('ko');
    assert.equal(language(), 'ko');
    assert.deepEqual(readdirSync(dir), ['language'], 'no temp file left');
    // @ts-expect-error a value that is not a language
    assert.throws(() => writeLanguage('fr'), /not a language/);
    useLanguageSource({ stateDir: null });
    assert.throws(() => writeLanguage('en'), /no state folder/);
  });
});

test('inLanguage (i18n.mjs): the text in that language for the call only, nested too', () => {
  const ko = t('server.noArgs');
  const en = inLanguageNow('en', () => t('server.noArgs'));
  assert.notEqual(ko, en);
  assert.equal(inLanguageNow('en', () => inLanguageNow('ko', () => t('server.noArgs'))), ko);
  assert.throws(() =>
    inLanguageNow('en', () => {
      throw new Error('x');
    }),
  );
  assert.equal(t('server.noArgs'), ko, 'back after a throw');
});

test('languageNote: the OS language in itself, the way to the other in the other', () => {
  assert.equal(languageNote('en', 'trustbutmask language'), 'English (from your OS language). 한국어로 바꾸려면: trustbutmask language ko');
  assert.equal(languageNote('ko', 'trustbutmask language'), '한국어(OS 언어를 따름). For English: trustbutmask language en');
});

test('trustbutmask language: shows the language and why, writes ko or en, refuses anything else', () => {
  const home = mkdtempSync(join(tmpdir(), 'tbm-lang-home-'));
  try {
    const script = new URL('../scripts/language.mjs', import.meta.url).pathname;
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { env: { HOME: home, PATH: '', TRUSTBUTMASK_TEST_LANGUAGE: 'en' }, encoding: 'utf8' });
    let r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^The language is English \(from your OS language\)\.\n  To change it: npm run language -- ko\n$/);
    r = run('ko');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^✓ 언어를 한국어로 정했습니다/, 'said in the new language');
    assert.equal(readFileSync(join(home, '.local', 'state', 'trustbutmask', 'language'), 'utf8'), 'ko\n');
    r = run();
    assert.match(r.stdout, /^지금 언어는 한국어입니다\(언어 파일에 적힘: 설치할 때나 이 명령·대시보드에서 정함\)/);
    r = run('fr');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /모르는 인자입니다: fr/);
    r = run('en', 'x');
    assert.equal(r.status, 1);
    assert.equal(readFileSync(join(home, '.local', 'state', 'trustbutmask', 'language'), 'utf8'), 'ko\n', 'nothing written on a refusal');
    r = run('--help');
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^사용법: npm run language -- \[ko\|en\]/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
