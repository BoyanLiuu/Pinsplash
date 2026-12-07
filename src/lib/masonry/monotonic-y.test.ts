import { describe, expect, it } from "vitest";

import { COLUMN_COUNTS, GUTTER_FRACTION } from "./breakpoints";
import { computeLayout } from "./compute-layout";
import type { LayoutPin } from "./compute-layout";

/**
 * The properties M6 and N6 depend on, checked over many random libraries rather
 * than one hand-picked set.
 *
 * `y` never decreasing along the feed is what lets virtualisation find its
 * window by binary search (ARCHITECTURE §6.2) and what makes DOM order — and so
 * Tab order — the same as reading order with no sorting (N6). Neither is obvious
 * from the code: both fall out of "the shortest column can only grow", and a
 * change to the placement rule could break them without breaking any placement
 * test.
 */

/** mulberry32: a seeded generator, so a failure is reproducible from its seed. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const randomPins = (next: () => number, count: number): LayoutPin[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    // 1:12 to 13:1, so the clamp is exercised at both ends in most runs.
    width: Math.round(100 + next() * 1200),
    height: Math.round(100 + next() * 1200),
  }));

/**
 * One library and its layout, from a seed.
 *
 * Every test below needs the same three lines — seed the generator, pick the
 * column count from the seed, lay the pins out — and a test that built them
 * slightly differently would be checking a different library from the others
 * while reporting the same seed.
 */
const layoutFor = (seed: number, count: number) => {
  const columns = COLUMN_COUNTS[seed % COLUMN_COUNTS.length];
  return {
    columns,
    ...computeLayout(randomPins(random(seed), count), columns),
  };
};

describe("over 200 random libraries", () => {
  const cases = Array.from({ length: 200 }, (_, seed) => seed);

  it("never lets y decrease along the feed", () => {
    for (const seed of cases) {
      const { columns, placements } = layoutFor(seed, 1 + (seed % 80));

      for (let index = 1; index < placements.length; index++) {
        const previous = placements[index - 1];
        const current = placements[index];
        expect(
          current.y,
          `seed ${seed}, ${columns} columns, tile ${index}`,
        ).toBeGreaterThanOrEqual(previous.y);
        // Equal `y` runs left to right. The leftmost-shortest tie-break is what
        // guarantees it: a column tied with one to its left is never chosen, so
        // the next tile at the same height is always further right.
        if (current.y === previous.y) {
          expect(current.col, `seed ${seed}`).toBeGreaterThan(previous.col);
        }
      }
    }
  });

  it("never overlaps two tiles in one column, and leaves exactly one gutter", () => {
    for (const seed of cases) {
      const { columns, placements } = layoutFor(seed, 40);

      for (let column = 0; column < columns; column++) {
        const inColumn = placements.filter(
          (placement) => placement.col === column,
        );
        for (let index = 1; index < inColumn.length; index++) {
          const above = inColumn[index - 1];
          expect(
            inColumn[index].y,
            `seed ${seed}, column ${column}`,
          ).toBeCloseTo(above.y + above.h + GUTTER_FRACTION, 10);
        }
      }
    }
  });

  it("is exactly as tall as its lowest tile's bottom edge", () => {
    // M6 sets the container's height from this number, so the scrollbar is a lie
    // if it is wrong — and nothing on screen would show it.
    for (const seed of cases) {
      const { placements, height } = layoutFor(seed, 1 + (seed % 80));
      const lowest = Math.max(
        ...placements.map((placement) => placement.y + placement.h),
      );
      expect(height, `seed ${seed}`).toBeCloseTo(lowest, 10);
    }
  });
});
