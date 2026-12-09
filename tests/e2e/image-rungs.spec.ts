import { expect, test } from "@playwright/test";

import { photoHref } from "@/lib/feed/photo-href";
import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import { gotoWall, openOverlay } from "./helpers/wall";

/**
 * Every image picks the smallest rung that covers the box it is drawn in.
 *
 * **This milestone produced three `sizes` faults and the suite saw none of
 * them**, which is the argument for this file. `sizes` is a promise about the
 * rendered width, made before any CSS is applied, and the page looks identical
 * whether the promise is right or wildly wrong — only the bytes differ:
 *
 * 1. The overlay's related wall inherited the page-wide `TILE_SIZES` while
 *    sitting in a narrower panel: 40 of 40 tiles one rung over at every width
 *    from 1,400 px up, **2.5–3.8 MiB wasted per opening**.
 * 2. The first fix for that put `var(--pad)` in the expression, which `sizes`
 *    cannot resolve — so the entry was invalid, the browser fell back to
 *    `100vw`, and every thumbnail took the *top* rung: **7.85 MiB per opening**,
 *    11× over, and worse than the bug it replaced.
 * 3. The detail image's below-640 rule promised `100vw` while the image is drawn
 *    inside the page's padding: on a 375 px phone at 2× that crossed a rung,
 *    **189 KB per photo view**.
 *
 * `sizes.test.ts` catches the `var()` class in Node. This catches the rest,
 * which only a real layout can answer: it compares what the browser *chose*
 * against the smallest rung that covers `width × devicePixelRatio`.
 *
 * One rung of slack is allowed nowhere, and that is deliberate — the ladder's
 * steps are wide (236, 474, 736, 1080), so "one rung over" is roughly double the
 * bytes.
 */

/** The smallest rung that covers the drawn box, and what was actually chosen. */
type Chosen = { drawn: number; chose: number; ideal: number; url: string };

const chosenRungs = async (
  page: import("@playwright/test").Page,
  selector: string,
): Promise<Chosen[]> => {
  const all = await page.evaluate((query) => {
    const images = [...document.querySelectorAll<HTMLImageElement>(query)];
    return images.map((img) => {
      const drawn = img.getBoundingClientRect().width;
      const rungs = img.srcset
        .split(",")
        .map((entry) => Number(entry.trim().split(" ")[1]?.replace("w", "")))
        .filter(Boolean)
        .sort((a, b) => a - b);
      const needed = drawn * window.devicePixelRatio;
      /**
       * The width the browser chose, from whichever URL shape served it.
       *
       * **Two shapes, and reading only one is how this spec came to measure
       * nothing.** Unsplash put the width in a query parameter (`?w=474`); the
       * museum's IIIF server puts it in the path (`/full/400,/0/default.jpg`).
       * After the library became artwork-only, `w=` matched nothing, every
       * entry parsed as 0, the filter below dropped all of them and the failure
       * read as "no feed tiles were measurable" — which sounds like a layout
       * bug and is a parser that had gone out of date.
       */
      const chose = Number(
        /[?&]w=(\d+)/.exec(img.currentSrc)?.[1] ??
          /\/full\/(\d+),/.exec(img.currentSrc)?.[1] ??
          0,
      );

      return {
        drawn: Math.round(drawn),
        chose,
        ideal: rungs.find((rung) => rung >= needed) ?? rungs[rungs.length - 1],
        url: img.currentSrc,
      };
    });
  }, selector);

  // Only images that have actually loaded and been laid out can be judged.
  return all.filter((entry) => entry.chose > 0 && entry.drawn > 0);
};

/**
 * @param alreadyLoaded URLs the page has fetched elsewhere, which are exempt.
 *
 * **Not every larger rung is waste.** Some of the overlay's forty related pins
 * are also in the feed behind it, where the tiles are wider — so the browser
 * already holds a *bigger* file and reuses it rather than fetching a smaller
 * one. That is the right call and nothing to fix, so a tile whose chosen URL the
 * page had already *requested* is skipped.
 *
 * "Requested", not "is some mounted tile's `currentSrc`": the first version
 * exempted the latter and three tiles still failed, because the feed also
 * **preloads** ten images in the head whose URLs belong to no mounted tile once
 * the window has moved. Watching the network is the exemption that matches what
 * the browser's cache actually holds.
 */
const expectIdeal = (
  rungs: Chosen[],
  what: string,
  alreadyLoaded: Set<string> = new Set(),
) => {
  expect(rungs.length, `no ${what} were measurable`).toBeGreaterThan(0);
  const over = rungs.filter(
    (entry) => entry.chose !== entry.ideal && !alreadyLoaded.has(entry.url),
  );
  expect(
    over.map((e) => `drawn ${e.drawn} chose ${e.chose} ideal ${e.ideal}`),
    `${over.length} of ${rungs.length} ${what} did not pick the ideal rung`,
  ).toEqual([]);
};

// 1400 is the width the related-wall fault appeared at and below which it was
// invisible: the overlay's panel stops growing while the column count rises.
for (const width of [1200, 1440, 1600]) {
  test(`the feed's tiles pick the ideal rung at ${width} px`, async ({
    page,
  }) => {
    await gotoWall(page, width);
    expectIdeal(
      await chosenRungs(page, '[data-wall="feed"] img'),
      "feed tiles",
    );
  });

  test(`the overlay's related tiles pick the ideal rung at ${width} px`, async ({
    page,
  }) => {
    // Every image URL the page fetches, from before the first byte: anything
    // already in the cache when the overlay opens is exempt.
    const requested = new Set<string>();
    page.on("request", (request) => {
      if (request.resourceType() === "image") requested.add(request.url());
    });

    await gotoWall(page, width);
    const beforeOverlay = new Set(requested);
    await openOverlay(page);
    // The related wall loads all forty on open — Chromium's lazy distance
    // covers the whole panel — so they are all measurable here.
    await expect
      .poll(
        async () =>
          (await chosenRungs(page, '[data-wall="related"] img')).length,
      )
      .toBeGreaterThan(20);
    expectIdeal(
      await chosenRungs(page, '[data-wall="related"] img'),
      "related tiles",
      beforeOverlay,
    );
  });
}

test("the detail image picks the ideal rung on a phone", async ({
  browser,
}) => {
  /**
   * **At a 2× device pixel ratio, which is where the bug lived.** A 375 px
   * viewport draws the image 351 px wide inside the page's padding; the first
   * version of `detailSizes` promised the full `100vw`, and 375 × 2 = 750 needs
   * the 1,080 px file while 351 × 2 = 702 does not. Measured: 189 KB wasted for
   * a portrait, 75 KB for a landscape, on both routes.
   *
   * Its own context because `deviceScaleFactor` can only be set when a context
   * is created — and at the default 1× this test passes with the bug in place,
   * which is how the first version of it was useless.
   */
  const context = await browser.newContext({
    viewport: { width: 375, height: 844 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  // From the fixture rather than written out: the hand-written id was an
  // Unsplash one and died with the pivot to museum-only.
  await page.goto(photoHref(FIXTURE_PINS[0].id));

  await expect(page.locator("article img").first()).toBeVisible();
  await expect
    .poll(async () => (await chosenRungs(page, "article img")).length)
    .toBeGreaterThan(0);
  expectIdeal(await chosenRungs(page, "article img"), "detail images");

  await context.close();
});
