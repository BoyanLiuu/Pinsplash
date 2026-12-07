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
export const gotoWall = async (
  page: Page,
  width: number,
  { path = "/", height = VIEWPORT_HEIGHT } = {},
) => {
  await page.setViewportSize({ width, height });
  await page.goto(path);
  await page.locator(".masonry-tile").first().waitFor();
};

/**
 * The three rows below the wall, by data attribute rather than by prose.
 *
 * Matching the sentence — `/everything in the library/i` — put the end-of-feed
 * copy in four files, and one of them failed *silently and slowly*:
 * `appendUntil` polls for it, so a reworded sentence would never match and every
 * round would burn the full timeout before giving up, turning an end-of-feed
 * assertion into a slow pass. `data-feed-end` cannot be reworded by accident.
 *
 * The end marker also has two sentences — the library's and a search's — which
 * is why `appendUntil` could not match on either one alone.
 */
export const feedEnd = (page: Page) => page.locator("[data-feed-end]");
export const feedLoading = (page: Page) => page.locator("[data-feed-loading]");
export const feedError = (page: Page) => page.locator("[data-feed-error]");

/** Every `/api/feed` URL the page asks for, in order, from before navigation. */
export const watchFeedRequests = (page: Page): string[] => {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/feed")) urls.push(request.url());
  });
  return urls;
};

/** Scroll to the bottom of the document. */
export const scrollToBottom = (page: Page) =>
  page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

/**
 * Scroll until the feed holds at least `minTiles`, or it genuinely ends.
 *
 * One scroll to the bottom appends one page: the sentinel has to be crossed
 * *again* after that page lands, and the content that moves it is the content
 * that just arrived. Each round therefore waits for the count to actually grow
 * rather than for a fixed delay — a 250 ms wait stopped at 56 tiles and reported
 * it as the end of the feed.
 *
 * Returns the count it reached, so a caller can assert on it instead of assuming.
 */
export const appendUntil = async (
  page: Page,
  minTiles: number,
): Promise<number> => {
  const tiles = page.locator(".masonry-tile");
  const ended = feedEnd(page);

  let count = await tiles.count();
  while (count < minTiles) {
    if (await ended.isVisible()) break;
    await scrollToBottom(page);
    try {
      await expect
        .poll(() => tiles.count(), { timeout: 5000 })
        .toBeGreaterThan(count);
    } catch {
      // No growth in five seconds and no end-of-feed marker: something is
      // wrong, and the caller's assertion on the returned count is where it
      // should surface.
      break;
    }
    count = await tiles.count();
  }
  return count;
};

/**
 * Wait two animation frames.
 *
 * For asserting that something has *not* happened after hydration, where
 * `waitForLoadState("networkidle")` costs its own 500 ms idle window and
 * observes nothing a frame would not — measured at 480-502 ms per call against
 * a production build whose images were already done.
 */
export const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

/**
 * Latch whether the loading row ever reaches the reader's **viewport**.
 *
 * Install before navigating. Three corrections are baked into this, each found
 * by the previous version being wrong:
 *
 * 1. **Latched, not sampled.** Polling `isVisible()` on a 250 ms clock misses a
 *    row that flashes for one frame — which is exactly the case worth catching —
 *    and costs the interval times the step count.
 * 2. **The added nodes, not the live DOM.** Observer callbacks are batched, so a
 *    row added and removed inside one batch is already gone when the callback
 *    runs. The records still hold it.
 * 3. **In the viewport, not merely in the DOM.** Playwright's `isVisible()` means
 *    "present and not hidden", and the row lives at the *end of the wall* — 1.5
 *    viewports below the fold when a healthy connection is fetching ahead. It
 *    enters the DOM on every single append, fast or slow. What §6.5 actually
 *    claims is that the **reader** never meets it, so an `IntersectionObserver`
 *    is the right instrument and a `MutationObserver` alone measures the wrong
 *    thing.
 */
export const latchLoadingRow = async (page: Page) => {
  await page.addInitScript(() => {
    const target = window as unknown as { __sawLoading?: boolean };
    target.__sawLoading = false;

    const SELECTOR = "[data-feed-loading]";
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) target.__sawLoading = true;
      }
    });

    const watch = (node: Node) => {
      if (!(node instanceof Element)) return;
      const row = node.matches(SELECTOR) ? node : node.querySelector(SELECTOR);
      if (row) seen.observe(row);
    };

    // `document`, not `document.documentElement`: an init script runs before the
    // document has an element, and `observe` throws "parameter 1 is not of type
    // 'Node'" — which surfaces only as a page error, so the latch silently never
    // fires and the test reads as a pass.
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) watch(node);
      }
    }).observe(document, { childList: true, subtree: true });
  });

  return () =>
    page.evaluate(
      () =>
        (window as unknown as { __sawLoading?: boolean }).__sawLoading === true,
    );
};
