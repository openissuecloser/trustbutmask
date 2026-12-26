// Value memory. Persisted encrypted by store.ts so it survives restarts: Claude Code
// memory files (CLAUDE.md, auto memory) carry restored values into later sessions
// with no surrounding context, where only value memory can catch them.

import { createHash } from 'node:crypto';
import { type Basis, IP_KINDS, LABEL_RE, type Kind } from './detect.ts';

const LABELS = new RegExp(LABEL_RE.source, 'g');
// leakedSecrets results kept (oldest dropped first): a long conversation's resent strings and more.
const SECRET_HITS_MAX = 2000;

export interface Entry {
  value: string;
  kind: Kind;
  /**
   * Every kind the value was found as, when not its own kind alone; whether it is protected (config
   * "skipKinds") follows these. A base64, hex or dump form is kept as SECRET whatever it decodes to
   * (mask.ts learnWrittenForms), with what it was found to hold here; a value found again as another
   * kind (a password that is a phone number) gets that kind added (add). Older files and older
   * versions have none: such a value counts as what its kind says. Never changes the label.
   */
  from?: Kind[];
  /**
   * Why it was masked when first remembered (detect.ts Basis), for the dashboard only: never decides
   * masking or forgetting. Set once by add, never changed (a later `from` leaves it). None on a value
   * remembered before it was kept, or saved since by an older version; a name a newer version wrote
   * is kept as it is (dropped, it would be lost for good once saved), and the dashboard hides one it
   * does not know. A string, so such a name loads.
   */
  basis?: string;
}

// Longer is no basis name (detect.ts BASES): a damaged file. The value and its label stay.
const BASIS_MAX = 40;

/**
 * A value about to be remembered, its basis asked: for the paths that save the file first and then
 * add (proxy.ts; learn.ts scanForLearning returns them), one array for both, so neither can leave
 * the basis out.
 */
export interface NewEntry {
  value: string;
  kind: Kind;
  basis: Basis;
  from?: Kind[];
}

/**
 * Which remembered values are still protected (detect.ts Detector.keep): the rest are left out of
 * the match regexes, so they go out as written and refuse nothing. One function per Detector; the
 * vault keeps the regexes built for it (KEEP_SETS) until a value is added or the settings change.
 */
export type Keep = (e: Entry) => boolean;
const KEEP_SETS = 2;

/** The regexes built for one Keep (or none: every value), dropped as values come and go. */
interface Matchers {
  re: Matcher | null;
  egress: Matcher | null;
  overlap: Matcher | null;
  secret: { m: Matcher; label: Map<string, string> } | null;
  // leakedSecrets results by the caller's key (a hash of the string), for as long as `secret`
  // stands: a string resent every turn is scanned once, not once per turn.
  secretHits: Map<string, string[]>;
}
const noMatchers = (): Matchers => ({ re: null, egress: null, overlap: null, secret: null, secretHits: new Map() });

/**
 * A forgotten value's place: it keeps its label number used, so forgetting one value does not
 * renumber the later labels of its kind (an old label never comes to mean another value).
 */
export interface Gone {
  kind: Kind;
  gone: true;
}

/** What the vault file holds, in insertion order: labels are numbered per kind by position. */
export type Slot = Entry | Gone;

// No value counts as gone too: a version before forgotten places wrote them as {kind} alone.
export const isGone = (s: Slot): s is Gone => typeof (s as Entry).value !== 'string';

/**
 * Kinds not masked when a longer word goes on after them: this computer's names (machine.ts),
 * which can begin an ordinary word ("mark" in "markdown"). Only the end is checked, and only when
 * the value ends in an ASCII letter or digit: an escape always starts with a non-alphanumeric
 * (%2F, \x2f, &#47;, =2F), so a name before one is still masked, while the start would see the
 * escape's last digit ("%2Fmark") and let the name go out. "bookmark" is masked (and restored).
 * The egress check also counts NUL as a letter after it: NUL is its stand-in for a label, and a
 * name glued to another value's label was left by mask() for the letter that label replaced. Not
 * in mask(): a raw NUL in the text (/proc/…/environ, find -print0) is no letter, and the check sees
 * it JSON-escaped (\u0000), so the two agree there too.
 */
export const BOUNDED_KINDS: ReadonlySet<Kind> = new Set<Kind>(['USERNAME', 'HOSTNAME']);

// How much of a value restoring lets out, least first: secrets go nowhere but local writes,
// most kinds stay out of network commands, hosts may go to them, label-shaped text goes anywhere.
// This computer's names come between: kept out of network commands like most kinds, but the login
// name is restored into any tool as a home folder, and either inside a word. Before hosts, so a
// run of a host name and a domain is not restored into network commands as a host.
const HOST_KINDS = (k: Kind) => k === 'DOMAIN' || k === 'EMAIL' || IP_KINDS.has(k);
const restoredReach = (k: Kind) => (k === 'SECRET' ? 0 : k === 'LITERAL' ? 3 : HOST_KINDS(k) ? 2 : BOUNDED_KINDS.has(k) ? 1.5 : 1);
/** The kind of a run of overlapping values: the one restoring lets out least (a run with a secret is restored like one). */
export const runKind = (kinds: Kind[]): Kind => kinds.reduce((a, b) => (restoredReach(b) < restoredReach(a) ? b : a));

