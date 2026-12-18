// `trustbutmask language [ko|en]` (or `npm run language -- [ko|en]` without the command): the screen
// language of the dashboard, the commands, the hooks and the block messages (docs/i18n.md "언어 설정").
// With a language it writes the state folder's language file; the running proxy uses it from its next
// text on, an open dashboard once reloaded. Without one it shows the language and why (the file, install
// records from before the choice, the OS language).
// Exit 0 when shown or written, 1 for an unknown argument or a file it could not write.
// Plain JS: it needs nothing from the .ts sources.
import { checkUser } from './check-user.mjs';
import { hint } from './launcher.mjs';
import { keep, report, term, tilde } from './term.mjs';
import { chosenLanguage, t, writeLanguage } from '../hooks/i18n.mjs';

const argv = process.argv.slice(2);
const CMD = hint('language', 'npm run language --');
const HELP = term(process.stdout).layout([
  { indent: 0, gap: 1, rows: [[t('usage.label'), keep(`${CMD} [ko|en]`)]] },
  t('lang.help'),
  { title: t('lang.values'), rows: [['ko', '한국어'], ['en', 'English']] }, // i18n-ignore: each in its own language
]);

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(HELP.trimEnd());
  process.exit(0);
}
const { fail } = report(process.stderr);
const [lang, ...extra] = argv;
if (extra.length > 0) fail(t('usage.unknownArg', extra[0]), t('usage.line', `${CMD} [ko|en]`));
if (lang === undefined) {
  const { language, why } = chosenLanguage();
  console.log(t('lang.current', language, why));
  console.log(`  ${t('lang.change', `${CMD} ${language === 'ko' ? 'en' : 'ko'}`)}`);
  process.exit(0);
}
if (lang !== 'ko' && lang !== 'en') fail(t('usage.unknownArg', lang), t('lang.onlyValues'), [`${CMD} ko`], [`${CMD} en`]);
// Only writing can leave root-owned folders in the user's HOME; showing the language does not.
checkUser();
try {
  writeLanguage(lang);
} catch (e) {
  fail(t('lang.writeFailed', tilde(/** @type {Error} */ (e).message)));
}
// Now in the new language.
console.log(`✓ ${t('lang.set', lang)}`);
