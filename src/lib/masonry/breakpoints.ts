/**
 * The layout numbers, in one place.
 *
 * Three different things have to agree on them: the layout function
 * (`compute-layout.ts`), the first-paint CSS in `globals.css`, and the `sizes`
 * attribute on every tile's `<img>`. If any two disagree the result is a grid
 * that is off by a column, or a browser that downloads the wrong variant — both
 * silent. CSS cannot import TypeScript, so `globals.css` repeats these numbers.
 *
 * **The duplication is guarded from M3**, in two layers. `css-contract.test.ts`
 * reads `globals.css` as text and compares its media queries and variable names
 * against this module and `first-paint.ts`; it runs in `pnpm check` and catches a
 * breakpoint moved by one pixel. `tests/e2e/first-paint-no-js.spec.ts` then
 * measures real tile positions in a browser against this module's output, which
 * is the only way to check that `calc()` turns these numbers into pixels.
 *
 * Column counts and page padding are deliberately on different scales. The
 * column count is what the layout depends on, and it changes three times; the
 * padding is pure chrome and the prototype changes it five times
 * (`gridSpec()`/`--pad` in `impeccable/index.html`).
 */

/**
 * The gutter, as a fraction of one column's width, at every column count.
 *
 * A fraction rather than a pixel value is what makes a placement valid at any
 * screen width inside a breakpoint, which is what lets the server compute it
 * without knowing the screen (ARCHITECTURE §6.1). The prototype's gutters are
 * fixed pixels; 0.06 lands within about 2 px of them at common widths and drifts
 * furthest at the edges of a range.
 */
export const GUTTER_FRACTION = 0.06;

/** Every column count the first paint writes into the HTML, ascending. */
export const COLUMN_COUNTS = [2, 3, 4, 5] as const;

export type ColumnCount = (typeof COLUMN_COUNTS)[number];

/** The column count below the first breakpoint. */
export const BASE_COLUMNS: ColumnCount = 2;

/**
 * `min-width` in CSS pixels → column count from there up. Ascending, and each
 * entry is a `@media (min-width: …)` block in `globals.css`.
 */
export const COLUMN_BREAKPOINTS = [
  { minWidth: 640, columns: 3 },
  { minWidth: 1024, columns: 4 },
  { minWidth: 1400, columns: 5 },
] as const satisfies readonly { minWidth: number; columns: ColumnCount }[];

/** `min-width` → the page's horizontal padding in CSS pixels from there up. */
export const PAGE_PADDING_BREAKPOINTS = [
  { minWidth: 640, padding: 24 },
  { minWidth: 1024, padding: 32 },
  { minWidth: 1800, padding: 40 },
  { minWidth: 2200, padding: 56 },
] as const;

/** The page padding below the first padding breakpoint. */
const BASE_PAGE_PADDING = 12;

/**
 * The column count, from which of the breakpoint media queries match.
 *
 * `matches[i]` answers `COLUMN_BREAKPOINTS[i]`. The last match wins, which is
 * the cascade's own rule, and the browser is the one deciding what matches — so
 * a client using this cannot land on a different column count from the
 * stylesheet.
 *
 * **Nothing in the app calls this yet.** M2's client wall did; M3 replaced it
 * with a Server Component that writes all four layouts and lets CSS choose, so
 * the browser needs no column count at all. It is kept for M5, which appends
 * pages in the browser, and M6, which mounts only the visible window — both of
 * which must agree with the stylesheet, and `matchMedia` is how they will.
 * Asking `innerWidth` instead would disagree by the width of a scrollbar.
 *
 * It is the fold `columnsForViewport` performs, lifted out so the pixel version
 * and the media-query version cannot disagree about *how* the breakpoints are
 * read, only about where the pixels come from.
 */
export const columnsForMatches = (matches: readonly boolean[]): ColumnCount => {
  let columns: ColumnCount = BASE_COLUMNS;
  for (const [index, breakpoint] of COLUMN_BREAKPOINTS.entries()) {
    if (matches[index]) columns = breakpoint.columns;
  }
  return columns;
};

/**
 * The column count for a viewport width, matching the CSS media queries exactly.
 *
 * The *test* version of `columnsForMatches`: it is what a browser's media
 * queries would say for that width. Test-only by design — a running app should
 * ask `matchMedia`, which cannot disagree with the stylesheet — but it is how
 * the breakpoint table is checked boundary by boundary, and how the browser
 * specs derive the width they open the wall at.
 */
export const columnsForViewport = (viewportWidth: number): ColumnCount =>
  columnsForMatches(
    COLUMN_BREAKPOINTS.map(
      (breakpoint) => viewportWidth >= breakpoint.minWidth,
    ),
  );

/** The page's horizontal padding for a viewport width, in CSS pixels. */
export const pagePaddingForViewport = (viewportWidth: number): number => {
  let padding = BASE_PAGE_PADDING;
  for (const breakpoint of PAGE_PADDING_BREAKPOINTS) {
    if (viewportWidth >= breakpoint.minWidth) padding = breakpoint.padding;
  }
  return padding;
};

/**
 * One column's width in pixels, given the masonry container's inner width.
 *
 * `columns` columns and `columns - 1` gutters share the container, and a gutter
 * is `GUTTER_FRACTION` of a column, so the container holds
 * `columns + (columns - 1) × GUTTER_FRACTION` column widths. This is the same
 * expression as the `--w` custom property in `globals.css`.
 */
export const columnWidth = (containerWidth: number, columns: number): number =>
  containerWidth / (columns + (columns - 1) * GUTTER_FRACTION);
