import { expect, test, type Page } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import { BOARDS_KEY, boardFixture, seedDeviceList } from "./helpers/wall";

/**
 * Every board on this device (`impeccable/ux-20`).
 *
 * The page itself ships no photographs — like `/likes`, it knows which images
 * it wants only in the browser — so what is worth testing is that it reads the
 * device correctly and that the two ways of making a board both work.
 */

const WIDTH = 1200;
const IDS = FIXTURE_PINS.slice(0, 6).map((row) => row.id);

const open = async (page: Page, path = "/boards") => {
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto(path);
};

test("each board shows its name and count, and the header totals them", async ({
  page,
}) => {
  await seedDeviceList(page, BOARDS_KEY, [
    boardFixture({ id: "b-1", name: "Fog studies", pinIds: IDS.slice(0, 4) }),
    boardFixture({ id: "b-2", name: "Kitchen light", pinIds: IDS.slice(4) }),
    boardFixture({ id: "b-3", name: "Studio wall" }),
  ]);
  await open(page);

  await expect(page.locator(".board-card")).toHaveCount(3);
  await expect(
    page.locator(".board-card", { hasText: "Fog studies" }),
  ).toContainText("4 artworks");
  // Singular and the zero case, which are the two a template gets wrong.
  await expect(
    page.locator(".board-card", { hasText: "Studio wall" }),
  ).toContainText("0 artworks");
  await expect(page.getByText("3 boards · 6 saved artworks")).toBeVisible();
});

test("a cover shows four frames however many photos the board has", async ({
  page,
}) => {
  // Every card the same shape, so the grid does not ripple — and an empty board
  // still looks like a board rather than a mistake (`ux-26`).
  await seedDeviceList(page, BOARDS_KEY, [
    boardFixture({ id: "b-1", name: "One artwork", pinIds: [IDS[0]] }),
    boardFixture({ id: "b-2", name: "Nothing yet" }),
  ]);
  await open(page);

  for (const name of ["One artwork", "Nothing yet"]) {
    await expect(
      page
        .locator(".board-card", { hasText: name })
        .locator(".board-cover-cell"),
    ).toHaveCount(4);
  }
});

test("a new board can be made from the header or from the grid", async ({
  page,
}) => {
  await seedDeviceList(page, BOARDS_KEY, [
    boardFixture({ id: "b-1", name: "Fog studies" }),
  ]);
  await open(page);

  await page.getByRole("button", { name: "New board" }).first().click();
  await page.getByLabel("Name").fill("Blue hour");
  await page.getByLabel("Description (optional)").fill("Night walks.");
  await page.getByRole("button", { name: "Create board" }).click();

  const made = page.locator(".board-card", { hasText: "Blue hour" });
  await expect(made).toBeVisible();
  await expect(made).toContainText("0 artworks");
  // Newest first, because a board just made is the one about to be used.
  await expect(page.locator(".board-card").first()).toContainText("Blue hour");

  // The dashed slot in the grid, which is the other affordance `ux-20` shows.
  await page.locator(".board-new").click();
  await page.getByLabel("Name").fill("Reading rooms");
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.locator(".board-card")).toHaveCount(3);
});

test("a board cannot be created without a name", async ({ page }) => {
  // The name is the only thing to click in this grid, so a nameless board would
  // be unreachable. The store refuses it too; this is the form's half.
  await seedDeviceList(page, BOARDS_KEY, []);
  await open(page);

  await page.getByRole("button", { name: "New board" }).first().click();
  await expect(
    page.getByRole("button", { name: "Create board" }),
  ).toBeDisabled();

  await page.getByLabel("Name").fill("   ");
  await expect(
    page.getByRole("button", { name: "Create board" }),
  ).toBeDisabled();

  await page.getByLabel("Name").fill("Fog");
  await expect(
    page.getByRole("button", { name: "Create board" }),
  ).toBeEnabled();
});

test("an edit cancelled does not come back the next time", async ({ page }) => {
  /**
   * The reason the form's fields live inside the dialog's content rather than
   * beside it: Radix unmounts the content on close, so the fields are re-created
   * from the board on every open. Held one level up they would keep whatever was
   * typed and cancelled, and show it again as though it had been saved.
   */
  await seedDeviceList(page, BOARDS_KEY, [
    boardFixture({ id: "b-1", name: "Fog studies", pinIds: [IDS[0]] }),
  ]);
  await open(page, "/boards/b-1");

  await page.getByRole("button", { name: "Edit board" }).click();
  await page.getByLabel("Name").fill("Something else");
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(
    page.getByRole("heading", { name: "Fog studies" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit board" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Fog studies");
});

test("the grid says what to do when there are no boards", async ({ page }) => {
  await seedDeviceList(page, BOARDS_KEY, []);
  await open(page);

  await expect(
    page.getByRole("heading", { name: "No boards yet" }),
  ).toBeVisible();
  // Points at the control that already exists rather than offering a second one.
  await expect(page.getByText(/use New board above/)).toBeVisible();
  await expect(page.getByText("0 boards · 0 saved artworks")).toBeVisible();
  // One New board, in the header — not a duplicate in the empty state.
  await expect(page.getByRole("button", { name: "New board" })).toHaveCount(1);
  await expect(
    page.getByRole("link", { name: /back to the feed/i }),
  ).toHaveCount(0);
});
