import { expect, test } from "@playwright/test";

import { FIRST_PAGE_SIZE } from "@/lib/feed/page-limits";
import { TOPICS } from "@/lib/feed/topics";

import {
  appendToEnd,
  feedEnd,
  feedIds,
  feedTotal,
  gotoWall,
  holdFeedResponses,
  mountedPinIds,
  mountedPositions,
  pinsNotTagged,
  scrollToBottom,
  waitForWall,
} from "./helpers/wall";

/**
 * A topic tab is a feed of its own (ARCHITECTURE §3, §6.5).
 *
 * Two independent things can be wrong and only one of them is visible. The
 * **filter** can leak — a tab showing the whole library, which anyone would spot
 * — or the **generation** can, where a previous feed's in-flight page lands in
 * the new tab's wall. The second produces a Night feed with four forest
 * photographs in the middle of it, only on a slow connection, only sometimes.
 * M5 built the mechanism that prevents it; this is where a reader can trigger
 * it.
 *
 * **The plan asked for "a delayed page from the previous tab never appears",
 * and as of 9 December 2026 it finally can.** It could not before: the largest
 * topic held 26 pins against a 40-pin first page, so every topic feed arrived
 * complete in its server-rendered HTML and asked `/api/feed` for nothing. A
 * guard test pinned that assumption and said in its own comment that failing
 * was the signal to write the real one — which is what the artwork library did.
 * Topic membership is derived from each work's own subjects now, so a seascape
 * is Water *and* Landscapes, and at M10 the smallest topic holds 345 rows
 * against a 40-row first page: every tab paginates.
 *
 * Topic membership is checked **by asking the server about the mounted ids**
 * (`pinsById`), not by eye and no longer against the fixture: the tile does not
 * carry its tags in the DOM, and the fixture stopped being the library at M10 —
 * every mounted id was absent from a fixture map, so every tile read as
 * belonging to another topic. The service's own filter has its unit test in
 * `src/app/api/feed/route.test.ts`; what this spec adds is that the *wall*
 * shows only what that feed returned.
 */

const WIDTH = 1200;

test("every tile under a topic belongs to that topic", async ({ page }) => {
  for (const topic of TOPICS.slice(0, 3)) {
    await gotoWall(page, WIDTH, { path: `/topic/${topic.slug}` });

    const ids = await mountedPinIds(page);
    expect(ids.length, `${topic.slug} rendered no tiles`).toBeGreaterThan(0);
    expect(
      await pinsNotTagged(page, topic.slug),
      `${topic.slug} showed pins from another topic`,
    ).toEqual([]);

    // The tab is marked, which is how a reader knows where they are — and the
    // only visible state the row has.
    await expect(
      page
        .getByRole("navigation", { name: "Topics" })
        .getByRole("link", { name: topic.label, exact: true }),
    ).toHaveAttribute("aria-current", "page");
  }
});

