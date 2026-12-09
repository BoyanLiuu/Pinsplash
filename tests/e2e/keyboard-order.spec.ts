import { expect, test } from "@playwright/test";

import {
  appendToEnd,
  feedTotal,
  focusedPin,
  gotoWall,
  mountedPositions,
  scrollToFraction,
} from "./helpers/wall";

/**
 * DOM order is feed order, at any depth (N6, ARCHITECTURE §6.1/§6.2).
 *
 * Tab follows the wall top to bottom with no sorting anywhere, because the
 * layout guarantees `y` never decreases along the feed. M6 makes that a live
 * risk rather than a property of the code: the window is assembled from a range
 * plus any pinned focused tile, so a pinned tile spliced in at the wrong place
 * would put the focused photograph out of sequence — for Tab, and for a screen
 * reader reading the list.
 *
 * In a browser rather than in `jsdom`, which the plan proposed: the thing being
 * tested is `aria-posinset` and tab order in a real accessibility tree, and
 * `mountedIndices` already has the unit tests for the ordering itself.
 */

/**
 * **A topic feed, not the home feed, since M10.**
 *
 * All three tests load a feed to its end, and the library is 2,582 artworks —
 * 65 scroll-and-fetch rounds each. What they are about is `aria-posinset` and
 * `aria-setsize` over a feed that *ends*; `water` is the smallest topic, ends in
 * nine rounds, and is still deeper than the fixture this was written against.
 */
const PATH = "/topic/water";
const TOTAL = () => feedTotal("kind=topic&topic=water");

test("mounted tiles are in ascending feed order, with their positions", async ({
  page,
}) => {
  await gotoWall(page, 1440, { path: PATH });
  await appendToEnd(page);

  for (const fraction of [0, 0.25, 0.5, 0.75, 0.95]) {
    await scrollToFraction(page, fraction);
    const positions = await mountedPositions(page);

    expect(positions.length, `at ${fraction} of the feed`).toBeGreaterThan(0);
    expect(
      positions,
      `DOM order is not feed order at ${fraction} of the feed`,
    ).toEqual([...positions].sort((a, b) => a - b));
    // `aria-posinset` counts from one, and must be the pin's place in the feed
    // rather than its place in the window — otherwise a screen reader announces
    // "1 of 345" for whatever happens to be mounted first.
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...positions)).toBeLessThanOrEqual(await TOTAL());
  }
});

test("a pinned focused tile keeps its place in the order", async ({ page }) => {
  // The case M6 introduces. Focus a tile, scroll far past it so it is pinned
  // open from above the window, and check it is still the *first* thing in the
  // DOM rather than appended after the window.
  await gotoWall(page, 1440, { path: PATH });
  await appendToEnd(page);
  // Awaited, not a bare `scrollTo`. `appendToEnd` leaves the page at the
  // *bottom*, so an un-awaited scroll let `.tile-link.first()` grab a tile from
  // the bottom window — position 170, not 1. The pin then sat last in the DOM
  // and Tab correctly went to `<body>`, which read as a product bug.
  await scrollToFraction(page, 0);

  await page.locator(".tile-link").first().focus();
  const pinnedPin = await focusedPin(page);
  const pinned = (await mountedPositions(page))[0];

  await scrollToFraction(page, 0.5);
  const positions = await mountedPositions(page);
  // The pin survived a window that provably moved, which is what makes the
  // ordering assertion below about the pin rather than about tile 1 being tile 1.
  expect(await focusedPin(page)).toBe(pinnedPin);

  expect(positions).toContain(pinned);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  // It came from above the window, so it must be first.
  expect(positions[0]).toBe(pinned);
});

test("the list exposes its size only once the feed has ended", async ({
  page,
}) => {
  // `aria-setsize` is `-1` for "unknown", which is the honest answer while pages
  // are still arriving. Claiming the loaded count would tell a screen reader
  // "40 of 40" on a feed of three hundred.
  await gotoWall(page, 1440, { path: PATH });

  const list = page.locator(".masonry");
  await expect(list).toHaveAttribute("role", "list");
  await expect(page.locator(".masonry-tile").first()).toHaveAttribute(
    "aria-setsize",
    "-1",
  );

  await appendToEnd(page);
  await expect(page.locator(".masonry-tile").first()).toHaveAttribute(
    "aria-setsize",
    String(await TOTAL()),
  );
});
