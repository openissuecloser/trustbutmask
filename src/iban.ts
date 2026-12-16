// IBAN (ISO 13616): an international bank account number, any country. A run must start with a
// listed country code, have that country's exact length and pass the check digits (mod 97, about
// one in a hundred by chance), so it needs no key word nearby: an IBAN in a transfer note, an
// invoice or a config is masked wherever it is written. Kind BANK_ACCOUNT (a concept shared by
// countries; CONTRIBUTING "탐지 규칙을 고칠 때").

import type { Rule } from './detect.ts';

// Length of each country's IBAN (SWIFT IBAN registry). A country missing here, or a length that
// changed, is missed rather than guessed: the length is what keeps the check from taking runs of
// other shapes.
const LENGTH: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28,
  CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18,
  FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HN: 28, HR: 21, HU: 28,
  IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20,
  LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28,
  NL: 18, NO: 15, OM: 23, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24,
  SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26,
  UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

/** An IBAN without spaces: a known country, its length, and the check digits (mod 97 = 1). */
export function ibanValid(compact: string): boolean {
  if (LENGTH[compact.slice(0, 2)] !== compact.length) return false;
  const moved = compact.slice(4) + compact.slice(0, 4);
  let rest = 0;
  for (const c of moved) {
    const n = c <= '9' ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55; // A = 10 … Z = 35
    rest = (n < 10 ? rest * 10 + n : rest * 100 + n) % 97;
  }
  return rest === 1;
}

// Upper case, written whole (electronic form) or in groups of four (paper form, the last group
// shorter) split by one space, a no-break space (copied from a web page or a PDF) or a hyphen, the
// same one throughout. Starts at the start of a run of letters and digits, right after \n, \r or
// \t (an escape in a JSON string) or right after the word IBAN, so a long run is not rescanned
// from each point.
const IBAN_RE =
  /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]|IBAN))[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}(?![A-Za-z0-9])|([ \u00a0-])[A-Z0-9]{4}(?:\1[A-Z0-9]{4}){1,6}(?:\1[A-Z0-9]{1,4})?(?![A-Za-z0-9]))/g;

// The grouped form may take words around the IBAN: one after it (… 7034 EUR), or a token before
// it that looks like a first group (RF18 DE89 …, an ISO 11649 reference). `value` drops trailing
// groups until the rest is valid; `next` looks again right after the IBAN found, or from the
// second group when none was, so an IBAN inside the match is still found.
function ibanValue(m: RegExpExecArray): string | undefined {
  const sep = m[1];
  if (sep === undefined) return ibanValid(m[0]) ? m[0] : undefined;
  const parts = m[0].split(sep);
  for (let n = parts.length; n >= 3; n--) {
    const candidate = parts.slice(0, n).join(sep);
    if (ibanValid(candidate.replaceAll(sep, ''))) return candidate;
  }
  return undefined;
}
const ibanNext = (m: RegExpExecArray, value: string | undefined) =>
  value ? m.index + value.length : m[1] === undefined ? m.index + m[0].length : m.index + 5;

export const IBAN_RULES: Rule[] = [{ kind: 'BANK_ACCOUNT', basis: 'checksum', re: IBAN_RE, value: ibanValue, next: ibanNext }];
