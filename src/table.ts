// Keyed values in tables and name/value pairs: a column whose header is a key word, or a name
// field next to a value field (k8s env, ECS, aws ssm, Terraform set), has each value checked by the
// keyed rules as if written "<name>: <value>". detect.ts passes those rules in (KeyedRules): they
// live in its RULES, which this file cannot import without a cycle.

import type { Basis, Kind, Rule } from './detect.ts';
import { BRN_KEY, ECOM_KEY, HEALTH_INS_KEY, KO_PW, LICENSE_KEY, PASSPORT_KEY, RRN_KEY } from './korea.ts';
import { LINE_NUMBER, pastChar, SECRET_NAME } from './rule-util.ts';

/** The rules marked keyed, and the value check under a secret-named key. */
export interface KeyedRules {
  rules: readonly Rule[];
  secret: (value: string, key: string) => boolean;
}

// Tables: CSV, TSV, psql and Markdown output, a Read of a CSV file (line numbers in front). A
// keyed value in row 5 has its key word in the header only, out of nearKeyword's reach on the
// same line. So the first line of a table whose cells are names gives each column a key: a
// column whose header is a key word has every cell checked by the keyed rules as if written
// "<header>: <cell>" (the same value checks and checksums), the whole cell or nothing. A table
// read from the middle (Read with offset, grep for one row) has no header and is not covered.
// Account columns only when the header names the account itself: 입금일시, 입금액, 송금번호 and 은행코드
// hold dates, amounts and transfer IDs of the same shape. No US keys (ssn, phone, contact): the
// table check is not widened (CONTRIBUTING), and a new header word can close a password table
// above it; a hyphenated SSN or phone number is found by its shape anywhere.
const HEADER_KEYS = [LICENSE_KEY, PASSPORT_KEY, BRN_KEY, RRN_KEY, HEALTH_INS_KEY, /계좌|bank[ _-]?account/i, ECOM_KEY]
  .map((r) => new RegExp(r.source, r.flags.replace('g', '')))
  .concat(new RegExp(SECRET_NAME, 'i'), new RegExp(`${KO_PW}|암호`), /account(?:[_-]?ids?)?|owner[_-]?id|registry[_-]?id/i); // i18n-ignore
// A cheap test before splitting a line into cells: any key word at all (case-insensitive, so it
// also lets through what the case-sensitive keys then reject).
const HEADER_HINT = new RegExp(HEADER_KEYS.map((r) => `(?:${r.source})`).join('|'), 'i');
// Read output: "     5\t" or "     5→" before each line.
const LINE_NO = new RegExp(`^${LINE_NUMBER}`);
// grep -n and rg output: "customers.csv:3:" (a context line "customers.csv-3-"), "3:" for one file.
// The file has no delimiter or quote in it, and no space unless it is an absolute path (the Grep
// tool prints those: /Users/me/My Drive/a.csv, C:\x\a.csv). Not "customers.csv:" without a line
// number: a report of "file.go:Name<tab>…" lines (symbols, test results) reads the same.
// Groups: file and line number (file:3: or file-3-), or the line number alone. A context line's file
// runs to the last -N- before the cells, so a dated name (2024-11-30.csv-1-) stays whole. A file of
// digits (and date joiners) is a time (12:30:45,…, 2024-11-30T12:30:45,…), refused in grepHeader.
const GREP_LEAD =
  /^((?:[A-Za-z]:\\|\/)[^:,|"\t]{0,299}|[^\s:,|"]{1,300}):(\d{1,9}):|^((?:[A-Za-z]:\\|\/)[^:,|"\t]{0,299}|[^\s:,|"]{1,300})-(\d{1,9})-|^(\d{1,9})[:-]/;
