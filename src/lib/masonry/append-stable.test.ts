import { describe, expect, it } from "vitest";

import { COLUMN_COUNTS } from "./breakpoints";
import { computeLayout } from "./compute-layout";
import { samplePins } from "./sample-pins";

/**
 * Append-only paging: laying out 60 pins at once must equal laying out 30 and
 * then continuing from the saved `columnState`.
 *
 * What this catches is the worst bug this component can have. If the second page
 * changes anything about the first, every tile the reader is looking at jumps
 * while they read — and it happens *while scrolling*, which is when they are
 * least able to tell what moved. A full relayout on every page is the natural
 * implementation, and it looks correct in a screenshot.
 */

describe("laying out a second page", () => {
  it.each(COLUMN_COUNTS)(
    "moves nothing already placed at %i columns",
    (columns) => {
      const all = samplePins(60);

      const whole = computeLayout(all, columns);
      const first = computeLayout(all.slice(0, 30), columns);
      const second = computeLayout(all.slice(30), columns, {
        start: first.columnState,
      });

      expect([...first.placements, ...second.placements]).toEqual(
        whole.placements,
      );
      expect(second.columnState).toEqual(whole.columnState);
      expect(second.height).toBe(whole.height);
    },
  );

  it("gives the same result however the pages are cut", () => {
    // Pages are 32 pins by default but a search page can end short, so the split
    // points vary in practice. The result must not.
    const all = samplePins(60);
    const whole = computeLayout(all, 4);

    let state = undefined;
    const placements = [];
    for (const size of [7, 1, 23, 13, 16]) {
      const page = all.slice(placements.length, placements.length + size);
      const layout = computeLayout(page, 4, { start: state });
      placements.push(...layout.placements);
      state = layout.columnState;
    }

    expect(placements).toEqual(whole.placements);
  });

  it("continues an empty page without disturbing the state", () => {
    // A search's last page can be empty. It must not move the container's height
    // or the columns, or the feed would twitch when it reaches its end.
    const first = computeLayout(samplePins(30), 3);
    const empty = computeLayout([], 3, { start: first.columnState });
    expect(empty.placements).toEqual([]);
    expect(empty.columnState).toEqual(first.columnState);
    expect(empty.height).toBe(first.height);
  });
});
