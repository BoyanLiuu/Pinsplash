import { expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";

import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { EAGER_TILES } from "@/lib/images/preload";
import { variantUrls } from "@/lib/images/srcset";
import { getFeedPage } from "@/lib/server/feed-service";

import { BASE_COLUMNS, COLUMN_BREAKPOINTS } from "@/lib/masonry/breakpoints";
import type { ColumnCount } from "@/lib/masonry/breakpoints";

import { CHROME_USER_AGENT } from "./user-agent";

/**
 * What every spec that measures the wall needs, in one place.
 *
 * Three specs had grown their own copy of "open the feed at a width" and "read
 * every tile's box relative to the container". The `.masonry` / `.masonry-tile`
 * selectors and the frame-relative arithmetic are the part that must not drift:
 * M6 will almost certainly wrap or rename the tile element, and a copy that was
 * missed does not throw — it silently reports viewport-relative coordinates,
 * which near the top of the page look entirely plausible.
 */

/**
 * One viewport width per column count, derived from the breakpoint table.
 *
 * Each breakpoint's own `minWidth` rather than a width chosen from the middle of
 * its range: a boundary is where an off-by-one in the comparison shows, and
 * deriving the list means moving a breakpoint moves the test with it. 375 px for
 * the base count, which is a phone and is below every breakpoint.
 */
export const WIDTH_PER_COLUMN_COUNT: readonly {
  width: number;
  columns: ColumnCount;
}[] = [
  { width: 375, columns: BASE_COLUMNS },
  ...COLUMN_BREAKPOINTS.map(({ minWidth, columns }) => ({
    width: minWidth,
    columns,
  })),
];

/** The height every spec uses; only the width decides the column count. */
export const VIEWPORT_HEIGHT = 900;

/**
 * The feed, in its own context, at a width, with scripts on or off.
 *
 * Its own context rather than the shared `page` fixture because
 * `javaScriptEnabled` can only be set when the context is created. The caller
 * closes it — Playwright would at the end of the test anyway, but a context per
 * measurement adds up.
 */
export const openWall = async (
  browser: Browser,
  baseURL: string,
  { width, javaScriptEnabled }: { width: number; javaScriptEnabled: boolean },
) => {
  const context = await browser.newContext({
    javaScriptEnabled,
    viewport: { width, height: VIEWPORT_HEIGHT },
    // `browser.newContext` does not inherit the project's `use` options, so the
    // user-agent has to be set here too — without it the museum's CDN refuses
    // every artwork image. See `helpers/user-agent.ts`.
    userAgent: CHROME_USER_AGENT,
  });
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await page.locator(".masonry-tile").first().waitFor();
  return { context, page };
};

export type WallMeasurement = {
  containerWidth: number;
  containerHeight: number;
  tiles: {
    href: string | null;
    left: number;
    top: number;
    width: number;
    height: number;
  }[];
};

/**
 * Every tile's box relative to the container, unrounded.
 *
 * Relative to `.masonry` rather than the viewport, because the page's padding
 * and the rail change with the width and the layout's own numbers do not. One
 * `evaluate` for the whole wall: forty round trips would be forty serialisations
 * of the same list.
 */
export const measureWall = (page: Page): Promise<WallMeasurement> =>
  page.evaluate(() => {
    const frame = document.querySelector(".masonry")!.getBoundingClientRect();
    return {
      containerWidth: frame.width,
      containerHeight: frame.height,
      tiles: [...document.querySelectorAll(".masonry-tile")].map((tile) => {
        const box = tile.getBoundingClientRect();
        return {
          // The tile is the positioned box; the link is the child stretched
          // across it, because a failed image puts a button beside the link.
          // By class, not by `a`: the class is the name this project owns, and
          // M8's overlay may well put another anchor in a tile.
          href: tile.querySelector(".tile-link")?.getAttribute("href") ?? null,
          left: box.left - frame.left,
          top: box.top - frame.top,
          width: box.width,
          height: box.height,
        };
      }),
    };
  });

/**
 * A pixel and a half of slack.
 *
 * The browser lays out on fractional pixels and `getBoundingClientRect` reports
 * them, while `calc()` and a test's own multiplication round at different
 * points. A whole pixel cannot hide a wrong column — columns are hundreds of
 * pixels apart. `playwright.config.ts` notes that M13 adds Firefox and WebKit
 * for exactly this geometry check, and their subpixel rounding is the most
 * likely reason this number ever changes; it is one named constant so that
 * change is one edit.
 */
export const expectPixels = (actual: number, expected: number, label: string) =>
  expect(
    Math.abs(actual - expected),
    `${label}: ${actual} vs ${expected}`,
  ).toBeLessThan(1.5);

/** The first page the server rendered, read through the same service it used. */
export const firstPage = () =>
  getFeedPage({ kind: "home" }, null, FIRST_PAGE_SIZE);

/**
 * A tile the preloads do not cover, for specs that stall or break one image.
 *
 * Derived from `EAGER_TILES`, not written as `12`, because two specs had their
 * own copy of the number and their own copy of the reason. Measured: stalling a
 * *preloaded* tile's request leaves that `<img>` reporting `complete` with a
 * non-zero `naturalWidth` in Chromium even though no bytes have arrived, so its
 * pending state cannot be observed from the page. It makes no visible difference
 * — a revealed `<img>` with no image looks exactly like an unrevealed one, the
 * tile's own colour either way — but it cannot be asserted on.
 */
export const PAST_PRELOAD_INDEX = EAGER_TILES + 2;

/**
 * Every URL one tile could ask for.
 *
 * All of them, not the narrowest rung's: a IIIF URL puts the width **in the
 * path** (`/full/400,/0/default.jpg`), so matching one rung would miss whichever
 * the browser chose for an artwork. Taken from the production module that
 * renders `srcset`, so the set cannot drift from what the page can request.
 */
export const tileUrls = async (index: number): Promise<Set<string>> => {
  const { pins } = await firstPage();
  return new Set(variantUrls(pins[index].images));
};

/**
 * Did this image's bytes arrive **and** decode?
 *
 * `naturalWidth > 0` is the honest test. `complete` alone is true for a failed
 * image too, which is exactly how the museum's 403s went unnoticed — the
 * elements were all "complete". Three specs had their own copy of this
 * predicate and only one carried the reason.
 */
export const isDecoded = (image: Locator) =>
  image.evaluate((element) => {
    const img = element as HTMLImageElement;
    return img.complete && img.naturalWidth > 0;
  });

export const expectDecoded = (image: Locator, message: string) =>
  expect.poll(() => isDecoded(image), { message }).toBe(true);

/**
 * The wall on the shared `page` fixture, at a width.
 *
 * A sibling of `openWall` rather than a replacement: `openWall` builds its own
 * context, which is the only way to set `javaScriptEnabled`, and it returns
 * after navigating. A spec that must attach `page.route` or a `request` listener
 * *before* navigation cannot use it — and those specs were each writing the
 * three lines themselves, three of them with no wait for the wall at all.
 */
export const gotoWall = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
  await page.goto("/");
  await page.locator(".masonry-tile").first().waitFor();
};
