import {
  COLUMN_BREAKPOINTS,
  PAGE_PADDING_BREAKPOINTS,
  RAIL_MIN_WIDTH,
  columnUnits,
  columnsForViewport,
  containerChrome,
} from "@/lib/masonry/breakpoints";

/**
 * The `sizes` attribute: how wide a tile will be, told to the browser before it
 * has laid anything out (ARCHITECTURE §6.3).
 *
 * This is the hardest attribute in the whole image path to get right, and the
 * only one whose being wrong is completely invisible. `srcset` lists the widths
 * that exist; `sizes` is the promise about how wide the image will actually be
 * rendered. The browser multiplies that by the device pixel ratio and picks the
 * smallest rung that covers it — **before** any CSS has been applied, which is
 * why it cannot simply measure the tile. Promise too small and every image is
 * soft; promise too large and a phone downloads a 1080 px file for a 180 px
 * tile, which is exactly the waste N3 is about.
 *
 * A tile is one column wide, so the promise is the column width:
 *
 *     column = (100vw − chrome) / (columns + (columns − 1) × gutter)
 *
 * which is `columnWidth()` from `breakpoints.ts` with the container's width
 * spelled out in CSS terms. Every number comes from that module — the column
 * count, the gutter, and `containerChrome` for the rail and the page padding —
 * because this file previously kept its own copies of the rail width and the
 * padding scale, and so did its test, which left the one guard against a wrong
 * `sizes` unable to see a change to either.
 *
 * Three things change with the viewport — the column count, the page padding and
 * whether the rail is there — and they change at *different* widths, so the list
 * below is built over the **union** of both breakpoint tables.
 *
 * It deliberately over-promises by the width of the scrollbar: `100vw` includes
 * it and the container does not. That is the safe direction — a slightly larger
 * variant rather than a soft one — and at 2 columns on a phone there is no
 * scrollbar to speak of.
 */

/** Every width at which the column count, the padding or the rail changes. */
const SIZE_BREAKPOINTS = [
  ...new Set([
    RAIL_MIN_WIDTH,
    ...COLUMN_BREAKPOINTS.map((breakpoint) => breakpoint.minWidth),
    ...PAGE_PADDING_BREAKPOINTS.map((breakpoint) => breakpoint.minWidth),
  ]),
  // Descending, because a `sizes` list takes the first matching condition and an
  // ascending one would answer every screen with the narrowest rule.
].sort((a, b) => b - a);

/** The CSS expression for one column's width at a given viewport width. */
const columnExpression = (viewportWidth: number): string => {
  const unitsWide = columnUnits(columnsForViewport(viewportWidth));
  // Rounded to two decimals: `calc()` is evaluated by the browser at full
  // precision, and the divisor's trailing digits would be bytes in every tile's
  // `sizes` for a fraction of a pixel.
  return `calc((100vw - ${containerChrome(viewportWidth)}px) / ${Number(unitsWide.toFixed(2))})`;
};

/**
 * `sizes`, built once at module load.
 *
 * `SIZE_BREAKPOINTS` is already descending, which is the order a `sizes` list
 * needs: it is evaluated left to right and the first matching condition wins.
 * The last entry carries no condition — it is the default below every
 * breakpoint.
 */
export const TILE_SIZES = [
  ...SIZE_BREAKPOINTS.map(
    (minWidth) => `(min-width: ${minWidth}px) ${columnExpression(minWidth)}`,
  ),
  columnExpression(0),
].join(", ");

/**
 * The request attributes a tile's `<img>` and its preload must both carry.
 *
 * `srcset` and `sizes` are shared already, because a mismatch in either makes
 * the browser select a different rung for each and download the image twice.
 * These two are in the same class and were written out in both places, tied
 * together only by a comment:
 *
 * - `referrerPolicy` changes the *request*, so a preload sending a referrer that
 *   the `<img>` does not is a different request and is not reused — and against
 *   the museum's CDN it is the difference between 200 and 403.
 * - `fetchPriority` changes the queue position, which is the whole point of
 *   preloading in the first place.
 *
 * `auto`, not `high`: the preloads already put the first screen first, and
 * marking ten images `high` only makes them compete with each other and with
 * the stylesheet. `no-referrer` because the museum's CDN answers a foreign
 * `Referer` with `403 text/html` — see `tile-image.tsx` for the measurement —
 * and not telling an image CDN which page a reader is on is the better default
 * anyway.
 */
export const IMAGE_REQUEST_ATTRS = {
  fetchPriority: "auto",
  referrerPolicy: "no-referrer",
} as const;
