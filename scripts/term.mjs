// Terminal output for the setup scripts. Color only on a terminal without NO_COLOR (or TERM=dumb),
// and wrapping to the terminal width with Hangul and other wide characters counted as two columns.
// Piped output (tests, logs, CI) keeps each message on one unstyled line, so it can be grepped.
// Plain JS like check-node.mjs, which loads it on any Node to say that Node is too old.

import { homedir } from 'node:os';

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** Columns `s` takes in a terminal (no escape codes in it). */
export function width(s) {
  let n = 0;
  for (const c of s) n += WIDE.test(c) ? 2 : 1;
  return n;
}

// A space term().layout does not break at: a private-use character, which no real path or text holds.
const KEPT = '\ue000';
/** `s` kept on one line by term().layout (a command to copy). split/join: cli.mjs runs it before checkNode. */
export const keep = (s) => String(s).split(' ').join(KEPT);
const unkeep = (s) => s.split(KEPT).join(' ');

/** `s` followed by spaces up to `n` columns (at least one). */
export const pad = (s, n) => s + ' '.repeat(Math.max(1, n - width(s)));

/** Home as ~ in a path or text that is only read. Not in a command to copy: a quoted ~ does not expand. */
export function tilde(s, home = homedir()) {
  const parts = String(s).split(`${home}/`);
  if (!home || home === '/') return String(s);
  // Only where a path starts (not /mnt/Users/me/… for home /Users/me).
  return parts.reduce((out, part) => out + (/(^|[\s(='":])$/.test(out) ? '~/' : `${home}/`) + part);
}

/**
 * Where each install leaves the flags and env it ran with (src/switch.ts readRun), under ~: for the
 * hints that ask for a rerun the same way without knowing which profile. Only installs since the
 * record was added have one.
 */
export const runRecords = (home = homedir()) => `${tilde(`${home}/.local/state/trustbutmask`, home)}/installed-run*.json`;

/** For a command shown to copy: quoted only when the shell would change it. */
// No ~ unquoted: bash expands it after : or = in an assignment, zsh's extendedglob anywhere.
export const shellArg = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.split("'").join(`'\\''`)}'`);

export function term(stream) {
  const tty = Boolean(stream.isTTY);
  const color = tty && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  const sgr = (open, close) => (s) => (color ? `\x1b[${open}m${s}\x1b[${close}m` : s);
  // Long lines are hard to read even on a wide terminal.
  const cols = tty ? Math.min(stream.columns || 80, 100) : Infinity;
  const t = {
    bold: sgr(1, 22),
    dim: sgr(2, 22),
    red: sgr(31, 39),
    green: sgr(32, 39),
    yellow: sgr(33, 39),
    cyan: sgr(36, 39),
    /** `text` cut at spaces into lines that fit after `indent` columns; one line when not a terminal. */
    wrap(text, indent = 0) {
      const max = cols - indent;
      // Lines already in the text (a multi-line error message) stay lines, each indented by the caller.
      if (!Number.isFinite(max)) return String(text).split('\n');
      const lines = [];
      for (const para of String(text).split('\n')) {
        let line = '';
        for (const word of para.split(' ')) {
          if (line && width(line) + 1 + width(word) > max) {
            lines.push(line);
            line = word;
          } else line = line ? `${line} ${word}` : word;
        }
        lines.push(line);
      }
      return lines;
    },
    /**
     * A --help text laid out to fit like the rest (the terminal up to 100 columns; nothing cut when
     * piped): `blocks` with a blank line between them.
     * - A string is a paragraph, wrapped (a \n in it starts a line).
     * - `{ title?, rows: [[name, text], ...], indent = 2, gap = 2 }` is a table under its title line:
     *   names in a column, each text wrapped under its own column, or under its name, further in,
     *   when the column would leave it under 30 columns. The usage lines are a table too:
     *   `{ indent: 0, gap: 1, rows: [['사용법:', …], ['', …]] }`.
     * A command written with keep() is not cut.
     */
    layout(blocks) {
      const out = [];
      for (const b of blocks) {
        if (out.length) out.push('');
        if (typeof b === 'string') {
          out.push(...t.wrap(b).map(unkeep));
          continue;
        }
        const { title, rows, indent = 2, gap = 2 } = b;
        if (title) out.push(title);
        const col = indent + Math.max(...rows.map(([name]) => width(name))) + gap;
        const below = cols - col < 30;
        for (const [name, text] of rows) {
          const head = ' '.repeat(indent) + name;
          if (below) {
            if (name) out.push(head);
            for (const l of t.wrap(text, indent + 4)) out.push(' '.repeat(indent + 4) + unkeep(l));
            continue;
          }
          const [first, ...more] = t.wrap(text, col);
          out.push(pad(head, col) + unkeep(first));
          for (const l of more) out.push(' '.repeat(col) + unkeep(l));
        }
      }
      return out.join('\n');
    },
  };
  return t;
}

/**
 * Messages on stderr in the setup scripts' form: `✗ text` (fail, then exit 1) or `! text` (warn),
 * with lines under it. Each of `more` is a text line, `[command]` (alone on its line, to copy) or
 * `[label, command]`.
 * @param {NodeJS.WriteStream} [stream]
 */
export function report(stream = process.stderr) {
  const t = term(stream);
  const write = (s) => stream.write(`${s}\n`);
  function block(sign, text, more) {
    const [first, ...rest] = t.wrap(text, 2);
    write(`${sign} ${first}`);
    for (const l of rest) write(`  ${l}`);
    for (const m of more) {
      if (Array.isArray(m) && m.length === 1) write(`    ${t.cyan(m[0])}`);
      else if (Array.isArray(m)) write(`  ${pad(m[0], 10)}${t.cyan(m[1])}`);
      else for (const l of t.wrap(m, 2)) write(`  ${l}`);
    }
  }
  return {
    /** @returns {never} */
    fail(text, ...more) {
      block(t.red('✗'), text, more);
      process.exit(1);
    },
    warn(text, ...more) {
      block(t.yellow('!'), text, more);
    },
  };
}
