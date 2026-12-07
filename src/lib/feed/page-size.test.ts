import { describe, expect, it } from "vitest";

import { pageSizeFor } from "./page-size";
import { FIRST_PAGE_SIZE } from "./page-limits";
import { COLUMN_COUNTS } from "@/lib/masonry/breakpoints";

/**
 * How big a page is, given how many columns are on screen.
 *
 * A page is measured in rows because rows are what scrolling consumes. The
 * failure at either end is the same shape — the reader meets the loading row, or
 * downloads screens they never reach — and neither is visible in a screenshot.
 */

describe("pageSizeFor", () => {
  it("asks for the same number of rows at every column count", () => {
    // Eight rows, which is two to three screens whatever the width. What this
    // catches is a flat page size: 16 pins is three rows at 5 columns, so the
    // next request starts almost immediately.
    for (const columns of COLUMN_COUNTS) {
      expect(pageSizeFor(columns) / columns, `${columns} columns`).toBe(8);
    }
  });

  // No test for the `MAX_PAGE_SIZE` clamp: `pageSizeFor` is
  // `Math.min(8 * columns, MAX_PAGE_SIZE)`, so asserting the result is under the
  // cap is true by construction, and at 5 columns it is 40 against a cap of 50 —
  // the clamp is unreachable today. Deleting the `Math.min` entirely left such a
  // test green. The clamp stays as cheap insurance for the next column count;
  // the test that claimed to guard it does not.

  it("is no larger than the page the server already rendered", () => {
    // The HTML carries `FIRST_PAGE_SIZE` pins, enough to fill the widest
    // layout. A later page bigger than that would mean the first screen was the
    // thin one, which is backwards.
    for (const columns of COLUMN_COUNTS) {
      expect(pageSizeFor(columns)).toBeLessThanOrEqual(FIRST_PAGE_SIZE);
    }
  });
});
