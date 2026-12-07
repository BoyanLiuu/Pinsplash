import { expect, test } from "@playwright/test";

import {
  appendToEnd,
  gotoWall,
  mountedPositions,
  scrollToFraction,
  tileInView,
  waitForWall,
  watchFeedRequests,
} from "./helpers/wall";

/**
 * Opening an image does not disturb the feed (ARCHITECTURE §6.2, M8).
 *
 * **This is the whole reason the overlay is an intercepted route.** A plain
 * navigation to `/photo/[id]` unmounts the wall: coming back then re-renders
 * page one, re-fetches every page the reader had scrolled through, and lands
 * them at the top of a feed they were three hundred tiles into. Drawn as an
 * overlay over the still-mounted feed, there is nothing to restore — and the
 * assertions below are shaped so that "nothing was restored" and "everything was
 * rebuilt identically" cannot be confused: the scroll position is compared
 * exactly, and **no feed request may be made at all** across the open and close.
 *
 * **It clicks a tile that is already in view, and that is not a detail.**
 * `locator.click()` scrolls its target into view first, through CDP rather than
 * any JavaScript scroll API — so clicking the first *mounted* tile, which sits
 * above the fold inside the overscan, moved the page 8,351 → 6,930 px before the
 * click and the test read it as the app losing the reader's place. Four suspects
 * were measured and cleared on the way to that conclusion: Radix's scroll lock
 * (the jump precedes the dialog by three frames), a clamp (the scroll range and
 * wall height are identical throughout), the browser's scroll anchoring
 * (`overflow-anchor: none` changes nothing), and this app's own resize anchor
 * (disabling its restore changes nothing). The app was never at fault; the
 * instrument was. `tileInView` is the fix, and it is what a reader does anyway.
 */

const WIDTH = 1200;

test("closing the overlay leaves the feed exactly where it was", async ({
  page,
}) => {
  await gotoWall(page, WIDTH);
  // Deep enough that a remount would be unmistakable: several pages in, far
  // past the first screen.
  await appendToEnd(page);
  await scrollToFraction(page, 0.6);

  const { link } = await tileInView(page);

  const before = {
    scroll: await page.evaluate(() => Math.round(window.scrollY)),
    // The window's *first* position, not the whole mounted set. The set is
    // allowed to differ: the window re-measures when the overlay's scroll lock
    // is released, and it rounds outwards to blocks of four (M6), so an equality
    // assertion here failed with 20 tiles against 24 — a true statement about
    // the window, not about the reader's place. Where the window starts is the
    // property that means "the same tiles are under the reader's eyes".
    firstPosition: (await mountedPositions(page))[0],
  };
  expect(before.scroll).toBeGreaterThan(2000);

  // Watch from here, so the overlay's own request is the only thing that could
  // appear — and a feed request would mean the wall refetched.
  const feedRequests = watchFeedRequests(page);

  await link.click();
  await expect(page.getByRole("dialog")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  expect(
    await page.evaluate(() => Math.round(window.scrollY)),
    "the feed moved while the overlay was open",
  ).toBe(before.scroll);
  // Polled, not asserted once: the window re-measures after the overlay's
  // scroll lock is released, so for a frame it still holds the range computed
  // against a clipped body — measured as a start of 89 where 113 was expected.
  // The contract is that it comes back, not that it never moved.
  await expect
    .poll(async () => (await mountedPositions(page))[0], {
      message: "the wall's window did not return to where it was",
    })
    .toBe(before.firstPosition);
  expect(feedRequests, "the feed refetched, so the wall was remounted").toEqual(
    [],
  );
});

test("the feed is still live after the overlay closes", async ({ page }) => {
  // A wall that survived but stopped working would pass every assertion above.
  // So: close the overlay, then keep scrolling and check the feed still grows.
  await gotoWall(page, WIDTH);
  await scrollToFraction(page, 0.5);

  await page.locator(".masonry-tile a.tile-link").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const before = await page.evaluate(() => document.body.scrollHeight);
  await appendToEnd(page);
  await waitForWall(page);
  expect(
    await page.evaluate(() => document.body.scrollHeight),
    "the feed stopped appending after the overlay closed",
  ).toBeGreaterThan(before);
});
