import { describe, expect, it } from "vitest";

import { COLUMN_COUNTS, GUTTER_FRACTION } from "./breakpoints";
import { computeLayout } from "./compute-layout";
import { computeFirstPaint, masonryVars, tileVars } from "./first-paint";
import { samplePins } from "./sample-pins";

/**
 * The four-layout first paint.
 *
 * `tests/e2e/first-paint-no-js.spec.ts` is what proves the CSS turns these
 * variables into the right pixels, and `css-contract.test.ts` that the
 * stylesheet reads the names written here. These tests cover the part in
 * between: that the four layouts really are `computeLayout`'s four.
 */

const PINS = samplePins(23);
const paint = computeFirstPaint(PINS);
/** The expectation, computed independently of `computeFirstPaint`. */
const expected = COLUMN_COUNTS.map((columns) => computeLayout(PINS, columns));

describe("computeFirstPaint", () => {
  it("gives every column count exactly the layout that count would compute", () => {
    // The whole point of option C: the set CSS picks has to be the set the
    // layout function would have produced for that screen. If these drifted,
    // the first paint would be wrong at three widths out of four, and no unit
    // test of `computeLayout` alone could see it.
    for (const [index, columns] of COLUMN_COUNTS.entries()) {
      expect(paint.byColumns[columns], `${columns} columns`).toEqual(
        expected[index],
      );
    }
  });

  it("is empty but valid for an empty feed", () => {
    const empty = computeFirstPaint([]);
    for (const columns of COLUMN_COUNTS) {
      expect(empty.byColumns[columns].placements).toEqual([]);
      expect(empty.byColumns[columns].height).toBe(0);
    }
  });
});

describe("the CSS variables", () => {
  it("names a container height for every column count, and no column count", () => {
    // `--c` is absent on purpose: the stylesheet's media queries set it, because
    // it is the one value that depends on the screen. A `--c` written here would
    // be an inline style, which beats every media query — so the page would be
    // stuck at whichever count the server guessed.
    const vars = masonryVars(paint);
    expect(Object.keys(vars).sort()).toEqual([
      "--H2",
      "--H3",
      "--H4",
      "--H5",
      "--g",
    ]);
    expect(vars["--g"]).toBe(GUTTER_FRACTION);
  });

  it("names a column and a y for every column count, and one height", () => {
    const vars = tileVars(paint, 7);
    expect(Object.keys(vars).sort()).toEqual([
      "--c2",
      "--c3",
      "--c4",
      "--c5",
      "--h",
      "--y2",
      "--y3",
      "--y4",
      "--y5",
    ]);
    expect(vars["--c3"]).toBe(expected[1].placements[7].col);
  });

  it("gives a tile the same height whatever the column count", () => {
    // What this guards: `tileVars` reads `--h` from one layout and lets it speak
    // for all four. That is only sound because a tile's height is its clamped
    // aspect ratio in column widths, which the column count does not enter. If
    // the clamp ever became width-dependent, three of the four layouts would be
    // served a height from the wrong one — and `first-paint-no-js.spec.ts` would
    // catch it in the browser, where the cause is much harder to see.
    for (const [index] of PINS.entries()) {
      const heights = new Set(
        expected.map((layout) => layout.placements[index].h),
      );
      expect(heights.size, `pin ${index}`).toBe(1);
    }
  });

  it("rounds to four decimals, and keeps the layout's own numbers exact", () => {
    // What this catches: shipping full IEEE-754 precision, which measured 1.8 KB
    // gzipped on a 40-tile page — random low-order digits being the one thing
    // compression cannot compress. 0.0001 of a column width is 0.05 px at the
    // widest column this app renders, against the 1.5 px the browser specs
    // allow for `calc()`'s own rounding.
    for (const [index] of PINS.entries()) {
      for (const value of Object.values(tileVars(paint, index))) {
        expect(String(value)).toMatch(/^\d+(\.\d{1,4})?$/);
      }
    }
    // And the rounding really is only at the boundary: a `computeLayout` that
    // rounded internally would accumulate error down a column.
    expect(
      expected.some((layout) =>
        layout.placements.some(
          (placement) => placement.y !== Math.round(placement.y * 1e4) / 1e4,
        ),
      ),
    ).toBe(true);
  });
});
