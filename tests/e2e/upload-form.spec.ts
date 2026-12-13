import { expect, test, type Page } from "@playwright/test";

import {
  TEAL_PNG,
  blockLibraryImages,
  choose,
  solidPng,
} from "./helpers/image";
import { mockUploadFlow } from "./helpers/upload-network";

/**
 * What the upload form refuses, and what it says (M8c).
 *
 * **Every gate here is a gate the database will also have**, which is why they
 * are worth testing before there is a database: `alt_text` is `NOT NULL` and
 * `width`/`height`/`dominant_color` are too, because N1 says a row that cannot
 * be laid out must not exist. A form that collected an unnamed or
 * unmeasurable image would be the one place in the app that could create one.
 *
 * The other half of each assertion is the *message*. A rejection that says
 * "invalid file" leaves a reader who dragged three files guessing which one,
 * so each one names what was wrong with it.
 */

const WIDTH = 1200;

const open = async (page: Page) => {
  await mockUploadFlow(page);
  await blockLibraryImages(page);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/upload");
};

test("the page says what will happen to the file before one is chosen", async ({
  page,
}) => {
  /**
   * **What happens to the file, stated in advance rather than discovered.**
   *
   * This asserted *"not sent anywhere"* and *"forgets it when you reload"*,
   * which were true at M8c and which M11a made false — and a review found the
   * spec was holding the stale copy in place. It was a privacy promise about
   * bytes that are now published to a public feed and a public CDN, which is
   * the worst thing on this page to be wrong about.
   *
   * The three facts that replaced it: it is published, the original stays on
   * the device, and removal is possible but not retroactive.
   */
  await open(page);
  await expect(page.getByText(/published to the public feed/)).toBeVisible();
  await expect(page.getByText(/never leaves this device/)).toBeVisible();
  await expect(page.getByText(/delete it later/)).toBeVisible();
});

test("submission is blocked until the image has alt text", async ({ page }) => {
  await open(page);
  await choose(page, TEAL_PNG);

  const submit = page.getByRole("button", { name: "Add to the feed" });
  await expect(submit).toBeDisabled();

  // Whitespace is not a description.
  await page.getByLabel("Alt text").fill("   ");
  await expect(submit).toBeDisabled();

  await page.getByLabel("Alt text").fill("A field of teal");
  await expect(submit).toBeEnabled();
});

test("a file that is not an image says so, and names itself", async ({
  page,
}) => {
  await open(page);
  await choose(page, {
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not an image at all"),
  });

  await expect(page.getByText(/notes\.txt is not a JPEG/)).toBeVisible();
  // And the form does not appear: there is nothing to describe.
  await expect(page.getByLabel("Alt text")).toHaveCount(0);
});

test("an image smaller than the floor says how small it is", async ({
  page,
}) => {
  /**
   * The dimension gate runs *after* the decode, because it cannot be known
   * before — which also means this is the test that proves the decode happens
   * at all. 150 px is below the 200 px floor; the message quotes both numbers
   * because "too small" invites a second attempt at the same size.
   */
  await open(page);
  await choose(page, {
    name: "tiny.png",
    mimeType: "image/png",
    buffer: solidPng(150, 150, [0x80, 0x80, 0x80]),
  });

  await expect(page.getByText(/150 × 150/)).toBeVisible();
  await expect(page.getByText(/at least 200 pixels/)).toBeVisible();
});

test("a renamed file is caught by the decode, not by its name", async ({
  page,
}) => {
  /**
   * **The gate that actually protects the layout.** A file's `type` is whatever
   * the operating system guessed from its extension, so bytes that are not an
   * image can arrive claiming to be a PNG. `createImageBitmap` rejects them,
   * where an `<img>` and a load event would have produced a 0 × 0 image — and a
   * tile whose width is zero is exactly what N1 forbids.
   */
  await open(page);
  await choose(page, {
    name: "liar.png",
    mimeType: "image/png",
    buffer: Buffer.from("PNG is what this is definitely not"),
  });

  await expect(page.getByText(/could not be read as an image/)).toBeVisible();
  await expect(page.getByLabel("Alt text")).toHaveCount(0);
});

test("choosing another image goes back to the picker", async ({ page }) => {
  await open(page);
  await choose(page, TEAL_PNG);
  await expect(page.getByLabel("Alt text")).toBeVisible();

  await page.getByRole("button", { name: "Choose another" }).click();

  await expect(page.getByLabel("Alt text")).toHaveCount(0);
  await expect(page.getByText("Choose an artwork")).toBeVisible();
});
