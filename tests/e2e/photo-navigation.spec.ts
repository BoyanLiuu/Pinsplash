import { expect, test } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import { gotoWall, openOverlay, openWall, waitForWall } from "./helpers/wall";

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

test("stepping to the next photo keeps the same dialog, not a new one", async ({
  page,
}) => {
  /**
   * **The bug this is here for, in the reader's words: "when we navigate
   * between next or prev, we dont want to close the modal and reopen, it feels
   * like a glitch" (Boyan, 8 December 2026).** It was exactly that. The
   * `Dialog` was owned by the intercepted *page*, so every change of `[id]`
   * unmounted one dialog and mounted another: measured frame by frame, 17 of
   * the ~70 frames in a step had no panel on screen at all, and the stale
   * panels piled up in the DOM three deep.
   *
   * The fix moved the dialog to `@modal`'s own layout — a fixed position in
   * the tree, where `(.)photo/[id]`'s layout was not, which was tried first and
   * measured still remounting. So the two assertions are the two halves of
   * that: the dialog's node survives the step, and there is only ever one.
   *
   * It asserts on the node's identity rather than on an animation, because the
   * animation is a symptom and the identity is the thing. A screenshot
   * comparison would be slower, flakier, and would still pass if the panel were
   * rebuilt identically.
   */
  await gotoWall(page, WIDTH);
  // `openOverlay`, not a seventh hand-written copy of click-then-wait: the
  // helper's own comment counts the six it replaced, and it forces every spec
  // through `tileInView` so Playwright's scroll-into-view cannot move the feed
  // under the test.
  await openOverlay(page);

  const panel = page.getByRole("dialog");
  const next = panel.getByRole("button", { name: /^Next artwork/ });
  await expect(next).toBeVisible();

  // Stamped on the live node, so "the same dialog" is a fact about this element
  // rather than about what is on screen looking similar.
  await panel.evaluate((node) => {
    node.dataset.stepProbe = "same";
  });
  const before = page.url();

  await next.click();
  await expect(page).not.toHaveURL(before);

  await expect(
    page.locator('[role="dialog"][data-step-probe="same"]'),
  ).toBeVisible();
  await expect(page.locator('[role="dialog"]')).toHaveCount(1);

  // And again, because the leak grew per step: one step could look fine while
  // the third left three panels behind.
  await panel.getByRole("button", { name: /^Next artwork/ }).click();
  await expect(
    page.locator('[role="dialog"][data-step-probe="same"]'),
  ).toBeVisible();
  await expect(page.locator('[role="dialog"]')).toHaveCount(1);
});

test("a cold load of a photo URL has no overlay over the page", async ({
  page,
}) => {
  /**
   * **The failure mode the fix could have introduced.** The overlay now lives
   * in the `@modal` slot's layout and decides whether to render from the
   * pathname — and a cold load of `/photo/x` has that pathname while the slot
   * itself falls back to `default.tsx`, which renders nothing. An empty panel
   * over the real page is what that would look like.
   *
   * It does not happen, and this is the assertion that keeps it that way: it is
   * one `goto` on a page the suite already loads, and the alternative is
   * finding out from a shared link.
   */
  await page.goto(`/photo/${FIXTURE_PINS[0].id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await expect(page.locator(".photo-nav")).toHaveCount(0);
});

test("a tag in the overlay navigates out of it, and the overlay goes", async ({
  page,
}) => {
  /**
   * **The bug, in Boyan's words: "when we click the tag, city, we should also
   * close the modal" (9 December 2026, with a screenshot of `/topic/cities`
   * under a photograph that would not leave).**
   *
   * It is a property of parallel routes rather than of the chip: Next keeps a
   * slot's last render across a soft navigation *away* from it — `default.tsx`
   * applies to a slot with no state, which means a hard load, not a click — so
   * the overlay stayed mounted over a feed it no longer belonged to. Every
   * internal link inside the overlay that leaves `/photo/*` had it, so the fix
   * is in `PhotoOverlay` and this spec drives the chip because that is where it
   * was found.
   *
   * The reopen is asserted in the same test on purpose. The first fix put the
   * URL watch *inside* `DialogContent`, where Radix unmounts it with the panel —
   * so the overlay closed correctly and then could never open again, and a test
   * that stopped at the first assertion would have called that a pass.
   */
  await gotoWall(page, WIDTH, { path: "/topic/cities" });
  await openOverlay(page);

  const panel = page.getByRole("dialog");
  await panel.getByRole("link", { name: "Cities" }).click();

  await expect(page).toHaveURL(/\/topic\/cities$/);
  // **Not visible**, rather than absent from the DOM. Radix keeps a closed
  // panel mounted until its exit animation ends, so a count of zero is a race
  // on the animation — and what the reader cares about is whether a photograph
  // is still over their feed.
  await expect(panel).not.toBeVisible();
  await expect(page.locator('[data-slot="dialog-overlay"]')).not.toBeVisible();
  await waitForWall(page);

  /**
   * And the feed underneath is usable again — which is the assertion that would
   * have caught a lingering backdrop swallowing every press.
   *
   * It opens a *different* photograph on purpose. Re-opening the one just
   * exited is the known dead click recorded in `photo-overlay.tsx`: the router
   * still holds that photo in the slot, so the navigation is a no-op. Asserting
   * the working case keeps this test about the fix rather than about the
   * residue.
   */
  const other = page
    .locator('[data-wall="feed"] .masonry-tile .tile-link')
    .nth(1);
  await other.click();
  await expect(panel).toBeVisible();
});
