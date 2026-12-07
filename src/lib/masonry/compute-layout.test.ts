import { describe, expect, it } from "vitest";

import { GUTTER_FRACTION } from "./breakpoints";
import { MAX_TILE_HEIGHT, MIN_TILE_HEIGHT } from "./clamp";
import { computeLayout } from "./compute-layout";
import type { LayoutPin } from "./compute-layout";

/**
 * A gutter of 0.5 and ratios of 1, 2 and 0.5 throughout.
 *
 * Every number in this file is then exactly representable as a double, so the
 * expected placements can be written as exact values rather than compared with a
 * tolerance — and a tolerance is what would hide a small error in the gutter.
 * `GUTTER_FRACTION` has its own test at the end.
 */
const GUTTER = 0.5;

const PINS: LayoutPin[] = [
  { id: "a", width: 100, height: 100 }, // 1.0 units tall
  { id: "b", width: 100, height: 200 }, // 2.0
  { id: "c", width: 200, height: 100 }, // 0.5
  { id: "d", width: 100, height: 150 }, // 1.5
  { id: "e", width: 400, height: 200 }, // 0.5
];

describe("computeLayout at 2 columns", () => {
  // Worked through by hand, tile by tile, with the column heights after each:
  //   a → col 0 (tie, leftmost)   y 0    [1.5, 0  ]
  //   b → col 1 (0 < 1.5)         y 0    [1.5, 2.5]
  //   c → col 0 (1.5 < 2.5)       y 1.5  [2.5, 2.5]
  //   d → col 0 (tie, leftmost)   y 2.5  [4.5, 2.5]
  //   e → col 1 (2.5 < 4.5)       y 2.5  [4.5, 3.5]
  const layout = computeLayout(PINS, 2, { gutter: GUTTER });

  it("places every pin in the shortest column, leftmost on a tie", () => {
    expect(layout.placements).toEqual([
      { id: "a", col: 0, x: 0, y: 0, h: 1, clamped: false },
      { id: "b", col: 1, x: 1.5, y: 0, h: 2, clamped: false },
      { id: "c", col: 0, x: 0, y: 1.5, h: 0.5, clamped: false },
      { id: "d", col: 0, x: 0, y: 2.5, h: 1.5, clamped: false },
      { id: "e", col: 1, x: 1.5, y: 2.5, h: 0.5, clamped: false },
    ]);
  });

  it("reports where each column reached, for the next page to continue from", () => {
    expect(layout.columnState).toEqual({ heights: [4.5, 3.5] });
  });

  it("is as tall as its content, with no trailing gutter", () => {
    // 4.5 is the tallest column including the gutter below its last tile; the
    // container is 4.0. A container that kept the trailing gutter would give the
    // page a strip of dead space that grows with every page loaded.
    expect(layout.height).toBe(4);
  });
});

describe("computeLayout at 5 columns", () => {
  // The same five pins, one per column, because an empty column is always
  // shorter than a filled one.
  const layout = computeLayout(PINS, 5, { gutter: GUTTER });

  it("fills left to right while columns are empty", () => {
    expect(layout.placements).toEqual([
      { id: "a", col: 0, x: 0, y: 0, h: 1, clamped: false },
      { id: "b", col: 1, x: 1.5, y: 0, h: 2, clamped: false },
      { id: "c", col: 2, x: 3, y: 0, h: 0.5, clamped: false },
      { id: "d", col: 3, x: 4.5, y: 0, h: 1.5, clamped: false },
      { id: "e", col: 4, x: 6, y: 0, h: 0.5, clamped: false },
    ]);
    expect(layout.height).toBe(2);
  });
});

describe("computeLayout with no explicit gutter", () => {
  it("uses the project's 0.06 of a column width", () => {
    // The one place the default is checked. `x` for the second column is
    // `1 + GUTTER_FRACTION`, so a gutter that stopped scaling with the column
    // would show up here as a different x.
    const layout = computeLayout(PINS.slice(0, 2), 2);
    expect(GUTTER_FRACTION).toBe(0.06);
    expect(layout.placements[1].x).toBeCloseTo(1.06, 10);
    expect(layout.columnState.heights[0]).toBeCloseTo(1.06, 10);
  });
});

describe("an extreme shape in the layout", () => {
  it("takes the clamped height and is marked for letterboxing", () => {
    // The fixture's real extremes: a 332x2250 scroll and a 40688x3096 panorama.
    const layout = computeLayout(
      [
        { id: "scroll", width: 332, height: 2250 },
        { id: "panorama", width: 40688, height: 3096 },
      ],
      2,
      { gutter: GUTTER },
    );
    expect(layout.placements[0]).toEqual({
      id: "scroll",
      col: 0,
      x: 0,
      y: 0,
      h: MAX_TILE_HEIGHT,
      clamped: true,
    });
    expect(layout.placements[1]).toEqual({
      id: "panorama",
      col: 1,
      x: 1.5,
      y: 0,
      h: MIN_TILE_HEIGHT,
      clamped: true,
    });
  });
});

describe("an empty layout", () => {
  it("is zero tall rather than a negative gutter", () => {
    // What this catches: `Math.max(...heights) - gutter` without the floor, which
    // makes an empty feed's container `-0.5` units tall. The browser clamps that
    // to 0, so it looks fine — until the same expression is used for the
    // scrollbar at M6.
    const layout = computeLayout([], 3, { gutter: GUTTER });
    expect(layout.height).toBe(0);
    expect(layout.placements).toEqual([]);
    expect(layout.columnState).toEqual({ heights: [0, 0, 0] });
  });
});

describe("a layout that cannot be computed", () => {
  it("refuses a column state from a different column count", () => {
    // What this catches: M6's relayout on a breakpoint change reusing the state
    // from the old count. Three heights spread over five columns would leave two
    // columns thinking they are empty, and every later tile would be placed on
    // top of tiles already on screen.
    expect(() =>
      computeLayout(PINS, 5, {
        gutter: GUTTER,
        start: { heights: [1, 2, 3] },
      }),
    ).toThrow(/3 columns, layout asked for 5/);
  });

  it("names the pin whose dimensions are unusable", () => {
    expect(() =>
      computeLayout([{ id: "broken", width: 0, height: 100 }], 2, {
        gutter: GUTTER,
      }),
    ).toThrow(/broken/);
  });
});
