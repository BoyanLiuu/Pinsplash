import { expect, test } from "@playwright/test";

import { EAGER_TILES } from "@/lib/images/preload";
import { AIC_ORIGIN } from "@/lib/images/resolve-images";

import { gotoWall, imagesSettled } from "./helpers/wall";

/**
 * A preload must not make things worse.
 *
 * The one way `<link rel="preload">` backfires on an image is subtle and
 * invisible: if the preload's `imagesrcset` or `imagesizes` differs at all from
 * the `<img>`'s, the browser runs its selection algorithm twice, picks a
 * different rung each time, and downloads **both**. The page looks perfect. It
 * has simply doubled the bytes of its own first screen, which is the opposite of
 * what the preload was for (ARCHITECTURE §6.3).
 *
 * Counting requests per URL is the only way to see it, and it has to be done in
 * a real browser: the selection depends on the device pixel ratio and the
 * viewport, which no unit test has.
 */

test("downloads each of the first images exactly once", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "image") requested.push(request.url());
  });

  await gotoWall(page, 1200);
  await imagesSettled(page);

  const counts = new Map<string, number>();
  for (const url of requested) {
    counts.set(url, (counts.get(url) ?? 0) + 1);
  }

  const twice = [...counts].filter(([, count]) => count > 1);
  expect(
    twice,
    `these images were downloaded more than once: ${JSON.stringify(twice)}`,
  ).toEqual([]);
});

test("every preload matches the source it is for, attribute for attribute", async ({
  page,
}) => {
  // The direct version of the same check, which fails with a readable diff
  // rather than a request count. A browser whose cache hid the double download
  // would still fail this.
  //
  // **It compares against the element the browser will actually select from,
  // which is not always the `<img>`** — corrected at M12, when a review found
  // this guard had become inert for exactly the pins it most needed to cover.
  //
  // A published artwork renders `<picture><source type="image/avif">` over the
  // `<img>`, and its preload carries the AVIF `srcset` with `type="image/avif"`
  // so that a browser without AVIF skips it rather than downloading both
  // formats (see `preload.ts`). Compared against the `<img>`, that correct
  // markup reads as a mismatch — the preload names `.avif` URLs and the `<img>`
  // names `.webp` — so this test would have failed on correct code the moment
  // the first row was published, and passed meanwhile only because no fixture
  // row has a `cdn_key`.
  //
  // The property worth holding is unchanged: the preload and the element the
  // browser chooses from must offer the same `srcset` and the same `sizes`,
  // because together those are the whole of the selection input.
  await gotoWall(page, 1200);

  const { preloads, targets } = await page.evaluate(() => ({
    preloads: [
      ...document.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="image"]',
      ),
    ].map((link) => ({
      srcSet: link.getAttribute("imagesrcset"),
      sizes: link.getAttribute("imagesizes"),
      type: link.getAttribute("type"),
    })),
    targets: [
      ...document.querySelectorAll<HTMLImageElement>(".tile-image"),
    ].map((image) => {
      // The AVIF `<source>` when the tile has one, the `<img>` otherwise.
      const source = image
        .closest("picture")
        ?.querySelector('source[type="image/avif"]');
      return {
        srcSet: (source ?? image).getAttribute("srcset"),
        sizes: (source ?? image).getAttribute("sizes"),
        type: source ? "image/avif" : null,
      };
    }),
  }));

  expect(preloads).toHaveLength(EAGER_TILES);
  expect(preloads).toEqual(targets.slice(0, EAGER_TILES));
});

test("warms the image origin from the head, before any img", async ({
  request,
  baseURL,
}) => {
  // This is what replaced the `preconnect` links, and the reason they went: a
  // preload opens the connection to its own origin, and the preloads are the
  // first thing in the `<head>` — thousands of bytes before a `<link
  // rel="preconnect">` can be placed (see `app/layout.tsx`). So the property
  // worth holding is that **every origin the first screen needs is preloaded**,
  // and that all of it happens before the body's first `<img>`.
  //
  // What this catches: a first screen that preloads nothing, leaving the image
  // origin to pay for DNS and TLS when the body's first tile is parsed.
  //
  // **One origin, as of 9 December 2026.** This asserted two, because the
  // library was Unsplash photographs plus artworks and a first page drawn from
  // one source would have left the other cold. Museum-only makes that
  // impossible, and the remaining property — every origin the first screen
  // needs is preloaded, before any `<img>` — is the one that was always worth
  // holding.
  const html = await (await request.get(baseURL!)).text();

  const origins = new Set(
    [...html.matchAll(/imageSrcSet="(https:\/\/[^/]+)/g)].map(
      ([, origin]) => origin,
    ),
  );
  expect(origins).toEqual(new Set([AIC_ORIGIN]));

  const firstPreload = html.indexOf('as="image"');
  expect(firstPreload).toBeGreaterThan(-1);
  expect(firstPreload).toBeLessThan(html.indexOf("</head>"));
  expect(firstPreload).toBeLessThan(html.indexOf("<img"));
});