const VIMGREP_COLUMN = /^\d{1,9}:/; // rg --vimgrep: file:line:column:
const RULE_LINE = /^[\s|:+=-]*$/; // psql ----+---- and Markdown |---|:--:| (with a "-": tested apart)
const MAX_COLUMNS = 200;
const MAX_HEADER = 64;
// A column name: letters, digits and a few joiners, once Markdown emphasis (**Passport**, `token`)
// and a trailing note in brackets (연락처(휴대폰), 금액(원)) are taken off. A header line is all
// names, the first one may be empty (pandas' index column). Not code (login(user, password)), a
// list with a comma after each line, an assignment or a quoted value: nearKeyword and the key
// rules cover those.
const HEADER_CELL = /^[\p{L}\p{N}_. #/-]+$/u;
const MAX_KEY_WORDS = 3; // a key column's name; a longer one is prose (we keep the password, …)
const MAX_HEADER_WORDS = 6; // any other column's name (Customer Full Legal Name)
// SQL is not a header: SELECT id, password FROM users. A key column with an SQL word is a clause.
// "select … from" is looked for in two steps (sqlLine): as one regex, .* read the rest of the line
// again from every "select".
const SQL_START = /^\s*(?:select|insert|update|delete|with|create|alter)\b/i;
const SQL_SELECT = /\bselect\b/i;
const SQL_FROM = /\bfrom\b/i;
const LINE_END = /[\n\r\u2028\u2029]/;
function sqlLine(body: string): boolean {
  if (SQL_START.test(body)) return true;
  for (const part of body.split(LINE_END)) {
    const m = SQL_SELECT.exec(part);
    if (m && SQL_FROM.test(part.slice(m.index + m[0].length))) return true;
  }
  return false;
}
const SQL_WORD = /(?<![\p{L}\p{N}_])(?:select|from|where|into|values|join|and|or|as)(?![\p{L}\p{N}_])/iu;
// A column about the key, not holding it: password_changed_at, token_expires_at, passportExpiry,
// 여권만료일, 비밀번호 변경일시, 계좌명. A whole row of timestamps or names would be masked.
const HEADER_ABOUT =
  /(?:[_ .-]|(?-i:(?<=[a-z])(?=[A-Z])))(?:at|on|date|time|timestamp|expires?|expiry|expiration|ttl|lifetime|count|len|length|amount|status|type|name|hint|policy|rule|updated|changed?|created|issued|used|last_?set|prefix|suffix|last4|min|max|attempts|version|ref|second|per_\w+)s?$|(?:일|일시|일자|시각|시간|기한|만료|액|금액|코드|명|수|여부|상태|유형|종류)$/i;
// A secret column's cell that is a date, a time, a number with a unit or an environment variable
// name (a table of settings: | Secret | OAUTH2_CLIENT_SECRET |) is not the secret.
const NOT_TABLE_SECRET = /^(?:\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?|\d{1,2}:\d{2}(?::\d{2})?|[\d.,]+\s?[A-Za-z%]{0,3}|[A-Z][A-Z0-9_]*)$/;
const SECRET_HEADER = new RegExp(`^(?:${SECRET_NAME})$`, 'i');
// What a key column of a settings table names instead of holding: an algorithm or a key file
// (| Encryption Key | AES-256 |, | Private Key | id_ed25519 |).
const KEY_KIND =
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|(?:aes|des|3des|rsa|dsa|ecdsa|ec|ed25519|ed448|x25519|hmac|sha|sha1|sha2|sha3|chacha20|blowfish|pbkdf2|bcrypt|scrypt|argon2(?:id|i|d)?)(?:[-_]?\d+)?(?:[-_](?:gcm|cbc|ctr|cfb|ofb|ecb|sha\d+|poly1305|p\d+))*)$/i;
const SKIPPED_ROWS = 3; // rows of another width in a row end the table
// A key column's cell that is itself a name with a key word in it (zendesk-secret-key,
// SlackBotToken, db_password): the "header" was a row of names (a list of rules, of test cases, a
// report), not the head of a table of values. Words: split at - _ . and camel humps; each one a
// plain word of letters (a digit run only in front of a lowercase word: 1password, 2fa), so a
// random token (Xq7Lm9…) or a password with digits in it (SuperSecret7731, Blue-Pass-Tiger-4417,
// Blue_7Tiger_Pass) is no name.
const NAME_WORD = /^(?:\d+[a-z]+|[A-Za-z][a-z]+|[A-Z]{2,6})$/;
const KEY_WORD = /^(?:password|passwd|pwd|pw|pass|passphrase|passcode|secrets?|tokens?|credentials?|keys?|apikey)$/i;
// A rule or setting id: lowercase words of letters and digits joined by - or _, one of them a key
// word (azure01-client-secret, gcp_api_key_v2). Only to tell a list's first row from a table's:
// as a value under a key column it may be a real password (blue-pass-tiger-4417), so cells are not
// skipped for it.
function ruleId(v: string): boolean {
  if (v.length > 64 || !/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(v)) return false;
  return v.split(/[-_]/).some((w) => /[a-z]/.test(w) && KEY_WORD.test(w.replace(/\d+$/, '')));
}

