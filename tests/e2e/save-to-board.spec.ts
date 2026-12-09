import { expect, test, type Page } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import {
  BOARDS_KEY,
  boardFixture,
  gotoWall,
  openPhotoPage,
  seedDeviceList,
  storedOrder,
  tileInView,
} from "./helpers/wall";

/**
 * Saving an image to a board (`impeccable/ux-18`, `ux-19`).
 *
 * **Two places, one action.** The control opens from a tile and from the detail
 * view, and the whole risk is that those become two implementations: one that
 * writes and one that looks like it did. So the tests cross between them —
 * save from a tile, read it in the overlay's own control — rather than checking
 * each in isolation.
 */

const WIDTH = 1200;
const BOARD_ID = "b-save";

const waitForBoards = (page: Page) =>
  page.locator(".board-card").first().waitFor();

const boards = (pinIds: string[] = []) => [
  boardFixture({ id: BOARD_ID, name: "Fog studies", pinIds }),
  boardFixture({ id: "b-other", name: "Kitchen light" }),
];

/** The popover's row for one board. */
const row = (page: Page, name: string) =>
  page
    .getByRole("button", { name, exact: false })
    .and(page.locator(".save-board-row"));

test("saving from a tile puts the photo in the board", async ({ page }) => {
  await seedDeviceList(page, BOARDS_KEY, boards());
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await page.locator(`[data-pin-id="${pinId}"] .tile-save`).click();
  await row(page, "Fog studies").click();

  // The popover closes on the action it was opened for, and the write is in
  // storage rather than in React state.
  await expect(page.locator(".save-board")).toHaveCount(0);
  expect(await storedOrder(page, BOARD_ID)).toEqual([pinId]);
});

test("a board the photo is already in says Saved, and pressing it changes nothing", async ({
  page,
}) => {
  /**
   * **Re-saving is deliberately not an action**, and the risk is that it
   * quietly becomes one: an `addToBoard` that moved the image to the front
   * would silently rearrange a board the reader had ordered by hand, and the
   * screen would look identical either way. `boards.test.ts` pins the store's
   * side; this pins the control's.
   */
  const pinId = FIXTURE_PINS[0].id;
  const second = FIXTURE_PINS[1].id;
  await seedDeviceList(page, BOARDS_KEY, boards([second, pinId]));
  await gotoWall(page, WIDTH);

  await page.locator(`[data-pin-id="${pinId}"] .tile-save`).click();
  const saved = row(page, "Fog studies");
  await expect(saved).toContainText("Saved");
  await expect(saved).toHaveAttribute("aria-disabled", "true");

  // **`force`, because `aria-disabled` is a promise to assistive technology and
  // not a lock.** Playwright honours it and refuses an ordinary click, which is
  // itself worth knowing — but a mouse user's click *does* reach an
  // `aria-disabled` button, so the guard inside the handler is the only thing
  // that actually protects the board. This presses it the way a reader would.
  await saved.click({ force: true });
  expect(await storedOrder(page, BOARD_ID)).toEqual([second, pinId]);
});

test("a save made on a photo's page shows in the same control on reload", async ({
  page,
}) => {
  // The detail view's control, which is the other half of the objective — and
  // the state has to come from the store rather than from the press, or it is
  // only ever right until the page is left.
  const pinId = FIXTURE_PINS[2].id;
  await seedDeviceList(page, BOARDS_KEY, boards());
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await openPhotoPage(page, pinId);

  await page.locator(".detail-save").click();
  await row(page, "Kitchen light").click();

  await page.reload();
  await page.locator("article img").first().waitFor();
  await page.locator(".detail-save").click();
  await expect(row(page, "Kitchen light")).toContainText("Saved");
});

test("a board created in the popover holds the photo at once", async ({
  page,
}) => {
  // `ux-19`'s "Create and save": one action, so a board created here and left
  // empty would be the bug.
  await seedDeviceList(page, BOARDS_KEY, boards());
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await page.locator(`[data-pin-id="${pinId}"] .tile-save`).click();
  await page.getByRole("button", { name: "Create board" }).click();
  await page.getByLabel("New board name").fill("Cover candidates");
  await page.getByRole("button", { name: "Create and save" }).click();

  await page.goto("/boards");
  await waitForBoards(page);
  const card = page.locator(".board-card", { hasText: "Cover candidates" });
  await expect(card).toContainText("1 artwork");
});

test("the filter narrows the list, and names the new board for you", async ({
  page,
}) => {
  // The field does double duty in `ux-19`: what you typed looking for a board
  // becomes the name of the one you create, because it is almost always the
  // name you wanted.
  await seedDeviceList(page, BOARDS_KEY, boards());
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await page.locator(`[data-pin-id="${pinId}"] .tile-save`).click();
  await page.getByPlaceholder("Find a board").fill("kitchen");
  await expect(page.locator(".save-board-row")).toHaveCount(1);

  await page.getByPlaceholder("Find a board").fill("Blue hour");
  await expect(page.locator(".save-board-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByLabel("New board name")).toHaveValue("Blue hour");
});

test("the Save control stays visible while its popover is open", async ({
  page,
}) => {
  /**
   * **Found by review, measured.** A tile's controls are revealed by `:hover`
   * and `:focus-within`, and the popover is portaled to the body and takes
   * focus — so moving the pointer onto the popover faded the very button it is
   * anchored to down to nothing underneath it. Radix writes
   * `data-state="open"` on the trigger, which is what the stylesheet keys on.
   *
   * Polled, because the reveal is a 140 ms opacity transition and a reading
   * taken the instant the popover appears catches it mid-flight — which is how
   * the first version of this check "failed" against a working fix.
   */
  await seedDeviceList(page, BOARDS_KEY, boards());
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await page.locator(`[data-pin-id="${pinId}"] .tile-save`).click();
  const popover = page.locator(".save-board");
  await expect(popover).toBeVisible();

  /**
   * **The pointer has to move onto the popover**, which is the whole scenario:
   * a click leaves the cursor on the trigger, so the tile is still hovered and
   * the fade never starts. The first version of this test asserted with the
   * pointer where `click()` left it and passed against a deliberately broken
   * stylesheet — a check that could not fail, which this project deletes rather
   * than keeps. Moving the mouse is what makes it a test.
   */
  const box = await popover.boundingBox();
  if (box === null) throw new Error("the popover has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 8);

  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          getComputedStyle(
            document.querySelector(`[data-pin-id="${id}"] .tile-actions`)!,
          ).opacity,
        pinId,
      ),
    )
    .toBe("1");
});
