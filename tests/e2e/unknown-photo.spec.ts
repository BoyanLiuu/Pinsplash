import { expect, test } from "@playwright/test";

/**
 * A link to an image the library no longer holds.
 *
 * **An ordinary outcome, not an error.** The library is rebuilt by a script
 * someone runs by hand, so a shared link outlives what it pointed at — and the
 * reader who follows it should be told, and offered the feed, rather than shown
 * a crash or an empty panel.
 *
 * **Only the cold route is covered here, and the overlay's branch no longer
 * needs its own guard.** Reaching the intercepted route with an id the library
 * does not hold needs a client navigation from a tile for a since-deleted pin,
 * and a committed fixture has none — three ways of faking it were tried and all
 * three fail (rewriting a tile's `href` navigates to the React prop, not the
 * attribute; `pushState` + `popstate` is a history restore, which interception
 * does not apply to; and swapping the payload by URL cannot find it, because the
 * overlay's data arrives on a header-based RSC fetch with no `/photo/` in the
 * request).
 *
 * An earlier revision guarded it with a Node test over the route's *source*,
 * asserting it never calls `notFound()` — which in a parallel slot replaces the
 * whole app. Both routes now render `MissingPhoto` as a value and neither
 * imports `notFound` at all, so there is no longer a mechanism to forbid: the
 * mistake is absent rather than policed.
 */

const UNKNOWN = "/photo/unsplash%3Anot-a-real-photo-id";

test("the cold page says so, and offers the feed", async ({ page }) => {
  await page.goto(UNKNOWN);

  await expect(page.getByRole("heading", { name: /not here/i })).toBeVisible();
  const back = page.getByRole("link", { name: /back to the feed/i });
  await expect(back).toBeVisible();

  // The way out works, which is the part a "not found" page usually gets wrong.
  await back.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".masonry-tile").first()).toBeVisible();
});

test("a photo id that is not even a pin shape is not a crash", async ({
  page,
}) => {
  // The ids in this library are `source:id`, and a URL is editable by hand.
  // **No status-code assertion.** `missing-photo.tsx` is rendered inside a
  // `Suspense` boundary, so the response has already streamed with a 200 by the
  // time the pin is looked up — a `status() < 500` check here cannot fail and
  // would tell a reader the status means something. The heading is what proves
  // the route answered rather than blew up.
  await page.goto("/photo/%2F%2F%2Fnonsense");
  await expect(page.getByRole("heading", { name: /not here/i })).toBeVisible();
});
