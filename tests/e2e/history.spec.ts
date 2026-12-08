import { expect, test } from "@playwright/test";

import {
  VIEWED_KEY,
  gotoWall,
  openOverlay,
  openPhotoPage,
  seedDeviceList,
  waitForWall,
} from "./helpers/wall";

/**
 * Recently viewed, capped and clearable (`impeccable/ux-28`).
 *
 * **This list is written for the reader rather than by them**, which is where
 * its failures come from: every photo they open joins it, so an append-only
 * list grows forever and a repeat view shows the same photo twice. Both are
 * invisible until the list is long.
 *
 * **One test was written and deleted.** A review pointed out that the wall holds
 * the order it arrived with, and that intersecting with the arrival list follows
 * membership downward only — so a photo opened *from this page* could be dropped
 * until a reload. The fix is in `device-wall.tsx` and is kept, but the bug turns
 * out not to be reachable: the only flow that adds an id while this page is open
 * is clicking through the overlay's related wall, and that second navigation
 * remounts the wall, which recomputes the arrival list. A test for it passed
 * against the broken version too, so it was a claim rather than a check.
 */

const WIDTH = 1200;

test("opening a photo records it, once", async ({ page }) => {
  await gotoWall(page, WIDTH);
  const { pinId } = await openOverlay(page);
  await page.keyboard.press("Escape");

  await page.goto("/history");
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${pinId}"]`)).toHaveCount(1);

  // Open the same photo again — it must move, not multiply. The list answers
  // "what have I looked at", and three visits to one photo is one photo.
  await openPhotoPage(page, pinId);

  await page.goto("/history");
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${pinId}"]`)).toHaveCount(1);
  await expect(page.getByText("1 photo")).toBeVisible();
});

test("a photo opened by its own URL counts too", async ({ page }) => {
  // The reason recording lives in the detail view and not in the tile's click
  // handler: a shared link, a new tab and the related wall all have no tile.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await openPhotoPage(page, "unsplash:fVqKjePcClo");

  await page.goto("/history");
  await waitForWall(page);
  await expect(
    page.locator('[data-pin-id="unsplash:fVqKjePcClo"]'),
  ).toHaveCount(1);
});

test("the newest view comes first", async ({ page }) => {
  await page.setViewportSize({ width: WIDTH, height: 900 });
  for (const id of ["unsplash:fVqKjePcClo", "unsplash:ZCtQxBVodLU"]) {
    await openPhotoPage(page, id);
  }

  await page.goto("/history");
  await waitForWall(page);
  // `aria-posinset` is 1-based over the feed, so the second photo opened is the
  // first tile here.
  await expect(
    page.locator('[data-pin-id="unsplash:ZCtQxBVodLU"]'),
  ).toHaveAttribute("aria-posinset", "1");
});

test("Clear empties it, and the clear persists", async ({ page }) => {
  // Seeded: the tests above already prove that opening a photograph records
  // it, and this one is about Clear. Arranging the precondition through the
  // feed and an overlay cost a full feed load for one stored id.
  await seedDeviceList(page, VIEWED_KEY, ["unsplash:fVqKjePcClo"]);

  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/history");
  await waitForWall(page);
  await page.getByRole("button", { name: "Clear" }).click();

  await expect(
    page.getByRole("heading", { name: "Nothing viewed yet" }),
  ).toBeVisible();

  // A reload, because an empty list held only in memory would come back.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Nothing viewed yet" }),
  ).toBeVisible();
});

test("the empty state says what to do and what is kept", async ({ page }) => {
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/history");

  await expect(
    page.getByRole("heading", { name: "Nothing viewed yet" }),
  ).toBeVisible();
  // The cap is the thing a reader cannot guess, so the copy states it.
  await expect(page.getByText(/last forty/)).toBeVisible();
  await expect(page.getByText(/on this device only/)).toBeVisible();
});
