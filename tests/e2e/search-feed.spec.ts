import { expect, test } from "@playwright/test";

import {
  appendUntil,
  feedEnd,
  gotoWall,
  watchFeedRequests,
} from "./helpers/wall";

/**
 * The same feed machinery, on a search (ARCHITECTURE §6.5).
 *
 * `FeedWall` was written against the home feed and tested only there, which left
 * the kind that actually carries filters uncovered. Two things differ and both
 * can be wrong independently: the continuation URL has to carry the query (a
 * page 2 without `q` returns the unfiltered feed under a filtered heading), and
 * the end-of-feed sentence must not claim the library — "That's everything in
 * the library" under six matches is false, and the kind of false that makes a
 * reader think the library is six photographs.
 */

const WIDTH = 1200;

test("continues a search with the query intact", async ({ page }) => {
  const urls = watchFeedRequests(page);

  // "the" matches far more than one page; the short search below does not.
  await gotoWall(page, WIDTH, { path: "/search?q=the" });

  const before = await page.locator(".masonry-tile").count();
  const after = await appendUntil(page, before + 1);
  expect(after).toBeGreaterThan(before);

  expect(urls.length).toBeGreaterThan(0);
  const params = new URL(urls[0]).searchParams;
  expect(params.get("kind")).toBe("search");
  // Without this the continuation is the home feed wearing a search heading.
  expect(params.get("q")).toBe("the");
  expect(params.get("cursor")).toBeTruthy();
});

test("does not claim the whole library when a search runs out", async ({
  page,
}) => {
  await gotoWall(page, WIDTH, { path: "/search?q=city" });

  // Fewer matches than a page, so the feed is over before it starts — and it
  // must not be scrollable for this to be the interesting case.
  await expect(feedEnd(page)).toBeVisible();
  await expect(feedEnd(page)).toHaveText(/every match/i);
  await expect(feedEnd(page)).not.toHaveText(/library/i);
});
