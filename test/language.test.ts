// The screen language (hooks/i18n.mjs, docs/i18n.md "언어 설정"): the state folder's language file,
// else Korean for a folder with install records, else the fallback (the OS language from 단계 6; now a
// test's TRUSTBUTMASK_TEST_LANGUAGE, else Korean).

import { inLanguage } from './language.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { language, t, useLanguageSource } from '../hooks/i18n.mjs';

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

test('language: without a file or records, TRUSTBUTMASK_TEST_LANGUAGE picks, else Korean (until 단계 6 reads the OS)', () => {
  const home = mkdtempSync(join(tmpdir(), 'tbm-lang-home-'));
  try {
    const url = new URL('../hooks/i18n.mjs', import.meta.url).href;
    const run = (extra: Record<string, string>) => {
      const env: Record<string, string> = { HOME: home, PATH: process.env.PATH ?? '', ...extra };
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const { language } = await import(${JSON.stringify(url)}); console.log(language())`], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    assert.equal(run({}), 'ko');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'en' }), 'en');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'xx' }), 'ko');
    mkdirSync(join(home, '.local', 'state', 'trustbutmask'), { recursive: true });
    writeFileSync(join(home, '.local', 'state', 'trustbutmask', 'installed-run.json'), '{}');
    assert.equal(run({ TRUSTBUTMASK_TEST_LANGUAGE: 'en' }), 'ko', 'the variable stands only for the OS language: records still win');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
