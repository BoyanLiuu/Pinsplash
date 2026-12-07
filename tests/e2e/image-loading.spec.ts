import { expect, test } from "@playwright/test";

import { EAGER_TILES } from "@/lib/images/preload";
import { AIC_ORIGIN, UNSPLASH_ORIGIN } from "@/lib/images/resolve-images";

import { gotoWall, mountedCount } from "./helpers/wall";

/**
 * Every image on the first screen actually loads — from both libraries.
 *
 * This spec exists because of a bug that shipped past everything else. M1
 * measured the museum's IIIF width ladder with `curl` and found 236, 400, 600
 * and 843 all answered `200`. In a browser all 39 artworks failed: their CDN
 * answers a request carrying a foreign `Referer` with `403 text/html`, and
 * Chrome blocks that as an opaque response (`net::ERR_BLOCKED_BY_ORB`). The
 * fixture was right, the ladder was right, the srcset was right, and every
 * artwork tile showed a Retry button.
 *
 * Nothing that measures geometry or counts requests could see it — the tiles
 * were all exactly where they belonged, which is why `first-paint-no-js` and
 * `hydration-no-shift` stayed green. Only decoding the bytes can.
 */

test("decodes an image from each source, with no blocked requests", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("requestfailed", (request) => {
    if (request.resourceType() === "image") {
      failures.push(`${request.failure()?.errorText} ${request.url()}`);
    }
  });

  await gotoWall(page, 1440);
  await page.waitForLoadState("networkidle");

  // `naturalWidth > 0` is the only honest test of an image: it means the bytes
  // arrived *and* decoded. `complete` alone is true for a failed image too.
  const loaded = await page.locator(".tile-image").evaluateAll((images) =>
    images.map((image) => {
      const img = image as HTMLImageElement;
      return {
        origin: new URL(img.currentSrc || img.src).origin,
        decoded: img.complete && img.naturalWidth > 0,
        src: img.currentSrc,
      };
    }),
  );

  // **Before anything else**: no tile has given up. A failed tile renders a
  // Retry button *instead of* its `<img>`, so an earlier version of this test —
  // which only looked at the `.tile-image` elements that existed — reported a
  // clean page while eight artworks showed Retry. Counting what is there cannot
  // see what is missing.
  await expect(page.getByRole("button", { name: /Retry/ })).toHaveCount(0);
  // One image per **mounted** tile. From M6 the wall holds a window rather than
  // the whole page, so the invariant is "every tile in the DOM has an image",
  // not "there are forty images".
  const mounted = await mountedCount(page);
  expect(loaded).toHaveLength(mounted);
  // And a floor, which the old `FIRST_PAGE_SIZE` comparison provided for free: a
  // window that collapsed to three tiles would satisfy the equality above while
  // the feed showed almost nothing.
  expect(mounted).toBeGreaterThanOrEqual(EAGER_TILES);

  // The eager tiles are the ones guaranteed to have been requested by now.
  const eager = loaded.slice(0, EAGER_TILES);
  const broken = eager.filter((image) => !image.decoded);
  expect(
    broken,
    `these first-screen images did not decode: ${JSON.stringify(broken, null, 1)}`,
  ).toEqual([]);

  expect(
    failures,
    `image requests the browser refused: ${failures.join("\n")}`,
  ).toEqual([]);

  // Both libraries are represented on the first screen, so a regression in
  // either source's URLs fails this rather than passing on the other's images.
  // From the module that builds the URLs, not from literals: M12 moves artworks
  // to our own CDN by changing one branch of `resolveImages`, and a spec with
  // its own copy of `www.artic.edu` would fail then — inside the image path,
  // for a change that is supposed to be one branch.
  const origins = new Set(loaded.map((image) => image.origin));
  expect(origins).toContain(UNSPLASH_ORIGIN);
  expect(origins).toContain(AIC_ORIGIN);
});

test("sends no referrer to either image origin", async ({ page }) => {
  // The attribute is load-bearing, not hygiene: the museum's CDN refuses a
  // request with a foreign `Referer`. Checked on the wire, because the attribute
  // being present in the DOM is not the same as the header being absent.
  const referrers = new Map<string, string | undefined>();
  page.on("request", (request) => {
    if (request.resourceType() !== "image") return;
    referrers.set(request.url(), request.headers()["referer"]);
  });

  await gotoWall(page, 1440);
  await page.waitForLoadState("networkidle");

  expect(referrers.size).toBeGreaterThan(0);
  const withReferrer = [...referrers].filter(([, referrer]) => referrer);
  expect(
    withReferrer,
    `these image requests carried a Referer: ${JSON.stringify(withReferrer)}`,
  ).toEqual([]);
});
