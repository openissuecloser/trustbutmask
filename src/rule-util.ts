// Helpers shared by the rule files (detect.ts, korea.ts, table.ts): placeholder and secret-value
// checks, keywords near a match, case spellings for identifier keywords, and secret key names.

// Template/doc values: ${VAR}, ${{ x }} (GitHub Actions), <your-key>, <%= ENV[...] %>, {{ x }}, %(x)s, your_token_here,
// YOUR_API_KEY_1, yourpassword, xxxx-xxxx, changeme, replace_me, [REDACTED:stripe-access-token]
// (another tool's redaction). The word forms only as the whole value: "my_Secret2024", "changeme2024!"
// or "xxxHunter29" are real passwords (a placeholder word with digits added). "your" with no
// separator only before a secret noun: YourCompanyKey is a real one.
const PLACEHOLDER = /^(?:\$\{?[A-Za-z_]|\$\{\{|<[^<>]*>$|<%|\{\{|%[s(]|process\.env|os\.environ|env\()|^(?:(?:your|my)[-_][A-Za-z_-]*(?:[-_]\d)?|your(?:pass(?:word)?|passwd|pw|secret|token|(?:api)?key)(?:here)?|x{3}[\Wx_]*|(?:change|replace)[-_]?me|example|placeholder|dummy|redacted|\[REDACTED(?::[\w.-]+)?\])$/i;

export function notPlaceholder(v: string): boolean {
  return !PLACEHOLDER.test(v) && !/^(.)\1+$/.test(v) && !v.includes('⟦');
}

// A value assigned to a secret-looking key. Real secrets rarely look like plain words,
// bare numbers, paths, URLs or code identifiers.
export function secretValue(v: string): boolean {
  return (
    notPlaceholder(v) &&
    (/\d/.test(v) || (v.length >= 20 && /[a-z]/.test(v) && /[A-Z]/.test(v))) && // not a plain word
    !/^\d+$/.test(v) && // counts, ids, timestamps (max_tokens: 16000000)
    !/^[a-z_]+(?::[^|\s]*)?(?:\|[a-z_]+(?::[^|\s]*)?)+$/i.test(v) && // validation rules: 'required|string|min:8'
    !/:\/\/|^(?:~|\.{1,2})\/|^\/[^/\s]*\/|^\/[a-z0-9._-]*$/.test(v) && // URL or path (PWD=/Users/..., /tmp/x, /data2)
    !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(v) // dotted identifier: config.db.password
  );
}

/**
 * The line number Read ("     6→") and `cat -n` ("6\t") put first on a line: up to 10 spaces, the
 * number, a tab or an arrow. One source for the rules that look past it (nearKeyword, the list line
 * start below, table.ts rows), so they agree on what a line number is.
 */
export const LINE_NUMBER = String.raw` {0,10}\d{1,9}(?:\t|→)`;
const LINE_NUMBER_AFTER_BREAK = new RegExp(`\n${LINE_NUMBER}`, 'g');

/**
 * A keyword (global regex, matching the rest of its word: 통신판매업신고번호) near the match. Before
 * it: the last keyword, then a gap of at most 40 characters with HTML tags removed, which may span
 * lines only when it holds no words (<dt>...</dt>\n<dd>; line numbers that Read puts before a line
 * do not count as words), so a keyword in an unrelated line above does not count. Or starting within
 * 15 characters after it on the same line: "(통신판매업)".
 */
export function nearKeyword(key: RegExp, m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  // A keyword whose match starts within 15 characters, read whole: a long one (KB   -   국민 aligned
  // in a column) would be cut by a 15-character slice. The start is the match's, which for keys
  // taking the rest of the word ([가-힣]*…은행, \w*…no) is the word's head, so the core word may sit
  // further on, up to 40. The first match is the nearest. matchAll starts at lastIndex: reset it.
  const after = m.input.slice(end, end + 40).split('\n')[0];
  key.lastIndex = 0;
  const next = after.matchAll(key).next().value;
  if (next && next.index < 15) return true;
  const before = m.input.slice(Math.max(0, m.index - 400), m.index).replace(/<[^<>]*>/g, ' ');
  let gap: string | undefined;
  for (const k of before.matchAll(key)) gap = before.slice(k.index + k[0].length);
  // Line numbers as Read and `cat -n` write them ("     6→", "6\t") start the value's line: not words.
  if (gap?.includes('\n')) gap = gap.replace(LINE_NUMBER_AFTER_BREAK, '\n');
  return gap !== undefined && gap.length <= 40 && (!gap.includes('\n') || !/[가-힣A-Za-z0-9]/.test(gap));
}

/**
 * The match starts right after "<digit>.": the fraction digits of a decimal (0.<16 digits>,
 * 1.<10 digits>e-05), where a 15-16 digit run passes Luhn one time in ten (printed float64 values
 * in code and data files). For bare runs of digits only: a separated number (010-xxxx-xxxx) is
 * not a fraction. A numbered list item stays a value: at a line start (after indentation, a JSON
 * "\n", or the line number that Read and `cat -n` put first), 1-3 digits other than 0, the dot,
 * then the value ending at a space or the line end, unless the line before starts with a Python
 * prompt (>>>): that line is doctest output (1.0000000000000002 under >>> x.sum()). Other
 * decimals alone on a line with a short integer part are still found. A decimal written without
 * its integer part (.3183098861837907 in minified code) is not looked at. Uses m.index and m[0]:
 * for rules whose value is the whole match. Constant work per match (bounded slices).
 */
export function afterDecimalPoint(m: RegExpExecArray): boolean {
  const s = m.input;
  const i = m.index;
  if (i < 2 || s[i - 1] !== '.' || !/\d/.test(s[i - 2])) return false;
  let j = i - 2;
  while (j > 0 && i - 1 - j < 3 && /\d/.test(s[j - 1])) j--;
  if (j > 0 && /\d/.test(s[j - 1])) return true; // 4+ digits before the dot: not a list number
  if (/^0+$/.test(s.slice(j, i - 1))) return true;
  const from = Math.max(0, j - 60);
  if (!LIST_LINE_START.test((from === 0 ? '\n' : '') + s.slice(from, j))) return true;
  if (afterPrompt(s, j)) return true;
  const end = i + m[0].length;
  return !(end === s.length || /\s/.test(s[end]) || /^\\[nrt]/.test(s.slice(end, end + 2)));
}
/**
 * The match is a stretch of digits inside a longer hex string: a git SHA, a sha256 or a longer
 * hash, where a digit run of the right shape turns up by chance (one 40-character hash in about
 * 2,000 holds a mobile number). True when the hex characters joined on both sides, not counting the
 * match, number 9 or more and 3 or more of them are letters a-f. Digits count as hex characters, so
 * the letter count keeps a record glued to a number (a birth date and a one-letter code, a serial
 * like 0001A, a date and a letter) a number; a word of a-f letters needs 9 to be left out. Looks at
 * most 16 characters on each side, so the work per match is constant. Uses m.index and m[0]: for
 * rules whose value is the whole match; the caller limits it to bare digit runs.
 */
export function inHexRun(m: RegExpExecArray): boolean {
  const s = m.input;
  const i = m.index;
  const e = i + m[0].length;
  let j = i;
  while (j > 0 && i - j < 16 && HEX_CHAR.test(s[j - 1])) j--;
  let k = e;
  while (k < s.length && k - e < 16 && HEX_CHAR.test(s[k])) k++;
  if (i - j + (k - e) < 9) return false;
  const letters = (s.slice(j, i) + s.slice(e, k)).replace(/[^a-fA-F]/g, '').length;
  return letters >= 3;
}
const HEX_CHAR = /[0-9a-fA-F]/;
// The line before position j (the start of a line) begins with a Python prompt, after Read's or
// cat -n's line number. Looks at most 400 characters back: a longer line before is not a prompt.
function afterPrompt(s: string, j: number): boolean {
  const lines = s.slice(Math.max(0, j - 400), j).split(/\r?\n|(?:\\r)?\\n/);
  return lines.length >= 2 && PROMPT_LINE.test(lines[lines.length - 2]);
}
const PROMPT_LINE = new RegExp(String.raw`^(?:${LINE_NUMBER})?(?:[ \t]|\\t)*>>>(?: |$)`);
// A line start (a break, or an escaped one in a JSON string), then Read's "     6→" or cat -n's
// "6\t" line number, then indentation (spaces, tabs, escaped tabs).
const LIST_LINE_START = new RegExp(String.raw`(?:\n|\\[nr])(?:${LINE_NUMBER})?(?:[ \t]|\\t)*$`);

/**
 * Where an exec loop goes on after a match at i that it does not take whole (an empty one, or
 * one it looks past): past the character there, a surrogate pair whole. With the 'u' flag a
 * lastIndex inside a pair matches at the pair's start again, so lastIndex + 1 after an empty
 * match before an emoji looped forever (a user regex ending in a stray '|').
 */
export function pastChar(text: string, i: number): number {
  return i + ((text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1);
}

// A word in its lower, Capitalized and UPPER spellings (biz, Biz, BIZ): spelled out instead of the i
// flag, so a lookahead after it sees lower case only.
export const ci = (w: string) => `(?:${w}|${w[0].toUpperCase()}${w.slice(1)}|${w.toUpperCase()})`;
// An identifier word at a word start or as a camelCase part (rrn, userRrn, customerRRN).
export const word = (w: string) => `(?<![A-Za-z0-9])${ci(w)}|(?<=[a-z0-9])(?:${w[0].toUpperCase()}${w.slice(1)}|${w.toUpperCase()})`;

// "<key> = " / "<key>: " / "'<key>' => " with the key anywhere on a line: .env, grep and
// diff output, JSON, code, docker -e. Written as "a whole [\w.-] run that contains a
// keyword" (lookbehind + lookahead) so it stays linear on long runs.
// "token" but not tokenizer(s) (an NLP setting: tokenizer: "<encoding name>"), unless a key or auth
// follows (tokenizer_key). tokenization_key (Braintree) stays a secret name.
// "pass" alone (DB_PASS, dbPass, passphrase) but not passport, bypass, compass, pass_rate,
// PASS_THROUGH, Minipass (a stream class in minified npm code) or prepass (a compiler stage):
// mini and pre only when no letter comes before them (name start, digit, _ . -), so geminiPass
// and a camelCase dbPrepass are still names.
// A bare "key" is too common (cache_key, sort_key), so only key names that hold secrets: APP_KEY
// (Laravel), AccountKey / SharedAccessKey (Azure), signing/encryption/master keys,
// ADMIN_KEY (Kakao), HMAC_KEY / aes_key / cipher_key (only before key: a bare hmac,
// aes or cipher names an algorithm, ssl_ciphers = ECDHE-…, cipher=aes-256-cbc).
// "pw" only as its own word (pw, DB_PW, admin-pw) or a camelCase tail (dbPw), not pwm, npw, pwa,
// and not after a dot: "foo.pw:<port or password>" is a host under the .pw domain.
// The camelCase boundary looks ahead for [A-Z], not the letter P: the pw/psk after it makes that
// letter a P anyway, and with a bare P in that lookahead a V8 before Node 26.14.0 dropped the -i
// after a long run, so npw and upsk became names (nodejs/node#66277, test/regex-modifiers.test.ts).
// "psk" (Wi-Fi pre-shared key: wpa_supplicant psk=, NetworkManager [wifi-security] psk=, WIFI_PSK)
// the same way, after a dot too (802-11-wireless-security.psk).
// A name also starts right after an escaped line break or tab in a JSON string ("log\npw=…"),
// where the "n" or "t" of the escape would otherwise glue onto it.
const ESCAPED_BREAK = String.raw`(?<=\\[nrt])`;
export const SECRET_NAME =
  String.raw`(?:(?<![\w.-])|${ESCAPED_BREAK})(?=[\w.-]*?(?:password|passwd|pwd|(?:(?<![a-z.])|${ESCAPED_BREAK}|(?-i:(?<=[a-z])(?=[A-Z])))pw(?![a-z])|(?:(?<![a-z])|${ESCAPED_BREAK}|(?-i:(?<=[a-z])(?=[A-Z])))psk(?![a-z])|(?<!by|com|over|sur|under|tres|(?<![a-z])mini|(?<![a-z])pre)pass(?:phrase|code)?(?![a-z]|[_-]?(?:rate|through|thru|count|fail)(?![a-z]))|secret|token(?!izer(?!s?[_-]?(?:key|auth)))|credential|` +
  String.raw`(?:api|private|app|account|access|signing|encryption|master|client|auth|admin|hmac|aes|cipher)[_-]?key(?!ing|board|word)))[\w.-]+`;
