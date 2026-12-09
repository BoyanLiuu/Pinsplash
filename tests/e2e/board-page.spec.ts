import { expect, test, type Page } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import {
  BOARDS_KEY,
  boardFixture,
  boardOrder,
  boardTile,
  dragTileOnto,
  openBoard,
  seedDeviceList,
  storedOrder,
  waitForBoardWall,
} from "./helpers/wall";

/**
 * Rearranging a board (`impeccable/ux-21`, `ux-22`).
 *
 * **The order is the feature.** A board is a set of photographs *and* a
 * sequence, and the sequence is the part the reader made by hand — so the
 * failure worth testing is not "can it be moved" but "is it still moved after a
 * reload". An order held in React state passes every on-screen check and loses
 * everything the moment the page is left.
 */

const WIDTH = 1200;
const BOARD_ID = "b-order";
const IDS = FIXTURE_PINS.slice(0, 5).map((row) => row.id);

const open = (page: Page) =>
  openBoard(page, { id: BOARD_ID, name: "Fog studies", pinIds: IDS }, WIDTH);

test("a photo moved by keyboard stays moved after a reload", async ({
  page,
}) => {
  await open(page);

  expect(await boardOrder(page)).toEqual(IDS);

  // The path `ux-22` prints on the page: focus the handle, Space, arrow keys.
  const handle = boardTile(page, IDS[0]).locator(".board-handle");
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");

  const moved = [IDS[1], IDS[2], IDS[0], IDS[3], IDS[4]];
  expect(await boardOrder(page)).toEqual(moved);

  // The assertion that separates a real reorder from a reordered render.
  expect(await storedOrder(page, BOARD_ID)).toEqual(moved);
  await page.reload();
  await waitForBoardWall(page);
  expect(await boardOrder(page)).toEqual(moved);
});

test("the handle keeps focus while its photo moves", async ({ page }) => {
  // The tile is re-laid-out under the reader's hand on every arrow press, so
  // focus has to travel with it — otherwise the second press goes nowhere and
  // the reader is dropped onto `<body>` mid-gesture. It works because the wall
  // keys its tiles by pin id rather than by slot (M2, §6.2).
  await open(page);

  await boardTile(page, IDS[0]).locator(".board-handle").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");

  await expect(boardTile(page, IDS[0]).locator(".board-handle")).toBeFocused();
  // And it is still the *picked up* one, so the next arrow keeps moving it.
  await expect(
    boardTile(page, IDS[0]).locator(".board-handle"),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Escape puts a picked-up photo back where it was", async ({ page }) => {
  await open(page);

  await boardTile(page, IDS[0]).locator(".board-handle").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await boardOrder(page)).not.toEqual(IDS);

  await page.keyboard.press("Escape");

  // All the way back, not one step: the gesture is cancelled, not undone once.
  expect(await boardOrder(page)).toEqual(IDS);
  expect(await storedOrder(page, BOARD_ID)).toEqual(IDS);
});

test("a photo dragged onto another takes its place", async ({ page }) => {
  /**
   * The pointer path, which shares nothing with the keyboard one but the store.
   *
   * It hit-tests with `elementFromPoint` rather than computing positions from
   * the layout, and it reads the target's **live** `aria-posinset` — the first
   * version used the order captured when the drag began, which is wrong from
   * the second step onward because every step rewrites the board.
   */
  await open(page);

  await dragTileOnto(page, IDS[0], IDS[2]);

  const order = await boardOrder(page);
  expect(order[2]).toBe(IDS[0]);
  expect(await storedOrder(page, BOARD_ID)).toEqual(order);
});

test("dragging a handle does not open the photo", async ({ page }) => {
  // Every tile is one big link, and a drag that ended in a navigation would
  // throw the reader onto the photo page mid-reorder — the failure
  // `tile-actions.tsx` records for the Retry button, in a gesture this time.
  await open(page);

  const handle = boardTile(page, IDS[0]).locator(".board-handle");
  const box = await handle.boundingBox();
  if (box === null) throw new Error("no handle to drag");

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 40, { steps: 5 });
  await page.mouse.up();

  await expect(page).toHaveURL(new RegExp(`/boards/${BOARD_ID}$`));
});

test("an empty board says what to do", async ({ page }) => {
  await seedDeviceList(page, BOARDS_KEY, [
    boardFixture({
      id: "b-empty",
      name: "Studio wall",
      description: "For later.",
    }),
  ]);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/boards/b-empty");

  await expect(
    page.getByRole("heading", { name: "Nothing saved here yet" }),
  ).toBeVisible();
  await expect(page.getByText("0 artworks")).toBeVisible();
  // The empty state, not an error: a board with nothing in it is a board the
  // reader just made, which is the most common board there is.
  await expect(
    page.getByRole("link", { name: /browse the feed/i }),
  ).toBeVisible();
});

test("a link to a board this device does not have is a dead end, not a crash", async ({
  page,
}) => {
  // Boards are per device, so a shared link cannot work — and a board deleted
  // in another tab leaves this one pointing at nothing. Both must say so.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/boards/b-nope");

  await expect(
    page.getByRole("heading", { name: "No such board" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Your boards" })).toBeVisible();
});
