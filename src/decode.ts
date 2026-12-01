// Decoded view of a string for detection: values written in an escape or encoding
// (alice%40corp.example, \u0040, &#64;, a zero-width space inside a codename, a terminal color
// code inside a value) are found in the view, then masked in their original written form. Every
// decoded unit maps back to an exact span of the original, so a hit maps back to the original bytes.
//
// Memory: only the places where the view differs from the original are recorded, in typed
// arrays, and a run of escapes of one length that each decode to one unit (%41%42%43, a line of
// fullwidth letters) is one record with a stride, not one per escape. The text is built from
// chunks. A 64 MB body with one &amp; costs about one copy of the string.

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
 * a body made almost entirely of separate escapes gets there: runs of them are one record, and so
 * are terminal codes next to each other. PHP JSON with \/ in every path is about 80,000 records a
 * MB, so one string of about 50 MB; heavily colored grep or jq output is about as dense.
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
// Something worth decoding. Quoted-printable only below a mail header that declares it.
// Octal \NNN is what git (core.quotePath, on by default: `git status` shows a Hangul file name
// as "\353\271\204..."), `sed -n l`, `ls -b` and C/shell strings write: three digits, one byte.
const TRIGGER = new RegExp(
  String.raw`[\x1b\x9b]|\\e[\[(]|\^\[[\[(]|%[0-9A-Fa-f]{2}|\\x[0-9A-Fa-f]{2}|\\[0-3][0-7]{2}|\\\/|\\u[0-9A-Fa-f]{4}|\\u\{[0-9A-Fa-f]{1,6}\}|\\U[0-9A-Fa-f]{8}|&#\d|&#[xX][0-9A-Fa-f]|&[a-zA-Z]+;|[${FULLWIDTH_SET}]|${IGNORABLE}`,
  'u',
);
// Terminal control sequences, out of the view: colors and line erases from grep --color, ls, git,
// jq -C, test runners. `grep --color` colors only the part of a line that matched, so a value
// searched by its start is split by codes (ab\x1b[01;31m\x1b[Kcd\x1b[m\x1b[Kef), and a colored key
// name puts codes between the key and its value. After ESC: CSI `[` parameters intermediates final
// (colors and erases are dropped; cursor moves and the rest read as one space, as they stand for
// one on screen), OSC `]` up to BEL or ESC \ (window titles, OSC 8 links: the link text stays), or
// a character set choice (ESC ( B from tput sgr0). An OSC with something to decode in it (ls
// --hyperlink writes a Hangul file name percent-encoded in the link) is not dropped whole: its
// `ESC ]` reads as a space and the rest stays in the view, decoded. That space depends on what
// follows, so a span holding it, decoded alone, reads ESC ] instead: a value written across it is
// still masked, only allow and forgetting miss that written form, which keeps it masked.
// ESC may also be written as an escape (\u001b in a JSON log written as a string, \x1b and \033
// in Python reprs and shell output, \e, ^[ as cat -v shows it); then only CSI and the usual
// character sets (^[(] in a regex or C:\e(x) in a path is not one): an OSC's end would be written
// escaped too.
// The C1 CSI character U+009B stands for ESC [. Each class is apart from the next and none holds
// ESC, so a scan stops at the next ESC: linear.
const ESC = '\x1b';
const C1_CSI = '\x9b';
const CSI_BODY = /[\x30-\x3f]*[\x20-\x2f]*([\x40-\x7e])/y;
const OSC = /\][^\x07\x1b]{0,4096}(?:\x07|\x1b\\)/y;
const CHARSET = /[()*+][0-9A-Za-z]/y;
const USUAL_CHARSET = /[()][0AB]/y;
const sticky = (re: RegExp, s: string, j: number): RegExpExecArray | null => {
  re.lastIndex = j;
  return re.exec(s);
};
/** The CSI sequence whose parameters start at j: what the view reads for it and where it ends. */
function csiAt(s: string, j: number): [string, number] | undefined {
  const m = sticky(CSI_BODY, s, j);
  return m ? [m[1] === 'm' || m[1] === 'K' ? '' : ' ', j + m[0].length] : undefined;
}
/** The sequence after an ESC that ends at j (raw ESC: OSC too). */
function afterEsc(s: string, j: number, raw: boolean): [string, number] | undefined {
  if (s[j] === '[') return csiAt(s, j + 1);
  const c = sticky(raw ? CHARSET : USUAL_CHARSET, s, j);
  if (c) return ['', j + c[0].length];
  const o = raw ? sticky(OSC, s, j) : null;
  if (!o) return undefined;
  const body = o[0].slice(1, o[0].endsWith('\x07') ? -1 : -2);
  return DECODABLE.test(body) ? [' ', j + 1] : ['', j + o[0].length];
}
const QP_HEADER = /^Content-Transfer-Encoding:[ \t]*quoted-printable[ \t]*\r?$/im;
// Where a change may start: the scan jumps between these and copies the rest in chunks.
const CANDIDATE = new RegExp(String.raw`[\x1b\x9b^%\\&=${FULLWIDTH_SET}]|${IGNORABLE}`, 'gu');
const DECODABLE = new RegExp(CANDIDATE.source, 'u');

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.', colon: ':',
  sol: '/', bsol: '\\', num: '#', percnt: '%', plus: '+', equals: '=', lowbar: '_', hyphen: '-', dash: '-',
};

