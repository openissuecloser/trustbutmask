// Decoded view of a string for detection: values written in an escape or encoding
// (alice%40corp.example, \u0040, &#64;, a zero-width space inside a codename) are found in the
// view, and values split by terminal color codes in a second view (below), then masked in their
// original written form. Every decoded unit maps back to an exact span of the original, so a hit
// maps back to the original bytes.
//
// Memory: only the places where the view differs from the original are recorded, in typed
// arrays, and a run of escapes of one length that each decode to one unit (%41%42%43, a line of
// fullwidth letters) is one record with a stride, not one per escape. The text is built from
// chunks. A 64 MB body with one &amp; costs about one copy of the string.

import { LINE_NUMBER } from './rule-util.ts';

export interface DecodedView {
  text: string;
  /** How many change records there are (the arrays below are longer: spare capacity). */
  changes: number;
  /** Per change, in order: the decoded range [dStart, dEnd) stood for original [oStart, oEnd). Empty decoded range = dropped. */
  dStart: Int32Array;
  dEnd: Int32Array;
  oStart: Int32Array;
  oEnd: Int32Array;
  /** Original units behind each decoded unit when the change is a run of same-length escapes of one unit each; 0 otherwise (the whole change maps to the whole span). */
  step: Int32Array;
}

/**
 * Most change records a view may hold. Beyond it the request is refused rather than inspected
 * partly or exhausting memory (about 20 bytes a record, plus the text chunks between them). Only
 * a body made almost entirely of separate escapes gets there: runs of them are one record. PHP
 * JSON with \/ in every path is about 80,000 records a MB, so one string of about 50 MB. The
 * terminal view of heavily colored grep or jq output is about as dense (codes next to each other
 * are one record there).
 */
export const MAX_CHANGES = 4_000_000;

export class TooManyEscapes extends Error {}

// Characters dropped from the view: every default-ignorable code point (zero-width space and
// joiners, soft hyphen, BOM, bidi marks and embeddings, variation selectors, Hangul fillers, tag
// characters...). They render as nothing, so they can hide inside a value. The view is only for
// detection: masking replaces the original span, so nothing is lost by dropping them.
const IGNORABLE = String.raw`\p{Default_Ignorable_Code_Point}`;
const INVISIBLE = new RegExp(`^${IGNORABLE}$`, 'u');
// Fullwidth letters, digits and @ . - _ (folded to ASCII).
const FULLWIDTH_SET = String.raw`０-９Ａ-Ｚａ-ｚ＠．－＿`;
const FULLWIDTH = new RegExp(`[${FULLWIDTH_SET}]`);
// Hyphens and dashes that word processors (HWP, Word) and typesetting put between digits:
// hyphen, non-breaking hyphen, figure dash, en dash, minus sign, small hyphen-minus. Read as "-"
// only between two ASCII digits (900101–1234567, 010–1234–5678), so prose dashes ("a – b") and
// the em dash leave a string undecoded.
const DASH_SET = String.raw`‐-–−﹣`;
const DASH = new RegExp(`^[${DASH_SET}]$`);
// A Hangul syllable written as conjoining jamo (NFD: a leading consonant, a vowel and maybe a
// trailing consonant), as macOS writes file names (ls, find, a path in a tool's output): read as
// the one precomposed syllable, so a remembered Korean value (a name approved in shadow mode, an
// address) and the Korean rules find it. Only the modern jamo that compose (U+1100-1112,
// U+1161-1175, U+11A8-11C2): Unicode normalization composes those and nothing else.
const JAMO_LEAD = String.raw`\u1100-\u1112`;
const JAMO_SYLLABLE = String.raw`[${JAMO_LEAD}][\u1161-\u1175]`;
const JAMO_RUN = /[\u1100-\u1112][\u1161-\u1175][\u11a8-\u11c2]?/g;
/**
 * s with only its conjoining-jamo syllables composed, as the decoded view reads them. For telling a
 * value that decodes only that way (a Hangul host or name in NFD: its own letters) from one written
 * with an escape: String.normalize would also merge an escape's last letter with a combining mark.
 */
