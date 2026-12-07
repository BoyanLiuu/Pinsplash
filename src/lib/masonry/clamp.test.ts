import { describe, expect, it } from "vitest";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import { MAX_TILE_HEIGHT, MIN_TILE_HEIGHT, clampAspect } from "./clamp";

describe("clampAspect", () => {
  it("leaves an ordinary shape alone", () => {
    // 3:4 portrait, 4:3 landscape, square — the shapes most of the library is.
    expect(clampAspect(4 / 3)).toEqual({ height: 4 / 3, clamped: false });
    expect(clampAspect(3 / 4)).toEqual({ height: 3 / 4, clamped: false });
    expect(clampAspect(1)).toEqual({ height: 1, clamped: false });
  });

  it("holds the limits themselves unclamped", () => {
    // The boundaries are inclusive, so a shape exactly at a limit is shown as it
    // is rather than being reported as letterboxed when nothing changed.
    expect(clampAspect(MAX_TILE_HEIGHT)).toEqual({
      height: MAX_TILE_HEIGHT,
      clamped: false,
    });
    expect(clampAspect(MIN_TILE_HEIGHT)).toEqual({
      height: MIN_TILE_HEIGHT,
      clamped: false,
    });
  });

  it("clamps past either limit and says so", () => {
    expect(clampAspect(12)).toEqual({ height: MAX_TILE_HEIGHT, clamped: true });
    expect(clampAspect(1 / 5)).toEqual({
      height: MIN_TILE_HEIGHT,
      clamped: true,
    });
    expect(clampAspect(2.21).clamped).toBe(true);
    expect(clampAspect(0.41).clamped).toBe(true);
  });

  it("refuses a ratio that is not a positive number", () => {
    // What this catches: a row with a zero or missing dimension reaching the
    // layout. The tile itself would be wrong, and so would every tile below it in
    // the same column, because `y` is accumulated from this number.
    for (const ratio of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => clampAspect(ratio), String(ratio)).toThrow(
        /positive number/,
      );
    }
  });
});

describe("the fixture's extreme shapes", () => {
  // Appendix C rule 1 put a 332x2250 scroll and a 40688x3096 panorama in the
  // library on purpose. These are the rows the clamp exists for, and without them
  // this file would be testing a path no screen ever takes.
  const ratios = FIXTURE_PINS.map((row) => ({
    id: row.id,
    ratio: row.height / row.width,
  }));

  it("ends up inside the limits, every row", () => {
    for (const { id, ratio } of ratios) {
      const { height } = clampAspect(ratio);
      expect(height, id).toBeGreaterThanOrEqual(MIN_TILE_HEIGHT);
      expect(height, id).toBeLessThanOrEqual(MAX_TILE_HEIGHT);
    }
  });

  it("includes at least one row clamped at each end", () => {
    const tallest = ratios.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    const widest = ratios.reduce((a, b) => (b.ratio < a.ratio ? b : a));

    expect(clampAspect(tallest.ratio), tallest.id).toEqual({
      height: MAX_TILE_HEIGHT,
      clamped: true,
    });
    expect(clampAspect(widest.ratio), widest.id).toEqual({
      height: MIN_TILE_HEIGHT,
      clamped: true,
    });
  });

  it("leaves most of the library unclamped", () => {
    // The limits are for the exceptions. If a large share of the library were
    // being clamped they would be the wrong limits — every tile would be one of
    // two heights and the wall would look like a grid.
    const clamped = ratios.filter(({ ratio }) => clampAspect(ratio).clamped);
    expect(clamped.length / ratios.length).toBeLessThan(0.1);
  });
});