/** A span to mask: one known value, or a run of overlapping ones (kinds: theirs, in order). */
interface Span {
  from: number;
  to: number;
  value: string;
  kinds: Kind[];
}
// Rounds of learning runs in one request: each round's runs are longer than the last, and a run
// joining another one learned in the same round is rare; mask() adds whatever is left.
const RUN_ROUNDS = 8;
// The longest run: longer than what a few values make together, far below the size at which the
// match regex fails to run (about 32.7k characters for one value; see MAX_VALUE). Every run is made by growing, so
// none is longer; a value longer than this alone is not grown at all.
const MAX_RUN = 8192;
/**
 * The longest value masked by string match, counted in its egress form (JSON, never shorter than
 * the value, so both forms a regex is built from stay within it). One regex literal of more than
 * about 32.7k characters fails (V8: one-byte when first run, two-byte when run on a two-byte text), and that failure failed every request
 * after it, across restarts as the file kept the value. maskRequest refuses a request with a
 * longer value instead of remembering it; one remembered anyway (a file saved before, learn()) is
 * left out of every regex and a request holding it is refused (leftOutIn).
 */
export const MAX_VALUE = 30000;
/** True if value cannot be masked by string match (see MAX_VALUE). */
export const tooLongToMask = (value: string): boolean => value.length > MAX_VALUE || JSON.stringify(value).length - 2 > MAX_VALUE;
/**
 * The most the values in one match regex may add up to (regexCost). V8 runs out of memory compiling
 * an alternation of a few million characters and the process ends, with no error to catch (measured
 * on Node 26: from about 2 million with many short values to 4.6 million, a larger heap no help),
 * and on every start after while the file kept the values. A value past it is left out of every
 * regex as a too-long one is, and maskRequest refuses a request bringing a new one instead of
 * remembering it. Half of the lowest failure measured, and far above a vault in use (kilobytes); a
 * rebuild at the limit takes seconds and up to about 2 GB, mostly outside the heap.
 */
export const MAX_REGEX = 1_000_000;
/**
 * A value's share of MAX_REGEX: its egress form (the longest) escaped, and the separator. What the
 * regex source holds, which is what the failure follows (short values fail at about the same
 * total as long ones). The bound a few machine names carry is left out.
 */
const regexCost = (value: string): number => escapeRe(JSON.stringify(value).slice(1, -1)).length + 1;

/**
 * IP addresses match only as a whole number: not right after or before a digit (a hex digit for
 * IPv6 and 0x hosts; for IPv6 also at an edge that is "::") that would make a longer one, as
 * detection does. A remembered address whose first part is the loopback's without its leading 1 no
 * longer cuts the loopback in two, and an address ending in .1 is not masked inside one ending
 * in .10.
 *
 * The bounds are checked in code (`#bounded`), not in the regex: lookarounds around every address
 * keep V8 from matching the alternation as plain literals, and with many addresses remembered a
 * long text took seconds instead of milliseconds. Where an address is refused, the shorter values
 * starting there are looked up by length (it was the longest match there), with their own bounds.
 *
 * An escape that ends in a digit counts as a separator in front: %20, %2520, %u0020, \x20, \u0020,
 * \40, &#32 or &#x20, a one-letter escape ending in a hex digit (\a, \b, \e, \f: a JSON or C string
 * read as text, in front of an IPv6 address), and in mask() =20 when the string is quoted-printable mail source (elsewhere
 * KEY=12... is a number; the egress check never takes it, see Scan). The
 * address must not go out after one. So does the end of a value found just before (mask(): the
 * value taken; findAll(): any value): a value ending in a digit, then the address. The egress check
 * sees that value's label as NUL, which is no digit, so it agrees with mask(). After the value the
 * egress check does count NUL as a digit: mask() leaves an address followed by a digit even when
 * that digit starts another value, and the check must leave it too.
 */
const DIGIT_ESCAPE = String.raw`%25[0-9A-Fa-f]{2}|%[0-9A-Fa-f]{2}|%[Uu][0-9A-Fa-f]{4}|\\x[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}|\\[0-7]{1,3}|\\[abef]|&#[0-9]+|&#[Xx][0-9A-Fa-f]+`;
const ESCAPE_BEFORE = new RegExp(`(?:${DIGIT_ESCAPE})$`);
const ESCAPE_BEFORE_QP = new RegExp(`(?:${DIGIT_ESCAPE}|=[0-9A-F]{2})$`);
// Mail source (decode.ts QP_HEADER), not anchored: in the egress JSON its line breaks are \n escapes.
const QP_TEXT = /Content-Transfer-Encoding:[ \t]*quoted-printable/i;
const DEC = '0-9';
const HEX = '0-9A-Fa-f';
// A Korean address ending in its building or lot number: a digit after it, or a hyphen or dash
// and then a digit, makes another place (예시로 1 → 예시로 15, 123 → 123-4), so it is bounded at
// the end like an address. A dash before a word (152—대표, 152- 2층) is punctuation: masked.
const ADDR = 'address'; // a key of its own (DEC is also 0-9): #ipFits adds the dash rule for it
const DIGIT = { [DEC]: /[0-9]/, [HEX]: /[0-9A-Fa-f]/, [ADDR]: /[0-9]/ } as const;
const ADDR_DASH = /[\u2010-\u2013\u2212-]/;
// An internal number (INTERNAL_ID, remembered from a shadow-mode candidate) is bounded by digits
// on the side it starts or ends with a digit, as an IP is: one of 12345 remembered is not masked
// inside 123456 or a timestamp, which are other numbers. Letters beside it do not bound it
// (CUST-12345 and id12345 hold the number).
// An encoded form (learnWrittenForms) of an address or an internal number may end in an escape
// whose last character is a digit (%29, \u0029, &#41;). For an address that is no building number,
// and bounding it would let it out before a digit; an internal number's encoded last digit (%35)
// is left unbounded too, the side that masks more.
const ENDS_IN_ESCAPE = /(?:%[0-9A-Fa-f]{2}|=[0-9A-F]{2}|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}|\\x[0-9A-Fa-f]{2}|\\[0-7]{1,3}|&#[0-9]+|&#[Xx][0-9A-Fa-f]+)$/;
type Digits = typeof DEC | typeof HEX | typeof ADDR;
/** The digits that would make an address longer: hex for IPv6 and 0x hosts. */
const ipDigits = (value: string): typeof DEC | typeof HEX => (/:|^0x/i.test(value) ? HEX : DEC);