function nameLike(v: string): boolean {
  if (v.length > 64 || !/^[A-Za-z0-9][\w.-]*$/.test(v)) return false;
  // Joined by - a name is lowercase (acme-secret-key); capitals there make a passphrase
  // (Copper-Falcon-Secret). Not for _ and .: test and .NET names are written so
  // (Should_Reject_Expired_Token, ConnectionStrings__DbPassword, Settings.ApiKey).
  if (v.includes('-') && /[A-Z]/.test(v)) return false;
  const words = v.split(/[-_.]|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
  return words.length >= 2 && words.every((w) => NAME_WORD.test(w)) && words.some((w) => KEY_WORD.test(w));
}

interface Cell {
  value: string;
  start: number;
}

/** The cells of a line (offsets in the line), or null when a quoted CSV cell is not closed on it. */
function cells(line: string, delim: string): Cell[] | null {
  const out: Cell[] = [];
  let i = 0;
  let pipe = false;
  if (delim === '|') {
    // Leading and trailing pipes frame a Markdown row.
    // psql has neither: its last cell may be empty.
    const lead = /^[ \t]*\|/.exec(line);
    if (lead) i = lead[0].length;
    pipe = !!lead;
  }
  while (i <= line.length && out.length <= MAX_COLUMNS) {
    let end = line.indexOf(delim, i);
    if (end < 0) end = line.length;
    let a = i;
    let b = end;
    if (delim === ',') {
      while (a < b && line[a] === ' ') a++;
      if (line[a] === '"') {
        // "" inside is an escaped quote; the cell is kept as written (a value with a quote in it
        // is not checked as itself, but the row's other cells still are).
        let close = line.indexOf('"', a + 1);
        while (close >= 0 && line[close + 1] === '"') close = line.indexOf('"', close + 2);
        if (close < 0) return null;
        end = line.indexOf(',', close);
        if (end < 0) end = line.length;
        if (line.slice(close + 1, end).trim()) return null;
        out.push({ value: line.slice(a + 1, close), start: a + 1 });
        i = end + 1;
        continue;
      }
    }
    while (a < b && (line[a] === ' ' || line[a] === '\t')) a++;
    while (b > a && (line[b - 1] === ' ' || line[b - 1] === '\t' || line[b - 1] === '\r')) b--;
    if (pipe && end === line.length && a === b) break; // after a trailing pipe
    out.push({ value: line.slice(a, b), start: a });
    i = end + 1;
  }
  return out.length > MAX_COLUMNS ? null : out;
}

/** What starts every row of a table, as on its header line: Read's line number, or grep's file and line. */
type Lead = { kind: 'read' } | { kind: 'grep'; file: string; last: number; column: boolean; gapless: boolean };

interface Header {
  delim: string;
  lead: Lead | null;
  width: number;
  /** column → header written for the keyed rules */
  keys: Map<number, string>;
  /** the header line's cells as written, to tell a header from a row of the same list */
  cells: string[];
  /** a row of the table has been read: only the first one is compared with the header */
  read: boolean;
}

/** A header cell as a column name, or null when it is not one. */
function columnName(v: string): string | null {
  let s = v.replace(/^\*\*(.+)\*\*$|^`(.+)`$/, '$1$2');
  // A closing note in brackets is not part of the name: "Password (prod)". By hand: as a regex
  // (\s*\([^()]*\)$) a long run of blanks in a cell took the square of its length.
  if (s.endsWith(')')) {
    const open = s.lastIndexOf('(');
    if (open >= 0 && s.indexOf(')', open) === s.length - 1) s = s.slice(0, open).trimEnd();
  }
  // A fraction is a value, not a name: a report line "AnthropicApiKey<tab>tp 1/1<tab>fp 3/3".
  return s.length <= MAX_HEADER && HEADER_CELL.test(s) && !/\d\s*\/\s*\d/.test(s) ? s : null;
}

// Words of a column's name joined as headerOf joins them ("API Key" → "API_Key"), so the cheap test
// sees the key names the column check will: api[_-]?key does not match across a space. Only on a
// line with such a pair (a word, then key or id), so other text does not pay for a second pass.
const SPACED_KEY = /[A-Za-z0-9] +(?:key|ids?)(?![A-Za-z0-9])/i;
const joinWords = (s: string) => s.replace(/(?<=[A-Za-z0-9]) +(?=[A-Za-z0-9])/g, '_');

/**
 * An open table of names: a settings or docs table whose header has no key column
 * (| Option | Description |) holds rows like | API Key | Your key from the console |, which read as
 * a header of their own and would make the names below secrets. Such a row is a row of the open
 * table. Only | and tab tables (docs and TSV; comma lines are as often prose), only once the table
 * shows itself (a rule line or a row under its header), and only while its rows start with a name:
 * a row starting with a number is data, and a blank line or a box's closing border ends it.
 */
interface NamesTable { delim: string; width: number; shown: boolean; rows: number }
const NUMBER_CELL = /^\d+(?:[.,]\d+)?$/;

function tableDelim(body: string): string {
  return body.includes('\t') ? '\t' : body.includes('|') ? '|' : '';
}

/** The state after this line (Read's line number already taken off). */
function nextNames(t: NamesTable | null, body: string): NamesTable | null {
  if (!body.trim()) return null;
  if (body.includes('-') && RULE_LINE.test(body)) {
    if (!t) return null;
    // A mysql box closes with a +---+ border under its rows; another box may follow.
    if (body.trimStart().startsWith('+') && t.rows > 0) return null;
    t.shown = true;
    return t;
  }
  const delim = tableDelim(body);
  if (!delim) return null;
  const row = cells(body.replace(/^\uFEFF/, ''), delim);
  if (!row || row.length < 2) return null;
  const first = row[0].value;
  if (t && delim === t.delim && row.length === t.width && first && !NUMBER_CELL.test(first) && columnName(first) !== null) {
    t.rows++;
    t.shown = true;
    return t;
  }
  for (let i = 0; i < row.length; i++) {
    const v = row[i].value;
    if ((v || i > 0) && (columnName(v) === null || NUMBER_CELL.test(v))) return null;
  }
  return { delim, width: row.length, shown: false, rows: 0 };
}

/** A header candidate that is a row of the open table of names. */
function inNames(head: Header, t: NamesTable | null): boolean {
  return !!t && t.shown && t.delim === head.delim && t.width === head.width && (!head.lead || head.lead.kind === 'read');
}

function header(line: string): Header | null {
  if (!/[,\t|]/.test(line) || !(HEADER_HINT.test(line) || (SPACED_KEY.test(line) && HEADER_HINT.test(joinWords(line))))) return null;
  // The first line of a table inside a JSON string starts with the opening of that string
  // ({"content":"id,name,…): the header is what follows it.
  const lead = JSON_LEAD.exec(line);
  if (lead) return headerOf(line) ?? headerOf(line.slice(lead[0].length));
  const plain = headerOf(line);
  if (!plain) return grepHeader(line);
  // A grep context line can read as a plain header too (c.csv-1-passport is a name): with a file
  // in front that looks like one, the rows will carry the prefix.
  const m = GREP_LEAD.exec(line);
  const file = m?.[1] ?? m?.[3];
  return file && /[./\\]/.test(file) ? (grepHeader(line) ?? plain) : plain;
}

/** A header line printed by grep with its file and line number in front (grep -n, the Grep tool). */
function grepHeader(line: string): Header | null {
  const m = GREP_LEAD.exec(line);
  if (!m) return null;
  const file = m[1] ?? m[3] ?? '';
  // A date or time is not a file: 12:30:45,… or 2024-11-30T12:30:45,… is not file 12 (or 2024-11-30T12) line 30.
  if (/\d/.test(file) && /^[\d./T-]+$/.test(file)) return null;
  const lead: Lead = { kind: 'grep', file, last: Number(m[2] ?? m[4] ?? m[5]), column: false, gapless: false };
  const rest = line.slice(m[0].length);
  let head = headerOf(rest, lead);
  if (!head && m[2] !== undefined) {
    const col = VIMGREP_COLUMN.exec(rest);
    if (col) {
      lead.column = true;
      head = headerOf(rest.slice(col[0].length), lead);
    }
  }
  // grep leaves out the blank lines that end a table. A CSV or TSV file is one table, so its matches
  // far below the header still belong to it; a file of Markdown or psql tables holds many, so a row
  // there must follow the header line by line (a row of another table far below is not under it).
  if (head) lead.gapless = head.delim === '|';
  return head;
}

/** Where a row starts after its lead (line number or grep prefix), or -1 when it has none. */
function leadOf(lead: Lead, line: string): number {
  if (lead.kind === 'read') return LINE_NO.exec(line)?.[0].length ?? -1;
  // The file as written on the header line (a name with - in it is not split again).
  if (!line.startsWith(lead.file)) return -1;
  const rest = line.slice(lead.file.length);
  const m = (lead.file ? /^[:-](\d{1,9})[:-]/ : /^(\d{1,9})[:-]/).exec(rest);
  if (!m) return -1;
  // grep prints a file's lines in order: a number that does not go up is not the same output.
  const n = Number(m[1]);
  if (n <= lead.last || (lead.gapless && n !== lead.last + 1)) return -1;
  let off = lead.file.length + m[0].length;
  if (lead.column) {
    const col = VIMGREP_COLUMN.exec(line.slice(off));
    if (!col) return -1;
    off += col[0].length;
  }
  lead.last = n;
  return off;
}

function headerOf(line: string, grep?: Lead): Header | null {
  // A BOM starts a CSV saved by Excel (also after the line number of a Read, or grep's prefix).
  const numbered = grep ? null : LINE_NO.exec(line.replace(/^\uFEFF/, ''));
  const body = (numbered ? line.replace(/^\uFEFF/, '').slice(numbered[0].length) : line).replace(/^\uFEFF/, '');
  if (sqlLine(body)) return null;
  const delim = body.includes('\t') ? '\t' : body.includes('|') ? '|' : body.includes(',') ? ',' : '';
  if (!delim) return null;
  const row = cells(body, delim);
  if (!row || row.length < 2) return null;
  const names: string[] = [];
  for (let i = 0; i < row.length; i++) {
    const v = row[i].value;
    if (!v && i === 0) {
      names.push('');
      continue;
    }
    const name = v ? columnName(v) : null;
    // A short number first is an index, not a column's name: "41 | kind | token" is a row. A year
    // or a later number can be a name (2024,password; name,2023,2024,password).
    if (name === null || name.split(/\s+/).length > MAX_HEADER_WORDS || (i === 0 && /^\d{1,3}$/.test(name))) return null;
    names.push(name);
  }
  if (names.filter(Boolean).length < 2) return null;
  const keys = new Map<number, string>();
  names.forEach((n, i) => {
    if (!n || n.split(/\s+/).length > MAX_KEY_WORDS || (/\s/.test(n) && SQL_WORD.test(n))) return;
    // "bank account" → "bank_account", so a key rule reads it as one name; Korean (주민 번호) stays.
    const name = n.replace(/(?<=[A-Za-z0-9])\s+(?=[A-Za-z0-9])/g, '_');
    if (/^pass$/i.test(name)) return; // a test result or a score
    if (!HEADER_ABOUT.test(name) && HEADER_KEYS.some((k) => k.test(name))) keys.set(i, name);
  });
  return keys.size ? { delim, lead: grep ?? (numbered ? { kind: 'read' } : null), width: row.length, keys, cells: row.map((c) => c.value), read: false } : null;
}

/**
 * The header was a row of a list: the first row repeats every non-empty cell outside the key
 * columns, two at least, and holds another key-named id under each secret key column. One is
 * not enough: a default-account table (user,password over user,<pw>) echoes its single other
 * column; and a sample first row (service | env | <a password>) holds a value.
 */
function repeatsHeader(h: Header, row: Cell[]): boolean {
  // Lists of names were secret columns only; a passport or account column is never one. Under each
  // key column a name must stand (an empty cell is a table row with a gap, not a list).
  for (const [i, name] of h.keys) {
    const v = row[i].value;
    if (!SECRET_HEADER.test(name) || !v || (!nameLike(v) && !ruleId(v))) return false;
  }
  let same = 0;
  for (let i = 0; i < row.length; i++) {
    if (h.keys.has(i) || !h.cells[i]) continue;
    if (row[i].value !== h.cells[i]) return false;
    same++;
  }
  return same >= 2;
}

/**
 * A keyed rule's value for "<name>: <value>", when it is the whole value, with the basis the rule
 * gives it there (its check's, or its own): the name stands where its key word would (keyword), a
 * resident number may pass by its checksum instead, a bare business number needs both.
 */
function keyedValue(name: string, value: string, keyed: KeyedRules): { kind: Kind; basis: Basis } | null {
  // A secret-named column: the cell is the value whole, so the key rules' end at & \ ; ) does
  // not apply (abc&12345XY is one password). A cell with a space is prose.
  if (SECRET_HEADER.test(name)) {
    if (/\s/.test(value) || NOT_TABLE_SECRET.test(value) || KEY_KIND.test(value) || /^[A-Za-z_$][\w$.]*\(.*\)$/.test(value)) return null;
    return keyed.secret(value, name) ? { kind: 'SECRET', basis: 'keyword' } : null;
  }
  const text = `${name}: ${value}`;
  for (const rule of keyed.rules) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text))) {
      if (m[0].length === 0) {
        rule.re.lastIndex = pastChar(text, m.index);
        continue;
      }
      const v = rule.group ? m[rule.group] : m[0];
      if (v !== value || m.index + m[0].length !== text.length || (rule.kind === 'SECRET' && NOT_TABLE_SECRET.test(v))) continue;
      const passed = rule.check ? rule.check(v, m) : true;
      // A rule that picks the kind per value (an SSN or an ITIN; null: neither) picks it here too.
      const kind = passed && (rule.classify ? rule.classify(v) : rule.kind);
      if (kind) {
        rule.re.lastIndex = 0;
        return { kind, basis: passed === true ? rule.basis : passed };
      }
    }
  }
  return null;
}

