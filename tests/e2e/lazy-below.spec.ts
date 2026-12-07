import { expect, test } from "@playwright/test";

import { EAGER_TILES } from "@/lib/images/preload";

import { expectDecoded, gotoWall } from "./helpers/wall";

/**
 * Which tiles load eagerly, and which wait.
 *
 * **Measured first, and the measurement changed the test.** The plan asked for
 * "on load at 1440 × 900, no image more than 2 viewports below the screen is
 * requested". That test fails — and the code is right. Chromium in this
 * environment starts deferring only somewhere between 2256 px and 4256 px below
 * the fold (probed directly, an image at a fixed offset on an otherwise empty
 * page), and the whole 40-tile wall is **3800 px tall at 390 px wide**. Every
 * tile is inside Chromium's load distance, so it loads all 40 — exactly as
 * `loading="lazy"` permits, since the attribute is a hint about distance, not a
 * promise about viewports.
 *
 * So a behavioural "this image was not requested" test at this page size would
 * be asserting Chromium's threshold, not our code, and it would start passing
 * for the wrong reason the moment that threshold changed. What is left is the
 * part that is ours:
 *
 * - the **contract**: the first `EAGER_TILES` are eager and every later tile is
 *   lazy, which is the thing a refactor can silently drop;
 * - the **other half of lazy**: that a deferred image does eventually load, so
 *   "lazy" cannot quietly become "never".
 *
 * **M5 is where deferral becomes observable** — a second page puts tiles well
 * past 4000 px — and that is where the request-counting test belongs.
 */

test("marks the first tiles eager and every later tile lazy", async ({
  request,
  baseURL,
}) => {
  // From the response body, not a browser. The attribute is in the server's
  // HTML verbatim, and launching a context to read it cost a navigation and
  // ~383 KiB of real image traffic to two CDNs for every run.
  const html = await (await request.get(baseURL!)).text();
  const loading = [...html.matchAll(/<img[^>]*?loading="(\w+)"/g)].map(
    ([, value]) => value,
  );

  // Eager for the tiles that are on screen anyway and already preloaded; lazy
  // for the rest, which is most of a long wall. Both halves asserted, because
  // "all eager" and "all lazy" are each one wrong character away.
  expect(loading.slice(0, EAGER_TILES)).toEqual(
    Array(EAGER_TILES).fill("eager"),
  );
  const rest = loading.slice(EAGER_TILES);
  expect(rest.length).toBeGreaterThan(0);
  expect(rest).toEqual(Array(rest.length).fill("lazy"));
});

test("a lazy image still loads when the reader reaches it", async ({
  page,
}) => {
  // "Lazy" must mean later, not never. A broken `IntersectionObserver`-style
  // regression — or a tile that never enters the viewport because of a layout
  // bug — looks exactly like a slow network, which is why this is worth a test
  // of its own even though the one above passes.
  await gotoWall(page, 390);

  const last = page.locator(".tile-image").last();
  await last.scrollIntoViewIfNeeded();

  await expectDecoded(
    last,
    "the last tile's image never decoded after scrolling to it",
  );
});