/** The text being scanned, with what the bounds need to know about it (computed once, when asked). */
class Scan {
  readonly text: string;
  #qp: boolean | undefined;
  /** egress: the egress check, which reads every new string of a request as one JSON text. */
  constructor(text: string, egress: boolean) {
    this.text = text;
    // mask() sees one string at a time; the egress check sees them all together, so a mail header in
    // one string would make =XX a separator in all the others there and the check would flag an
    // address mask() rightly left. It never takes =XX: it then separates at a subset of the places
    // mask() does, and what mask() masked there it sees as a label (NUL), no digit.
    if (egress) this.#qp = false;
  }
  /** Whether the text before index i ends the way an address may follow it. */
  separated(i: number, digits: Digits): boolean {
    const t = this.text;
    if (i === 0 || !DIGIT[digits].test(t[i - 1])) return true;
    const before = t.slice(Math.max(0, i - 12), i);
    return ESCAPE_BEFORE.test(before) || ((this.#qp ??= QP_TEXT.test(t)) && ESCAPE_BEFORE_QP.test(before));
  }
}

/** A value form and its bounds: `ip` for addresses (which sides to check), `bounded` as in #build. */
interface Form {
  ip: { digits: Digits; start: boolean; end: boolean } | null;
  bounded: boolean;
}

/** A compiled set of values: `re` matches them as written (longest first); `forms` has every form's bounds. */
interface Matcher {
  re: RegExp;
  forms: Map<string, Form>;
  hasIp: boolean;
  egress: boolean;
  /** For each IP form, the forms that are its prefixes, longest first: what a refused place can hold. */
  shorter: Map<string, string[]>;
  /** The longest form's length (findAll keeps the ends of found values this far back). */
  maxLen: number;
  /** re matching at one place only (mask() looks inside a found value), made when first asked. */
  sticky?: RegExp;
}
const NONE: Matcher = { re: /(?!)/g, forms: new Map(), hasIp: false, egress: false, shorter: new Map(), maxLen: 0 };

/**
 * Whether index i of JSON text falls inside an escape (after its backslash: \n, \", \u0001). The
 * egress check reads JSON, where a control character is written \u0001 or \n: those digits and
 * letters are not in the string, and a value starting among them ("1" + 11 digits after \u0001 in
 * a binary file's grep output) was not there for mask() to cover, so the check blocked a request
 * with nothing in it. A value's own form is whole escapes, so a real occurrence starts at one's
 * backslash or between them, never inside, and an aligned start ends aligned too.
 */
function insideEscape(t: string, i: number): boolean {
  for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
    if (t[j] !== '\\') continue;
    let k = 0; // backslashes right before j: an even run means j starts an escape
    while (j - k - 1 >= 0 && t[j - k - 1] === '\\') k++;
    if (k % 2 === 1) continue;
    return i < j + (t[j + 1] === 'u' ? 6 : 2);
  }
  return false;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class Vault {
  #byValue = new Map<string, string>();
  #byLabel = new Map<string, Entry>();
  #counters = new Map<Kind, number>();
  #slots: Slot[] = [];
  // Known values left out of every regex, too long (tooLongToMask) or past MAX_REGEX: checked by
  // leftOutIn instead. #regexChars: what the others add up to (regexCost).
  #leftOut = new Set<string>();
  #regexChars = 0;
  // The regexes for every value, and for the Keeps last asked (oldest dropped past KEEP_SETS).
  #all: Matchers = noMatchers();
  #kept = new Map<Keep, Matchers>();
  #fromChanges = 0;

  /** Labels are derived from insertion order, so replaying slots reproduces them. */
  constructor(slots: Slot[] = []) {
    this.reset(slots);
  }

  get size(): number {
    return this.#byValue.size;
  }

  /** How many times a known value was given more kinds it stands for (`from`): a change to save, though size stays. */
  get fromChanges(): number {
    return this.#fromChanges;
  }

  /** The regexes for keep (undefined: every value). */
  #set(keep: Keep | undefined): Matchers {
    if (!keep) return this.#all;
    let m = this.#kept.get(keep);
    if (!m) {
      m = noMatchers();
      this.#kept.set(keep, m);
      if (this.#kept.size > KEEP_SETS) this.#kept.delete(this.#kept.keys().next().value!);
    }
    return m;
  }

  /** Values changed: every regex goes (secrets: only when one of them changed, or anything a Keep may read). */
  #drop(secrets: boolean): void {
    for (const m of [this.#all, ...this.#kept.values()]) {
      m.re = m.egress = m.overlap = null;
      if (secrets) {
        m.secret = null;
        m.secretHits.clear();
      }
    }
  }

  /**
   * How much of MAX_REGEX the values in the regexes take (regexCost), for the dashboard: past it a
   * request bringing a new value is refused, and the only way out is forgetting.
   */
  get room(): { used: number; max: number } {
    return { used: this.#regexChars, max: MAX_REGEX };
  }

  /** The values it knows (forgotten places left out). */
  entries(): Entry[] {
    return [...this.#byLabel.values()];
  }

  /** Everything to save or copy, forgotten places included: without them later labels would shift. */
  slots(): Slot[] {
    return [...this.#slots];
  }

  /** How many slots there are, forgotten places included (truncate takes it back). */
  get slotCount(): number {
    return this.#slots.length;
  }

  /** Drop every slot after the first n: values added since slotCount was n, given out nowhere. */
  truncate(n: number): void {
    if (n < this.#slots.length) this.reset(this.#slots.slice(0, n));
  }

  /** Replace every slot (after forgetting). Labels follow insertion order, as on load. */
  reset(slots: Slot[]): void {
    this.#byValue.clear();
    this.#byLabel.clear();
    this.#counters.clear();
    this.#slots = [];
    this.#leftOut.clear();
    this.#regexChars = 0;
    this.#all = noMatchers();
    this.#kept.clear();
    for (const s of slots) {
      if (isGone(s)) {
        this.#counters.set(s.kind, (this.#counters.get(s.kind) ?? 0) + 1);
        this.#slots.push({ kind: s.kind, gone: true });
      } else {
        const basis = typeof s.basis === 'string' && s.basis.length <= BASIS_MAX ? s.basis : undefined;
        this.#put(s.value, s.kind, Array.isArray(s.from) ? s.from : undefined, basis);
      }
    }
  }

  /**
   * Returns the label for value, allocating one if new. First kind wins the label. from: every kind
   * the value was found as (Entry.from), when not its own kind alone. For a known value, the kinds
   * it lacks (from, or kind) are added to its own, its own kind counting as one when it had none.
   * basis: why it is masked (Entry.basis), kept for a new value only. Asked always: a new value and
   * a known one come through the same call, so a path that adds new ones cannot leave it out.
   */
  add(value: string, kind: Kind, opts: { basis: Basis; from?: readonly Kind[] }): string {
    return this.#put(value, kind, opts.from, opts.basis);
  }

  /** add(), and for reset the entries as loaded: a basis may be none (an older entry) or a name this version does not know. */
  #put(value: string, kind: Kind, from: readonly Kind[] | undefined, basis: string | undefined): string {
    const existing = this.#byValue.get(value);
    if (existing) {
      const e = this.#byLabel.get(existing)!;
      // Found again as another kind (a password remembered, now found as a phone number, or a form
      // remembered before `from` was kept): kept beside it, so it stays protected while any of its
      // kinds is (config "skipKinds"). Once a kind: nothing to save after.
      const had = e.from ?? [e.kind];
      const more = (from ?? [kind]).filter((k) => !had.includes(k));
      if (more.length) {
        // The same object is the slot (saved) and the entry (read).
        e.from = [...had, ...more];
        this.#fromChanges++;
        this.#drop(true);
      }
      return existing;
    }
    const n = (this.#counters.get(kind) ?? 0) + 1;
    this.#counters.set(kind, n);
    const label = `⟦${kind}_${n}⟧`;
    const e: Entry = { value, kind, ...(from?.length && { from: [...new Set(from)] }), ...(basis !== undefined && { basis }) };
    this.#byValue.set(value, label);
    this.#byLabel.set(label, e);
    this.#slots.push(e);
    // In slot order, as on load: the same values are left out after a restart.
    if (this.#fits(value)) this.#regexChars += regexCost(value);
    else this.#leftOut.add(value);
    // The secrets' regex is built from the secrets alone: other kinds leave it (and its results) as they are.
    this.#drop(kind === 'SECRET');
    return label;
  }

  #fits(value: string): boolean {
    return !tooLongToMask(value) && this.#regexChars + regexCost(value) <= MAX_REGEX;
  }

  /**
   * Whether value is masked by string match: known and in the regexes, or new and fitting in them
   * (tooLongToMask, MAX_REGEX). maskRequest refuses a request with one that is not.
   */
  canMask(value: string): boolean {
    return this.#byValue.has(value) ? !this.#leftOut.has(value) : this.#fits(value);
  }

  /**
   * Whether new values, added in this order, all fit in MAX_REGEX (too long ones aside: left out as
   * ever). For learning ahead, which adds nothing rather than leave many values out: every string
   * of every request is searched for each one left out.
   */
  roomFor(values: string[]): boolean {
    let used = this.#regexChars;
    for (const v of values) if (!tooLongToMask(v) && (used += regexCost(v)) > MAX_REGEX) return false;
    return true;
  }

  /** A value added since slotCount was n that is left out of every regex (mask() and learnRuns add runs unasked). */
  leftOutSince(n: number): string | undefined {
    for (let i = n; i < this.#slots.length; i++) {
      const s = this.#slots[i];
      if (!isGone(s) && this.#leftOut.has(s.value)) return s.value;
    }
    return undefined;
  }

  /** The known values left out of every regex (canMask) that text holds: mask() and findAll do not see them. keep: of those protected. */
  leftOutIn(text: string, keep?: Keep): Entry[] {
    const out: Entry[] = [];
    for (const v of this.#leftOut) {
      const e = this.#byLabel.get(this.#byValue.get(v)!)!;
      if ((!keep || keep(e)) && text.includes(v)) out.push(e);
    }
    return out;
  }

  /** The label a known value has (no new label is made). */
  labelOf(value: string): string | undefined {
    return this.#byValue.get(value);
  }

  has(value: string): boolean {
    return this.#byValue.has(value);
  }

  /**
   * Whether value is remembered and still protected (keep, config "skipKinds"). What a learner that
   * skips known values asks: a value remembered only as kinds now left unprotected is to be added
   * again, so the kind it is found as now joins its own (add merges `from`).
   */
  kept(value: string, keep?: Keep): boolean {
    const label = this.#byValue.get(value);
    return label !== undefined && (!keep || keep(this.#byLabel.get(label)!));
  }

  /** The kinds add(value, kind, from) would add to a known value (none for a new one). */
  addsKinds(value: string, kind: Kind, from?: readonly Kind[]): Kind[] {
    const label = this.#byValue.get(value);
    if (label === undefined) return [];
    const e = this.#byLabel.get(label)!;
    const had = e.from ?? [e.kind];
    return (from ?? [kind]).filter((k) => !had.includes(k));
  }

  /**
   * The slots as they will be once add() merges these kinds into known values: what to save before
   * changing memory (the file first). A copy; the vault is unchanged.
   */
  slotsWithKinds(merges: readonly { value: string; kind: Kind; from?: readonly Kind[] }[]): Slot[] {
    const next = new Map<Entry, Kind[]>();
    for (const m of merges) {
      const label = this.#byValue.get(m.value);
      if (label === undefined) continue;
      const e = this.#byLabel.get(label)!;
      const had = next.get(e) ?? e.from ?? [e.kind];
      const more = (m.from ?? [m.kind]).filter((k) => !had.includes(k));
      if (more.length) next.set(e, [...had, ...more]);
    }
    return this.#slots.map((s) => {
      const from = next.get(s as Entry);
      return from ? { ...(s as Entry), from } : s;
    });
  }

  get(label: string): Entry | undefined {
    return this.#byLabel.get(label);
  }

  /**
   * Replace every known value with its label: longest first, and a value starting inside one and
   * running past its end (a dictionary term "Build 1" and an IP starting with its "1") joins it into
   * one run, masked as one label. A run not yet known is remembered as a value of its own, of the
   * kind restoring lets out least (learnRuns does this ahead for a request's strings, so the match
   * regex is rebuilt once). Each value keeps its own bounds inside a run: a run is never matched by
   * a boundary rule of its own kind, and what was a run on one string cannot cut a value short on
   * another. keep: only the values still protected (the others go out as written).
   */
  mask(text: string, keep?: Keep): string {
    if (this.#byValue.size === 0) return text;
    let out = '';
    let last = 0;
    for (const s of this.#spans(text, keep)) {
      out += text.slice(last, s.from) + (this.#byValue.get(s.value) ?? this.add(s.value, runKind(s.kinds), { basis: 'run' }));
      last = s.to;
    }
    return out + text.slice(last);
  }

  /**
   * mask() for showing, never remembering. For text the dashboard shows with values hidden (a
   * session's folder and title): a read must not change the vault behind the save that every change
   * goes through. found: other values to hide (what the rules find in the same text, looked for in
   * it as given). Every place a known value, a found one or a value left out of the regex
   * (leftOutIn) covers is merged with those it overlaps; a place that is one known value alone shows
   * its label, any other `•••` (a run not known yet, a value never remembered, one cut by another).
   */
  hide(text: string, found: Iterable<string> = []): string {
    const places: { from: number; to: number; label?: string }[] = [];
    if (this.#byValue.size) {
      for (const s of this.#spans(text)) places.push({ from: s.from, to: s.to, label: this.#byValue.get(s.value) });
    }
    const others = new Set<string>(found);
    for (const e of this.leftOutIn(text)) others.add(e.value);
    for (const v of others) {
      if (!v) continue;
      for (let i = text.indexOf(v); i !== -1; i = text.indexOf(v, i + 1)) places.push({ from: i, to: i + v.length });
    }
    places.sort((a, b) => a.from - b.from || b.to - a.to);
    let out = '';
    let last = 0;
    for (let i = 0; i < places.length; ) {
      const from = places[i].from;
      let to = places[i].to;
      const group = [places[i]];
      for (i++; i < places.length && places[i].from < to; i++) {
        group.push(places[i]);
        to = Math.max(to, places[i].to);
      }
      // One known value spanning the whole place: its label, whatever the rules found inside it (an
      // email's domain, a word in a term) going with it. Known places never overlap one another
      // (#spans joins them into runs), so any other place lies inside. Anything else: dots.
      const known = group.filter((p) => p.label !== undefined);
      const one = known.length > 0 && known.every((p) => p.label === known[0].label && p.from === from && p.to === to);
      out += text.slice(last, from) + (one ? known[0].label : '•••');
      last = to;
    }
    return out + text.slice(last);
  }

  /**
   * The runs mask() would make in text, each as its text with the kinds of the values that make it
   * up. For telling a remembered run from a value of its own (the dashboard's "unmask").
   */
  overlaps(text: string): { value: string; kinds: Kind[] }[] {
    if (this.#byValue.size < 2) return [];
    return this.#spans(text)
      .filter((s) => s.kinds.length > 1)
      .map(({ value, kinds }) => ({ value, kinds }));
  }

  /**
   * Remember the runs mask() would make in these strings, before masking them: all at once, then
   * again while that brings new ones (a run learned on one string can join a value on another).
   * Returns how many were added.
   */
  learnRuns(strings: string[], keep?: Keep): number {
    let added = 0;
    for (let round = 0; round < RUN_ROUNDS && this.#byValue.size >= 2; round++) {
      const runs = new Map<string, Kind>();
      for (const t of strings) {
        for (const s of this.#spans(t, keep)) if (s.kinds.length > 1 && !this.#byValue.has(s.value) && !runs.has(s.value)) runs.set(s.value, runKind(s.kinds));
      }
      if (runs.size === 0) break;
      for (const [value, kind] of runs) this.add(value, kind, { basis: 'run' });
      added += runs.size;
    }
    return added;
  }

  /**
   * The spans mask() replaces: the longest value at the leftmost place (scanned as before), grown
   * by every value starting inside it that ends past it, each with its own bounds, until none does.
   * The values tried inside a span are only those its places start, so a text with few values
   * costs about what the plain scan does.
   */
  #spans(text: string, keep?: Keep): Span[] {
    const set = this.#set(keep);
    const m = (set.re ??= this.#build((v) => v, keep));
    const sticky = (m.sticky ??= new RegExp(m.re.source, 'y'));
    const kindOf = (v: string) => this.#byLabel.get(this.#byValue.get(v)!)!.kind;
    const spans: Span[] = [];
    // One for the whole text: it reads the text once to see whether it is a mail (Scan.separated),
    // and made for each span it read the text again for each.
    const scan = new Scan(text, false);
    this.#scan(text, m, (i, v) => {
      let to = i + v.length;
      const kinds = [kindOf(v)];
      const ends = new Set([to]); // a value starting where another ends is separated from it (an address)
      for (let p = i + 1; p < to; p++) {
        sticky.lastIndex = p;
        const x = sticky.exec(text);
        if (!x) continue;
        const w = this.#bounded(scan, p, x[0], m, ends.has(p));
        if (!w) continue;
        ends.add(p + w.length);
        if (p + w.length > to) {
          // No run longer than MAX_RUN in all (a value overlapping itself in a repeated text: "abab"
          // in abab…ab; runs joining runs over several requests): the span ends here and the next
          // starts at its end, leaving the part of w past it to be scanned on. One run of the whole
          // text would make the match regex too large to run, and every later request would fail.
          if (p + w.length - i > MAX_RUN) break;
          to = p + w.length;
          kinds.push(kindOf(w));
        }
      }
      spans.push({ from: i, to, value: text.slice(i, to), kinds });
      return to; // the scan goes on from the run's end
    });
    return spans;
  }

  /**
   * The longest known value starting at every position, overlapping ones included (find() skips
   * those). from: the entry's (Entry.from), when it has one. keep: only the values still protected.
   */
  findAll(text: string, keep?: Keep): { index: number; value: string; kind: Kind; from?: Kind[] }[] {
    if (this.#byValue.size === 0) return [];
    // A lookahead matches nothing, so the scan moves on one unit and tries every position.
    const set = this.#set(keep);
    if (!set.overlap) {
      const m = this.#build((v) => v, keep);
      set.overlap = { ...m, re: new RegExp(`(?=(${m.re.source}))`, 'g') };
    }
    const m = set.overlap;
    const out: { index: number; value: string; kind: Kind; from?: Kind[] }[] = [];
    const scan = new Scan(text, false);
    // Where found values end, overlapping ones included: an address right after one is separated.
    // A ring of maxLen + 1 places: an end still to be asked about lies within maxLen of the current
    // index, so no two live ends share a slot (a Set of every end grew past its limit on long texts).
    const size = m.maxLen + 1;
    const ends = m.hasIp ? new Int32Array(size).fill(-1) : null;
    for (const x of text.matchAll(m.re)) {
      const value = this.#bounded(scan, x.index, x[1], m, ends !== null && ends[x.index % size] === x.index);
      if (!value) continue;
      const e = this.#byLabel.get(this.#byValue.get(value)!)!;
      out.push({ index: x.index, value, kind: e.kind, ...(e.from && { from: e.from }) });
      if (ends) {
        const end = x.index + value.length;
        ends[end % size] = end;
      }
    }
    return out;
  }

  /** True if any known value occurs in serialized JSON (raw or JSON-escaped). keep: any still protected. */
  leaks(json: string, keep?: Keep): boolean {
    if (this.#byValue.size === 0) return false;
    // LITERAL values are label-shaped text, not secrets; labels legitimately appear in output.
    const set = this.#set(keep);
    set.egress ??= this.#build((v) => JSON.stringify(v).slice(1, -1), (e) => e.kind !== 'LITERAL' && (!keep || keep(e)), true);
    // Label text is structure, not a leak: a learned value like "LI" or "DICT" (a
    // case-insensitive dictionary hit) occurs inside labels the proxy itself inserts.
    // Replaced by NUL, not removed: removing would join "foo" + "bar" around a label into a
    // known "foobar". JSON.stringify escapes NUL, so no value form contains a raw one.
    let hit = false;
    this.#scan(json.replace(LABELS, '\u0000'), set.egress, () => ((hit = true), false));
    return hit;
  }

  /**
   * Labels of the secrets (SECRET) in serialized JSON, raw or JSON-escaped, as leaks() finds them.
   * For a string already sent unmasked: those secrets went out before they were remembered. Only
   * after leaks() said yes, so the extra regex is built on that rare path alone. key: a hash of
   * json (Ledger.key), to answer from memory while the secrets are unchanged. keep: of those still protected.
   */
  leakedSecrets(json: string, key?: string, keep?: Keep): string[] {
    if (this.#byValue.size === 0) return [];
    const set = this.#set(keep);
    const known = key === undefined ? undefined : set.secretHits.get(key);
    if (known) {
      set.secretHits.delete(key!);
      set.secretHits.set(key!, known);
      return known;
    }
    if (!set.secret) {
      const secret = (e: Entry) => e.kind === 'SECRET' && (!keep || keep(e));
      const label = new Map<string, string>();
      for (const [l, e] of this.#byLabel) if (secret(e)) label.set(JSON.stringify(e.value).slice(1, -1), l);
      set.secret = { m: this.#build((v) => JSON.stringify(v).slice(1, -1), secret, true), label };
    }
    const { m, label } = set.secret;
    const hits = new Set<string>();
    this.#scan(json.replace(LABELS, '\u0000'), m, (_i, v) => (hits.add(label.get(v)!), true));
    const found = [...hits];
    if (key !== undefined) {
      set.secretHits.set(key, found);
      if (set.secretHits.size > SECRET_HITS_MAX) set.secretHits.delete(set.secretHits.keys().next().value!);
    }
    return found;
  }

  /**
   * Where leaks() finds known values in serialized JSON, for the egress check's diagnosis: the
   * text as leaks() reads it (labels as NUL) and each hit's kind and position, never the value.
   * Builds its regex on every call: only on the blocked path, which is a proxy bug. kept: as leaks() was given.
   */
  leakSpots(json: string, kept?: Keep): { text: string; spots: { kind: Kind; index: number; length: number }[] } {
    const text = json.replace(LABELS, '\u0000');
    if (this.#byValue.size === 0) return { text, spots: [] };
    const keep = (e: Entry) => e.kind !== 'LITERAL' && (!kept || kept(e));
    const kindOf = new Map<string, Kind>();
    for (const e of this.#byLabel.values()) if (keep(e)) kindOf.set(JSON.stringify(e.value).slice(1, -1), e.kind);
    const spots: { kind: Kind; index: number; length: number }[] = [];
    this.#scan(text, this.#build((v) => JSON.stringify(v).slice(1, -1), keep, true), (index, v) => (spots.push({ kind: kindOf.get(v)!, index, length: v.length }), true));
    return { text, spots };
  }

  /**
   * The value to take at i, where m.re matched v: v itself unless it is an address glued to a digit;
   * then the longest shorter value there that keeps its bounds, or null. afterValue: a value found
   * just before ends at i (a separator).
   */
  #bounded(scan: Scan, i: number, v: string, m: Matcher, afterValue: boolean): string | null {
    const f = m.forms.get(v)!;
    if (!f.ip) return v;
    const text = scan.text;
    // The common case first, without closures: the address keeps its own bounds.
    if (this.#ipFits(scan, i, v, f.ip, m.egress, afterValue)) return v;
    // v was the longest value at i: a shorter one is one of its prefixes.
    for (const c of m.shorter.get(v)!) {
      const g = m.forms.get(c)!;
      if (g.ip) {
        if (this.#ipFits(scan, i, c, g.ip, m.egress, afterValue)) return c;
        continue;
      }
      const next = text[i + c.length];
      if (g.bounded && /[A-Za-z0-9]$/.test(c) && next !== undefined && (/[A-Za-z0-9]/.test(next) || (m.egress && next === '\u0000'))) continue;
      return c;
    }
    return null;
  }

  /** Whether the address form c may stand at i: no digit touching either side (see DIGIT_ESCAPE). */
  #ipFits(scan: Scan, i: number, c: string, ip: NonNullable<Form['ip']>, egress: boolean, afterValue: boolean): boolean {
    if (ip.end) {
      const next = scan.text[i + c.length];
      if (next !== undefined && (DIGIT[ip.digits].test(next) || (egress && next === '\u0000'))) return false;
      if (ip.digits === ADDR && next !== undefined && ADDR_DASH.test(next)) {
        const after = scan.text[i + c.length + 1];
        if (after !== undefined && (/[0-9]/.test(after) || (egress && after === '\u0000'))) return false;
      }
    }
    return !ip.start || afterValue || scan.separated(i, ip.digits);
  }

  /**
   * The values in text, left to right, longest first at each place, without overlaps: each(index,
   * value) until it returns false. It may return where to go on from instead (past a run).
   */
  #scan(text: string, m: Matcher, each: (index: number, value: string) => boolean | number): void {
    const { re } = m;
    const scan = new Scan(text, m.egress);
    re.lastIndex = 0;
    let prevEnd = -1;
    for (let x: RegExpExecArray | null; (x = re.exec(text)); ) {
      const i = x.index;
      const value = m.egress && insideEscape(text, i) ? null : this.#bounded(scan, i, x[0], m, i === prevEnd);
      if (value === null) {
        re.lastIndex = i + 1;
        continue;
      }
      const next = each(i, value);
      if (next === false) return;
      prevEnd = re.lastIndex = typeof next === 'number' ? next : i + value.length;
    }
  }

  #build(form: (v: string) => string, keep: (e: Entry) => boolean = () => true, egress = false): Matcher {
    const list = [...this.#byLabel.values()]
      // Too long for a regex or past MAX_REGEX (a file saved before the limits): leftOutIn refuses it instead.
      .filter((e) => keep(e) && !this.#leftOut.has(e.value))
      .map((e) => {
        const v = form(e.value);
        const digits = IP_KINDS.has(e.kind) ? ipDigits(e.value) : null;
        // An IPv6 edge that is "::" is bounded too: fe80:: + 1 is another address.
        const edge = (c: string | undefined) => c !== undefined && (DIGIT[digits!].test(c) || (digits === HEX && c === ':'));
        const g: Form = {
          ip: digits
            ? { digits, start: edge(v[0]), end: edge(v.at(-1)) }
            : e.kind === 'ADDRESS' && /[0-9]$/.test(e.value) && !ENDS_IN_ESCAPE.test(e.value)
              ? { digits: ADDR, start: false, end: true }
              : e.kind === 'INTERNAL_ID' && (/^[0-9]/.test(e.value) || (/[0-9]$/.test(e.value) && !ENDS_IN_ESCAPE.test(e.value)))
                ? { digits: DEC, start: /^[0-9]/.test(e.value), end: /[0-9]$/.test(e.value) && !ENDS_IN_ESCAPE.test(e.value) }
                : null,
          bounded: BOUNDED_KINDS.has(e.kind),
        };
        return { v, g };
      })
      // An empty value would match at every place without moving on (a damaged vault file).
      .filter(({ v }) => v !== '');
    if (list.length === 0) return NONE;
    list.sort((a, b) => b.v.length - a.v.length);
    const after = egress ? '(?![A-Za-z0-9\\u0000])' : '(?![A-Za-z0-9])';
    const plain = ({ v, g }: (typeof list)[number]) => escapeRe(v) + (g.bounded && /[A-Za-z0-9]$/.test(v) ? after : '');
    const forms = new Map(list.map(({ v, g }) => [v, g]));
    return {
      re: new RegExp(list.map(plain).join('|'), 'g'),
      forms,
      hasIp: list.some(({ g }) => g.ip),
      egress,
      shorter: new Map(
        list
          .filter(({ g }) => g.ip)
          .map(({ v }) => {
            const prefixes: string[] = [];
            for (let k = v.length - 1; k > 0; k--) if (forms.has(v.slice(0, k))) prefixes.push(v.slice(0, k));
            return [v, prefixes];
          }),
      ),
      maxLen: list[0].v.length,
    };
  }
}

/** Remembers exactly what was sent for a given client string (prompt cache stability). */
export class Ledger {
  // null = sent unchanged (most strings): keeps memory small.
  #map = new Map<string, string | null>();
  #max: number;

  constructor(max = 50_000) {
    this.#max = max;
  }

  /** ns separates key spaces: a string leaf must never hash like a number or binary key. */
  static key(s: string, ns: 'str' | 'num' | 'bin' = 'str'): string {
    return createHash('sha256').update(`${ns}\u0000${s}`).digest('base64');
  }

  get(key: string): string | null | undefined {
    const v = this.#map.get(key);
    if (v !== undefined) {
      // keep entries reused every turn (system prompt, early history) from being evicted
      this.#map.delete(key);
      this.#map.set(key, v);
    }
    return v;
  }

  set(key: string, sent: string | null): void {
    this.#map.delete(key);
    this.#written.delete(key);
    this.#map.set(key, sent);
    if (this.#map.size > this.#max) {
      const oldest = this.#map.keys().next().value!;
      this.#map.delete(oldest);
      this.#written.delete(oldest);
    }
  }

  // The keys whose text the model wrote (record), not this proxy's masking of a client string.
  #written = new Set<string>();

  /** A reply as the client got it (restored) and as the model wrote it: sent back as written next turn. */
  record(clientForm: string, sent: string): void {
    const key = Ledger.key(clientForm);
    // The model repeating a client string whole, as this proxy sent it: still this proxy's masking
    // of that string, not text the model made up (mask.ts scoped would drop its labels again).
    const ours = this.#map.get(key) === sent && !this.#written.has(key);
    this.set(key, sent);
    if (!ours) this.#written.add(key);
  }

  /** Whether what is kept for the key is text the model wrote (record), where a label may be one it only wrote out. */
  written(key: string): boolean {
    return this.#written.has(key);
  }

  // The images/PDFs that went (their 'bin' keys), apart from the strings: what was sent of a file
  // does not depend on the values, so a fresh ledger keeps them (fresh()). Bounded as the strings are.
  // true: counted in the stats too; false: went, but read again next time and counted once judged.
  #bins = new Map<string, boolean>();

  /** An image/PDF went; counted: in the stats too (once counted, it stays so). */
  markSent(key: string, counted = true): void {
    const was = this.#bins.get(key) ?? false;
    this.#bins.delete(key);
    this.#bins.set(key, was || counted);
    if (this.#bins.size > this.#max) this.#bins.delete(this.#bins.keys().next().value!);
  }

  /** Whether an image/PDF went already (by an earlier request, through fresh ledgers too). */
  wasSent(key: string): boolean {
    return this.#bins.has(key);
  }

  /** Whether an image/PDF that went is counted in the stats already. */
  wasCounted(key: string): boolean {
    return this.#bins.get(key) === true;
  }

  /**
   * An empty ledger for strings (values forgotten or learned, settings saved: what was sent of them
   * may now be wrong), keeping the files that went: a file sent before still counts once, and one
   * left out later for a value learned since is still known to have gone (mask.ts withheldNote).
   */
  fresh(): Ledger {
    const next = new Ledger(this.#max);
    for (const [k, counted] of this.#bins) next.#bins.set(k, counted);
    return next;
  }
}