export const composeJamo = (s: string): string => s.replace(JAMO_RUN, (m) => m.normalize('NFC'));
/** A character decode.ts reads as one ASCII character in its place: a fullwidth one, or a dash between digits. */
export const isFoldChar = (c: string): boolean => FULLWIDTH.test(c) || DASH.test(c);
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
// Something worth decoding. Quoted-printable only below a mail header that declares it.
// Octal \NNN is what git (core.quotePath, on by default: `git status` shows a Hangul file name
// as "\353\271\204..."), `sed -n l`, `ls -b` and C/shell strings write: three digits, one byte.
const TRIGGER = new RegExp(
  String.raw`%[0-9A-Fa-f]{2}|%[uU][0-9A-Fa-f]{4}|\\{1,2}[[(<{][ \t\u00a0]{0,2}(?:[aA][tT]|[dD][oO][tT]|@|\.)[ \t\u00a0]{0,2}\\{0,2}[\])>}]|\\x[0-9A-Fa-f]{2}|\\[0-3][0-7]{2}|\\[\/_]|\\\\_|\\\\\\"|\\\r?\n|\\\\\\(?:r\\)?n|\\u[0-9A-Fa-f]{4}|\\u\{[0-9A-Fa-f]{1,6}\}|\\U[0-9A-Fa-f]{8}|&#\d|&#[xX][0-9A-Fa-f]|&[a-zA-Z]+;|[${FULLWIDTH_SET}]|[0-9][${DASH_SET}][0-9]|${JAMO_SYLLABLE}|${IGNORABLE}`,
  'u',
);
/** Read's or cat -n's line number at the start of a line. */
const NUMBERED = new RegExp(`^${LINE_NUMBER}`);
const QP_HEADER = /^Content-Transfer-Encoding:[ \t]*quoted-printable[ \t]*\r?$/im;
// Where a change may start: the scan jumps between these and copies the rest in chunks.
const CANDIDATE = new RegExp(String.raw`[%\\&=${FULLWIDTH_SET}${DASH_SET}${JAMO_LEAD}]|${IGNORABLE}`, 'gu');
const TERMINAL_CANDIDATE = new RegExp(String.raw`[\x1b%\\&=${FULLWIDTH_SET}${DASH_SET}${JAMO_LEAD}]|${IGNORABLE}`, 'gu');

