import { expect, test } from "@playwright/test";

import {
  PAST_PRELOAD_INDEX,
  firstPage,
  gotoWall,
  tileUrls,
} from "./helpers/wall";

/**
 * One slow image does not hold back the others.
 *
 * The reference's own recommendation, and the reason the reveal is per tile
 * rather than coordinated: a wall that waits for all its images shows nothing
 * until the slowest one arrives, and on a real connection one image in forty is
 * always the slowest. Network order then also stops being able to change what
 * the reader sees.
 *
 * `data-revealed` is the thing to watch. `tile-image.tsx` sets it to `false` on
 * an image that had not finished loading when it hydrated, and back to `true`
 * once it is ready.
 *
 * **Held on a promise the test releases, not on a timer.** A `setTimeout` in the
 * route handler made this the longest test in the suite — 6.2 s of an 8.2 s run,
 * because `fullyParallel` means the slowest test sets the floor — and it bought
 * a weaker assertion: "the others revealed within 4 s of a 6 s wait" rather than
 * "the others revealed while this response was provably still in flight". The
 * released version runs in 0.43 s and needs no magic numbers.
 */

const WIDTH = 1200;

test("every other image reveals while one is still downloading", async ({
  page,
}) => {
  // The held tile is chosen in Node from the same service the page rendered
  // from, so the route and the locator cannot disagree about which tile it is.
  const heldUrls = await tileUrls(PAST_PRELOAD_INDEX);
  // By pin ID, not by `nth()`. From M6 the wall mounts a window, so the nth
  // mounted tile is not the nth tile of the feed — and at depth it is a
  // completely different photograph.
  const { pins } = await firstPage();
  const heldId = pins[PAST_PRELOAD_INDEX].id;

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => heldUrls.has(url.toString()),
    async (route) => {
      await held;
      await route.continue();
    },
  );

  await gotoWall(page, WIDTH);

  const tiles = page.locator(".tile-image");
  const heldImage = page.locator(`[data-pin-id="${heldId}"] .tile-image`);

  // The rest of the wall reveals while that response has not been sent at all.
  // This is the whole assertion: a coordinated reveal — the natural
  // implementation, and one that looks fine on a fast connection — would fail
  // it, because nothing could reveal until the held image did.
  // Everything mounted except the held tile has revealed. Polled as a
  // *relationship* rather than against a precomputed count: the window narrows
  // a frame after hydration, so a threshold captured when the assertion is
  // built is taken from the server's forty rather than the window's twenty.
  await expect
    .poll(
      () =>
        tiles.evaluateAll(
          (images) =>
            images.filter(
              (image) => image.getAttribute("data-revealed") !== "true",
            ).length,
        ),
      {
        message: "the rest of the wall did not reveal while one image stalled",
      },
    )
    // At most one unrevealed tile, not exactly one. An exact count couples this
    // to the overscan: tiles mounted below the fold are `loading="lazy"` and may
    // not have revealed yet, so when M13 tunes the window this would fail with
    // "the rest of the wall did not reveal" while the real cause is elsewhere.
    // The held tile being the unrevealed one is asserted directly below.
    .toBeLessThanOrEqual(1);

  // The held one is still waiting, and its box is already the right shape — so
  // nothing moves when it finally arrives.
  await expect(heldImage).toHaveCount(1);
  const box = await heldImage.boundingBox();
  expect(box?.width).toBeGreaterThan(0);
  expect(box?.height).toBeGreaterThan(0);
  await expect(heldImage).toHaveAttribute("data-revealed", "false");

  // Then it arrives on its own, in the box that was always waiting for it.
  release();
  await expect(heldImage).toHaveAttribute("data-revealed", "true");
  expect(await heldImage.boundingBox()).toEqual(box);
});
