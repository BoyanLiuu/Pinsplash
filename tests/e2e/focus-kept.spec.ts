import { expect, test } from "@playwright/test";

import {
  MOUNT_BUDGET,
  appendToEnd,
  focusedPin,
  gotoWall,
  isMounted,
  mountedCount,
  scrollToFraction,
} from "./helpers/wall";

/**
 * A focused tile stays mounted (ARCHITECTURE §6.2).
 *
 * Unmounting the element that holds focus drops focus to the document body, so
 * the reader's next Tab starts from the top of the page — they lose their place
 * in the feed *and* in the tab order, with nothing on screen to explain it. It
 * is invisible to a mouse and infuriating with a keyboard, which is why no other
 * spec would catch it.
 *
 * **The waiting matters as much as the assertions.** A first version used
 * `settle` (two animation frames) to wait for the window to move, and the window
 * update is rAF → `setState` → React's scheduler, which can land later. Every
 * assertion here is shaped so a *stale* window passes trivially: "tile 1 is
 * still mounted" is true of a window that never moved, with no pin involved. So
 * `scrollToFraction` polls until the window has provably left, and the test then
 * checks tile 1 is gone from the window before asking whether the pinned tile
 * survived.
 */

test("keeps the focused tile mounted after it scrolls out of the window", async ({
  page,
}) => {
  await gotoWall(page, 1440);
  await appendToEnd(page);
  // Awaited, not a bare `scrollTo`. `appendToEnd` leaves the page at the
  // *bottom*, so an un-awaited scroll let `.tile-link.first()` grab a tile from
  // the bottom window — position 170, not 1. The pin then sat last in the DOM
  // and Tab correctly went to `<body>`, which read as a product bug.
  await scrollToFraction(page, 0);

  // Focus the first tile, and remember which pin it is.
  await page.locator(".tile-link").first().focus();
  const pinned = await focusedPin(page);
  expect(pinned).toBeTruthy();
  const pinnedPosition = (await page
    .locator(`[data-pin-id="${pinned}"]`)
    .getAttribute("aria-posinset"))!;

  await scrollToFraction(page, 0.5);

  // The window really did leave: a *neighbour* of the pinned tile is gone. That
  // is what makes the next assertion about the pin rather than about a window
  // that had not updated.
  expect(
    await isMounted(page, Number(pinnedPosition) + 1),
    "the window never moved away from the pinned tile's neighbours",
  ).toBe(false);

  // Still in the DOM, still focused, and the window around it is still bounded.
  await expect(page.locator(`[data-pin-id="${pinned}"]`)).toHaveCount(1);
  expect(await focusedPin(page)).toBe(pinned);
  expect(await mountedCount(page)).toBeLessThanOrEqual(MOUNT_BUDGET);

  // And Tab moves to another tile rather than to the document, which is the
  // reader-visible consequence.
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => document.activeElement?.className ?? ""),
    "focus left the feed entirely",
  ).toContain("tile-link");
});

test("releases the pin once focus leaves the wall", async ({ page }) => {
  // The other half: a tile pinned open forever would grow the DOM by one tile
  // per visit to the feed, and `dom-budget.spec.ts` only samples with nothing
  // focused.
  await gotoWall(page, 1440);
  await appendToEnd(page);
  // Awaited, not a bare `scrollTo`. `appendToEnd` leaves the page at the
  // *bottom*, so an un-awaited scroll let `.tile-link.first()` grab a tile from
  // the bottom window — position 170, not 1. The pin then sat last in the DOM
  // and Tab correctly went to `<body>`, which read as a product bug.
  await scrollToFraction(page, 0);

  await page.locator(".tile-link").first().focus();
  const pinned = await focusedPin(page);

  await scrollToFraction(page, 0.5);
  await expect(page.locator(`[data-pin-id="${pinned}"]`)).toHaveCount(1);

  // Focus something outside the feed — the search field in the header.
  await page.locator("input").first().focus();

  await expect(page.locator(`[data-pin-id="${pinned}"]`)).toHaveCount(0);
});

test("Tab from the last mounted tile stays in the feed", async ({ page }) => {
  // The one keyboard path nothing else covers, and the only place Tab can fall
  // out of the feed: the window's *trailing* edge. It works because focusing the
  // next link scrolls it into view and the window re-measures in time — which is
  // a race, not a guarantee, so it is worth an assertion.
  await gotoWall(page, 1440);
  await appendToEnd(page);
  await scrollToFraction(page, 0.4);

  const positions = await page
    .locator(".masonry-tile")
    .evaluateAll((tiles) =>
      tiles.map((tile) => Number(tile.getAttribute("aria-posinset"))),
    );
  const last = Math.max(...positions);

  await page.locator(`[aria-posinset="${last}"] .tile-link`).focus();
  await page.keyboard.press("Tab");

  const landed = await focusedPin(page);
  expect(landed, "Tab from the last mounted tile left the feed").toBeTruthy();
});
