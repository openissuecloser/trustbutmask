// Seed phrases from the BIP39 English list: BIP39 (12, 15, 18, 21 or 24 words) and Algorand
// (25 words, the last a checksum word). Words are separated by spaces, line breaks, commas, list
// bullets or numbers, quotes (a JSON array) or an escaped \n; lower case, upper case or capitalized.
//
// The checksum is 8 bits for 24 words (1 in 256) and 11 for Algorand (1 in 2048), but only 4 to 7
// bits for 12 to 21 words: a list of 12+ list words (animals, tags) passes one time in 16.
// So a shorter phrase also needs a sign that it is one: a word for it nearby (mnemonic, seed
// phrase, 시드 문구, a MNEMONIC= key) or every word numbered 1., 2., ... in order. Never a phrase:
// words in alphabetical order (a word list), one word filling most of it (Hardhat's public
// development phrase), a run of one-word lines longer than MAX_RUN (a word list file).
import { createHash } from 'node:crypto';
import { WORDS } from './bip39-words.ts';

const INDEX = new Map(WORDS.map((w, i) => [w, i]));
const MAX_RUN = 40;
const LENGTHS = [25, 24, 21, 18, 15, 12];

/** BIP39: 11 bits per word, the last length/3 bits are the start of SHA-256 over the rest. */
export function bip39Valid(idx: readonly number[]): boolean {
  const n = idx.length;
  if (n < 12 || n > 24 || n % 3) return false;
  const cs = (n * 11) / 33;
  const entBytes = (n * 11 - cs) / 8;
  const bytes = new Uint8Array(Math.ceil((n * 11) / 8));
  let pos = 0;
  for (const i of idx) for (let b = 10; b >= 0; b--, pos++) if ((i >> b) & 1) bytes[pos >> 3] |= 0x80 >> (pos & 7);
  const hash = createHash('sha256').update(bytes.subarray(0, entBytes)).digest();
  for (let k = 0; k < cs; k++) {
    const p = entBytes * 8 + k;
    if (((bytes[p >> 3] >> (7 - (p & 7))) & 1) !== ((hash[k >> 3] >> (7 - (k & 7))) & 1)) return false;
  }
  return true;
}

/**
 * Algorand: 24 words hold a 32-byte key in little-endian 11-bit groups (the last 8 padding bits
 * zero), the 25th is the first 11 bits of SHA-512/256 over the key (go-algorand-sdk mnemonic.go).
 */
export function algorandMnemonicValid(idx: readonly number[]): boolean {
  if (idx.length !== 25) return false;
  const key: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const v of idx.slice(0, 24)) {
    acc |= v << bits;
    bits += 11;
    while (bits >= 8) {
      key.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  }
  if (key.length !== 33 || key[32] !== 0) return false;
  const h = createHash('sha512-256').update(Uint8Array.from(key.slice(0, 32))).digest();
  return idx[24] === ((h[0] | (h[1] << 8)) & 0x7ff);
}

// A word for a seed phrase before the words (or after them on the same line).
const CONTEXT =
  /mnemonic|seed[\s_-]*(?:phrase|words?)|(?:recovery|backup|secret)[\s_-]*(?:phrase|words?|seed)|wallet[\s_-]*seed|니모닉|시드\s*(?:문구|구문|단어)|복구\s*(?:문구|구문|단어)|비밀\s*(?:복구\s*)?구문/i;