test("All is marked on the home feed, and no topic is", async ({ page }) => {
  await gotoWall(page, WIDTH, { path: "/" });
  await expect(
    page
      .getByRole("navigation", { name: "Topics" })
      .getByRole("link", { name: "All", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("navigation", { name: "Topics" }).locator("[aria-current]"),
  ).toHaveCount(1);
});

test("the largest topic pages, and every tile in it belongs to the topic", async ({
  page,
}) => {
  /**
   * **The test the guard was waiting for.** A topic feed longer than one page
   * is the arrangement that makes the generation race reachable at all: the
   * wall asks `/api/feed` for page two, and a response that arrives after the
   * reader has switched tabs must not land in the new wall.
   *
   * It asserts the three things paging can get wrong — a short first page, a
   * repeated pin, and a tile from another topic — rather than only that more
   * tiles appeared. A duplicate is the failure a cursor bug produces, and it
   * looks like success until you count.
   */
  /**
   * **The sizes come from the server, not from a count written here.** The
   * library is 2,582 artworks and a re-ingest moves every topic's total, so this
   * asks each topic feed how long it is — which is also the independent number
   * the paging assertion below needs.
   */
  const counted = await Promise.all(
    TOPICS.map(async (topic) => ({
      slug: topic.slug,
      count: await feedTotal(`kind=topic&topic=${topic.slug}`),
    })),
  );
  const [largest] = counted.sort((a, b) => b.count - a.count);

  // The premise, named: if the largest topic ever shrinks under a page again,
  // this fails here rather than further down with a confusing message.
  expect(largest.count).toBeGreaterThan(FIRST_PAGE_SIZE);

  await gotoWall(page, WIDTH, { path: `/topic/${largest.slug}` });

  // A full first page and no end row: there is more to come.
  await expect(feedEnd(page)).not.toBeAttached();

  // `appendToEnd`, not one `scrollToBottom`: it waits for the wall to actually
  // grow each round rather than for a fixed delay, which is the difference
  // between "the feed ended" and "the fetch had not landed yet".
  const total = await appendToEnd(page);
  await expect(feedEnd(page)).toBeAttached();
  expect(total).toBe(largest.count);

  const ids = await mountedPinIds(page);
  expect(new Set(ids).size, "a pin appeared twice").toBe(ids.length);
  expect(
    await pinsNotTagged(page, largest.slug),
    `tiles outside ${largest.slug}`,
  ).toEqual([]);

  // And the whole walk held no duplicate, not only the window at the end of it:
  // a cursor that repeats a row shows as a shorter distinct set than the total.
  const walked = await feedIds(`kind=topic&topic=${largest.slug}`);
  expect(new Set(walked).size).toBe(largest.count);
});

test("a page in flight from the previous tab never lands in the new one", async ({
  page,
}) => {
  // The plan's scenario, with **All** as the previous tab — the whole 2,582-row
  // library, so its page 2 is certain to exist. That page is held open, the
  // reader clicks Religion & myth, and only then is it released: held rather
  // than delayed by a fixed time, so the race is certain rather than likely.
  await gotoWall(page, WIDTH, { path: "/" });

  const held = await holdFeedResponses(
    page,
    (url) => url.searchParams.get("kind") === "home",
  );
  await scrollToBottom(page);
  await expect.poll(() => held.count).toBeGreaterThan(0);

  await page
    .getByRole("navigation", { name: "Topics" })
    .getByRole("link", { name: "Religion & myth", exact: true })
    .click();
  await expect(page).toHaveURL(/\/topic\/religion$/);
  // Scoped: the retained All wall's tiles still match `.masonry-tile`, so
  // an unscoped wait returns at once and the assertions below race the new wall.
  await waitForWall(page);

  // Now let the stale page answer. If the wall adopted it — a shared store, a
  // key that does not include the feed, a merge keyed only by id — All
  // pins from every topic would appear among the night ones.
  held.release();

  // Poll rather than assert once: the failure is a late arrival, so the test has
  // to stay interested for a moment after the release.
  await expect
    .poll(async () => (await pinsNotTagged(page, "religion")).length)
    .toBe(0);
});

test("switching tabs starts the new feed at page one", async ({ page }) => {
  // The other way a shared feed shows: the new tab inherits the old one's
  // cursor and opens part-way down a feed the reader has not scrolled.
  await gotoWall(page, WIDTH, { path: "/topic/landscapes" });
  await scrollToBottom(page);

  await page
    .getByRole("navigation", { name: "Topics" })
    .getByRole("link", { name: "Religion & myth", exact: true })
    .click();
  await waitForWall(page);

  // **Through `mountedPositions`, which is scoped to the visible wall.** An
  // unscoped `.masonry-tile` first-match could be satisfied by the *retained*
  // All wall, whose first tile also has `aria-posinset="1"` — a test that
  // passes whatever happens, which is the trap `helpers/wall.ts` documents.
  expect(await mountedPositions(page)).toContain(1);
});

test("the current tab is visible on a phone, without scrolling the page", async ({
  page,
}) => {
  // Measured at 390 px: the row holds ten tabs in about 800 px, so arriving at a
  // tab near its right end left the active one hundreds of pixels off screen
  // with the row at scroll 0. A reader opening a shared topic link saw a row
  // starting at "All" with nothing marked — the one thing the row exists to show
  // was the thing off-screen.
  //
  // **The last tab, chosen deliberately.** The rename turned this test's
  // `/topic/people` into `/topic/portraits`, which is now the *first* tab and on
  // screen without any scrolling — so the regression stopped being exercised
  // while the test went on passing. A review caught it.
  //
  // The second assertion is the hazard in the fix: `scrollIntoView` without
  // `block: "nearest"` also scrolls the *document*, which on arrival drops the
  // reader part-way down the wall.
  const lastTab = TOPICS[TOPICS.length - 1].slug;
  await gotoWall(page, 390, { path: `/topic/${lastTab}`, height: 844 });

  const visible = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Topics"]')!;
    const active = nav.querySelector('[aria-current="page"]')!;
    const navBox = nav.getBoundingClientRect();
    const tabBox = active.getBoundingClientRect();
    return {
      inside:
        tabBox.left >= navBox.left - 1 && tabBox.right <= navBox.right + 1,
      pageScroll: Math.round(window.scrollY),
    };
  });

  expect(visible.inside, "the current tab was off-screen").toBe(true);
  expect(
    visible.pageScroll,
    "bringing the tab into view scrolled the feed",
  ).toBe(0);
});
