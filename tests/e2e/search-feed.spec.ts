import { expect, test } from "@playwright/test";

import {
  feedEnd,
  gotoWall,
  scrollToBottom,
  wallHeight,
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

  // **`water`, and `the` is why this is a comment.** A search needs more than
  // one page for there to be a continuation at all, and `the` is an English stop
  // word — `to_tsquery('english', 'the')` is the empty query, which matches no
  // row, so the spec that used it waited for a wall that could never appear.
  // Measured at M10: `water` matches 355 artworks, `garden` (below) 23.
  await gotoWall(page, WIDTH, { path: "/search?q=water" });

  // By height, not by mounted tiles: the wall mounts a window from M6.
  const before = await wallHeight(page);
  await scrollToBottom(page);
  await expect.poll(() => wallHeight(page)).toBeGreaterThan(before);

  expect(urls.length).toBeGreaterThan(0);
  const params = new URL(urls[0]).searchParams;
  expect(params.get("kind")).toBe("search");
  // Without this the continuation is the home feed wearing a search heading.
  expect(params.get("q")).toBe("water");
  expect(params.get("cursor")).toBeTruthy();
});

test("does not claim the whole library when a search runs out", async ({
  page,
}) => {
  // 23 matches against a 40-row first page. It was `city`, which was under a
  // page in the fixture and is 371 artworks in the library.
  await gotoWall(page, WIDTH, { path: "/search?q=garden" });

  // Fewer matches than a page, so the feed is over before it starts — and it
  // must not be scrollable for this to be the interesting case.
  await expect(feedEnd(page)).toBeVisible();
  await expect(feedEnd(page)).toHaveText(/every match/i);
  await expect(feedEnd(page)).not.toHaveText(/library/i);
});
