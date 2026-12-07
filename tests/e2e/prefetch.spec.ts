import { expect, test } from "@playwright/test";

import { gotoWall, latchLoadingRow } from "./helpers/wall";

/**
 * The next page is asked for **before** the reader reaches the end
 * (ARCHITECTURE §6.5).
 *
 * The whole value of a prefetch distance is that the loading row is never seen.
 * A fetch that waits for the container's bottom to enter the viewport works
 * perfectly on a desktop with a fast connection — which is where it gets
 * written — and stutters on anything slower. Nothing distinguishes the two
 * except *when* the request goes out relative to the scroll position.
 */

const WIDTH = 1200;

test("requests the next page while the end is still below the fold", async ({
  page,
}) => {
  let firstRequestAt: number | null = null;
  await page.route("**/api/feed**", async (route) => {
    if (firstRequestAt === null) {
      // How far the container's bottom still was from the fold at the moment the
      // request went out. Captured here rather than after, because the scroll
      // continues while the response is in flight.
      firstRequestAt = await page.evaluate(() => {
        const wall = document.querySelector(".masonry")!;
        return wall.getBoundingClientRect().bottom - window.innerHeight;
      });
    }
    return route.continue();
  });

  await gotoWall(page, WIDTH);

  // Scroll in steps rather than jumping to the bottom, so the sentinel is
  // crossed at a realistic position instead of being passed in one frame.
  // (`scrollToBottom` is deliberately not used here for that reason.)
  for (let step = 0; step < 12; step++) {
    if (firstRequestAt !== null) break;
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(120);
  }

  expect(
    firstRequestAt,
    "no page was requested while scrolling",
  ).not.toBeNull();
  // Still below the fold when the request went out. At 1.5 viewports the margin
  // is generous; this asserts only the sign, because the exact distance depends
  // on how far one wheel step moved and on the connection class the browser
  // reports.
  expect(firstRequestAt!).toBeGreaterThan(0);
});

/**
 * Scroll at a brisk but human pace — about 1,600 px/s.
 *
 * A reader who flings the page can outrun any finite lead distance, which is
 * what the loading row is for; a reader at this pace should not meet it on a
 * healthy connection.
 */
const scrollBriskly = async (page: Parameters<typeof gotoWall>[0]) => {
  // 400 px every 250 ms. The pace matters to both tests below and has to be the
  // same in each: slow enough that 1.5 viewports of lead covers a fast response,
  // fast enough that it does not cover a 500 ms one. Measured — at this pace a
  // held page shows the row by about the third step.
  for (let step = 0; step < 10; step++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(250);
  }
};

test("the reader never meets the loading row on a healthy connection", async ({
  page,
}) => {
  // The reader-facing half of the prefetch distance: 1.5 viewports of lead means
  // the next page has arrived before the wall gets there, so this row — which
  // exists for the slow case — is never what the reader sees.
  //
  // **Latched, not sampled.** A `MutationObserver` catches a row that appears
  // for a single frame; polling `isVisible()` on a 250 ms clock misses exactly
  // that, which is the failure this test is for — and the polling version also
  // cost five seconds of wall clock.
  const sawLoadingRow = await latchLoadingRow(page);
  await gotoWall(page, WIDTH);
  await scrollBriskly(page);

  expect(await sawLoadingRow()).toBe(false);
});

test("the loading row does appear when the feed cannot keep up", async ({
  page,
}) => {
  // The other half, and the reason the row is not dead code — and the number
  // took three attempts to get honest. At this pace a page held for **500 ms**
  // still never reaches the reader: 1.5 viewports of lead is about 1,350 px and
  // the reader covers ~400 px in that time, so the feed stays comfortably
  // ahead. It takes **three seconds** — a genuinely bad connection — before the
  // reader arrives at the end before the page does.
  //
  // That is worth knowing in its own right: the prefetch distance is doing more
  // work than "never see a spinner on localhost" would show, and the row is for
  // the case where the network is seconds behind rather than milliseconds.
  await page.route("**/api/feed**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return route.continue();
  });

  const sawLoadingRow = await latchLoadingRow(page);
  await gotoWall(page, WIDTH);
  await scrollBriskly(page);

  expect(
    await sawLoadingRow(),
    "even a three-second page never made the reader wait, so the test above proves nothing",
  ).toBe(true);
});
