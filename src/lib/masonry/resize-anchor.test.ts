import { describe, expect, it } from "vitest";

import { columnWidth, containerChrome } from "./breakpoints";
import { computeLayout } from "./compute-layout";
import { computeFirstPaint } from "./first-paint";
import { anchorAt, scrollToAnchor } from "./resize-anchor";
import { samplePins } from "./sample-pins";

/**
 * The reader's place, across a re-dealt wall.
 *
 * **This module had no unit tests, and every finding of M6's first review landed
 * in the code that used it.** The lesson is recorded here rather than only in a
 * journal: the anchor is pure arithmetic over data that is already computed, so
 * there was never a reason for it to be verified only through a browser.
 */

const PINS = samplePins(2000);
/** A viewport width per column count, inside each breakpoint's range. */
const VIEWPORTS: Record<number, number> = {
  2: 500,
  3: 800,
  4: 1200,
  5: 1600,
};
// `computeFirstPaint` already builds exactly this, typed, without a cast — and a
// cast here meant `LAYOUTS[6]` would compile and yield `undefined`.
const LAYOUTS = computeFirstPaint(PINS).byColumns;

describe("anchorAt", () => {
  it("finds the tile crossing the viewport's top edge", () => {
    const layout = LAYOUTS[4];
    for (let step = 1; step < 200; step += 1) {
      const scrollTop = (layout.height * step) / 200;
      const anchor = anchorAt(layout, scrollTop);
      expect(anchor, `at ${scrollTop}`).not.toBeNull();

      const placement = layout.placements[anchor!.index];
      // It must actually cross the line…
      expect(placement.y).toBeLessThanOrEqual(scrollTop);
      expect(placement.y + placement.h).toBeGreaterThan(scrollTop);
      // …and be the *first* such tile, which is what makes it the one the reader
      // perceives themselves to be at.
      const earlier = layout.placements
        .slice(0, anchor!.index)
        .some((other) => other.y + other.h > scrollTop);
      expect(earlier, `a tile before ${anchor!.index} also crossed`).toBe(
        false,
      );
    }
  });

  it("agrees with a scan from zero at every depth", () => {
    // The binary search replaced exactly such a scan, because it ran on every
    // scroll event and cost O(depth) — a reader paying for their own progress,
    // which is the cost §6.2 exists to remove. This is the equivalence.
    const layout = LAYOUTS[5];
    const scan = (scrollTop: number) =>
      layout.placements.findIndex(
        (placement) => placement.y + placement.h > scrollTop,
      );

    for (let step = 1; step < 300; step += 1) {
      const scrollTop = (layout.height * step) / 300;
      expect(anchorAt(layout, scrollTop)?.index, `at ${scrollTop}`).toBe(
        scan(scrollTop),
      );
    }
  });

  it("is null above the wall, where there is nothing to anchor to", () => {
    expect(anchorAt(LAYOUTS[3], 0)).toBeNull();
    expect(anchorAt(LAYOUTS[3], -5)).toBeNull();
    expect(anchorAt(computeLayout([], 3), 10)).toBeNull();
  });

  it("records a fraction of the tile, not a pixel offset", () => {
    // The fraction is the whole point: the tile's height in pixels changes with
    // the column width, which is the reason an anchor is needed at all.
    //
    // Asserted over the tile the anchor *chose* rather than one picked in
    // advance. A first version aimed at the midpoint of tile 500 and expected
    // index 500; the answer was 494, because a taller tile in another column
    // still crossed that line first — which is correct, and a reminder that
    // "the tile at the top" is a question about the whole wall, not about one
    // column.
    const layout = LAYOUTS[4];
    for (const fraction of [0.2, 0.5, 0.8]) {
      const scrollTop = layout.height * fraction;
      const anchor = anchorAt(layout, scrollTop)!;
      const placement = layout.placements[anchor.index];
      expect(anchor.withinTile, `at ${fraction}`).toBeCloseTo(
        (scrollTop - placement.y) / placement.h,
        6,
      );
      expect(anchor.withinTile).toBeGreaterThanOrEqual(0);
      expect(anchor.withinTile).toBeLessThanOrEqual(1);
    }
  });
});

describe("round trip through a column-count change", () => {
  it("puts the reader back at the same fraction of the same pin", () => {
    // **An inverse relation, not a restatement.** The first version recomputed
    // `scrollToAnchor`'s own expression as the expectation and compared the two,
    // which catches a typo in one copy and nothing else — a wrong formula
    // written consistently passes. This feeds the answer back through `anchorAt`
    // instead: scroll to where `scrollToAnchor` says, and the pin the reader was
    // looking at must be the pin at the top, at the same fraction into it. That
    // crosses the before/after boundary, which is where a real bug lives.
    const containerTop = 72;
    // Derived rather than four magic numbers: the container is the viewport less
    // the rail and the page padding, which `containerChrome` already knows.
    const widthFor = (viewport: number) => viewport - containerChrome(viewport);

    for (const [from, to] of [
      [5, 2],
      [2, 5],
      [3, 4],
      [4, 3],
    ] as const) {
      const before = LAYOUTS[from];
      const after = LAYOUTS[to];
      const widthBefore = widthFor(VIEWPORTS[from]);
      const widthAfter = widthFor(VIEWPORTS[to]);

      for (const fraction of [0.1, 0.4, 0.75, 0.95]) {
        const scrollTop = before.height * fraction;
        const anchor = anchorAt(
          before,
          scrollTop / columnWidth(widthBefore, from),
        )!;

        const target = scrollToAnchor(after, anchor, {
          columns: to,
          containerWidth: widthAfter,
          containerTop,
        });

        // **The reader's view, not the return value.** Feeding `target` back
        // through `anchorAt` does not round-trip, and that is correct rather
        // than a bug: re-dealing the wall changes which column each pin is in,
        // so a *different* pin can be the first to cross the fold while the
        // reader's place is perfectly kept. (Measured: 2→5 at 0.4 anchors pin 3
        // and reads back pin 0, both in the first row.)
        //
        // So the property is the definition of the anchor itself, in pixels: at
        // `target`, the anchored pin's top edge sits exactly `withinTile` of its
        // own height above the fold. That is a statement about where the reader
        // is looking, and it is what breaks if the unit conversion, the
        // container offset or the fraction is wrong.
        const unitAfter = columnWidth(widthAfter, to);
        const placement = after.placements[anchor.index];
        const pinTop = containerTop + placement.y * unitAfter;
        const label = `${from}->${to} at ${fraction}`;

        expect(
          (pinTop - target) / (placement.h * unitAfter),
          label,
        ).toBeCloseTo(-anchor.withinTile, 6);
        // And the pin is on screen afterwards rather than a viewport away.
        expect(Math.abs(pinTop - target), label).toBeLessThanOrEqual(
          placement.h * unitAfter,
        );
      }
    }
  });

  it("stays put when the anchored pin no longer exists", () => {
    // A feed that shrank under the anchor — a filter removing rows. Jumping
    // somewhere arbitrary is worse than not moving.
    const layout = LAYOUTS[4];
    expect(
      scrollToAnchor(
        layout,
        { index: layout.placements.length + 10, withinTile: 0.5 },
        { columns: 4, containerWidth: 1296, containerTop: 72 },
      ),
    ).toBe(72);
  });
});
