// Defanged emails and domains (john[at]corp[.]example): the spellings detect.ts and the
// listed-domain variants (patterns.ts) both match, and refang to write them plainly again.

// Defanged spellings (reports, mail, web pages): a bracketed at or dot, spaces inside or around
// up to a few, any case; a dot word between spaces; dots IDNA also takes. Shared with listed
// domains (domainVariants).
const DEFANG_SP = String.raw`[ \t\u00a0]`;
const bracketed = (inner: string) => {
  const i = String.raw`${DEFANG_SP}{0,2}(?:${inner})${DEFANG_SP}{0,2}`;
  return String.raw`${DEFANG_SP}{0,3}(?:\[${i}\]|\(${i}\)|\{${i}\}|<${i}>)${DEFANG_SP}{0,3}`;
};
const DEFANG_AT = String.raw`(?:${bracketed(String.raw`at|@`)}|@)`;
export const DEFANG_DOT = String.raw`(?:${bracketed(String.raw`dot|\.`)}|${DEFANG_SP}{1,3}dot${DEFANG_SP}{1,3}|[.。｡．])`;
const LOCAL_DOT = String.raw`(?:${bracketed(String.raw`dot|\.`)}|\.)`;
// Up to 32 more parts on each side: an account of 64 characters has 32 at most, and no domain has
// that many labels. The cap keeps a failing match bounded: past it, the work per start grows with
// the cap (64 took about twice the time of 32 on a long run of "(.)" pieces with no at).
export const DEFANGED_EMAIL_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9._%+\-\])}>])[A-Za-z0-9_%+-]+(?:${LOCAL_DOT}[A-Za-z0-9_%+-]+){0,32}${DEFANG_AT}[A-Za-z0-9-]+(?:${DEFANG_DOT}[A-Za-z0-9-]+){0,32}${DEFANG_DOT}[A-Za-z]{2,}(?![A-Za-z0-9])`,
  'gi',
);
export const PLAIN_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
/** A defanged email or domain written plainly again (john[at]corp[.]example → john@corp.example). */
const REFANG_AT = new RegExp(bracketed(String.raw`at|@`), 'gi');
const REFANG_DOT = new RegExp(String.raw`${bracketed(String.raw`dot|\.`)}|${DEFANG_SP}{1,3}dot${DEFANG_SP}{1,3}|[。｡．]`, 'gi');
/** Whether a value may hold a defanged spelling at all (a cheap test before refang). */
export const mayBeDefanged = (v: string): boolean => /[[({<。｡．]|dot/i.test(v);
export function refang(v: string): string {
  return v.replace(REFANG_AT, '@').replace(REFANG_DOT, '.');
}
