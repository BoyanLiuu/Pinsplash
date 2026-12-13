import { expect, test, type Page } from "@playwright/test";

import { TEAL_PNG, blockLibraryImages, choose } from "./helpers/image";
import { waitForWall } from "./helpers/wall";
import { mockUploadFlow } from "./helpers/upload-network";

/**
 * Uploading an image, with nothing behind it (M8c).
 *
 * **The milestone's claim is that an upload is a `Pin`** — that it is laid out,
 * windowed, named and opened by the code that already exists, with no branch
 * anywhere except the one route the server genuinely cannot answer. So the test
 * that matters is not "the form submits" but "the thing it made is a tile in the
 * wall like any other", which is what these assert: its position, its
 * accessible name, and that the image itself decoded.
 */

const WIDTH = 1200;
const ALT = "A flat field of teal, made by hand for a test";

/** Choose the image, describe it, and submit — which lands on the feed. */
const upload = async (page: Page, { alt = ALT } = {}) => {
  await mockUploadFlow(page);
  await blockLibraryImages(page);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/upload");
  await choose(page, TEAL_PNG);
  await page.getByLabel("Alt text").fill(alt);
  await page.getByRole("button", { name: "Add to the feed" }).click();
  await waitForWall(page);
};

const firstTile = (page: Page) =>
  page.locator('[data-wall="feed"] [data-pin-id]').first();

test("an uploaded image is the first tile of the feed", async ({ page }) => {
  await upload(page);

  const tile = firstTile(page);
  await expect(tile).toHaveAttribute("data-pin-id", /^upload:/);
  // First in the list as far as a screen reader is concerned too, not merely
  // first in the DOM.
  await expect(tile).toHaveAttribute("aria-posinset", "1");
  // The alt text is the link's accessible name, which is the whole reason the
  // form requires it.
  await expect(tile.getByRole("link", { name: ALT })).toBeVisible();
});

test("the image itself decodes, at the size the file really is", async ({
  page,
}) => {
  /**
   * **Not just "an `<img>` exists".** The tile paints the dominant colour behind
   * the photograph while it decodes, and a solid-colour test image means a
   * broken one would look *identical* to a working one in a screenshot. So this
   * asks the browser whether pixels arrived.
   *
   * `naturalWidth` is checked against the `w` descriptor rather than against
   * 600: for a `srcset` with a width descriptor the browser divides the
   * intrinsic size by the effective density, so a 600 px file in a ~272 px slot
   * reports about 271. Measured while building this, and asserting 600 here
   * would fail for a correct image.
   */
  await upload(page);

  const decoded = await firstTile(page).evaluate((tile) => {
    const img = tile.querySelector("img");
    return {
      loaded: img !== null && img.complete && img.naturalWidth > 0,
      ratio:
        img === null
          ? 0
          : Math.round((img.naturalWidth / img.naturalHeight) * 100) / 100,
      blob: img?.currentSrc.startsWith("blob:") ?? false,
      widthAttr: img?.getAttribute("width"),
      heightAttr: img?.getAttribute("height"),
    };
  });

  expect(decoded.loaded).toBe(true);
  expect(decoded.blob).toBe(true);
  // 600 × 400 is 3:2, whatever rung the browser picked.
  expect(decoded.ratio).toBe(1.5);
  // And the box the layout reserved is the file's own size (N1).
  expect(decoded.widthAttr).toBe("600");
  expect(decoded.heightAttr).toBe("400");
});

test("an upload carries the same controls as any other image", async ({
  page,
}) => {
  /**
   * The claim of M8c in one test: the controls M8a and M8b built appear on an
   * upload with no knowledge that it is one.
   *
   * **It no longer presses them.** Likes and boards moved onto an account at
   * M10a, so signed out a press opens `ux-16`'s gate and navigates away — which
   * `tile-actions.spec.ts` covers once, for every tile, rather than again here.
   * What is specific to an upload is that the controls are *present and named*
   * on an image the server has never heard of, so that is what this asserts.
   */
  await upload(page);
  const tile = firstTile(page);

  const like = tile.locator(".tile-like");
  await expect(like).toBeVisible();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await expect(tile.locator(".tile-save")).toBeVisible();
  await expect(tile.locator(".tile-download")).toBeVisible();
});

test("a reload forgets it, which is the deal the page states", async ({
  page,
}) => {
  /**
   * The honest negative. Uploads are held in memory for one session on purpose
   * — bytes are far too big for local storage and IndexedDB would be a whole
   * persistence layer deleted the day R2 arrives — so the page says so up front
   * and this pins the behaviour it describes. If it ever starts surviving a
   * reload, that is a feature with a service behind it, and this test should
   * fail and be rewritten.
   */
  await upload(page);
  await expect(firstTile(page)).toHaveAttribute("data-pin-id", /^upload:/);

  await page.reload();
  await waitForWall(page);

  await expect(page.locator('[data-pin-id^="upload:"]')).toHaveCount(0);
  await expect(firstTile(page)).not.toHaveAttribute("data-pin-id", /^upload:/);
});
