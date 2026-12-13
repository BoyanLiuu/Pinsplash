import { expect, test, type Page } from "@playwright/test";

import { TEAL_PNG, blockLibraryImages, choose } from "./helpers/image";
import { waitForWall } from "./helpers/wall";
import { mockUploadFlow } from "./helpers/upload-network";

/**
 * An upload's own detail view (M8c).
 *
 * **The one path that needed a branch**, and the reason is worth stating: the
 * server reads the library and this image is a variable in one browser tab, so
 * `getPhotoView` can only ever miss. Both photo routes therefore test the id's
 * prefix and render from the session instead.
 *
 * That branch is also where this milestone's one real bug was. `isUploadId`
 * started out in the same module as the store, which carries `"use client"` —
 * so the Server Component could not call it and the route threw *"Attempted to
 * call isUploadId() from the server"*. In a parallel slot that is not a broken
 * panel, it is a 500 that replaces the whole application, which is the failure
 * M8 already recorded for `notFound()`. These specs are what would have caught
 * it.
 */

const WIDTH = 1200;
const ALT = "A flat field of teal, made by hand for a test";

const upload = async (page: Page) => {
  await mockUploadFlow(page);
  await blockLibraryImages(page);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/upload");
  await choose(page, TEAL_PNG);
  await page.getByLabel("Alt text").fill(ALT);
  // **Tagged with a topic slug**, which is how an upload reaches a feed tab
  // since the picker was dropped on 8 December — and therefore the only way it
  // has related images to show.
  await page.getByLabel(/^Tags/).fill("landscapes, teal");
  await page.getByRole("button", { name: "Add to the feed" }).click();
  await waitForWall(page);
  const id = await page
    .locator('[data-wall="feed"] [data-pin-id]')
    .first()
    .getAttribute("data-pin-id");
  if (id === null) throw new Error("the upload did not reach the feed");
  return id;
};

test("an upload opens in the overlay over the feed", async ({ page }) => {
  await upload(page);

  await page.locator('[data-pin-id^="upload:"] a.tile-link').click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Its own alt text as the heading, its shape, and the attribution the service
  // milestone will replace with a name.
  //
  // **It asserted `600 × 400` until 9 December 2026.** The facts list became a
  // museum label that day — date, medium, physical dimensions — and the pixel
  // dimensions went with the EXIF rows, because they were an artefact of the
  // library having been stock photography. An upload has none of the museum's
  // three, so `Shape` is the one fact it carries, and `Fact` omits the rest
  // rather than rendering empty labels.
  await expect(dialog.getByRole("heading", { name: ALT })).toBeVisible();
  await expect(dialog.getByText("Shape")).toBeVisible();
  await expect(dialog.getByText("Landscape", { exact: true })).toBeVisible();
  await expect(dialog.getByText("From")).toBeVisible();

  // The feed is still behind it, which is the whole point of the intercepted
  // route — and an upload must not be the one tile that navigates away.
  await expect(page.locator('[data-wall="feed"]')).toBeVisible();
});

test("the overlay offers Save and Like on an upload", async ({ page }) => {
  await upload(page);
  await page.locator('[data-pin-id^="upload:"] a.tile-link').click();

  /**
   * Present, not pressed. Both controls need an account from M10a, and a press
   * signed out opens `ux-16`'s gate — covered once in `tile-actions.spec.ts`.
   * What matters here is that an image the server has no row for still gets the
   * detail view's full set of controls.
   */
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".detail-save")).toBeVisible();
  await expect(dialog.locator(".detail-like")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("an upload has related images, from its own topic", async ({ page }) => {
  /**
   * An approximation, declared as one: the server ranks related images by
   * shared topic *then* shared words, and an upload has no row to rank
   * against — so this asks for its topic through the feed kind that already
   * exists rather than inventing a sixth. What must hold is that the wall is
   * there and full, because an empty "Related artworks" heading reads as broken.
   */
  await upload(page);
  await page.locator('[data-pin-id^="upload:"] a.tile-link').click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Related artworks")).toBeVisible();
  await expect(
    dialog.locator('[data-wall="related"] [data-pin-id]').first(),
  ).toBeVisible();
});

test("following the credit does not reload the page out from under the upload", async ({
  page,
}) => {
  /**
   * **Two wrong tests taught this one.** It began as a `page.goto` to the
   * upload's own URL — which is a document load, so it was asserting that a
   * reload keeps what the page says a reload forgets. Rewritten to click the
   * credit instead, it then asserted the dialog had closed, which is also
   * wrong: `/photo/<id>` is the URL the overlay is already intercepting, so
   * staying open is correct.
   *
   * What is left is the thing that genuinely regresses. The credit was a plain
   * `<a>`, so following it was a full document load — and for a session-held
   * upload a document load destroys the very image the link leads to, leaving
   * "that upload is gone" as the only thing that route could ever show. It is a
   * `next/link` for internal hrefs now, so the image is still there afterwards.
   */
  await upload(page);
  await page.locator('[data-pin-id^="upload:"] a.tile-link').click();

  const credit = page.getByRole("dialog").getByRole("link", { name: "You" });
  // Internal, which is what decides which kind of link it is.
  await expect(credit).toHaveAttribute("href", /^\/photo\/upload/);
  await credit.click();

  // Still the photograph, and emphatically not the dead end.
  await expect(page.getByRole("heading", { name: ALT })).toBeVisible();
  await expect(page.locator("article img").first()).toBeVisible();
  await expect(page.getByText("That upload is gone")).toHaveCount(0);
});

test("the same URL after a reload says the upload is gone, not that it failed", async ({
  page,
}) => {
  /**
   * The state a shared link lands in, and the one a reload creates. It must
   * read as "this was never yours to open" rather than an error — and
   * critically it must not be a 500: that is what the `"use client"` bug did,
   * and a 500 in the overlay slot takes the entire app with it.
   */
  const id = await upload(page);

  const response = await page.goto(`/photo/${encodeURIComponent(id)}`, {
    waitUntil: "commit",
  });
  await page.reload();

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "That upload is gone" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Upload another" }),
  ).toBeVisible();
});
