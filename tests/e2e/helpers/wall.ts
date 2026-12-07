import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

import { BASE_COLUMNS, COLUMN_BREAKPOINTS } from "@/lib/masonry/breakpoints";
import type { ColumnCount } from "@/lib/masonry/breakpoints";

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
          href: tile.getAttribute("href"),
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