// Terminal colors and line erases (ESC [ digits, ; and : then m or K), as grep --color, ls, git and
// jq -C write them, and an ESC ( or ESC ) choosing a character set (tput sgr0 writes ESC ( B before
// its ESC [ m reset, and SI after it on TERM=screen). `grep --color` colors only the part of a line
// that matched, so a value searched by its start is split by codes
// (ab\x1b[01;31m\x1b[Kcd\x1b[m\x1b[Kef), and a colored key name puts codes between a key and its
// value. They are taken out only in a second view, the
// terminal view (decodeView with terminal), detected besides the plain view, never instead of it:
// a code read where there was none (\u001b[m before an encoded value starting with "ike" is the
// code and the value's first letter) cuts a value in this view, and the plain view still finds
// it whole when it is found from the value alone (a format, a dictionary term, an email) or is
// already known. Some values found through context such as a key name, glued right after an
// unfinished code (ESC [, ESC (, ESC ) without the final letter), are missed in both views or,
// when the value's start completes the code here, have that start sent (docs/detection.md
// "잡지 않는 것"). So the terminal view only adds finds. ESC may be raw or written as any escape
// decodeView reads (\u001b in a JSON log written as a string, \x1b and \033 in Python reprs and
// shell output, %1B, &#27;, =1B in a quoted-printable mail). The classes do not overlap, so a scan
// stops at the first other character.
const ESC = '\x1b';
const COLOR = /\[[0-9;:]*[mK]/y; // : too: ESC[38:5:196m, ESC[4:3m (kitty, wezterm)
const colorEnd = (s: string, j: number): number | undefined => {
  COLOR.lastIndex = j;
  return COLOR.test(s) ? COLOR.lastIndex : undefined;
};
/**
 * Whether s may hold a terminal code (raw or escaped ESC, then [ or a character set choice): then
 * the terminal view is worth building. Wider than what it takes out (any ESC [, any set letter).
 */
export const hasTerminalCode = (s: string): boolean =>
  /(?:\x1b|\\(?:u001[bB]|x1[bB]|033|u\{0*1[bB]\}|U0000001[bB])|[%=]1[bB]|%251[bB]|%[uU]001[bB]|&#(?:0*27|[xX]0*1[bB]);?)(?:\[|[()][0-9A-Za-z])/.test(s);
// tput sgr0 on TERM=screen or linux ends its ESC [ m with SI (shift in), raw or written as an escape
// (\u000f, \x0f, \017): part of the code when right after one. Not elsewhere: an SI on its own is
// no terminal code, and gating on it would build a second view for nothing.
const SHIFT_IN = '\x0f';
/** End of a code ending at end, with an SI right after it taken in. */
function shiftInEnd(s: string, end: number, qp: boolean): number {
  if (s[end] === SHIFT_IN) return end + 1;
  const e = s[end] === '\\' || s[end] === '%' || s[end] === '&' || s[end] === '=' ? escapeAt(s, end, qp) : undefined;
  return e?.[0] === SHIFT_IN ? e[1] : end;
}
const CHARSET_RAW = /[()][0-9A-Za-z]/y;
// Written ESC: only the sets tput writes, so a path like C:\x1b(x) or text after \033( is no code.
const CHARSET_WRITTEN = /[()][0AB]/y;
/** Where the code after an ESC ending at j ends (a color or erase, or a character set choice), or undefined. */
function codeEnd(s: string, j: number, raw: boolean): number | undefined {
  if (s[j] === '[') return colorEnd(s, j);
  const re = raw ? CHARSET_RAW : CHARSET_WRITTEN;
  re.lastIndex = j;
  return re.test(s) ? j + 2 : undefined;
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.', colon: ':',
  sol: '/', bsol: '\\', num: '#', percnt: '%', plus: '+', equals: '=', lowbar: '_', hyphen: '-', dash: '-',
  ndash: '–', minus: '−', // read as "-" between digits (escapeAt)
};

const hex = (s: string) => parseInt(s, 16);
const isHex2 = (s: string, i: number) => /^[0-9A-Fa-f]{2}$/.test(s.slice(i, i + 2));

// The closing bracket escaped or not (Markdown needs only the opening one escaped), each escape
// doubled after JSON too (\\[at\\], as \\_ below).
const MD_DEFANG = /^\\{1,2}([[(<{])([ \t\u00a0]{0,2}(?:at|dot|@|\.)[ \t\u00a0]{0,2})\\{0,2}([\])>}])/i;
const CLOSE: Record<string, string> = { '[': ']', '(': ')', '<': '>', '{': '}' };

const isOctal3 = (s: string, i: number) => /^[0-3][0-7]{2}$/.test(s.slice(i, i + 3));

/**
 * A byte escape at i: %XX, \xXX, \NNN (octal), or =XX (quoted-printable, when qp). Returns [byte, length] or undefined.
 * With twice, only %25XX: a byte URL-encoded twice (alice%2540corp…, a query value encoded again
 * by a redirect or a log), read as the byte in one step.
 */
function byteAt(s: string, i: number, qp: boolean, twice = false): [number, number] | undefined {
  if (twice) return s[i] === '%' && s[i + 1] === '2' && s[i + 2] === '5' && isHex2(s, i + 3) ? [hex(s.slice(i + 3, i + 5)), 5] : undefined;
  if (s[i] === '%' && isHex2(s, i + 1)) return [hex(s.slice(i + 1, i + 3)), 3];
  if (s[i] === '\\' && s[i + 1] === 'x' && isHex2(s, i + 2)) return [hex(s.slice(i + 2, i + 4)), 4];
  if (s[i] === '\\' && isOctal3(s, i + 1)) return [parseInt(s.slice(i + 1, i + 4), 8), 4];
  if (qp && s[i] === '=' && /^[0-9A-F]{2}$/.test(s.slice(i + 1, i + 3))) return [hex(s.slice(i + 1, i + 3)), 3];
  return undefined;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * What the escape or character at i decodes to and where it ends, or undefined if nothing decodes
 * there. What an escape decodes to is normalized like a raw character: an escaped invisible
 * character (&#8203;, %E2%80%8B, \u200B) is dropped, an escaped fullwidth letter folded and an
 * escaped dash between digits read as "-", or "Zephyr&#8203;code" would keep the zero-width space
 * in the view and miss the term. A dash, raw or escaped, counts as between digits by the decoded
 * characters around it (prevDigit: the view's last character; the next one that stays in the view,
 * see digitAt), so "０１０–２３４５" and "1&#8211;&#50;" read as hyphens and "%E2%80%93%E2%80%93"
 * is no digit run.
 */
function escapeAt(s: string, i: number, qp: boolean, prevDigit = isDigit(s[i - 1]), terminal = false): [string, number] | undefined {
  const e = decodeAt(s, i, qp);
  if (!e) return undefined;
  const [t, j] = e;
  if (t.length === 0 || t.length > 2) return e;
  if (INVISIBLE.test(t)) return ['', j];
  if (t.length === 1 && FULLWIDTH.test(t)) return [fold(t), j];
  if (DASH.test(t)) {
    if (prevDigit && digitAt(s, j, qp, terminal)) return ['-', j];
    return j === i + 1 ? undefined : e; // a raw dash elsewhere is no change
  }
  return e;
}

const fold = (c: string) => String.fromCharCode(c.charCodeAt(0) - 0xfee0);

/**
 * Whether the next character from j that stays in the view is a digit: raw, fullwidth or escaped
 * (&#50;, %32). What the view drops is skipped, as the view's last character skips it before the
 * dash: invisible characters (raw or escaped), a quoted-printable soft line break and, in the
 * terminal view, color codes (grep --color on a phone number may color only the digits after a
 * dash). Each call stops at the first character kept, so the scans after separate dashes do not
 * overlap. False at the end of the string.
 */
function digitAt(s: string, j: number, qp: boolean, terminal: boolean): boolean {
  while (j < s.length) {
    if (isDigit(s[j])) return true;
    const e = decodeAt(s, j, qp);
    if (terminal) {
      const end = s[j] === ESC ? codeEnd(s, j + 1, true) : e?.[0] === ESC ? codeEnd(s, e[1], false) : undefined;
      if (end !== undefined) {
        j = shiftInEnd(s, end, qp);
        continue;
      }
    }
    if (!e) return false;
    const [t, k] = e;
    if (t !== '' && !INVISIBLE.test(t)) return t.length === 1 && (isDigit(t) || (FULLWIDTH.test(t) && isDigit(fold(t))));
    j = k;
  }
  return false;
}

/** One UTF-8 sequence (1-4 escaped bytes, all written alike) at i as one code point; undefined if there is none or it is invalid. */
function sequenceAt(s: string, i: number, qp: boolean, twice: boolean): [string, number] | undefined {
  const b = byteAt(s, i, qp, twice);
  if (!b) return undefined;
  const [lead, len] = b;
  const n = lead < 0x80 ? 1 : lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  const bytes = [lead];
  let j = i + len;
  while (n > 0 && bytes.length < n) {
    const c = byteAt(s, j, qp, twice);
    if (!c || (c[0] & 0xc0) !== 0x80) break;
    bytes.push(c[0]);
    j += c[1];
  }
  if (n === 0 || bytes.length !== n) return undefined;
  try {
    return [utf8.decode(new Uint8Array(bytes)), j];
  } catch {
    return undefined;
  }
}

/**
 * Whether decodeAt reads %25XX as one byte encoded twice. decodeView turns it off for the once
 * view (decodeView's once): set and restored around one synchronous decodeView call.
 */
let readTwice = true;

/**
 * Escapes inside an escape: what one escape decodes to starts another one with the characters after
 * it (decoded one level, raw or escaped alike), read as one unit. HTML escaped twice (&amp;#64;),
 * JSON escaped twice (\\u0040), an entity or escape URL-encoded (%26%2364%3B, %5Cu0040, %25u0040),
 * and URL encoding three times (%252540: %2525 read twice as "%", then 40). One extra level, so
 * HTML and JSON escaped twice are read and three times not; URL encoding up to four times, as each
 * level reads %25XX twice. Not in the once view for a "%" (there %2540 stays "%40" on purpose). A
 * doubled backslash written plainly opens only \u, \U, \x and \/ (an octal \\123 or \\_ is a
 * Windows path more often than an escape); an escaped one (%5C, &#92;) opens \_ and the defang
 * brackets too, not octal: a path or query value going on with digits (C:%5C031…, a phone
 * number) would lose its first three to one byte and be missed, whatever follows them.
 */
const NEST_START = new Set(['&', '\\', '%']);
const NEST_LIMIT = 12; // the longest inner escape read: &#000000064; (zero-padded) is 12, \u{10FFFF} 10
const HEX = /^[0-9A-Fa-f]$/;
/**
 * Whether the two units after the first escape can continue a nested one: checked before the
 * inner text is built, so HTML full of &amp; or JSON full of \\ (Windows paths, \\Users, \\x64)
 * costs two more looks, not twelve. plainSlash: the first escape is a \\ written plainly.
 */
function nestMayFollow(t: string, a: string, b: string | undefined, plainSlash: boolean): boolean {
  if (t === '&') return a === '#' ? b !== undefined && (isDigit(b) || b === 'x' || b === 'X') : /^[A-Za-z]$/.test(a);
  if (t === '%') return (HEX.test(a) || a === 'u' || a === 'U') && b !== undefined && HEX.test(b);
  // t === '\\'
  if (a === '/') return true;
  if (a === 'u') return b !== undefined && (HEX.test(b) || b === '{');
  if (a === 'U' || a === 'x') return b !== undefined && HEX.test(b);
  if (plainSlash) return false;
  return a === '_' || a === '[' || a === '(' || a === '<' || a === '{';
}
function decodeAt(s: string, i: number, qp: boolean): [string, number] | undefined {
  const e = decodeOne(s, i, qp);
  // \\ alone is no change (every doubled Windows path would be one): only as the start of a nested escape.
  const [t, j] = e ?? (s[i] === '\\' && s[i + 1] === '\\' ? ['\\', i + 2] : [undefined, i]);
  if (t === undefined || !NEST_START.has(t) || (t === '%' && !readTwice) || j >= s.length) return e;
  // One unit after p, decoded one level when it is an escape of one character.
  const unit = (p: number): [string, number] => {
    const u = s[p] === '%' || s[p] === '\\' || s[p] === '&' || s[p] === '=' ? decodeOne(s, p, qp) : undefined;
    return u && u[0].length === 1 ? u : [s[p], p + 1];
  };
  const [a, k] = unit(j);
  if (!nestMayFollow(t, a, k < s.length ? unit(k)[0] : undefined, e === undefined)) return e;
  // A named entity after &: its name and ";" written plainly (&amp;lt;), not a query's &amp;b=2.
  if (t === '&' && a !== '#' && !/^[A-Za-z]{1,8};/.test(s.slice(j, j + 9))) return e;
  // \_ after an escaped backslash: two units, nothing more to gather.
  if (t === '\\' && a === '_') return ['_', k];
  let inner = t;
  const ends = [j];
  let p = j;
  // One unit past the longest inner escape, so one ending right at it is told from one cut there.
  while (inner.length <= NEST_LIMIT && p < s.length) {
    const [c, q] = unit(p);
    inner += c;
    ends.push(q);
    p = q;
  }
  const n = decodeOne(inner, 0, false);
  // An inner escape running to the cut (&amp;#000000000064;) would be read short: none.
  if (n && n[1] >= inner.length && p < s.length) return e;
  return n && n[1] > 1 ? [n[0], ends[n[1] - 1]] : e;
}

function decodeOne(s: string, i: number, qp: boolean): [string, number] | undefined {
  // A byte encoded twice first. When %25 is followed by hex that makes no character (100%25abc,
  // "100%abc" encoded once), %25 alone is read as %, as before.
  const b = (readTwice ? sequenceAt(s, i, qp, true) : undefined) ?? sequenceAt(s, i, qp, false);
  if (b) return b;
  if (byteAt(s, i, qp)) return undefined; // invalid bytes stay as written
  const c = s[i];
  // %uXXXX (JavaScript's escape(), IIS): one UTF-16 unit, as \uXXXX.
  if (c === '%' && (s[i + 1] === 'u' || s[i + 1] === 'U') && /^[0-9A-Fa-f]{4}$/.test(s.slice(i + 2, i + 6))) return [String.fromCharCode(hex(s.slice(i + 2, i + 6))), i + 6];
  if (c === '\\' && s[i + 1] === 'u' && /^[0-9A-Fa-f]{4}$/.test(s.slice(i + 2, i + 6))) return [String.fromCharCode(hex(s.slice(i + 2, i + 6))), i + 6];
  if (c === '\\') {
    // \/ (JSON as PHP's json_encode writes it by default): a URL or a base64 key with "/" in it
    // would otherwise not match the rules (https:\/\/hooks.slack.com\/…).
    if (s[i + 1] === '/') return ['/', i + 2];
    // \_ (Markdown: an underscore escaped so it does not start italics, as editors and exports
    // write it): an account name, an address or a key with "_" in it is cut there otherwise
    // (an address like name\_x@… found only from "_x@…", a profile link cut before the "\_").
    if (s[i + 1] === '_') return ['_', i + 2];
    // \\_ is the same escape after JSON (a notebook's Markdown cell read raw, an issue body from an
    // API, jq without -r): JSON has no \_, so the backslash itself is escaped.
    if (s[i + 1] === '\\' && s[i + 2] === '_') return ['_', i + 3];
    // \\\" is a quote escaped twice (a JSON log line holding a JSON object, kubectl or docker logs
    // as JSON, a JSON string of a JSON string): read once, as \", the form the key name rules
    // take, so key="value" and {"key":"value"} inside it are found as they are escaped once.
    if (s[i + 1] === '\\' && s[i + 2] === '\\' && s[i + 3] === '"') return ['\\"', i + 4];
    // A backslash ending a line continues it (shell, C, Makefile, Python), and `sed -n l` folds
    // long lines so: nothing in the view, so a value cut there is read whole. With Read's or
    // cat -n's line number on the next line, that goes too; indentation stays (the shell keeps it:
    // two words). Not after another backslash: \\ at a line end is an escaped backslash (a LaTeX
    // row end), so only the last of an odd run continues the line. The run is looked at once per
    // line end, so this stays linear.
    const brk = s[i + 1] === '\n' ? 2 : s[i + 1] === '\r' && s[i + 2] === '\n' ? 3 : 0;
    if (brk) {
      let run = 1;
      while (i - run >= 0 && s[i - run] === '\\') run++;
      if (run % 2 === 0) return undefined;
      const num = NUMBERED.exec(s.slice(i + brk, i + brk + 21));
      return ['', i + brk + (num ? num[0].length : 0)];
    }
    // The same continuation inside a JSON string (a shell script or a Makefile held in JSON: jq
    // without -r, a JSON file read raw, a tool's JSON output; not a notebook's source, one string
    // per line, so the next piece is another string): an escaped backslash, then the escaped
    // line break \n (or \r\n). Read once, the run of backslashes before "n" is 2k + 1 for k real
    // backslashes, and only an odd k continues the line: 4j + 3 in all, matched at its last three
    // (the only place these four units are followed by "n"), so the run is looked at once.
    if (s[i + 1] === '\\' && s[i + 2] === '\\') {
      const jbrk = s[i + 3] === 'n' ? 4 : s[i + 3] === 'r' && s[i + 4] === '\\' && s[i + 5] === 'n' ? 6 : 0;
      if (jbrk) {
        let run = 0;
        while (i - run - 1 >= 0 && s[i - run - 1] === '\\') run++;
        if (run % 4 === 0) return ['', i + jbrk];
      }
    }
    // \[at\] and \[.\] (Markdown: the brackets of a defanged address escaped so they make no link,
    // as editors and exports write them), and the other brackets the defang rules take escaped
    // alike (\<at\> so it makes no HTML tag, \(at\), \{dot\}): read as [at], <at>, ..., which the
    // defanged email and domain rules take. Only around at, dot, @ and "." with the matching
    // closing bracket: a regex's \[ or \( elsewhere is no change. A bare "." only in square
    // brackets: \(.\) is a sed group and \<.\> a GNU word, both any one character.
    const md = MD_DEFANG.exec(s.slice(i, i + 16));
    if (md && CLOSE[md[1]] === md[3] && (md[1] === '[' || md[2].trim() !== '.')) return [`${md[1]}${md[2]}${md[3]}`, i + md[0].length];
    // \u{40} (JavaScript, Rust, Swift) and \U00000040 (Python, C): one code point.
    const m = /^\\(?:u\{([0-9A-Fa-f]{1,6})\}|U([0-9A-Fa-f]{8}))/.exec(s.slice(i, i + 12));
    if (!m) return undefined;
    const cp = hex(m[1] ?? m[2]);
    return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? [String.fromCodePoint(cp), i + m[0].length] : undefined;
  }
  if (c === '&') {
    // Numeric references without the semicolon too: browsers read &#64 as @.
    // Any number of leading zeros (&#00064;), as browsers read them; the value is checked below.
    const m = /^&(?:#0*(\d{1,7})(?!\d);?|#[xX]0*([0-9A-Fa-f]{1,6})(?![0-9A-Fa-f]);?|([a-zA-Z]+);)/.exec(s.slice(i, i + 40));
    if (!m) return undefined;
    const cp = m[1] ? Number(m[1]) : m[2] ? hex(m[2]) : undefined;
    const t = cp !== undefined ? (cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : undefined) : ENTITIES[m[3]];
    return t === undefined ? undefined : [t, i + m[0].length];
  }
  if (qp && c === '=' && (s[i + 1] === '\n' || (s[i + 1] === '\r' && s[i + 2] === '\n'))) return ['', i + (s[i + 1] === '\n' ? 2 : 3)]; // soft line break
  const cp = String.fromCodePoint(s.codePointAt(i)!); // tag characters are outside the BMP
  if (INVISIBLE.test(cp)) return ['', i + cp.length];
  const code = s.charCodeAt(i);
  if (code >= 0x1100 && code <= 0x1112) {
    const vowel = s.charCodeAt(i + 1) - 0x1161;
    if (!(vowel >= 0 && vowel <= 20)) return undefined;
    const tail = s.charCodeAt(i + 2) - 0x11a7;
    const t = tail >= 1 && tail <= 27 ? tail : 0;
    return [String.fromCharCode(0xac00 + ((code - 0x1100) * 21 + vowel) * 28 + t), i + (t ? 3 : 2)];
  }
  // Fullwidth letters, digits and @ . - _ only: the punctuation（）！？is everyday CJK text, and
  // folding it would decode nearly every Japanese or Chinese string for nothing.
  if (FULLWIDTH.test(s[i])) return [String.fromCharCode(code - 0xfee0), i + 1];
  if (DASH.test(s[i])) return [s[i], i + 1]; // "-" between digits only: escapeAt decides
  return undefined;
}

/** Growable Int32Array columns for the change records. */
function grow(v: DecodedView): void {
  const n = v.dStart.length * 2;
  for (const key of ['dStart', 'dEnd', 'oStart', 'oEnd', 'step'] as const) {
    const a = new Int32Array(n);
    a.set(v[key]);
    v[key] = a;
  }
}

/** What the terminal view decodes at i: a color code (raw or escaped ESC) as nothing, else what escapeAt does. */
function terminalAt(s: string, i: number, qp: boolean, prevDigit?: boolean): [string, number] | undefined {
  if (s[i] === ESC) {
    const end = codeEnd(s, i + 1, true);
    return end === undefined ? undefined : ['', shiftInEnd(s, end, qp)];
  }
  const e = escapeAt(s, i, qp, prevDigit ?? isDigit(s[i - 1]), true);
  const end = e?.[0] === ESC ? codeEnd(s, e[1], false) : undefined;
  return end === undefined ? e : ['', shiftInEnd(s, end, qp)];
}

/**
 * Whether s holds anything a decoded view (plain or terminal) could change, quoted-printable `=XX`
 * included without its mail header: a value remembered in its encoded form (mask.ts learnEncoded)
 * has one. For the dashboard, which shows such a form by its length only. Not a soft line break
 * (`=` at a line's end): a key block padded with `=` ends its body that way; report.ts partOf
 * judges a soft break itself, the key blocks aside.
 */
export const mayDecode = (s: string): boolean => TRIGGER.test(s) || s.includes('\x1b') || /=[0-9A-F]{2}/.test(s);

/**
 * The decoded view, or undefined when nothing in s decodes (the common case). Throws TooManyEscapes
 * past MAX_CHANGES. With terminal, the terminal view: color codes taken out as well (above). With
 * once, %25XX is read as "%XX" (URL encoding undone once), not as the byte: a remembered value
 * with %XX in it (a percent-encoded password) is in this view, not in the plain one, when the
 * text around it is URL-encoded once more (mask.ts reads both where hasTwice).
 */
export function decodeView(s: string, maxChanges = MAX_CHANGES, terminal = false, once = false): DecodedView | undefined {
  if (!once) return decodeViewWith(s, maxChanges, terminal);
  readTwice = false;
  try {
    return decodeViewWith(s, maxChanges, terminal);
  } finally {
    readTwice = true;
  }
}

/** Whether s has %25XX, which the plain view reads as a byte encoded twice and the once view as "%XX". */
export const hasTwice = (s: string): boolean => /%25[0-9A-Fa-f]{2}/.test(s);

function decodeViewWith(s: string, maxChanges: number, terminal: boolean): DecodedView | undefined {
  const qp = QP_HEADER.test(s);
  if (!TRIGGER.test(s) && !(terminal && hasTerminalCode(s)) && !(qp && /=(?:[0-9A-F]{2}|\r?\n)/.test(s))) return undefined;
  const candidate = terminal ? TERMINAL_CANDIDATE : CANDIDATE;
  const at = terminal ? terminalAt : escapeAt;
  const cap = 64;
  const v: DecodedView = { text: '', changes: 0, dStart: new Int32Array(cap), dEnd: new Int32Array(cap), oStart: new Int32Array(cap), oEnd: new Int32Array(cap), step: new Int32Array(cap) };
  const chunks: string[] = [];
  // Single decoded units are gathered as char codes and turned into strings in batches: one
  // string per escape cost more than the escape itself.
  let units: number[] = [];
  const flushUnits = () => {
    for (let k = 0; k < units.length; k += 8192) chunks.push(String.fromCharCode(...units.slice(k, k + 8192)));
    units = [];
  };
  let copied = 0; // original copied up to here
  let d = 0; // decoded length so far
  let lastDigit = false; // the view's last decoded character is a digit
  candidate.lastIndex = 0;
  for (let m = candidate.exec(s); m; m = candidate.exec(s)) {
    const i = m.index;
    if (i < copied) continue;
    if (i > copied) lastDigit = isDigit(s[i - 1]); // copied as written up to i
    const e = at(s, i, qp, lastDigit);
    if (!e) continue;
    const [t, j] = e;
    if (t !== '') lastDigit = isDigit(t[t.length - 1]);
    if (i > copied) {
      flushUnits();
      chunks.push(s.slice(copied, i));
      d += i - copied;
    }
    if (t.length === 1) units.push(t.charCodeAt(0));
    else if (t !== '') {
      flushUnits();
      chunks.push(t);
    }
    const last = v.changes - 1;
    if (last >= 0 && i === copied && t.length === 1 && v.step[last] === j - i) {
      // The same kind of escape right after a run of them: the run grows, no new record.
      v.dEnd[last]++;
      v.oEnd[last] = j;
    } else if (terminal && last >= 0 && i === copied && t === '' && v.dStart[last] === v.dEnd[last]) {
      // Dropped right after a drop (\x1b[m\x1b[K, or an invisible character next to a code): one
      // record, so colored output is no denser in records than PHP JSON with \/ in every path.
      v.oEnd[last] = j;
    } else {
      if (v.changes === maxChanges) throw new TooManyEscapes(`more than ${maxChanges} separate escapes or invisible characters in one string`);
      if (v.changes === v.dStart.length) grow(v);
      const k = v.changes++;
      v.dStart[k] = d;
      v.oStart[k] = i;
      v.dEnd[k] = d + t.length;
      v.oEnd[k] = j;
      v.step[k] = t.length === 1 ? j - i : 0;
    }
    d += t.length;
    copied = j;
    candidate.lastIndex = j;
  }
  if (v.changes === 0) return undefined;
  flushUnits();
  chunks.push(s.slice(copied));
  v.text = chunks.join('');
  return v;
}

/** Index of the last change starting at or before decoded position p (-1 if none). */
function changeAt(v: DecodedView, p: number): number {
  let lo = 0;
  let hi = v.changes - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (v.dStart[mid] <= p) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return k;
}

/** The original span behind decoded unit p. */
function unitSpan(v: DecodedView, p: number): [number, number] {
  const k = changeAt(v, p);
  if (k >= 0 && p < v.dEnd[k]) {
    const step = v.step[k];
    if (step === 0) return [v.oStart[k], v.oEnd[k]];
    const o = v.oStart[k] + (p - v.dStart[k]) * step;
    return [o, o + step];
  }
  const o = k < 0 ? p : v.oEnd[k] + (p - v.dEnd[k]);
  return [o, o + 1];
}

/** The original span behind text[from, to) of the view. */
export function originalSpan(v: DecodedView, from: number, to: number): [number, number] {
  return [unitSpan(v, from)[0], unitSpan(v, to - 1)[1]];
}

/**
 * The parts of the view around its changes, margin units on each side, merged: only there can
 * a value differ from the original. Detecting just these keeps a large string with one escape
 * from being scanned twice in full.
 */
export function changedWindows(v: DecodedView, margin: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < v.changes; k++) {
    const a = Math.max(0, v.dStart[k] - margin);
    const b = Math.min(v.text.length, v.dEnd[k] + margin);
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The decoded text (s itself when nothing decodes): the plain view, color codes left in. */
export const decodeText = (s: string): string => decodeView(s)?.text ?? s;

/**
 * s and what it decodes to, each once: the plain view and, with color codes in s, the terminal
 * view, and with %25XX in s the once view. For checks that must read a value both ways (a QR
 * code's content, an allow entry), as masking does: the terminal view alone loses a letter a code
 * was read to end with.
 */
export function decodedForms(s: string): string[] {
  const forms = new Set([s, decodeText(s)]);
  if (hasTwice(s)) forms.add(decodeView(s, MAX_CHANGES, false, true)?.text ?? s);
  if (hasTerminalCode(s)) forms.add(decodeView(s, MAX_CHANGES, true)?.text ?? s);
  return [...forms];
}

/** Shorter than this, a decoded twin is not remembered: two or three characters would be masked everywhere. */
const MIN_TWIN = 4;

/**
 * What a value with escapes in it reads as, decoded (color codes taken out too), when that differs:
 * remembered beside a password (mask.ts twinOf, which decides; proxy.ts learnTwins), so the views
 * find it however the text around it writes or splits it (%40 decoded with another escape, a
 * zero-width space or grep --color inside, the text URL-encoded once more), and learnWrittenForms
 * keeps each new written form. A password remembered only as written (percent-encoded, read from a
 * file) is otherwise in no view once the text decodes its escape.
 */
export function decodedTwin(value: string): string | undefined {
  const t = (hasTerminalCode(value) ? decodeView(value, MAX_CHANGES, true) : decodeView(value))?.text;
  return t !== undefined && t !== value && t.length >= MIN_TWIN ? t : undefined;
}
