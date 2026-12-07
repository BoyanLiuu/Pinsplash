import { expect, test } from "@playwright/test";

import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { pageSizeFor } from "@/lib/feed/page-size";
import { columnsForViewport } from "@/lib/masonry/breakpoints";

import {
  appendUntil,
  feedEnd,
  feedLoading,
  gotoWall,
  measureWall,
  scrollToBottom,
  settle,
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

    // The whole point of seeding the store with the server's page.
    expect(await page.locator(".masonry-tile").count()).toBe(FIRST_PAGE_SIZE);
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

  await page.setViewportSize({ width: 1440, height: 2600 });
  await page.goto("/");
  await page.locator(".masonry-tile").first().waitFor();

  // Nothing to scroll: the whole first page fits on this screen, so no scroll
  // event can ever fire.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight <= window.innerHeight,
    ),
    "this viewport is no longer taller than the first page's wall",
  ).toBe(true);

  // The feed continues anyway, because the end of it is genuinely visible — the
  // one case where fetching at once is obviously right.
  release();
  await expect
    .poll(() => page.locator(".masonry-tile").count(), { timeout: 15000 })
    .toBeGreaterThan(FIRST_PAGE_SIZE);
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

test("reaches the end of the library, and says so", async ({ page }) => {
  await gotoWall(page, WIDTH);
  // `appendUntil` waits for the count to actually grow rather than for a fixed
  // delay, which is what stops this from reading a slow response as the end of
  // the feed. A local copy with a 400 ms wait did exactly that.
  const total = await appendUntil(page, FIXTURE_PINS.length);

  // Every pin in the fixture, exactly once — which is `mergePins` and the keyset
  // cursor agreeing over the whole feed rather than over two pages.
  expect(total).toBe(FIXTURE_PINS.length);
  const hrefs = await page
    .locator(".tile-link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(new Set(hrefs).size).toBe(hrefs.length);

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
  await gotoWall(page, WIDTH);

  // Through `measureWall`, not a local copy of the same `getBoundingClientRect`
  // loop: its boxes are container-relative, which is scroll-invariant, and
  // `helpers/wall.ts` exists so that the `.masonry-tile` selector and that
  // arithmetic live in one place. A missed copy does not throw — it silently
  // reports viewport-relative coordinates, which near the top of the page look
  // entirely plausible, and this is the spec whose whole job is noticing
  // movement.
  const boxesOf = async (count: number) =>
    (await measureWall(page)).tiles
      .slice(0, count)
      .map(({ left, top, width, height }) => ({
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
      }));

  const before = await boxesOf(FIRST_PAGE_SIZE);
  await scrollToBottom(page);
  await expect
    .poll(() => page.locator(".masonry-tile").count())
    .toBeGreaterThan(FIRST_PAGE_SIZE);

  expect(await boxesOf(FIRST_PAGE_SIZE)).toEqual(before);
});
