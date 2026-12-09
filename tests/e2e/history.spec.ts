import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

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

/**
 * Two real ids from the fixture, rather than two written out by hand.
 *
 * The hand-written pair were Unsplash ids and died with the pivot to museum-only
 * — three tests timed out waiting for a photograph that is not in the library.
 * Taking them from `FIXTURE_PINS` keeps them out of this file as literals. It
 * does rest on one thing since M10, worth naming: the fixture and the database
 * are gathered by the same code from the same subject queries, so the fixture's
 * rows are a subset of the ingest's. If that ever stops being true these specs
 * fail loudly — "the upload did not reach the feed", a tile that is not there —
 * rather than passing on the wrong data.
 */
const [FIRST_PIN, SECOND_PIN] = FIXTURE_PINS.map((row) => row.id);

/**
 * Wait until the view has actually been written to this device.
 *
 * **Because `openOverlay` returns when the dialog is *visible*, and recording
 * happens later** — in an effect, once the photograph's own data has resolved
 * inside the panel. Pressing Escape on the next line can beat it, and then
 * `/history` is empty and the failure reads as "the wall never rendered". It
 * cost 1 run in 52 under parallel load. `recent-searches.spec.ts` solved the
 * same race the same way: wait for the write, which is the thing the next
 * assertion depends on rather than a proxy for it.
 */
const waitForViewed = (page: Page, pinId: string) =>
  expect
    .poll(
      () =>
        page.evaluate(
          (key) => window.localStorage.getItem(key) ?? "",
          VIEWED_KEY,
        ),
      { message: `"${pinId}" was never recorded as viewed` },
    )
    .toContain(pinId);

test("opening a photo records it, once", async ({ page }) => {
  await gotoWall(page, WIDTH);
  const { pinId } = await openOverlay(page);
  await waitForViewed(page, pinId);
  await page.keyboard.press("Escape");

  await page.goto("/history");
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${pinId}"]`)).toHaveCount(1);

  // Open the same photo again — it must move, not multiply. The list answers
  // "what have I looked at", and three visits to one photo is one photo.
  await openPhotoPage(page, pinId);
  await waitForViewed(page, pinId);

  await page.goto("/history");
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${pinId}"]`)).toHaveCount(1);
  await expect(page.getByText("1 artwork")).toBeVisible();
});

test("a photo opened by its own URL counts too", async ({ page }) => {
  // The reason recording lives in the detail view and not in the tile's click
  // handler: a shared link, a new tab and the related wall all have no tile.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await openPhotoPage(page, FIRST_PIN);
  await waitForViewed(page, FIRST_PIN);

  await page.goto("/history");
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${FIRST_PIN}"]`)).toHaveCount(1);
});

test("the newest view comes first", async ({ page }) => {
  await page.setViewportSize({ width: WIDTH, height: 900 });
  for (const id of [FIRST_PIN, SECOND_PIN]) {
    await openPhotoPage(page, id);
    // Awaited per photo, or the order this test is about is the order the two
    // writes happened to land in.
    await waitForViewed(page, id);
  }

  await page.goto("/history");
  await waitForWall(page);
  // `aria-posinset` is 1-based over the feed, so the second photo opened is the
  // first tile here.
  await expect(page.locator(`[data-pin-id="${SECOND_PIN}"]`)).toHaveAttribute(
    "aria-posinset",
    "1",
  );
});

test("Clear empties it, and the clear persists", async ({ page }) => {
  // Seeded: the tests above already prove that opening a photograph records
  // it, and this one is about Clear. Arranging the precondition through the
  // feed and an overlay cost a full feed load for one stored id.
  await seedDeviceList(page, VIEWED_KEY, [FIRST_PIN]);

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
