// Helpers shared by the rule files (detect.ts, korea.ts, table.ts): placeholder and secret-value
// checks, keywords near a match, case spellings for identifier keywords, and secret key names.

// Template/doc values: ${VAR}, <your-key>, <%= ENV[...] %>, {{ x }}, %(x)s, your_token_here,
// YOUR_API_KEY_1, yourpassword, xxxx-xxxx, changeme, replace_me, [REDACTED:stripe-access-token]
// (another tool's redaction). The word forms only as the whole value: "my_Secret2024", "changeme2024!"
// or "xxxHunter29" are real passwords (a placeholder word with digits added). "your" with no
// separator only before a secret noun: YourCompanyKey is a real one.
const PLACEHOLDER = /^(?:\$\{?[A-Za-z_]|<[^<>]*>$|<%|\{\{|%[s(]|process\.env|os\.environ|env\()|^(?:(?:your|my)[-_][A-Za-z_-]*(?:[-_]\d)?|your(?:pass(?:word)?|passwd|pw|secret|token|(?:api)?key)(?:here)?|x{3}[\Wx_]*|(?:change|replace)[-_]?me|example|placeholder|dummy|redacted|\[REDACTED(?::[\w.-]+)?\])$/i;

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
 * A keyword (global regex, matching the rest of its word: 통신판매업신고번호) near the match. Before
 * it: the last keyword, then a gap of at most 40 characters with HTML tags removed, which may span
 * lines only when it holds no words (<dt>...</dt>\n<dd>; line numbers that Read puts before a line
 * do not count as words), so a keyword in an unrelated line above does not count. Or right after it on the same line: "(통신판매업)".
 */
export function nearKeyword(key: RegExp, m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  const after = m.input.slice(end, end + 15).split('\n')[0];
  if (after.match(key)) return true;
  const before = m.input.slice(Math.max(0, m.index - 400), m.index).replace(/<[^<>]*>/g, ' ');
  let gap: string | undefined;
  for (const k of before.matchAll(key)) gap = before.slice(k.index + k[0].length);
  // Line numbers as Read and `cat -n` write them ("     6→", "6\t") start the value's line: not words.
  if (gap?.includes('\n')) gap = gap.replace(/\n {0,10}\d{1,9}(?:\t|→)/g, '\n');
  return gap !== undefined && gap.length <= 40 && (!gap.includes('\n') || !/[가-힣A-Za-z0-9]/.test(gap));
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
// "pass" alone (DB_PASS, dbPass, passphrase) but not passport, bypass, compass, pass_rate or
// PASS_THROUGH. A bare "key" is too common (cache_key, sort_key), so only key names that hold
// secrets: APP_KEY (Laravel), AccountKey / SharedAccessKey (Azure), signing/encryption/master keys,
// ADMIN_KEY (Kakao).
// "pw" only as its own word (pw, DB_PW, admin-pw) or a camelCase tail (dbPw), not pwm, npw, pwa,
// and not after a dot: "foo.pw:<port or password>" is a host under the .pw domain.
// "psk" (Wi-Fi pre-shared key: wpa_supplicant psk=, NetworkManager [wifi-security] psk=, WIFI_PSK)
// the same way, after a dot too (802-11-wireless-security.psk).
// A name also starts right after an escaped line break or tab in a JSON string ("log\npw=…"),
// where the "n" or "t" of the escape would otherwise glue onto it.
const ESCAPED_BREAK = String.raw`(?<=\\[nrt])`;
export const SECRET_NAME =
  String.raw`(?:(?<![\w.-])|${ESCAPED_BREAK})(?=[\w.-]*?(?:password|passwd|pwd|(?:(?<![a-z.])|${ESCAPED_BREAK}|(?-i:(?<=[a-z])(?=P)))pw(?![a-z])|(?:(?<![a-z])|${ESCAPED_BREAK}|(?-i:(?<=[a-z])(?=P)))psk(?![a-z])|(?<!by|com|over|sur|under|tres)pass(?:phrase|code)?(?![a-z]|[_-]?(?:rate|through|thru|count|fail)(?![a-z]))|secret|token(?!izers?(?![_-]?(?:key|auth)))|credential|` +
  String.raw`(?:api|private|app|account|access|signing|encryption|master|client|auth|admin)[_-]?key(?!ing|board|word)))[\w.-]+`;