// "seed" alone only as the key the words are assigned to (SEED="...", seed: ...): elsewhere it is
// usually a database seed.
const SEED_KEY = /\bseed["']?\s*[:=]\s*["'`]?\s*$/i;

function contextBefore(text: string, start: number): boolean {
  const before = text.slice(Math.max(0, start - 120), start);
  return CONTEXT.test(before) || SEED_KEY.test(before);
}
const contextAfter = (text: string, end: number): boolean => CONTEXT.test(text.slice(end, end + 40).split('\n')[0]);

// Between two words: white space, list punctuation and bullets, quotes and brackets, numbers, an
// escaped line break, Read's line-number arrow. Nothing else (a word, a dot, an underscore).
const SEPARATOR = /^[\s,;|"'`[\]\-*•·→]+$/;
const separator = (gap: string): boolean => SEPARATOR.test(gap.replace(/\\[nrt]/g, ' ').replace(/\d+[.):]?/g, ' '));
// The number of a numbered list right before a word: "3. ", "3) ", "| 3 | ". Not Read's "3→".
const NUMBERED = /(?<!\d)(\d{1,2})[.):]?[\s|]*$/;

interface Token {
  word: number;
  start: number;
  end: number;
  num: number | null;
  /** A line break (or "][" between arrays) before the word: phrases are written one to a line. */
  brk: boolean;
}