/** The opening of a JSON string value before a table: `{"content":"`, `["`, `"content": "`. */
const JSON_TAIL = /(?<!\\)"[\s\]}]*,?$/;
// The blanks after the line's start are read once: with \[?\s* right after ^\s*, a line that starts
// with a long run of them took the square of its length.
const JSON_LEAD = /^\s*(?:(?:\[\s*)?[[{]\s*(?:"[\w.-]{1,40}"\s*:\s*)?|"[\w.-]{1,40}"\s*:\s*)"(?=[^"])/;

/** Keyed values in the columns of tables in text, with the span of each cell. */
type TableHit = { value: string; kind: Kind; basis: Basis; start: number; end: number };
export function tableHits(text: string, keyed: KeyedRules): TableHit[] {
  const out = linesHits(text, /\n/g, 0, false, keyed);
  // A table inside a JSON string (an MCP result, an API response, a file in a JSON value): its
  // lines end at an escaped break (not after an escaped backslash). Read per real line, so a
  // literal \n inside a cell of a plain table (mysql -B) does not split its row. A bare JSON string
  // that starts with the header line (jq without -r) is not read: docs/detection.md.
  if (text.includes('\\n')) {
    // The next escaped break, looked up forward only (lastIndexOf from each line end rescanned back
    // to the start of the text: quadratic on many lines).
    let esc = text.indexOf('\\n');
    for (let at = 0; at <= text.length; ) {
      let nl = text.indexOf('\n', at);
      if (nl < 0) nl = text.length;
      if (esc >= 0 && esc < at) esc = text.indexOf('\\n', at);
      if (esc >= 0 && esc < nl) out.push(...linesHits(text.slice(at, nl), /(?<=(?<!\\)(?:\\\\)*)(?:\\r)?\\n/g, at, true, keyed));
      at = nl + 1;
    }
  }
  return out;
}

/** json: the lines come from inside a JSON string, so a last row may end with its closing ("}). */
function linesHits(text: string, BREAK: RegExp, base: number, json: boolean, keyed: KeyedRules): TableHit[] {
  const out: TableHit[] = [];
  let head: Header | null = null;
  let skipped = 0;
  // The open table of names (NamesTable), and whether a key table is open (its rows are values,
  // so no table of names is tracked until a blank or non-table line).
  let names: NamesTable | null = null;
  let keyTable = false;
  // A Markdown rule line right after a line: that line heads a table of its own, even straight
  // under another table's rows.
  const ruleNext = (from: number) => {
    BREAK.lastIndex = from;
    const m = BREAK.exec(text);
    const next = text.slice(from, m ? m.index : text.length).replace(LINE_NO, '');
    return next.trimStart().startsWith('|') && next.includes('-') && RULE_LINE.test(next);
  };
  const headerUnder = (line: string, ctx: NamesTable | null, from: number) => {
    const h = header(line);
    if (!h || (inNames(h, ctx) && !(h.delim === '|' && ruleNext(from)))) return null;
    keyTable = true;
    names = null;
    return h;
  };
  for (let at = 0; at <= text.length; ) {
    BREAK.lastIndex = at;
    const m = BREAK.exec(text);
    const nl = m ? m.index : text.length;
    const line = text.slice(at, nl);
    const start = at;
    at = m ? nl + m[0].length : text.length + 1;
    // The state before this line, for a header found on it.
    const above: NamesTable | null = names ? { ...names } : null;
    const bare = line.replace(LINE_NO, '');
    if (keyTable) {
      if (!bare.trim() || !tableDelim(bare)) keyTable = false;
    } else names = nextNames(names, bare);
    if (head) {
      // grep -C puts -- between groups of lines.
      if (head.lead?.kind === 'grep' && line === '--') continue;
      const off = head.lead ? leadOf(head.lead, line) : 0;
      if (off < 0) head = null;
      else {
        const body = line.slice(off);
        if (body.includes('-') && RULE_LINE.test(body)) continue;
        if (!body.trim() || !body.includes(head.delim)) head = null;
        else {
          let row = cells(body, head.delim);
          if (json && JSON_TAIL.test(body)) {
            const bare = cells(body.replace(JSON_TAIL, ''), head.delim);
            if (bare && bare.length === head.width) row = bare;
          }
          const h = head;
          // A first row that repeats every other cell of the header (prefix | bare | x-api-key over
          // prefix | bare | y-api-token): the "header" was one more row of a list, not a header.
          // Only every cell of the first row: a value may echo its column's name (a user column
          // holding "user", an active column holding "active") in a real table.
          if (row && row.length === h.width && !h.read && repeatsHeader(h, row)) head = null;
          else if (row && row.length === h.width) {
            skipped = 0;
            h.read = true;
            for (const [i, name] of h.keys) {
              let { value, start: s } = row[i];
              // Markdown code in a cell: the value is inside the backticks.
              if (h.delim === '|' && /^`[^`]+`$/.test(value)) {
                value = value.slice(1, -1);
                s++;
              }
              if (!value || nameLike(value)) continue;
              const found = keyedValue(name, value, keyed);
              if (found) out.push({ value, ...found, start: base + start + off + s, end: base + start + off + s + value.length });
            }
            continue;
          }
          // A row of another width: another table may start here, else skip the row (a cell
          // with the delimiter in it), but not many in a row (other output under the header).
          const next = headerUnder(line, above, at);
          if (next) {
            head = next;
            skipped = 0;
          } else if (++skipped >= SKIPPED_ROWS) head = null;
          continue;
        }
      }
    }
    head = headerUnder(line, above, at);
    skipped = 0;
  }
  return out;
}

// A secret whose name and value sit in two fields of one object: k8s env and ECS task
// definitions (name/value), Render envVars and Postman (key/value), aws ssm get-parameter
// (Name/Value), CloudFormation (ParameterKey/ParameterValue), Terraform helm_release set blocks.
// The value is judged as "<name>: <value>" by the key rules (keyedValue), so templates, $(VAR),
// placeholders and weak values stay out as they do after a key name. Pairs only within one
// object: a {…} that holds fields and nothing else (a code block, a heredoc or a YAML list inside
// braces is not one), or the sibling keys of one YAML mapping (a list item ends at the next "- "
// or a shallower line; a line at the same column that is not a key, or ---, ends the mapping).
// A name with a space is a title (an Ansible task), not a key name.
const PAIR_NAME = /^(?:name|key|parameterkey)$/i;
const PAIR_VALUE = /^(?:value|parametervalue)$/i;
const PAIR_NAME_OK = /^\S{1,200}$/;
// An innermost {…} with no brace inside, so each scan stops at the next brace (linear).
const BRACE_UNIT = /\{([^{}]{1,4000})\}/g;
// One field of a brace unit, read in turn from where the last one ended (sticky): "k": "v",
// k: v (a YAML flow mapping), k = "v" (HCL); quotes may be escaped (JSON inside a JSON string,
// then with no escape inside). A string may hold escapes (\" \n \u00e9: a Postman description);
// a flat [...] is read past (tags). A bare value runs to a comma or a space, so A#B stays whole;
// after = it is code (value = someVar in a block), not HCL, so the field fails the object.
export const PAIR_FIELD = /(\\?["']?)([\w.$/-]{1,100})\1[ \t]*(?::[ \t]*(?:"((?:[^"\\\n]|\\.){0,512})"|\\"([^"\\\n]{0,512})\\"|'((?:[^'\\\n]|\\.){0,512})'|(\[[^[\]{}]{0,1000}\])|([^\s"',{}[\]\\][^\s,{}[\]\\]{0,511}))|=[ \t]*(?:"((?:[^"\\\n]|\\.){0,512})"|\\"([^"\\\n]{0,512})\\"|'((?:[^'\\\n]|\\.){0,512})'|(\[[^[\]{}]{0,1000}\])|(-?\d[\d.]*|true|false|null)(?![\w.])))/dy;
// Between fields: commas, space, and comments (# and // to the line end, /* */).
const PAIR_GAP = /(?:[\s,]+|(?:#|\/\/)[^\n]*|\/\*(?:[^*]|\*(?!\/)){0,2000}\*\/)*/y;
// One YAML line: [indent][- ]key: value [ #comment]. A # with no space before it is part of the value.
export const YAML_FIELD = /^([ \t]*)(-[ \t]+)?(["']?)(name|key|parameterkey|value|parametervalue)\3[ \t]*:[ \t]*(?:"([^"\n]{1,512})"|'([^'\n]{1,512})'|([^\s"'#]\S{0,511}))(?:[ \t]+#.*|[ \t]*)$/di;
// Any mapping key line (a sibling that keeps the mapping going), and a list item.
export const YAML_KEY = /^[ \t]*(?:-[ \t]+)?(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'|[^\s:#'"-][^:\n]{0,200})[ \t]*:(?:[ \t]|$)/;
const YAML_ITEM = /^([ \t]*)-[ \t]+(?=\S)/;
const YAML_NAME = /(?:name|key|parameterkey)["']?[ \t]*:/gi;
const PAIR_REACH = 40; // lines looked at on each side of a name in a YAML mapping
const YAML_VALUE = /(?:value|parametervalue)["']?[ \t]*:/gi;

type PairField = { key: string; value: string; start: number };

/** Secret values paired with a secret name in another field of the same object. */
export function pairHits(text: string, keyed: KeyedRules): TableHit[] {
  if (!/value/i.test(text)) return [];
  const out: TableHit[] = [];
  BRACE_UNIT.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = BRACE_UNIT.exec(text)); ) {
    if (!/value/i.test(m[1])) continue;
    const fields = braceFields(m[1], m.index + 1);
    if (!fields) continue;
    const values = fields.filter((f) => PAIR_VALUE.test(f.key));
    // Two value fields in one object: which name goes with which is a guess.
    if (values.length !== 1) continue;
    const v = values[0];
    for (const n of fields) {
      if (!PAIR_NAME.test(n.key) || !PAIR_NAME_OK.test(n.value)) continue;
      const found = keyedValue(n.value, v.value, keyed);
      if (found) {
        out.push({ value: v.value, ...found, start: v.start, end: v.start + v.value.length });
        break;
      }
    }
  }
  if (text.includes(':')) out.push(...yamlPairs(text, keyed));
  return out;
}

/** The fields of a {…} body when it holds fields and nothing else, else null. */
function braceFields(body: string, base: number): PairField[] | null {
  const fields: PairField[] = [];
  PAIR_GAP.lastIndex = 0;
  PAIR_GAP.exec(body);
  let at = PAIR_GAP.lastIndex;
  while (at < body.length) {
    PAIR_FIELD.lastIndex = at;
    const f = PAIR_FIELD.exec(body);
    if (!f) return null;
    let g = 3;
    while (f[g] === undefined) g++;
    // A list, or a value with an escape in it (its raw text is not the value), is never paired.
    const skip = g === 6 || g === 11 || f[g].includes('\\');
    fields.push({ key: f[2], value: skip ? '' : f[g], start: base + f.indices![g]![0] });
    const end = PAIR_FIELD.lastIndex;
    PAIR_GAP.lastIndex = end;
    PAIR_GAP.exec(body);
    at = PAIR_GAP.lastIndex;
    if (at === end && at < body.length) return null; // fields need a comma or a break between them
  }
  return fields;
}

type YamlLine = { skip: boolean; barrier: boolean; col: number; item: boolean; keyCol: number; key: boolean; field?: PairField & { name: boolean } };

/** One line of YAML (a Read of the file too: its line number is not part of the line). */
function yamlLine(text: string, start: number): YamlLine & { end: number } {
  let end = text.indexOf('\n', start);
  if (end < 0) end = text.length;
  let line = text.slice(start, end);
  if (line.endsWith('\r')) line = line.slice(0, -1);
  const no = LINE_NO.exec(line);
  const off = no ? no[0].length : 0;
  const body = line.slice(off);
  const col = body.search(/\S/);
  const blank = { skip: true, barrier: false, col, item: false, keyCol: col, key: false, end };
  // Blank and comment lines do not end a mapping; a document marker does.
  if (col < 0 || body[col] === '#') return blank;
  if (/^(?:---|\.\.\.)(?:\s|$)/.test(body)) return { ...blank, skip: false, barrier: true };
  const item = YAML_ITEM.exec(body);
  const f = YAML_FIELD.exec(body);
  let field: (PairField & { name: boolean }) | undefined;
  if (f) {
    const g = f[5] !== undefined ? 5 : f[6] !== undefined ? 6 : 7;
    field = { key: f[4], value: f[g], start: start + off + f.indices![g]![0], name: PAIR_NAME.test(f[4]) };
  }
  return { skip: false, barrier: false, col: item ? item[1].length : col, item: !!item, keyCol: item ? item[0].length : col, key: YAML_KEY.test(body), field, end };
}

/**
 * Name/value pairs among the sibling keys of YAML mappings. Lines are read only around a name
 * (a 64MB body is not turned into a line table), at most PAIR_REACH on each side.
 */
function yamlPairs(text: string, keyed: KeyedRules): TableHit[] {
  const out: TableHit[] = [];
  // The line of each value key, so a name with none within reach is passed over without reading
  // lines (a log of name: lines would otherwise read 80 lines for each). Lines are counted once,
  // forward, for the values and then for the names.
  // The next newline is kept, so each one is found once (many value keys on one long line of
  // minified JSON would otherwise search that line again for each).
  const lineCounter = () => {
    let next = text.indexOf('\n');
    let line = 0;
    return (to: number) => {
      while (next >= 0 && next < to) {
        line++;
        next = text.indexOf('\n', next + 1);
      }
      return line;
    };
  };
  const valueLines: number[] = [];
  const lineOfValue = lineCounter();
  YAML_VALUE.lastIndex = 0;
  for (let v: RegExpExecArray | null; (v = YAML_VALUE.exec(text)); ) valueLines.push(lineOfValue(v.index));
  if (!valueLines.length) return out;
  const valueNear = (from: number, to: number) => {
    let lo = 0;
    let hi = valueLines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (valueLines[mid] < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < valueLines.length && valueLines[lo] <= to;
  };
  const lineOf = lineCounter();
  let last = -1;
  YAML_NAME.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = YAML_NAME.exec(text)); ) {
    const start = text.lastIndexOf('\n', m.index) + 1;
    if (start === last) continue;
    last = start;
    const n = lineOf(start);
    if (!valueNear(n - PAIR_REACH, n + PAIR_REACH)) {
      const end = text.indexOf('\n', start);
      YAML_NAME.lastIndex = end < 0 ? text.length : end;
      continue;
    }
    const l = yamlLine(text, start);
    YAML_NAME.lastIndex = Math.max(YAML_NAME.lastIndex, l.end);
    if (!l.field?.name || !PAIR_NAME_OK.test(l.field.value)) continue;
    const k = l.keyCol;
    const values: PairField[] = [];
    // A sibling at the name's column; false when the mapping ends there.
    const sibling = (o: YamlLine): boolean => {
      if (o.skip) return true;
      if (o.barrier || o.col < k) return false;
      if (o.col > k || o.item) return true; // a child, or a list at the same column
      if (!o.key) return false; // prose or a log line, not a mapping
      if (o.field && !o.field.name) values.push(o.field);
      return values.length < 2; // two values: no pair, stop reading
    };
    // Forward: siblings until a shallower line (the next "- " item is one).
    for (let at = l.end + 1, n = 0; at <= text.length && n < PAIR_REACH; n++) {
      const o = yamlLine(text, at);
      if (!sibling(o)) break;
      at = o.end + 1;
    }
    // Backward, unless the name opens its list item: up to the line that opens the mapping.
    if (!l.item) {
      for (let end = start - 1, n = 0; end > 0 && n < PAIR_REACH; n++) {
        const at = text.lastIndexOf('\n', end - 1) + 1;
        const o = yamlLine(text, at);
        if (!o.skip && !o.barrier && o.col < k) {
          if (o.item && o.keyCol === k && o.field && !o.field.name) values.push(o.field);
          break;
        }
        if (!sibling(o)) break;
        end = at - 1;
      }
    }
    if (values.length !== 1) continue;
    const v = values[0];
    const found = keyedValue(l.field.value, v.value, keyed);
    if (found) out.push({ value: v.value, ...found, start: v.start, end: v.start + v.value.length });
  }
  return out;
}
