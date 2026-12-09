import { expect, test } from "@playwright/test";

import {
  gotoWall,
  holdFeedResponses,
  mountedPinIds,
  pinsNotOriented,
  scrollToBottom,
  waitForWall,
} from "./helpers/wall";

/**
 * A stale filter's answer never lands (ARCHITECTURE §6.5).
 *
 * **This is the step that makes stale responses real.** Up to M6 nothing a
 * reader could do started a second feed while a first was in flight; a filter
 * bar does, every time someone tries two swatches in a row. The failure is a
 * wall of teal photographs with four yellow ones in it, on a slow connection,
 * sometimes — which is to say it is a bug report nobody can reproduce.
 *
 * The protection is M5's: the store's key *is* the feed's generation, so a
 * response for the previous filter has nowhere to be written. That is cheap to
 * break — a key that drops `color`, a merge keyed only on id, a store hoisted
 * one level too high — and nothing else here would notice. **Verified by
 * mutation:** making `feedKey` ignore the filters fails both tests below.
 *
 * A third test was written and deleted. It sampled the mounted set every 30 ms
 * across the switch, looking for a *frame* holding both filters' pins, and it
 * survived both mutants: a flash shorter than a CDP round trip is not
 * observable this way, so the test asserted a property it could not see. The two
 * below are the ones that fail when the mechanism is broken.
 */

const WIDTH = 1200;

/**
 * **Orientation, and `q=city`, both chosen by measurement.** The race needs a
 * filtered feed with a *second page* to hold, and most filter combinations do
 * not have one: nothing is then ever in flight and the spec times out waiting
 * for a request that cannot happen.
 *
 * It was `q=a`, which matched 112 fixture rows and matches **nothing** in
 * Postgres: `a` is an English stop word, so `to_tsquery('english', 'a')` is the
 * empty query and `@@` against it is false for every row. Measured against the
 * library at M10, `city` matches 371 artworks — 176 landscape and 161 portrait —
 * so both sides of the switch paginate several times over.
 *
 * Orientation also makes the "no overlap" assertion exact rather than
 * approximate: an image has exactly one, so the two result sets are disjoint by
 * construction and a single leaked pin is visible.
 */
const QUERY = "/search?q=city&orientation=landscape";

test("switching filters mid-request shows only the second filter's results", async ({
  page,
}) => {
  await gotoWall(page, WIDTH, { path: QUERY });

  // Hold page 2 of the *landscape* feed open, then switch to portrait while it
  // is in flight. Held rather than delayed by a fixed time, so the race is
  // certain rather than likely.
  const held = await holdFeedResponses(
    page,
    (url) => url.searchParams.get("orientation") === "landscape",
  );
  await scrollToBottom(page);
  await expect.poll(() => held.count).toBeGreaterThan(0);

  await page.getByRole("link", { name: "Portrait", exact: true }).click();
  await expect(page).toHaveURL(/orientation=portrait/);
  await waitForWall(page);

  held.release();

  await expect
    .poll(async () => (await pinsNotOriented(page, "portrait")).length)
    .toBe(0);
});

test("a filter change refetches rather than reusing the previous answer", async ({
  page,
}) => {
  // The opposite failure, and the one a cache makes easy: a store keyed only by
  // `q` would treat `?q=a&orientation=landscape` and `?q=a&orientation=portrait`
  // as one feed and serve the first answer for both — no race, no flash, just
  // the wrong results instantly. The grids must differ.
  await gotoWall(page, WIDTH, { path: QUERY });
  const landscape = await mountedPinIds(page);

  await page.getByRole("link", { name: "Portrait", exact: true }).click();
  await expect(page).toHaveURL(/orientation=portrait/);
  await waitForWall(page);
  await expect
    .poll(async () => (await mountedPinIds(page)).join())
    .not.toBe(landscape.join());

  const portrait = await mountedPinIds(page);
  expect(portrait.length).toBeGreaterThan(0);
  // Disjoint by construction: an image has one orientation. So a single shared
  // id is a leak, not a coincidence.
  expect(landscape.filter((id) => portrait.includes(id))).toEqual([]);
});
