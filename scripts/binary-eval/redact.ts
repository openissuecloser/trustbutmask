// binary-eval redact scoring (`--redact`): what painting the boxes the proxy chooses (src/redact.ts
// placeValues, from the inspector's reading) leaves showing of the values planted in an image.
// The corpus records each value's letters where the page drew them (corpus.ts Sample.glyphs); a
// letter shows when less than half of its box lies under the painted boxes, and a value shows when
// at least 4 of its letters do (all of them for a shorter value), counted over every place it shows
// in the image. The rule the measurement before the feature used (docs/binary-inspect.md "값만 덮어
// 보내기"), with a letter's box for its ink.

import type { Rect } from '../../src/redact.ts';
import type { Glyph, Sample } from './corpus.ts';

/** Letters a value must show to count as showing (fewer when it has fewer). */
export const SHOWN_LETTERS = 4;

/** How much of a letter's box lies under any of the rects: a 4×4 grid of points inside it. */
export function coveredShare([x0, y0, x1, y1]: Glyph, rects: readonly Rect[]): number {
  const n = 4;
  let inside = 0;
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) / n) * (x1 - x0);
    for (let j = 0; j < n; j++) {
      const y = y0 + ((j + 0.5) / n) * (y1 - y0);
      if (rects.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d)) inside++;
    }
  }
  return inside / (n * n);
}

/** Whether a value's letters, over every place it shows, show enough to be read. */
export function valueShows(places: readonly Glyph[][], rects: readonly Rect[]): boolean {
  const letters = places.flat();
  if (!letters.length) return false;
  const need = Math.min(SHOWN_LETTERS, Math.max(...places.map((p) => p.length)));
  let shown = 0;
  for (const g of letters) if (coveredShare(g, rects) < 0.5 && ++shown >= need) return true;
  return false;
}

/** The share of an image's area the rects cover (overlaps counted once), on a grid of 4 px cells. */
export function areaShare(rects: readonly Rect[], width: number, height: number): number {
  if (!rects.length || width <= 0 || height <= 0) return 0;
  const cell = 4;
  let inside = 0;
  let all = 0;
  for (let y = cell / 2; y < height; y += cell) {
    for (let x = cell / 2; x < width; x += cell) {
      all++;
      if (rects.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d)) inside++;
    }
  }
  return inside / all;
}

/** An image's outcome under "redact", for one that shows a value found: left out whole, or covered. */
export type RedactOutcome = { kind: 'left-out' } | { kind: 'covered'; rects: Rect[]; shown: number[]; area: number };

/**
 * Scores the boxes placeValues chose for a sample showing a value found. Undefined or none: left
 * out whole, as the proxy leaves an image out whose values it cannot place.
 */
export function scoreRedaction(s: Sample, rects: Rect[] | undefined, width: number, height: number): RedactOutcome {
  if (!rects?.length) return { kind: 'left-out' };
  const shown = Object.entries(s.glyphs ?? {}).filter(([, places]) => valueShows(places, rects)).map(([i]) => Number(i));
  return { kind: 'covered', rects, shown, area: areaShare(rects, width, height) };
}
