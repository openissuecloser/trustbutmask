// Terminal output for the setup scripts. Color only on a terminal without NO_COLOR (or TERM=dumb),
// and wrapping to the terminal width with Hangul and other wide characters counted as two columns.
// Piped output (tests, logs, CI) keeps each message on one unstyled line, so it can be grepped.

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** Columns `s` takes in a terminal (no escape codes in it). */
export function width(s) {
  let n = 0;
  for (const c of s) n += WIDE.test(c) ? 2 : 1;
  return n;
}

/** `s` followed by spaces up to `n` columns (at least one). */
export const pad = (s, n) => s + ' '.repeat(Math.max(1, n - width(s)));

export function term(stream) {
  const tty = Boolean(stream.isTTY);
  const color = tty && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  const sgr = (open, close) => (s) => (color ? `\x1b[${open}m${s}\x1b[${close}m` : s);
  // Long lines are hard to read even on a wide terminal.
  const cols = tty ? Math.min(stream.columns || 80, 100) : Infinity;
  return {
    bold: sgr(1, 22),
    dim: sgr(2, 22),
    red: sgr(31, 39),
    green: sgr(32, 39),
    yellow: sgr(33, 39),
    cyan: sgr(36, 39),
    /** `text` cut at spaces into lines that fit after `indent` columns; one line when not a terminal. */
    wrap(text, indent = 0) {
      const max = cols - indent;
      if (!Number.isFinite(max)) return [text];
      const lines = [];
      let line = '';
      for (const word of text.split(' ')) {
        if (line && width(line) + 1 + width(word) > max) {
          lines.push(line);
          line = word;
        } else line = line ? `${line} ${word}` : word;
      }
      lines.push(line);
      return lines;
    },
  };
}
