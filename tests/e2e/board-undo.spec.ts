import { expect, test, type Page } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import {
  boardOrder,
  boardTile,
  dragTileOnto,
  openBoard,
  storedOrder,
  waitForBoardWall,
} from "./helpers/wall";

/**
 * Removing a photo from a board, and taking it back (`impeccable/ux-23`).
 *
 * **The undo has to restore a position, not a membership.** A board is a
 * sequence the reader arranged, so an undo that appended would hand back
 * something they then have to re-arrange — the thing they got is not the thing
 * they undid. That is one assertion, and it is the whole milestone's worth of
 * this feature.
 */

const WIDTH = 1200;
const BOARD_ID = "b-undo";
const IDS = FIXTURE_PINS.slice(0, 5).map((row) => row.id);

const open = (page: Page) =>
  openBoard(page, { id: BOARD_ID, name: "Japan, April", pinIds: IDS }, WIDTH);

test("Undo puts the photo back in the position it left", async ({ page }) => {
  await open(page);

  // The third of five, so an append and a prepend are both visibly wrong.
  await boardTile(page, IDS[2]).locator(".board-remove").click();

  expect(await storedOrder(page, BOARD_ID)).toEqual([
    IDS[0],
    IDS[1],
    IDS[3],
    IDS[4],
  ]);
  await expect(page.getByText("4 artworks")).toBeVisible();
  // `ux-23` says so in the header too, for a reader whose attention is there.
  await expect(page.getByText("Artwork removed")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();

  expect(await storedOrder(page, BOARD_ID)).toEqual(IDS);
  expect(await boardOrder(page)).toEqual(IDS);
  await expect(page.getByText("5 artworks")).toBeVisible();
});

test("the offer sits in the removed photo's own slot, and nothing else moves", async ({
  page,
}) => {
  /**
   * The reason the panel is in the wall rather than a toast in a corner: the
   * wall does not reflow while the offer stands, so the reader's eye — and
   * their pointer — stay where they were. A toast would collapse the hole, move
   * every tile after it, and then move them all back on undo.
   */
  await open(page);
  const before = await boardOrder(page);

  await boardTile(page, IDS[2]).locator(".board-remove").click();

  // Still five slots, with the third holding the offer.
  const after = await boardOrder(page);
  expect(after).toEqual(before);
  await expect(boardTile(page, IDS[2]).locator(".board-removed")).toBeVisible();
  await expect(
    boardTile(page, IDS[2]).getByRole("button", { name: "Undo" }),
  ).toBeVisible();
});

test("a removal left alone is permanent after a reload", async ({ page }) => {
  // The offer is the only thing held in memory: the removal itself is written
  // through at once, so navigating away loses the undo and not the edit. The
  // alternative — holding the removal until the offer expires — loses the edit
  // if the tab closes, which is the worse way round.
  await open(page);
  await boardTile(page, IDS[1]).locator(".board-remove").click();

  await page.reload();
  await waitForBoardWall(page);

  expect(await boardOrder(page)).toEqual([IDS[0], IDS[2], IDS[3], IDS[4]]);
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("removing a second photo replaces the first offer", async ({ page }) => {
  // One offer, deliberately: two holes in a masonry with two Undos gives the
  // reader no way to tell which belongs to which.
  await open(page);

  await boardTile(page, IDS[0]).locator(".board-remove").click();
  await boardTile(page, IDS[1]).locator(".board-remove").click();

  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(1);
  await expect(boardTile(page, IDS[1]).locator(".board-removed")).toBeVisible();

  // And the first removal stands — it was written through when it happened.
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await storedOrder(page, BOARD_ID)).toEqual([
    IDS[1],
    IDS[2],
    IDS[3],
    IDS[4],
  ]);
});

test("a drag while an undo is standing moves the photo where it was dropped", async ({
  page,
}) => {
  /**
   * **Two index spaces, found by review.** The wall renders the board's order
   * *plus* the slot a pending undo is holding, so a drag that read its target
   * from the rendered position was off by one for every tile after the gap:
   * dropping onto the fourth tile landed in the third place, and dropping onto
   * the last one did nothing at all. Both ends are now resolved by pin id
   * against the live order, which the placeholder is not in.
   */
  await open(page);
  await boardTile(page, IDS[2]).locator(".board-remove").click();
  await expect(boardTile(page, IDS[2]).locator(".board-removed")).toBeVisible();

  // The board is now [0,1,3,4] while the wall shows [0,1,gap,3,4].
  await dragTileOnto(page, IDS[0], IDS[4]);

  // Dropped on the last photo, so it is last — and the gap is untouched.
  expect(await storedOrder(page, BOARD_ID)).toEqual([
    IDS[1],
    IDS[3],
    IDS[4],
    IDS[0],
  ]);
  await expect(boardTile(page, IDS[2]).locator(".board-removed")).toBeVisible();
});
