import { expect, test, type Page } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import {
  BOARDS_KEY,
  boardFixture,
  seedDeviceList,
  storedBoardNames,
  waitForBoardWall,
} from "./helpers/wall";

/**
 * Deleting a board, which cannot be undone (`impeccable/ux-25`).
 *
 * **The only destructive action in the app with no way back.** A photograph
 * removed from a board can be put back; a board holds a name, a description and
 * an order that exist nowhere else. So the test that matters is that cancelling
 * really cancels — a confirmation whose "Keep" branch still deletes is worse
 * than no confirmation at all.
 */

const WIDTH = 1200;
const IDS = FIXTURE_PINS.slice(0, 3).map((row) => row.id);

// Two boards, so deleting one has something to leave behind — which is why
// this seeds rather than using `openBoard`.
const open = async (page: Page) => {
  await seedDeviceList(page, BOARDS_KEY, [
    boardFixture({ id: "b-blue", name: "Blue hour", pinIds: IDS }),
    boardFixture({ id: "b-keep", name: "Kitchen light", pinIds: IDS }),
  ]);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/boards/b-blue");
  await waitForBoardWall(page);
  await page.getByRole("button", { name: "Edit board" }).click();
  await page.getByRole("button", { name: "Delete board" }).click();

  /**
   * **Wait for the handoff between the two modals, not just for the second.**
   * The edit dialog closes as the confirmation opens, and until it has actually
   * unmounted *its* dismissable layer is still the top of Radix's stack — so an
   * Escape pressed in that window closes the dialog that is already leaving and
   * the confirmation stays up. Measured: one run in three.
   */
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toBeVisible();
};

test("deleting asks first, and says what is lost", async ({ page }) => {
  await open(page);

  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  // Named, and specific about the count: "are you sure?" tells the reader
  // nothing they did not already know.
  await expect(confirm).toContainText("Delete “Blue hour”?");
  await expect(confirm).toContainText("3 artworks");
  // And explicit that the photographs survive, which is what people fear for.
  await expect(confirm).toContainText("stay in the library");
});

test("Keep board keeps it, and the page is still there", async ({ page }) => {
  await open(page);

  await page.getByRole("button", { name: "Keep board" }).click();

  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await storedBoardNames(page)).toEqual(["Blue hour", "Kitchen light"]);
  // Still on the board, not bounced back to the grid.
  await expect(page).toHaveURL(/\/boards\/b-blue$/);
  await expect(page.getByRole("heading", { name: "Blue hour" })).toBeVisible();
});

test("Escape is also a Keep", async ({ page }) => {
  // An alert dialog's dismissal must land on the safe branch. `AlertDialog` is
  // used rather than `Dialog` precisely so a stray Escape or a click outside
  // cannot reach the destructive one.
  await open(page);

  await page.keyboard.press("Escape");

  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await storedBoardNames(page)).toEqual(["Blue hour", "Kitchen light"]);
});

test("Delete board removes it and leaves for the grid", async ({ page }) => {
  await open(page);

  await page.getByRole("link", { name: "Delete board" }).click();

  await expect(page).toHaveURL(/\/boards$/);
  expect(await storedBoardNames(page)).toEqual(["Kitchen light"]);
  // Deleting the board the page was about leaves nothing to render, so the
  // navigation is part of the action rather than something after it.
  await expect(
    page.getByRole("heading", { name: "Your boards" }),
  ).toBeVisible();
  await expect(page.getByText("1 board")).toBeVisible();
});

test("the safe choice has focus when the dialog opens", async ({ page }) => {
  // Radix's `AlertDialog` focuses the cancel control; this asserts that the
  // wiring did not undo it, because a Return pressed out of habit must not
  // delete a board.
  await open(page);

  await expect(page.getByRole("button", { name: "Keep board" })).toBeFocused();
});