const hex = (s: string) => parseInt(s, 16);
const isHex2 = (s: string, i: number) => /^[0-9A-Fa-f]{2}$/.test(s.slice(i, i + 2));

const isOctal3 = (s: string, i: number) => /^[0-3][0-7]{2}$/.test(s.slice(i, i + 3));

/** A byte escape at i: %XX, \xXX, \NNN (octal), or =XX (quoted-printable, when qp). Returns [byte, length] or undefined. */
function byteAt(s: string, i: number, qp: boolean): [number, number] | undefined {
  if (s[i] === '%' && isHex2(s, i + 1)) return [hex(s.slice(i + 1, i + 3)), 3];
  if (s[i] === '\\' && s[i + 1] === 'x' && isHex2(s, i + 2)) return [hex(s.slice(i + 2, i + 4)), 4];
  if (s[i] === '\\' && isOctal3(s, i + 1)) return [parseInt(s.slice(i + 1, i + 4), 8), 4];
  if (qp && s[i] === '=' && /^[0-9A-F]{2}$/.test(s.slice(i + 1, i + 3))) return [hex(s.slice(i + 1, i + 3)), 3];
  return undefined;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** What the escape at i decodes to and where it ends, or undefined if nothing decodes there. */
function escapeAt(s: string, i: number, qp: boolean): [string, number] | undefined {
  if (s[i] === ESC) return afterEsc(s, i + 1, true);
  if (s[i] === C1_CSI) return csiAt(s, i + 1);
  if ((s[i] === '\\' && s[i + 1] === 'e') || (s[i] === '^' && s[i + 1] === '[')) return afterEsc(s, i + 2, false);
  const e = unitAt(s, i, qp);
  const seq = e?.[0] === ESC ? afterEsc(s, e[1], false) : e?.[0] === C1_CSI ? csiAt(s, e[1]) : undefined;
  return seq ?? e;
}

/** One escaped unit at i (a byte sequence, \u, an entity, an invisible or fullwidth character). */
function unitAt(s: string, i: number, qp: boolean): [string, number] | undefined {
  const b = byteAt(s, i, qp);
  if (b) {
    // One UTF-8 sequence (1-4 escaped bytes) becomes one code point; invalid bytes stay as written.
    const [lead, len] = b;
    const n = lead < 0x80 ? 1 : lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
    const bytes = [lead];
    let j = i + len;
    while (n > 0 && bytes.length < n) {
      const c = byteAt(s, j, qp);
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
  const c = s[i];
  if (c === '\\' && s[i + 1] === 'u' && /^[0-9A-Fa-f]{4}$/.test(s.slice(i + 2, i + 6))) return [String.fromCharCode(hex(s.slice(i + 2, i + 6))), i + 6];
  if (c === '\\') {
    // \/ (JSON as PHP's json_encode writes it by default): a URL or a base64 key with "/" in it
    // would otherwise not match the rules (https:\/\/hooks.slack.com\/…).
    if (s[i + 1] === '/') return ['/', i + 2];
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
  // Fullwidth letters, digits and @ . - _ only: the punctuation（）！？is everyday CJK text, and
  // folding it would decode nearly every Japanese or Chinese string for nothing.
  if (FULLWIDTH.test(s[i])) return [String.fromCharCode(code - 0xfee0), i + 1];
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

/** The decoded view, or undefined when nothing in s decodes (the common case). Throws TooManyEscapes past MAX_CHANGES. */
export function decodeView(s: string, maxChanges = MAX_CHANGES): DecodedView | undefined {
  const qp = QP_HEADER.test(s);
  if (!TRIGGER.test(s) && !(qp && /=(?:[0-9A-F]{2}|\r?\n)/.test(s))) return undefined;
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
  CANDIDATE.lastIndex = 0;
  for (let m = CANDIDATE.exec(s); m; m = CANDIDATE.exec(s)) {
    const i = m.index;
    if (i < copied) continue;
    const e = escapeAt(s, i, qp);
    if (!e) continue;
    const [t, j] = e;
    if (i > copied) {
      flushUnits();
      chunks.push(s.slice(copied, i));
      d += i - copied;
    }
    if (t.length === 1) units.push(t.charCodeAt(0));
    else if (t.length > 1) {
      flushUnits();
      chunks.push(t);
    }
    const last = v.changes - 1;
    if (last >= 0 && i === copied && t.length === 1 && v.step[last] === j - i) {
      // The same kind of escape right after a run of them: the run grows, no new record.
      v.dEnd[last]++;
      v.oEnd[last] = j;
    } else if (last >= 0 && i === copied && t === '' && v.dStart[last] === v.dEnd[last]) {
      // Dropped right after a drop (\x1b[m\x1b[K, zero-width characters in a row): one drop.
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
    CANDIDATE.lastIndex = j;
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

/** The decoded text (s itself when nothing decodes). */
export const decodeText = (s: string): string => decodeView(s)?.text ?? s;
