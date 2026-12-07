import type { StyleWithVars } from "@/lib/css-vars";

import { BASE_COLUMNS, COLUMN_COUNTS, GUTTER_FRACTION } from "./breakpoints";
import type { ColumnCount } from "./breakpoints";
import { computeLayout } from "./compute-layout";
import type { Layout, LayoutPin } from "./compute-layout";

/**
 * Every column count's layout at once, as CSS variables (ARCHITECTURE §6.1,
 * first-paint option C).
 *
 * The server cannot see the screen, so it does not try to choose a column count.
 * It writes all four layouts into the HTML and lets the media queries in
 * `globals.css` pick one. The first screen is then in its final position before
 * any script runs — there is nothing to shift, and nothing to hydrate the
 * positions from.
 *
 * What makes that affordable is that a placement is in column-width units: four
 * layouts are four small numbers per tile, not four sets of pixel coordinates,
 * and they are the same numbers for every device — which is also what lets the
 * edge cache one copy of the HTML (§6.4).
 */

/** The four layouts of one page of pins, keyed by the column count each is for. */
export type FirstPaint = { byColumns: Record<ColumnCount, Layout> };

/**
 * Four passes of `computeLayout` over the same pins.
 *
 * Kept as four `Layout`s rather than pivoted into a per-tile shape: the pivot
 * was a second representation of the same numbers that only the variable
 * builders below ever read, and they can read `placements[index]` just as
 * easily. 40 pins across all four counts measures at about 8 µs, against the
 * ~15 KB of HTML it produces — the cost of this milestone is bytes, not CPU.
 */
export const computeFirstPaint = (pins: readonly LayoutPin[]): FirstPaint => {
  const byColumns = {} as Record<ColumnCount, Layout>;
  for (const columns of COLUMN_COUNTS) {
    byColumns[columns] = computeLayout(pins, columns);
  }
  return { byColumns };
};

/**
 * Four decimal places, which is where the precision stops being information.
 *
 * A unit value is multiplied by one column width, so 0.0001 of a unit is 0.02 px
 * at a 190 px column and 0.05 px at the widest column this app ever renders —
 * against the 1.5 px tolerance the browser specs allow for `calc()`'s own
 * rounding. Unrounded, a single tile carries values like
 * `--y3:2.6661204424416222`, and 40 of them cost 1.8 KB *gzipped* on the one
 * response this whole milestone exists to make cacheable. Random low-order
 * digits are the one thing compression cannot help with.
 *
 * Rounded here, at the serialisation boundary, and nowhere else: `computeLayout`
 * stays exact, so the tests can still compare its output number for number.
 */
const forCss = (value: number): number => Math.round(value * 1e4) / 1e4;

/**
 * The container's variables: the gutter, and a height per column count.
 *
 * `--c` is deliberately absent. It is the one value that depends on the screen,
 * so the stylesheet's media queries set it — and `--H` with it. A `--c` written
 * here would be an inline style, which beats every media query, so the page
 * would be stuck at whichever column count the server guessed.
 */
export const masonryVars = (paint: FirstPaint): StyleWithVars => {
  const vars: StyleWithVars = { "--g": GUTTER_FRACTION };
  for (const columns of COLUMN_COUNTS) {
    vars[`--H${columns}`] = forCss(paint.byColumns[columns].height);
  }
  return vars;
};

/**
 * One tile's variables: `--h`, and a `--c<n>`/`--y<n>` pair per column count.
 *
 * `--h` once rather than four times, because a tile's height is its clamped
 * aspect ratio in column widths and does not depend on how many columns there
 * are. `first-paint.test.ts` holds that assumption up; four `--h` values per
 * tile would be 40 extra numbers per page carrying no information.
 */
export const tileVars = (paint: FirstPaint, index: number): StyleWithVars => {
  const vars: StyleWithVars = {
    "--h": forCss(paint.byColumns[BASE_COLUMNS].placements[index].h),
  };
  for (const columns of COLUMN_COUNTS) {
    const placement = paint.byColumns[columns].placements[index];
    vars[`--c${columns}`] = placement.col;
    vars[`--y${columns}`] = forCss(placement.y);
  }
  return vars;
};
