import { expect, test } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { MAX_PAGE_SIZE } from "@/lib/feed/page-limits";

import {
  LIKED_KEY,
  gotoWall,
  likeButton,
  openOverlay,
  seedDeviceList,
  tileInView,
  waitForWall,
} from "./helpers/wall";

/**
 * Liking an image, and finding it again (`impeccable/ux-27`).
 *
 * **The whole feature is a round trip through local storage**, so the test that
 * matters is the one that crosses it: like in the feed, leave, come back. An
 * assertion that only checked the button's own appearance would pass with a
 * store that never wrote anything.
 */

const WIDTH = 1200;

test("a liked image appears on /likes and survives a reload", async ({
  page,
}) => {
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await likeButton(page, pinId).click();
  // The control says so, for everyone: the heart fills, and `aria-pressed`
  // carries the same state to a screen reader.
  await expect(likeButton(page, pinId)).toHaveAttribute("aria-pressed", "true");

  await page.goto("/likes");
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${pinId}"]`)).toHaveCount(1);
  await expect(page.getByText("1 artwork")).toBeVisible();

  // A reload is the only proof it was written rather than held in memory.
  await page.reload();
  await waitForWall(page);
  await expect(page.locator(`[data-pin-id="${pinId}"]`)).toHaveCount(1);
});

test("unliking the last image empties the page and keeps focus", async ({
  page,
}) => {
  // Two assertions that were two tests over the same five steps: the wall
  // empties, and focus does not fall to `<body>` when the heart that was just
  // pressed unmounts itself — the failure M6 fixed for the feed's window,
  // reappearing wherever a control removes what it lives in.
  //
  // **Seeded rather than liked from the feed.** The first test already crosses
  // the feed → storage → `/likes` round trip; this one is about unliking the
  // last image *from the likes page*, and loading the whole feed to arrange one
  // stored id cost 54 image requests and about a second (efficiency review).
  const pinId = FIXTURE_PINS[0].id;
  await seedDeviceList(page, LIKED_KEY, [pinId]);

  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/likes");
  await waitForWall(page);
  await likeButton(page, pinId).click();

  const heading = page.getByRole("heading", { name: "Nothing liked yet" });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.locator("[data-pin-id]")).toHaveCount(0);
});

test("the likes page says what to do when there is nothing", async ({
  page,
}) => {
  // A dead end is the failure here: an empty page with no explanation looks
  // broken, and "kept on this device only" is the thing a reader cannot guess.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/likes");

  await expect(
    page.getByRole("heading", { name: "Nothing liked yet" }),
  ).toBeVisible();
  await expect(page.getByText(/on this device only/)).toBeVisible();
  // **No "Back to the feed"** (Boyan, 8 December 2026): the rail is on screen
  // with Home in it, so a second way home earned nothing. Asserted as an
  // absence so it is a decision on record rather than something that drifts
  // back in.
  await expect(
    page.getByRole("link", { name: /back to the feed/i }),
  ).toHaveCount(0);
});

test("a like made in the overlay shows on the tile behind it", async ({
  page,
}) => {
  /**
   * One store, two places: the overlay's own control and the feed's tile render
   * different components for the same pin, so a like made in one must show in
   * the other with nothing threaded between them.
   *
   * **The pin is the one whose tile is in view**, which an earlier version got
   * wrong: it liked something from the overlay's *related* wall, and a related
   * pin is not necessarily inside the feed's mounted window — so the assertion
   * had nothing to find. That version also only checked `/likes`, which the
   * first test already covers.
   */
  await gotoWall(page, WIDTH);
  const { pinId } = await openOverlay(page);

  // From the detail view's own control, which is the half of M8a's objective
  // that a tile cannot stand in for.
  await page.getByRole("dialog").locator(".detail-like").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(likeButton(page, pinId)).toHaveAttribute("aria-pressed", "true");
});

test("more likes than one page holds are all shown", async ({ page }) => {
  /**
   * **A reproduced, silent breakage.** The wall asked for `size: ids.length`,
   * and `schema.ts` *rejects* a size above `MAX_PAGE_SIZE` rather than clamping
   * it — while likes are deliberately uncapped, because a cap would throw away
   * something the reader chose to keep. So the 51st like turned this page into a
   * 400 and a blank wall under a heading: measured, 50 likes gave 50 tiles and
   * 51 gave none.
   */
  const ids = FIXTURE_PINS.slice(0, MAX_PAGE_SIZE + 1).map((row) => row.id);
  await seedDeviceList(page, LIKED_KEY, ids);

  await gotoWall(page, WIDTH, { path: "/likes" });
  await expect
    .poll(() => page.locator("[data-pin-id]").count())
    .toBe(ids.length);
  await expect(page.getByText(`${ids.length} artworks`)).toBeVisible();
});
