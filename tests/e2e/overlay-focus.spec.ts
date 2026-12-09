import { expect, test } from "@playwright/test";

import {
  closeOverlay,
  focusedPin,
  gotoWall,
  openOverlay,
  scrollToFraction,
  tileInView,
} from "./helpers/wall";

/**
 * The overlay's keyboard contract (M8).
 *
 * Two failures, both invisible to a mouse. Focus can **escape the dialog**, so
 * Tab walks the feed behind it — a reader hears tiles they cannot see while a
 * panel covers the screen. Or focus can be **dropped on close**, landing on
 * `<body>`, so the next Tab starts from the top of the page and the reader loses
 * both their place in the feed and their place in the tab order, with nothing on
 * screen to explain it. M6 fixed the second one for the window; this is the same
 * contract for the overlay.
 */

const WIDTH = 1200;

test("focus is trapped in the dialog while it is open", async ({ page }) => {
  await gotoWall(page, WIDTH);
  await openOverlay(page);

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // Past the panel's focusables and round again — the close button, the two
  // credit links and the related tiles — so the trap has to have wrapped at
  // least once. Checked midway and at the end rather than after all twelve: 25
  // presses with an assertion each was 50 round trips for a property that can
  // only break one way, by rendering the content outside `DialogContent`.
  const contains = () =>
    dialog.evaluate((element) => element.contains(document.activeElement));

  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press("Tab");
    if (step === 5) {
      expect(await contains(), "focus left the dialog mid-way").toBe(true);
    }
  }
  expect(await contains(), "focus left the dialog").toBe(true);
});

test("Escape closes the overlay and returns focus to the tile that opened it", async ({
  page,
}) => {
  await gotoWall(page, WIDTH);
  // Part-way down, so the tile is one the window mounted rather than the first
  // in the DOM — which is also where a focus restore by index would go wrong.
  await scrollToFraction(page, 0.3);

  const tile = page.locator(".masonry-tile a.tile-link").first();
  const pinId = await tile.evaluate((link) =>
    link.closest("[data-pin-id]")!.getAttribute("data-pin-id")!,
  );
  await tile.click();
  await expect(page.getByRole("dialog")).toBeVisible();

  await closeOverlay(page);

  // The *same* tile, not merely something in the feed: a restore that focused
  // the first tile would satisfy a weaker assertion and still lose the reader's
  // place in the tab order.
  //
  // **Polled, because the dialog detaching and the focus landing are different
  // frames.** This read it once and failed about one run in three under full
  // suite load — measured at the moment of detach, focus is on a button outside
  // any tile and reaches the right tile **21.3 ms (two frames) later**, so the
  // app was right and the instrument was early. Its sibling below already
  // polled; that difference is the whole of the flake.
  await expect.poll(() => focusedPin(page)).toBe(pinId);
});

test("the close button closes it too, and returns focus the same way", async ({
  page,
}) => {
  // Three ways out — Escape, the button, the backdrop — and they must agree,
  // because each is a different Radix code path and `router.back()` run twice
  // takes the reader two entries back, out of the feed entirely.
  await gotoWall(page, WIDTH);

  const tile = page.locator(".masonry-tile a.tile-link").first();
  const pinId = await tile.evaluate((link) =>
    link.closest("[data-pin-id]")!.getAttribute("data-pin-id")!,
  );
  await tile.click();
  await expect(page.getByRole("dialog")).toBeVisible();

  // **Scoped to the dialog and matched exactly.** `/close/i` page-wide now
  // resolves to two elements: M8a's like control is named after the image it
  // belongs to, and plenty of Unsplash alt text begins "close up of…".
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect.poll(() => focusedPin(page)).toBe(pinId);
  // And exactly one history step was taken: the feed, not whatever preceded it.
  await expect(page).toHaveURL(/\/$/);
});

test("the overlay can be opened and closed more than once", async ({
  page,
}) => {
  /**
   * **A bug this suite let through once already.** Closing was guarded by a
   * `closing` ref so a second Escape could not call `router.back()` twice —
   * going back two entries drops the reader out of the feed — and the flag was
   * reset in a mount effect. A review called that effect a no-op, I removed it,
   * and the overlay could then be closed *exactly once per page load*: this
   * component is not remounted between openings, so the flag stayed true and
   * every later Escape silently did nothing.
   *
   * Nothing here caught it, because all three tests above open an overlay once.
   * Twice is the cheapest test that would have.
   */
  await gotoWall(page, WIDTH);
  const { link, pinId } = await tileInView(page);

  for (const attempt of [1, 2, 3]) {
    await link.click();
    await expect(
      page.getByRole("dialog"),
      `the overlay did not open on attempt ${attempt}`,
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog"),
      `the overlay did not close on attempt ${attempt}`,
    ).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect
      .poll(() => focusedPin(page), {
        message: `focus did not return on attempt ${attempt}`,
      })
      .toBe(pinId);
  }
});

test("a second Escape does not go back twice", async ({ page }) => {
  // The failure the removed flag was guarding against, and the reason the guard
  // is now the URL rather than a flag: the overlay stays mounted and interactive
  // while `router.back()` is in flight, so a second Escape used to fire a second
  // `back()` — two entries, which lands the reader outside the feed entirely.
  // A prior history entry is what makes a double `back()` observable, and it
  // does not need to be a feed: `gotoWall` waits for the wall, so loading the
  // home page here cost 191 ms and started 40 third-party image requests that
  // the next navigation throws away. The not-found page is a cheap entry.
  await page.goto("/photo/unsplash%3Anope");
  await gotoWall(page, WIDTH, { path: "/topic/religion" });

  await openOverlay(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // One step back: the topic feed it was opened from, not whatever preceded it.
  await expect(page).toHaveURL(/\/topic\/religion$/);
});
