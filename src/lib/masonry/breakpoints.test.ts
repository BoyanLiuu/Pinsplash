import { describe, expect, it } from "vitest";

import {
  BASE_COLUMNS,
  COLUMN_BREAKPOINTS,
  GUTTER_FRACTION,
  columnWidth,
  columnsForMatches,
  columnsForViewport,
  pagePaddingForViewport,
} from "./breakpoints";

describe("columnsForViewport", () => {
  // Every boundary and one width either side of it. An off-by-one here is the
  // bug the whole module exists to prevent: the CSS media queries use
  // `min-width`, so 640 is three columns and 639 is two, and a `>` where the CSS
  // has `>=` would make the server and the browser disagree by a column.
  it.each([
    [320, 2],
    [375, 2],
    [639, 2],
    [640, 3],
    [1023, 3],
    [1024, 4],
    [1399, 4],
    [1400, 5],
    [2560, 5],
  ])("gives %i px → %i columns", (viewportWidth, expected) => {
    expect(columnsForViewport(viewportWidth)).toBe(expected);
  });

  it("changes exactly at every declared breakpoint", () => {
    for (const { minWidth, columns } of COLUMN_BREAKPOINTS) {
      expect(columnsForViewport(minWidth)).toBe(columns);
      expect(columnsForViewport(minWidth - 1)).toBeLessThan(columns);
    }
  });
});

describe("columnsForMatches", () => {
  // No production caller at M3 — the wall is server-rendered and nothing in the
  // browser needs a column count. Kept for M5 and M6, which do; see the note
  // above the function in `breakpoints.ts`.
  it.each([
    [[false, false, false], 2],
    [[true, false, false], 3],
    [[true, true, false], 4],
    [[true, true, true], 5],
  ])("gives %j → %i columns", (matches, expected) => {
    expect(columnsForMatches(matches)).toBe(expected);
  });

  // The `[true, true, true] → 5` row of the table above is also the
  // "takes the last match, not the first" case: `min-width` queries are
  // cumulative, so at 1500 px all three match and a fold that stopped at the
  // first would answer 3 columns on every wide screen. It needs no second test.

  it("falls back to the base count when nothing matches", () => {
    expect(columnsForMatches([])).toBe(BASE_COLUMNS);
  });
});

describe("pagePaddingForViewport", () => {
  // The prototype's `--pad` scale, which is independent of the column count.
  it.each([
    [375, 12],
    [639, 12],
    [640, 24],
    [1023, 24],
    [1024, 32],
    [1799, 32],
    [1800, 40],
    [2199, 40],
    [2200, 56],
  ])("gives %i px → %i px of padding", (viewportWidth, expected) => {
    expect(pagePaddingForViewport(viewportWidth)).toBe(expected);
  });
});

describe("columnWidth", () => {
  // Literal widths, worked out by hand, not the function's own expression
  // written a second time: `1000 / (4 + 3 * GUTTER_FRACTION)` as the expected
  // value passes whatever the body says, including a body that has dropped the
  // gutter term or counted one gutter too many.
  it.each([
    [1000, 2, 485.4369],
    [1000, 3, 320.5128],
    [1000, 4, 239.2344],
    [1000, 5, 190.8397],
    [1200, 4, 287.0813],
    [375, 2, 182.0388],
  ])("fits %i px into %i columns of %f px", (container, columns, expected) => {
    expect(columnWidth(container, columns)).toBeCloseTo(expected, 3);
  });

  it("spends 6% of a column on each of the gutters between them", () => {
    // What those literals encode, stated once. `container / columns` — the
    // no-gutter mistake — gives 250 at four columns, and the row then overflows
    // its container by three gutters.
    const width = columnWidth(1000, 4);
    expect(GUTTER_FRACTION * width).toBeCloseTo(14.3541, 3);
    expect(4 * width + 3 * (GUTTER_FRACTION * width)).toBeCloseTo(1000, 6);
  });
});
