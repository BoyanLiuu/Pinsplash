import { expect, test } from "@playwright/test";

import {
  PAST_PRELOAD_INDEX,
  expectDecoded,
  gotoWall,
  measureWall,
  tileUrls,
} from "./helpers/wall";

/**
 * A failed image keeps its box, retries twice, then asks.
 *
 * The failure that matters is not the missing image — it is the wall collapsing
 * around it. Every tile below a tile that shrank to nothing moves, which on a
 * long wall is the reader's whole screen rearranging because one request
 * failed. The reserved box is what prevents it, and the box is reserved from
 * stored dimensions, so it survives the image entirely (N1).
 *
 * Two automatic retries before the reader is bothered, because the common cause
 * is one dropped request rather than a missing file.
 */

const WIDTH = 1200;

test("retries twice, then offers Retry, without moving any other tile", async ({
  page,
}) => {
  let attempts = 0;
  const urls = await tileUrls(PAST_PRELOAD_INDEX);
  await page.route(
    (url) => urls.has(url.toString()),
    (route) => {
      attempts += 1;
      return route.abort("failed");
    },
  );

  await gotoWall(page, WIDTH);

  const before = await measureWall(page);

  // The Retry appears only after the automatic attempts are spent.
  const retry = page.getByRole("button", { name: /Retry/ });
  await expect(retry).toBeVisible();

  // One original request plus exactly two retries. Fewer would bother the
  // reader about a single dropped request; more would hammer a host that is
  // down, which is why the delay doubles.
  expect(attempts).toBe(3);

  // The box is still exactly where and what it was, and so is every other tile.
  const after = await measureWall(page);
  expect(after.tiles).toEqual(before.tiles);
  expect(after.containerHeight).toBe(before.containerHeight);
  const failedBox = after.tiles[PAST_PRELOAD_INDEX];
  expect(failedBox.width).toBeGreaterThan(0);
  expect(failedBox.height).toBeGreaterThan(0);

  // The button names what it would retry, because forty tiles look alike.
  await expect(retry).toHaveAccessibleName(/Retry loading/);
});

test("the Retry button loads the image when it works again", async ({
  page,
}) => {
  let failing = true;
  const urls = await tileUrls(PAST_PRELOAD_INDEX);
  await page.route(
    (url) => urls.has(url.toString()),
    (route) => (failing ? route.abort("failed") : route.continue()),
  );

  await gotoWall(page, WIDTH);
  const retry = page.getByRole("button", { name: /Retry/ });
  await expect(retry).toBeVisible();

  // What this catches: a Retry that re-renders without re-requesting. The
  // element is remounted so the browser issues a fresh request — a failed
  // response is not cached, but an unchanged element would not ask again.
  failing = false;
  await retry.click();

  // **Still on the feed.** This is what the test missed the first time: the
  // button used to be *inside* the tile's `<Link>`, so the click bubbled to the
  // anchor and Next navigated to `/photo/<id>`. The test passed anyway, because
  // Next keeps the old tree mounted through the transition, and the assertions
  // below were reading tiles on a page that was already leaving.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".masonry")).toBeVisible();

  const image = page.locator(".tile-image").nth(PAST_PRELOAD_INDEX);
  await expectDecoded(image, "Retry did not load the image");
  await expect(image).toHaveAttribute("data-revealed", "true");
});
