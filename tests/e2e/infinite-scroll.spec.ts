import { expect, test } from "@playwright/test";

import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { pageSizeFor } from "@/lib/feed/page-size";
import { columnsForViewport } from "@/lib/masonry/breakpoints";

import {
  appendToEnd,
  feedTotal,
  feedEnd,
  feedLoading,
  gotoWall,
  boxesByHref,
  mountedCount,
  scrollToBottom,
  settle,
  wallHeight,
  watchFeedRequests,
} from "./helpers/wall";

/**
 * Continuing the feed (ARCHITECTURE §6.5).
 *
 * Three properties, each with its own failure that looks like something else:
 *
 * - **Page one is never re-fetched.** The server put 40 pins and their four
 *   layouts in the HTML. A store that asked for them again would download the
 *   same page twice and have nothing to show for it — invisible, because the
 *   second copy is identical.
 * - **The next page is asked for early**, so the loading row is never reached on
 *   a fast connection. A fetch that waits for the bottom looks fine on a desktop
 *   and stutters on a phone.
 * - **The wall grows without moving anything.** Append-only placement is
 *   `compute-layout`'s job; this is the end-to-end proof.
 */

const WIDTH = 1200;

/**
 * Widths that matter for the load-time check, which is viewport-sensitive.
 *
 * 1200 passed from the start. **1400 and 1600 did not**: at 5 columns the wall
 * is about 2,100 px, leaving roughly 1,200 px below a 900 px fold against a
 * 1,350 px prefetch margin — so page two was fetched with no scrolling at all.
 * One width is not enough for a property that depends on the ratio between the
 * wall's height and the viewport's.
 */
const LOAD_WIDTHS = [
  { width: 390, height: 844 },
  { width: 1200, height: 900 },
  { width: 1400, height: 900 },
  { width: 1440, height: 1050 },
  { width: 1600, height: 1080 },
];

for (const { width, height } of LOAD_WIDTHS) {
  test(`asks for nothing until the reader scrolls, at ${width}x${height}`, async ({
    page,
  }) => {
    const requests = watchFeedRequests(page);

    await gotoWall(page, width, { height });
    // Two frames, not `networkidle`. The property is "no `/api/feed` before the
    // first scroll", and the gate is an event listener — after hydration nothing
    // can fire a request until a scroll event, so there is nothing a longer wait
    // could observe. `networkidle` cost 480-502 ms per width (its own idle
    // window, not real work), 2.4 s across the five.
    await settle(page);

    // **A window of the server's page, not all of it.** From M6 the wall mounts
    // about forty tiles whatever the feed holds, and at load that is however
    // many fit the viewport plus half a viewport of overscan — so this asserts
    // the window is populated and bounded by the page, not that it is the page.
    // The property under test is the one below: nothing was *fetched*.
    const mounted = await mountedCount(page);
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThanOrEqual(FIRST_PAGE_SIZE);
    expect(
      requests,
      `unexpected feed requests: ${requests.join(", ")}`,
    ).toEqual([]);
  });
}

test("continues the feed on a viewport taller than the wall", async ({
  page,
}) => {
  // **The dead end this almost shipped with.** The first-scroll gate was
  // implemented by not creating the observer at all, which is one notch too
  // strong: if the document fits the viewport, no scroll event can ever fire, so
  // the gate never opens. Measured at 1440x2600, 1500x3200 and 1920x3400 — the
  // reader saw 40 of 207 photographs, forever, with neither an end marker nor a
  // spinner to say so. A rare viewport (a rotated monitor), total failure, zero
  // signal.
  //
  // None of the `LOAD_WIDTHS` above is taller than the wall, which is why they
  // all passed while this was broken.
  // Page two is held until the precondition has been checked. Without this the
  // feed has already grown by the time the check runs — the document is taller
  // than the viewport again and the precondition reads as false, which is the
  // fix working rather than the test's premise failing.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/feed**", async (route) => {
    await held;
    return route.continue();
  });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.locator(".masonry-tile").first().waitFor();

  /**
   * **The viewport is grown to fit the wall, rather than a height written here.**
   * It was `2600`, measured against the stock-photograph fixture; artworks are
   * taller on average, so the same forty tiles at 1440 px now stack past 2600
   * and the premise below read as false — the fix working, reported as the
   * test's own setup failing.
   *
   * The column count follows the *width*, which does not change, so growing the
   * height cannot relayout the wall. And a resize fires no scroll event, which
   * is the condition under test.
   */
  const fits = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: 1440, height: fits + 200 });

  // Nothing to scroll: the whole first page fits on this screen, so no scroll
  // event can ever fire.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight <= window.innerHeight,
    ),
    "this viewport is no longer taller than the first page's wall",
  ).toBe(true);

  // The feed continues anyway, because the end of it is genuinely visible — the
  // one case where fetching at once is obviously right. Measured by the wall's
  // height rather than by mounted tiles: the window stops growing long before
  // the feed does.
  const before = await wallHeight(page);
  release();
  await expect
    .poll(() => wallHeight(page), { timeout: 15000 })
    .toBeGreaterThan(before);
});

