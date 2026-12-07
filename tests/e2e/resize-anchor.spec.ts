import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { appendToEnd, gotoWall, settle, wallHeight } from "./helpers/wall";

/**
 * A column-count change keeps the reader's place (ARCHITECTURE §6.1).
 *
 * Every `y` is in column widths, so crossing a breakpoint re-deals the whole
 * wall — the same pin that was at the top of the screen is now at a completely
 * different offset. Without an anchor, rotating a phone or dragging a window
 * past 1024 px throws the reader back towards the start of a feed they may be
 * a hundred tiles into, and the only clue is that nothing looks familiar.
 *
 * Pinterest scrolls to the top here and the reference calls keeping the place
 * "probably not worth handling". For us the placements are already known, so it
 * is two lookups.
 */

/**
 * The pin whose tile crosses the top of the viewport.
 *
 * Deliberately **not** used to assert "the same pin is topmost afterwards".
 * Re-dealing the wall changes which column each pin lands in, so a different
 * pin can overlap the fold by a few pixels and win that comparison while the
 * reader's place is perfectly kept — which is exactly how the 2-to-5 direction
 * failed on a first attempt. What matters is that the pin they were looking at
 * is still on screen and still near the top; `offsetOf` is what measures that.
 */
const topPin = (page: Page) =>
  page.evaluate(() => {
    const visible = [...document.querySelectorAll("[data-pin-id]")]
      .map((tile) => ({
        id: tile.getAttribute("data-pin-id"),
        rect: tile.getBoundingClientRect(),
      }))
      .filter((tile) => tile.rect.bottom > 0)
      .sort((a, b) => a.rect.top - b.rect.top);
    return visible[0]?.id ?? null;
  });

/** Where a given pin's tile sits relative to the viewport, or `null` if unmounted. */
const offsetOf = (page: Page, id: string) =>
  page.evaluate((pinId) => {
    const tile = document.querySelector(`[data-pin-id="${pinId}"]`);
    if (!tile) return null;
    const rect = tile.getBoundingClientRect();
    return { top: rect.top, viewport: window.innerHeight };
  }, id);

/**
 * The reader is still looking at the pin they were looking at.
 *
 * "Still mounted, and its top within half a viewport of the fold." Half a
 * viewport rather than a few pixels because the anchor restores a *fraction* of
 * the tile's height, and that tile's height in pixels changes with the column
 * width — the whole reason an anchor is needed. Losing the place puts the pin
 * thousands of pixels away or unmounts it entirely, so the bar is nowhere near
 * tight enough to be flaky and nowhere near loose enough to pass a failure.
 */
const expectStillAt = async (page: Page, id: string) => {
  const after = await offsetOf(page, id);
  expect(after, `pin ${id} is not mounted any more`).not.toBeNull();
  expect(
    Math.abs(after!.top),
    `pin ${id} moved ${after!.top.toFixed(0)}px from the fold`,
  ).toBeLessThan(after!.viewport / 2);
};

test("the same pin is at the top after a 5-to-2 column change", async ({
  page,
}) => {
  await gotoWall(page, 1440);
  await appendToEnd(page);

  // Deep into the feed — far enough that losing the place would be obvious and
  // that the anchor has real work to do.
  const height = await wallHeight(page);
  await page.evaluate((y) => window.scrollTo(0, y), height * 0.6);
  await settle(page);

  const before = await topPin(page);
  expect(before, "nothing was at the top of the viewport").toBeTruthy();

  // 1440 is 5 columns; 500 is 2. The widest change this app can make.
  await page.setViewportSize({ width: 500, height: 900 });
  await settle(page);
  await settle(page);

  await expectStillAt(page, before!);
});

test("the same pin is at the top after a 2-to-5 column change", async ({
  page,
}) => {
  // Both directions, because the anchor converts through a *fraction* of the
  // tile's height and a bug in that arithmetic can be one-sided.
  await gotoWall(page, 500);
  await appendToEnd(page);

  const height = await wallHeight(page);
  await page.evaluate((y) => window.scrollTo(0, y), height * 0.6);
  await settle(page);

  const before = await topPin(page);
  expect(before).toBeTruthy();

  await page.setViewportSize({ width: 1440, height: 900 });
  await settle(page);
  await settle(page);

  await expectStillAt(page, before!);
});

test("the reader keeps their place across a width change inside one column count", async ({
  page,
}) => {
  // §6.1: inside a breakpoint only the column width changes, so every placement
  // is still valid and there is nothing to anchor. What this catches is an
  // anchor that fires on every resize — it would nudge the scroll position on
  // each frame of a window drag, which reads as the page fighting the reader.
  await gotoWall(page, 1200);
  await appendToEnd(page);
  // **Deep, not 4,000 px.** At that depth the test could not fail: the
  // arithmetic is a 0.905 width ratio, so an un-anchored pin at the fold moves
  // about 375 px — inside the 450 px tolerance below *and* inside the overscan,
  // so it stays mounted too. At 0.6 of the wall the same ratio moves it
  // thousands of pixels. The two sibling tests always used that depth; this one
  // did not, and it is the only coverage the width path has.
  const height = await wallHeight(page);
  await page.evaluate((y) => window.scrollTo(0, y), height * 0.6);
  await settle(page);

  const before = await topPin(page);
  // 1100 and 1200 are both 4 columns — but the tiles still *scale*, so without
  // anchoring on width changes too the reader ends up somewhere else entirely.
  // That is a correction to §6.1, which says a resize inside one column count
  // "changes no placement at all": true in units, not in pixels.
  await page.setViewportSize({ width: 1100, height: 900 });
  await settle(page);
  await settle(page);

  await expectStillAt(page, before!);
});
