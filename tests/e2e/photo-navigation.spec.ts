import { expect, test } from "@playwright/test";

import { openWall } from "./helpers/wall";

/**
 * Opening an image from the wall.
 *
 * What is left of M2's `masonry.spec.ts`. Everything geometric it checked —
 * "distinct left edges = columns", "every tile one column wide", "the gutter is
 * 6% of a column", "no overlap in a column", "as tall as its lowest tile",
 * "feed order top to bottom" — is now entailed by `first-paint-no-js.spec.ts`,
 * which compares every tile's exact box and the container height against
 * `computeLayout` at a width per column count, and by
 * `hydration-no-shift.spec.ts`, which proves the scripts change none of it.
 * Re-measuring those properties with scripts running cost five browser launches
 * to learn nothing new, and would have tripled at M13 when Firefox and WebKit
 * join the matrix.
 *
 * What remains is the part no geometry test covers: that a tile is a working
 * link, and what happens when it points at an image the library no longer holds.
 */

const WIDTH = 1200;

test("a tile opens the image's own page", async ({ browser, baseURL }) => {
  // What this catches: tiles pointing at a route that does not exist. The href
  // assertion in `first-paint-no-js.spec.ts` matches the *shape* of the link and
  // would pass happily while all forty led to the not-found page.
  const { context, page } = await openWall(browser, baseURL!, {
    width: WIDTH,
    javaScriptEnabled: true,
  });
  const first = page.locator(".masonry-tile .tile-link").first();

  // The link's accessible name comes from its image's `alt` (N9 guarantees it is
  // never empty). Asserted through the accessibility tree rather than
  // `textContent`, so it keeps holding wherever the name comes from — it used to
  // be an `sr-only` span, and M4 moved it to the `<img>`.
  await expect(first).toHaveAccessibleName(/\S/);
  await first.click();

  await expect(page).toHaveURL(/\/photo\/.+/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The credit is a licence condition, not a detail (N11).
  await expect(
    page.getByText(/Unsplash|Art Institute of Chicago/),
  ).toBeVisible();
  await context.close();
});

test("an unknown image id shows the not-found state, not a crash", async ({
  page,
}) => {
  // A dead link is ordinary: the library changes only when someone runs the
  // ingest, so a shared URL can outlive the image. The status stays 200 because
  // the page streams its chrome before the lookup answers — see
  // `app/photo/[id]/not-found.tsx`.
  await page.goto("/photo/unsplash:does-not-exist");
  await expect(
    page.getByRole("heading", { name: "That image is not here" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to the feed" }),
  ).toBeVisible();
});