test("continues from the server's cursor, at the column count's page size", async ({
  page,
}) => {
  const requests = watchFeedRequests(page);

  await gotoWall(page, WIDTH);
  await scrollToBottom(page);
  await expect.poll(() => requests.length).toBeGreaterThan(0);

  const first = new URL(requests[0]);
  // A cursor, not an offset or a page number: the first browser request
  // continues the server's page rather than starting the feed again.
  expect(first.searchParams.get("cursor")).toBeTruthy();
  expect(first.searchParams.get("kind")).toBe("home");
  // 8 rows at this width's column count — not a flat number, which would be
  // three rows on a wide screen and five on a phone.
  expect(first.searchParams.get("size")).toBe(
    String(pageSizeFor(columnsForViewport(WIDTH))),
  );
});

test("reaches the end of a feed, and says so", async ({ page }) => {
  /**
   * **A topic, not the home feed, since M10.** The end of the *library* is 2,582
   * rows away — 65 scroll-and-fetch rounds, minutes of suite time — and what is
   * under test is the end of a feed: that `mergePins` and the keyset cursor
   * agree over a whole feed, and that the reader is told when it stops. `Water`
   * is the smallest topic and ends after nine rounds.
   */
  await gotoWall(page, WIDTH, { path: "/topic/water" });
  // `appendToEnd` waits for the wall to actually grow rather than for a fixed
  // delay, which is what stops this from reading a slow response as the end of
  // the feed, and returns `aria-setsize` — the feed's real total, which is exact
  // once the feed is exhausted and `-1` before that.
  const total = await appendToEnd(page);

  // Every artwork of that topic, exactly once — `mergePins` and the keyset
  // cursor agreeing over a whole feed rather than over two pages. The total
  // comes from the server (`feedTotal` walks `/api/feed`), not from a number
  // written here that a re-ingest would move; it is read from `aria-setsize`,
  // because the DOM holds a window rather than the feed.
  expect(total).toBe(await feedTotal("kind=topic&topic=water"));

  // And the reader is told, rather than left scrolling at a wall that has
  // quietly stopped growing.
  await expect(feedEnd(page)).toBeVisible();
  await expect(feedLoading(page)).toBeHidden();
});

test("never moves a tile that is already on screen", async ({ page }) => {
  // The worst bug this feature can have: appending a page relayouts the whole
  // wall, so every tile the reader is looking at jumps — while they are
  // scrolling, which is when they are least able to tell what moved. A full
  // relayout is the natural implementation and looks correct in a screenshot.
  //
  // **Compared by `href`, and polled.** The first version took the boxes of the
  // first forty tiles, scrolled to the bottom to append, and compared the first
  // forty again — but M6 unmounts the tiles it had just measured, so it was
  // comparing whatever happened to be in those DOM slots afterwards. Matching on
  // the link makes it about the pins rather than the positions in a list that
  // now changes.
  await gotoWall(page, WIDTH);

  const before = await boxesByHref(page);
  expect(before.size).toBeGreaterThan(0);

  const beforeHeight = await wallHeight(page);
  await scrollToBottom(page);
  await expect
    .poll(() => wallHeight(page), { timeout: 15000 })
    .toBeGreaterThan(beforeHeight);

  // Back to where those tiles were, so they are mounted again and comparable.
  // Polled on *comparability*, not on the mounted count: tiles are always
  // mounted, so waiting for "some tiles exist" returned immediately and the
  // original ones had not necessarily come back yet — which is how this flaked
  // under a parallel run while passing on its own.
  await page.evaluate(() => window.scrollTo(0, 0));
  const comparable = async () => {
    const now = await boxesByHref(page);
    return [...now].filter(([href]) => before.has(href)).length;
  };
  await expect.poll(comparable, { timeout: 10000 }).toBeGreaterThan(5);

  const after = await boxesByHref(page);
  // Container-relative, so scrolling does not enter into it: every tile that is
  // mounted in both is in exactly the same box.
  let compared = 0;
  for (const [href, box] of after) {
    const original = before.get(href);
    if (!original) continue;
    compared += 1;
    expect(box, `tile ${href} moved when a page was appended`).toEqual(
      original,
    );
  }
  expect(compared, "no tiles were comparable before and after").toBeGreaterThan(
    5,
  );
});
