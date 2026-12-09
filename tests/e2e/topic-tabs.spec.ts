import { expect, test } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { FIRST_PAGE_SIZE } from "@/lib/feed/page-limits";
import { TOPICS } from "@/lib/feed/topics";

import {
  feedEnd,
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
 * and that cannot happen in this fixture.** Measured: the largest topic holds
 * 26 pins against a 40-pin first page, so every topic feed arrives complete in
 * its server-rendered HTML and asks `/api/feed` for nothing at all. There is no
 * second page to delay. Rather than fake one, the test below races a *search*
 * page — which does paginate — against a tab switch, exercising the same
 * generation key by the same mechanism, and `the topic feeds fit in one page`
 * guards the assumption so this comment cannot quietly go stale.
 *
 * Topic is checked against the fixture by pin id rather than by eye: the tile
 * does not carry its topic in the DOM, and adding an attribute just so a test
 * could read it would be a worse answer than looking the id up.
 */

const WIDTH = 1200;
// A row's tags, so a tile can be checked against the tab it is under — a
// topic is a tag since 8 December, so a row may carry more than one.
const TAGS_BY_ID = new Map(FIXTURE_PINS.map((row) => [row.id, row.tags]));

test("every tile under a topic belongs to that topic", async ({ page }) => {
  for (const topic of TOPICS.slice(0, 3)) {
    await gotoWall(page, WIDTH, { path: `/topic/${topic.slug}` });

    const ids = await mountedPinIds(page);
    expect(ids.length, `${topic.slug} rendered no tiles`).toBeGreaterThan(0);
    expect(
      await pinsNotTagged(page, TAGS_BY_ID, topic.slug),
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

test("Editorial is marked on the home feed, and no topic is", async ({
  page,
}) => {
  await gotoWall(page, WIDTH, { path: "/" });
  await expect(
    page
      .getByRole("navigation", { name: "Topics" })
      .getByRole("link", { name: "Editorial", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("navigation", { name: "Topics" }).locator("[aria-current]"),
  ).toHaveCount(1);
});

test("the topic feeds fit in one page, which is why there is no page-2 race", async ({
  page,
}) => {
  // Not a tautology: it pins the assumption the test above it rests on. If
  // `FIRST_PAGE_SIZE` ever drops below the largest topic, topic feeds start
  // paginating, the race becomes reachable, and this fails — which is the
  // signal to write the test the plan originally asked for.
  const largest = Math.max(
    ...TOPICS.map(
      (topic) =>
        FIXTURE_PINS.filter((row) => row.tags.includes(topic.slug)).length,
    ),
  );
  expect(largest).toBeLessThanOrEqual(FIRST_PAGE_SIZE);

  // And the wall says so rather than offering a continuation it cannot fill:
  // the end row is present without any scrolling.
  await gotoWall(page, WIDTH, { path: "/topic/night" });
  await expect(feedEnd(page)).toBeAttached();
});

test("a page in flight from the previous tab never lands in the new one", async ({
  page,
}) => {
  // The plan's scenario, with **Editorial** as the previous tab — the one tab
  // that paginates, because it is the whole 207-pin library rather than a
  // 26-pin topic. Its page 2 is held open, the reader clicks Night, and only
  // then is it released: held rather than delayed by a fixed time, so the race
  // is certain rather than likely.
  await gotoWall(page, WIDTH, { path: "/" });

  const held = await holdFeedResponses(
    page,
    (url) => url.searchParams.get("kind") === "home",
  );
  await scrollToBottom(page);
  await expect.poll(() => held.count).toBeGreaterThan(0);

  await page
    .getByRole("navigation", { name: "Topics" })
    .getByRole("link", { name: "Night", exact: true })
    .click();
  await expect(page).toHaveURL(/\/topic\/night$/);
  // Scoped: the retained Editorial wall's tiles still match `.masonry-tile`, so
  // an unscoped wait returns at once and the assertions below race the new wall.
  await waitForWall(page);

  // Now let the stale page answer. If the wall adopted it — a shared store, a
  // key that does not include the feed, a merge keyed only by id — Editorial
  // pins from every topic would appear among the night ones.
  held.release();

  // Poll rather than assert once: the failure is a late arrival, so the test has
  // to stay interested for a moment after the release.
  await expect
    .poll(async () => (await pinsNotTagged(page, TAGS_BY_ID, "night")).length)
    .toBe(0);
});

test("switching tabs starts the new feed at page one", async ({ page }) => {
  // The other way a shared feed shows: the new tab inherits the old one's
  // cursor and opens part-way down a feed the reader has not scrolled.
  await gotoWall(page, WIDTH, { path: "/topic/forest" });
  await scrollToBottom(page);

  await page
    .getByRole("navigation", { name: "Topics" })
    .getByRole("link", { name: "Night", exact: true })
    .click();
  await waitForWall(page);

  // **Through `mountedPositions`, which is scoped to the visible wall.** An
  // unscoped `.masonry-tile` first-match could be satisfied by the *retained*
  // Editorial wall, whose first tile also has `aria-posinset="1"` — a test that
  // passes whatever happens, which is the trap `helpers/wall.ts` documents.
  expect(await mountedPositions(page)).toContain(1);
});

test("the current tab is visible on a phone, without scrolling the page", async ({
  page,
}) => {
  // Measured at 390 px: the row holds ten tabs in about 800 px, so arriving at
  // `/topic/night` left the active tab 347 px off the right edge and
  // `/topic/people` 417 px, with the row at scroll 0. A reader opening a shared
  // topic link saw a row starting at "Editorial" with nothing marked — the one
  // thing the row exists to show was the thing off-screen.
  //
  // The second assertion is the hazard in the fix: `scrollIntoView` without
  // `block: "nearest"` also scrolls the *document*, which on arrival drops the
  // reader part-way down the wall.
  await gotoWall(page, 390, { path: "/topic/people", height: 844 });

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
