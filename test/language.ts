// Korean screen text for the tests of this process (docs/i18n.md "시험"): many tests check Korean
// text, and the language must not come from the real home's language file and install records or from
// the OS. Imported by each test file that checks screen text or runs a command whose output it reads,
// so a single file run on its own (node --test test/restore.test.ts) is pinned too. Files that only
// reach t() on paths they do not check (logs, errors they only count) need not import it. Child processes get
// TRUSTBUTMASK_TEST_LANGUAGE from where they are spawned (a fake HOME has no file or records).

import { useLanguageSource } from '../hooks/i18n.mjs';

useLanguageSource({ stateDir: null, fallback: () => 'ko' });
process.env.TRUSTBUTMASK_TEST_LANGUAGE = 'ko';

/** Runs `fn` with the text in `lang`, then back to Korean (after the promise settles, when it returns one). */
export function inLanguage<T>(lang: 'ko' | 'en', fn: () => T): T {
  const back = () => useLanguageSource({ stateDir: null, fallback: () => 'ko' });
  useLanguageSource({ stateDir: null, fallback: () => lang });
  let r: T;
  try {
    r = fn();
  } catch (e) {
    back();
    throw e;
  }
  if (r instanceof Promise) return r.finally(back) as T;
  back();
  return r;
}