const ascending = (t: readonly Token[]) => t.every((x, i) => i === 0 || t[i - 1].word <= x.word);
const numbered = (t: readonly Token[]) => t.every((x, i) => x.num === i + 1);
// A public development phrase (Hardhat's and Foundry's "test" eleven times and "junk"): one word
// fills most of it. Random words repeat one so often with practically no chance.
const filler = (t: readonly Token[]) => new Set(t.map((x) => x.word)).size < t.length / 2;
// Lower case, upper case, or capitalized (a notes app capitalizes the first word).
const listWord = (w: string) => (w === w.toLowerCase() || w === w.toUpperCase() || /^[A-Z][a-z]+$/.test(w) ? INDEX.get(w.toLowerCase()) : undefined);
const BREAK = /\n|\\n|\][\s,]*\[/;

export interface MnemonicHit {
  value: string;
  kind: 'SECRET';
  /**
   * checksum: 24 or 25 words, or fewer numbered (1. 2. …); both: fewer passed by a word around
   * them (detect.ts Basis). variant: a known phrase written again (knownPhraseHits).
   */
  basis: 'checksum' | 'both' | 'variant';
  start: number;
  end: number;
}

/** The seed phrases in text, each from its first word to its last (separators kept). */
export function mnemonicHits(text: string): MnemonicHit[] {
  const out: MnemonicHit[] = [];
  if (text.length < 12 * 4) return out;
  eachRun(text, (run) => {
    for (const part of parts(run)) if (part.length >= 12 && part.length <= MAX_RUN) scanRun(text, part, out);
  });
  return out;
}

/**
 * The words of a seed phrase in order, as a key that ignores what separates them; null if not one.
 * Read the way knownPhraseHits reads text (KNOWN_TOKEN), so a layout it learned has a key too.
 */
export function phraseKey(value: string): string | null {
  // Cheap checks first: this runs over every remembered secret on every request.
  if (value.length < 12 * 3 || value.length > 25 * 120 || !/^[A-Za-z]/.test(value) || !/[A-Za-z]$/.test(value)) return null;
  const words: number[] = [];
  for (const m of value.matchAll(KNOWN_TOKEN)) {
    if (!/^[A-Za-z]+$/.test(m[0])) continue;
    const w = listWord(m[0]);
    if (w === undefined || words.length === 25) return null;
    words.push(w);
  }
  return LENGTHS.includes(words.length) ? words.join(',') : null;
}

/** A seed phrase's words in lower case, one space apart (the form an exemption is checked in); null if not one. */
export function phraseText(value: string): string | null {
  const key = phraseKey(value);
  return key === null ? null : key.split(',').map((i) => WORDS[Number(i)]).join(' ');
}

/** The keys (phraseKey) of the seed phrases among remembered values, with their first words. */
export interface KnownPhrases {
  keys: ReadonlySet<string>;
  first: ReadonlySet<number>;
}

export function knownPhrases(values: Iterable<string>): KnownPhrases {
  const keys = new Set<string>();
  const first = new Set<number>();
  for (const v of values) {
    const key = phraseKey(v);
    if (!key) continue;
    keys.add(key);
    first.add(Number(key.slice(0, key.indexOf(','))));
  }
  return { keys, first };
}

// In a known phrase anything but another English word may stand between the words: punctuation,
// numbers and other scripts ("(1)", {"1": ..., \", +, /, 그리고), an escape (\r\n, %0A, %252C, \u000a), an HTML tag
// (<li>) or entity (&quot;), a word with a number in it (word1=, w1=). The words and their order
// are what make it the phrase. A tag is bounded so a stray "<" stays linear.
const KNOWN_TOKEN = /%(?:25)*[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\x[0-9A-Fa-f]{2}|\\[nrtu]|<\/?[A-Za-z][^<>]{0,80}>|&[A-Za-z]{2,8};|[A-Za-z]+\d[A-Za-z0-9]*|[A-Za-z]+/g;

/**
 * A known seed phrase written again another way: the same words in the same order, whatever stands
 * between them. Neither a sign nor the checksum is needed: the phrase was found once already. An
 * English word that is not a list word ends the run, and a list word that is not the next one breaks it. Longest first at each word; a start is tried only at
 * a known first word, and looks at most 25 words ahead.
 */
export function knownPhraseHits(text: string, known: KnownPhrases): MnemonicHit[] {
  const out: MnemonicHit[] = [];
  if (known.keys.size === 0 || text.length < 12 * 3) return out;
  const longest = Math.max(...LENGTHS);
  const run: { word: number; start: number; end: number }[] = [];
  const scan = () => {
    let i = 0;
    while (i + 12 <= run.length) {
      if (!known.first.has(run[i].word)) {
        i++;
        continue;
      }
      let key = '';
      let n = 0;
      for (let k = 0; k < longest && i + k < run.length; k++) {
        key += (k ? ',' : '') + run[i + k].word;
        if (k + 1 >= 12 && known.keys.has(key)) n = k + 1;
      }
      if (!n) {
        i++;
        continue;
      }
      const start = run[i].start;
      const end = run[i + n - 1].end;
      out.push({ value: text.slice(start, end), kind: 'SECRET', basis: 'variant', start, end });
      i += n;
    }
    run.length = 0;
  };
  for (const m of text.matchAll(KNOWN_TOKEN)) {
    if (!/^[A-Za-z]+$/.test(m[0])) continue; // an escape, tag, entity or numbered word: between words
    const word = listWord(m[0]);
    if (word === undefined) scan();
    else run.push({ word, start: m.index, end: m.index + m[0].length });
  }
  scan();
  return out;
}

/** Each run of list words with only separators between them. */
function eachRun(text: string, each: (run: Token[]) => void): void {
  let run: Token[] = [];
  const flush = () => {
    if (run.length) each(run);
    run = [];
  };
  let lastEnd = 0;
  for (const m of text.matchAll(/[A-Za-z]+/g)) {
    let start = m.index;
    let w = m[0];
    // \nabandon in a string literal: the n belongs to the escape.
    if (start > 0 && text[start - 1] === '\\' && /^[nrt]./.test(w)) {
      start++;
      w = w.slice(1);
    }
    const gap = text.slice(lastEnd, start);
    lastEnd = start + w.length;
    const word = listWord(w);
    if (word === undefined) {
      flush();
      continue;
    }
    if (run.length && !separator(gap)) flush();
    const num = NUMBERED.exec(gap);
    run.push({ word, start, end: lastEnd, num: num ? Number(num[1]) : null, brk: BREAK.test(gap) });
  }
  flush();
}

/**
 * A run longer than MAX_RUN split where phrases are: at line breaks and where a numbering starts
 * over at 1. Lines of one word each are joined again, so a word list file (a word a line) stays
 * one long run and is skipped, while two phrases on two lines are two parts.
 */
function parts(run: Token[]): Token[][] {
  if (run.length <= MAX_RUN) return [run];
  const restart = (t: Token, prev: Token | undefined) => t.num === 1 && prev !== undefined && prev.num !== null;
  const lines: Token[][] = [];
  for (const [i, t] of run.entries()) {
    if (i === 0 || t.brk || restart(t, run[i - 1])) lines.push([t]);
    else lines.at(-1)!.push(t);
  }
  const out: Token[][] = [];
  let singles = false; // the last part is made of one-word lines
  for (const line of lines) {
    if (line.length === 1 && singles && !restart(line[0], out.at(-1)!.at(-1))) out.at(-1)!.push(line[0]);
    else {
      out.push([...line]);
      singles = line.length === 1;
    }
  }
  return out;
}

// A seed-phrase word ending at the token ("seed phrase", "backup seed"): no phrase starts there.
const CONTEXT_END = new RegExp(`(?:${CONTEXT.source})$`, 'i');

/**
 * Phrases in a run of list words: every window of a phrase's length that passes, then the best
 * that do not overlap. A window that starts and ends where the run or a line does comes first
 * (a phrase is written on its own; a list word before it in the sentence would shift a window
 * that passes by chance), then the longer one.
 */
function scanRun(text: string, run: Token[], out: MnemonicHit[]): void {
  // A word for a phrase before word i / after word j, each looked up once per run.
  const before: (boolean | undefined)[] = [];
  const after: (boolean | undefined)[] = [];
  const context = (i: number, j: number) =>
    (before[i] ??= contextBefore(text, run[i].start)) || (after[j] ??= contextAfter(text, run[j].end));
  const found: { i: number; n: number; edges: number; basis: 'checksum' | 'both' }[] = [];
  for (let i = 0; i + 12 <= run.length; i++) {
    if (CONTEXT_END.test(text.slice(Math.max(0, run[i].start - 40), run[i].end))) continue;
    for (const n of LENGTHS) {
      if (i + n > run.length) continue;
      const t = run.slice(i, i + n);
      // A short phrase needs its sign: tested first, the checksum costs more. Numbering is the
      // phrase's own form, a word around it its context (Basis: checksum, both).
      const basis = n >= 24 || numbered(t) ? 'checksum' : context(i, i + n - 1) ? 'both' : null;
      if (!basis) continue;
      if (ascending(t) || filler(t)) continue;
      const idx = t.map((x) => x.word);
      if (!(n === 25 ? algorandMnemonicValid(idx) : bip39Valid(idx))) continue;
      const edges = Number(i === 0 || run[i].brk) + Number(i + n === run.length || run[i + n].brk);
      found.push({ i, n, edges, basis });
    }
  }
  found.sort((a, b) => b.edges - a.edges || b.n - a.n || a.i - b.i);
  const taken: boolean[] = [];
  for (const { i, n, basis } of found) {
    if (taken.slice(i, i + n).some(Boolean)) continue;
    for (let k = i; k < i + n; k++) taken[k] = true;
    const start = run[i].start;
    const end = run[i + n - 1].end;
    out.push({ value: text.slice(start, end), kind: 'SECRET', basis, start, end });
  }
}

/**
 * The number of words when the value has a seed phrase's shape (list words only, a phrase's
 * length, a word at both ends), else 0. For the dashboard hint: no checksum or context checked.
 */
export function mnemonicWords(value: string): number {
  const plain = plainText(value);
  if (!/^[A-Za-z][^]*[A-Za-z]$/.test(plain)) return 0;
  const words = plainWords(value);
  return words.every((w) => listWord(w) !== undefined) && LENGTHS.includes(words.length) ? words.length : 0;
}

// The encoded forms learned beside the phrase (mask.ts learnEncoded): %20,  , \x20, &#32;.
const plainText = (value: string): string =>
  value.replace(/%[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\x[0-9A-Fa-f]{2}|&#x?[0-9A-Fa-f]+;?|\\[nrt]/g, ' ').trim();
const plainWords = (value: string): string[] => plainText(value).match(/[A-Za-z]+/g) ?? [];
