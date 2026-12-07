import { describe, expect, it } from "vitest";

import { COLUMN_COUNTS } from "./breakpoints";
import { MAX_TILE_HEIGHT } from "./clamp";
import { computeLayout } from "./compute-layout";
import type { Placement } from "./compute-layout";
import { findWindow, mountedIndices } from "./find-window";
import { samplePins } from "./sample-pins";

/**
 * The visible window, against a brute-force scan.
 *
 * The bug this exists for is specific and ugly: a **tall tile that starts above
 * the viewport** and extends into it. A binary search for the first `y >= top`
 * drops it, so the tile disappears exactly when its lower half is what the
 * reader is looking at — and it only happens for tall tiles at particular scroll
 * positions, which is to say never while developing and always while reading.
 *
 * So the test is a property rather than examples: over a 2,000-tile layout at
 * every column count, the window must contain every tile a direct scan finds
 * visible. Checked at 200 scroll positions, including the ones chosen to land on
 * a tall tile's upper edge.
 */

/** Every index whose tile overlaps the viewport, found the slow honest way. */
const bruteForce = (
  placements: readonly Placement[],
  top: number,
  bottom: number,
): number[] =>
  placements
    .map((placement, index) => ({ placement, index }))
    .filter(
      ({ placement }) =>
        placement.y + placement.h > top && placement.y < bottom,
    )
    .map(({ index }) => index);

const LAYOUTS = COLUMN_COUNTS.map((columns) => ({
  columns,
  layout: computeLayout(samplePins(2000), columns),
}));

describe("findWindow over a 2,000-tile layout", () => {
  it("never drops a tile the reader can see", () => {
    // One viewport is about 3.4 units tall at 4 columns on a 900 px screen
    // (900 / 265), so 3 is a realistic height in units.
    const viewport = 3;

    for (const { columns, layout } of LAYOUTS) {
      const deepest = layout.height;
      for (let step = 0; step <= 200; step += 1) {
        const top = (deepest * step) / 200;
        const bottom = top + viewport;
        const { start, end } = findWindow(layout.placements, {
          top,
          bottom,
          overscan: 0,
        });

        for (const index of bruteForce(layout.placements, top, bottom)) {
          expect(
            index,
            `${columns} columns, top ${top.toFixed(2)}: tile ${index} at y ${layout.placements[index].y.toFixed(2)} h ${layout.placements[index].h} was dropped`,
          ).toBeGreaterThanOrEqual(start);
          expect(index).toBeLessThan(end);
        }
      }
    }
  });

  it("lands exactly on a tall tile's upper edge without dropping it", () => {
    // The adversarial case, aimed rather than sampled: put the viewport's top
    // just below the start of each clamped-tall tile, so the tile begins above
    // the window and reaches into it.
    const { layout } = LAYOUTS[2];
    const tall = layout.placements.filter(
      (placement) => placement.h === MAX_TILE_HEIGHT,
    );
    expect(tall.length, "no clamped tiles to aim at").toBeGreaterThan(50);

    for (const placement of tall.slice(0, 50)) {
      const top = placement.y + placement.h / 2;
      const { start, end } = findWindow(layout.placements, {
        top,
        bottom: top + 3,
        overscan: 0,
      });
      const index = layout.placements.indexOf(placement);
      expect(index, `tile at y ${placement.y} dropped`).toBeGreaterThanOrEqual(
        start,
      );
      expect(index).toBeLessThan(end);
    }
  });

  it("holds the same window across a small scroll", () => {
    // The hysteresis, and the only test that sees it. Correctness is covered by
    // the brute-force property above, which passes with or without the rounding
    // — so without this, removing `WINDOW_QUANTUM` breaks nothing visible and
    // silently puts the wall back to re-rendering on 73% of frames (215 commits
    // per pass down the feed, against 78).
    //
    // **Counted over a sweep, not sampled at one position.** The first version
    // of this test asserted that the window at `top` equalled the window at
    // `top + 0.01` — and passed with the rounding removed, because that one
    // position happens to be stable. The property is statistical, so the test
    // has to be too: sweep 400 positions a fiftieth of a tile apart and count
    // how many distinct windows appear.
    //
    // No assertion on the windows' *contents*: rounding outwards means a window
    // may legitimately be wider, and all that matters here is how often it moves.
    const { layout } = LAYOUTS[3];
    const windows = new Set<string>();
    const samples = 400;
    for (let step = 0; step < samples; step += 1) {
      const top = 40 + step * 0.02;
      windows.add(
        JSON.stringify(
          findWindow(layout.placements, {
            top,
            bottom: top + 3,
            overscan: 0.5,
          }),
        ),
      );
    }
    // Measured over this sweep: 60 distinct windows at quantum 1, 32 at 2, 17
    // at 4, 9 at 8. The bound sits between 4 and 2, so the test fails if the
    // rounding is removed or weakened, and passes if it is strengthened.
    expect(windows.size, `${windows.size} distinct windows`).toBeLessThan(25);
  });

  it("mounts a bounded number of tiles at any depth", () => {
    // What this catches: a window that grows with the feed — the whole point of
    // M6 is that depth costs nothing. A scan-from-zero implementation would pass
    // the correctness test above and fail this one.
    for (const { columns, layout } of LAYOUTS) {
      let worst = 0;
      for (let step = 0; step <= 200; step += 1) {
        const top = (layout.height * step) / 200;
        const { start, end } = findWindow(layout.placements, {
          top,
          bottom: top + 3,
          overscan: 1.5,
        });
        worst = Math.max(worst, end - start);
      }
      // Generous, because the real budget is asserted in a browser by
      // `dom-budget.spec.ts` where the viewport is real. This is the shape
      // check: bounded, and proportional to the columns rather than the feed.
      expect(worst, `${columns} columns`).toBeLessThan(columns * 20);
    }
  });

  it("is empty for an empty feed, and for a viewport past the end", () => {
    expect(findWindow([], { top: 0, bottom: 3, overscan: 1 })).toEqual({
      start: 0,
      end: 0,
    });

    const { layout } = LAYOUTS[0];
    const past = findWindow(layout.placements, {
      top: layout.height + 100,
      bottom: layout.height + 103,
      overscan: 0,
    });
    expect(past.end - past.start).toBe(0);
  });
});

describe("mountedIndices", () => {
  const range = { start: 10, end: 14 };

  it("is the window when nothing is pinned", () => {
    expect(mountedIndices(range, null)).toEqual([10, 11, 12, 13]);
  });

  it("adds a pinned tile from above or below, in feed order", () => {
    // DOM order is feed order (N6), so a pinned tile spliced in at the wrong
    // place would put the focused tile out of sequence for Tab and for a screen
    // reader's reading order.
    expect(mountedIndices(range, 3)).toEqual([3, 10, 11, 12, 13]);
    expect(mountedIndices(range, 900)).toEqual([10, 11, 12, 13, 900]);
  });

  it("does not duplicate a pinned tile already in the window", () => {
    // A duplicate index renders the same pin twice, which is a duplicate React
    // key and two tiles sharing one tile's state. Prevented by the structure —
    // both pinned branches test against the range — rather than by a `Set`,
    // which is why the `Set` went.
    expect(mountedIndices(range, 12)).toEqual([10, 11, 12, 13]);
  });
});
