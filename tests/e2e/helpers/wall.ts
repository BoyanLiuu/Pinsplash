import { expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";

import {
  FIRST_PAGE_SIZE,
  MAX_PAGE_SIZE,
  feedPageResponseSchema,
} from "@/lib/feed/schema";
import type { FeedPageResponse } from "@/lib/feed/schema";
import { EAGER_TILES } from "@/lib/images/preload";
import { variantUrls } from "@/lib/images/srcset";

import { ORIGIN } from "./origin";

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
  {
    width,
    javaScriptEnabled,
    path = "/",
  }: { width: number; javaScriptEnabled: boolean; path?: string },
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
  await page.goto(`${baseURL}${path}`);
  if (javaScriptEnabled) await waitForWall(page);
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
  wall(page).evaluate((element) => {
    // From the element the locator found, not a fresh `document.querySelector`:
    // M8's overlay puts a second `.masonry` on the page for related images, and
    // the retained DOM of a previous route can hold a third.
    const frame = element.getBoundingClientRect();
    return {
      containerWidth: frame.width,
      containerHeight: frame.height,
      tiles: [...element.querySelectorAll(".masonry-tile")].map((tile) => {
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

/**
 * The first page the server rendered — asked of the server itself.
 *
 * **It used to call `getFeedPage` in this process**, which was free while the
 * library was a committed fixture. From M10 the service opens a Prisma client,
 * and importing that here breaks twice over: Playwright's CJS loader rejects
 * the generated client (`Cannot use 'import.meta' outside a module`), and six
 * workers would each hold a pool against a pooler that allows fifteen
 * connections for the whole Supabase project.
 *
 * Asking `/api/feed` is also the better question. The route and the page share
 * one service and one `{ kind: "home" }` query, so the answer is the same rows
 * in the same order — but it is the *running build* answering, which is what an
 * end-to-end spec is for, and the response is parsed with the schema the browser
 * parses it with.
 *
 * Memoised per worker: four specs ask, several of them twice, and the order is
 * fixed for the life of the server.
 */
let cachedFirstPage: Promise<FeedPageResponse> | null = null;

export const firstPage = () => {
  cachedFirstPage ??= feedRequest(`size=${FIRST_PAGE_SIZE}`);
  return cachedFirstPage;
};

/** One `/api/feed` page, parsed with the schema the browser parses it with. */
const feedRequest = async (query: string): Promise<FeedPageResponse> => {
  const response = await fetch(`${ORIGIN}/api/feed?${query}`);
  if (!response.ok) {
    throw new Error(`/api/feed?${query} answered ${response.status}`);
  }
  return feedPageResponseSchema.parse(await response.json());
};

/**
 * Every pin of a feed, in order, read from the running server.
 *
 * **For the specs that need a feed's real size**, which until M10 was
 * `FIXTURE_PINS.length`. The library is 2,582 artworks now and re-seeding moves
 * every count, so a number written into a spec is a number that will be wrong.
 *
 * Memoised per query per worker: three specs ask for the same topic's total and
 * the order is fixed for the life of the server.
 */
const cachedFeeds = new Map<string, Promise<readonly string[]>>();

export const feedIds = (query: string): Promise<readonly string[]> => {
  const cached = cachedFeeds.get(query);
  if (cached) return cached;

  const walk = (async () => {
    const ids: string[] = [];
    let cursor: string | null = null;
    // 2,582 rows at the 50-row cap is 52 requests; the bound is well clear of
    // that and still fails rather than hanging if a cursor stops advancing.
    for (let request = 0; request < 80; request += 1) {
      const body = await feedRequest(
        `${query}&size=${MAX_PAGE_SIZE}${
          cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
        }`,
      );
      ids.push(...body.pins.map((pin) => pin.id));
      cursor = body.pagination.nextCursor;
      if (!cursor) return ids;
    }
    throw new Error(`the feed ${query} never reported its end`);
  })();

  cachedFeeds.set(query, walk);
  return walk;
};

/** How many artworks a feed holds, per the server. */
export const feedTotal = async (query: string) => (await feedIds(query)).length;

/**
 * The count a search page puts beside its heading.
 *
 * **The honest way to compare two searches.** Counting mounted tiles compares
 * *windows*, not results: from M6 the wall mounts about forty tiles whatever the
 * feed holds, so a 355-row search and an 86-row one both mount a full window and
 * the comparison reports whichever happened to pack more tiles into the
 * viewport. This reads `countFeed`'s own number, which is the thing the reader
 * is being told.
 */
export const resultCount = async (page: Page) => {
  const text = await page
    .getByText(/^[\d,]+ artworks?$/)
    .first()
    .innerText();
  return Number(text.replace(/[^0-9]/g, ""));
};

/**
 * The server's own record of specific pins, by id.
 *
 * **This replaced four `new Map(FIXTURE_PINS.map(…))` lookups.** A tile does not
 * carry its tags or its orientation in the DOM — adding attributes just so a
 * test could read them would be a worse answer than looking the ids up — and
 * the fixture stopped being the library at M10, so a mounted id was simply
 * absent from the map and every tile read as "from another topic".
 *
 * `kind=ids` is the feed built for exactly this question. Chunked at the page
 * cap because the mount budget (56) is above it.
 */
export const pinsById = async (ids: readonly string[]) => {
  const found = new Map<string, FeedPageResponse["pins"][number]>();
  for (let at = 0; at < ids.length; at += MAX_PAGE_SIZE) {
    const chunk = ids.slice(at, at + MAX_PAGE_SIZE);
    const body = await feedRequest(
      `kind=ids&ids=${chunk.map(encodeURIComponent).join(",")}&size=${chunk.length}`,
    );
    for (const pin of body.pins) found.set(pin.id, pin);
  }
  return found;
};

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
const isDecodedImage = (image: Locator) =>
  image.evaluate((element) => {
    const img = element as HTMLImageElement;
    return img.complete && img.naturalWidth > 0;
  });

export const expectDecoded = (image: Locator, message: string) =>
  expect.poll(() => isDecodedImage(image), { message }).toBe(true);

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
  await waitForWall(page);
};

/**
 * The three rows below the wall, by data attribute rather than by prose.
 *
 * Matching the sentence — `/everything in the library/i` — put the end-of-feed
 * copy in four files, and one of them failed *silently and slowly*:
 * `appendToEnd` polls for it, so a reworded sentence would never match and every
 * round would burn the full timeout before giving up, turning an end-of-feed
 * assertion into a slow pass. `data-feed-end` cannot be reworded by accident.
 *
 * The end marker also has two sentences — the library's and a search's — which
 * is why `appendUntil` could not match on either one alone.
 */
/**
 * Wait for the visible wall to have a tile.
 *
 * Scoped through `wall`, so it cannot be satisfied by the DOM Next retains
 * behind a client-side navigation — the previous feed's tiles are still in the
 * document and still match `.masonry-tile`, so an unscoped wait returns
 * immediately after a tab click and the assertions that follow race the new
 * wall.
 */
export const waitForWall = (page: Page) =>
  wall(page).locator(".masonry-tile").first().waitFor();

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
 * How many tiles are in the DOM right now.
 *
 * **Not the feed's size.** From M6 the wall mounts only a window of about forty
 * tiles whatever the feed's depth, so a spec that wants "how big is the feed"
 * wants `feedSetSize` or `wallHeight` instead — several specs asserted
 * `count === FIRST_PAGE_SIZE` and had to be corrected when windowing landed.
 */
/**
 * The wall the reader is looking at, and **not the one Next kept behind it**.
 *
 * Measured, after a tab-switch spec read 44 mounted tiles in a 26-pin feed and
 * 17 of them belonged to other topics: Next retains the outgoing page's DOM
 * across a client-side navigation — zero-sized and out of the accessibility
 * tree, so Back can restore it instantly — which means a *document-wide*
 * `.masonry-tile` or `[data-pin-id]` query counts the previous feed's tiles as
 * well as this one's. That read as a stale-generation bug for a while; it is an
 * artifact of the instrument.
 *
 * So every "what is mounted" helper below is scoped through here. `:visible`
 * is what excludes the retained wall, which has no box at all, and
 * `data-wall="feed"` is what excludes the *related* wall M8 puts inside the
 * photo overlay — a second real, visible `role="list"` of tiles on the same
 * screen. Neither DOM order nor the accessible label would do: order is the
 * dependency the feed sentinel and the topic tab were just fixed for, and the
 * label is copy.
 *
 * **No blanket guard test over the specs**, which was considered: a rule that
 * forbade a bare `.masonry-tile` locator in a spec would flag 14 call sites of
 * which 12 are safe, because they follow a full `goto` and there is no retained
 * page to confuse them. A guard that is wrong 12 times out of 14 gets silenced,
 * so the hazard is handled where it bites — anything run after a *client-side*
 * navigation goes through `waitForWall` or a helper below.
 */
export const wall = (page: Page) => page.locator('[data-wall="feed"]:visible');

export const mountedCount = (page: Page) =>
  wall(page).locator(".masonry-tile").count();

/**
 * The wall's full height in pixels.
 *
 * Set explicitly from the layout and kept at the tallest column's extent even
 * when tiles unmount, which is what keeps the scrollbar honest (§6.2) — and what
 * makes it the right proxy for "the feed grew" or "the feed still has its
 * pages".
 */
export const wallHeight = (page: Page) =>
  wall(page).evaluate((element) => element.getBoundingClientRect().height);

/**
 * `aria-setsize` as the mounted tiles report it: the feed's total, or `-1` while
 * pages are still arriving.
 */
const feedSetSizeOf = async (page: Page) => {
  const value = await wall(page)
    .locator(".masonry-tile")
    .first()
    .getAttribute("aria-setsize");
  return Number(value);
};

/**
 * Scroll to the very end of the feed, returning its total size.
 *
 * Each round waits for the wall to actually grow rather than for a fixed delay —
 * a 250 ms wait stopped early and reported it as the end of the feed. Growth is
 * measured by **height**, not by mounted tiles: from M6 the mounted count is a
 * window and stops changing long before the feed does.
 */
export const appendToEnd = async (page: Page): Promise<number> => {
  const ended = feedEnd(page);

  let height = await wallHeight(page);
  for (let round = 0; round < 40; round += 1) {
    if (await ended.isVisible()) break;
    await scrollToBottom(page);
    try {
      await expect
        .poll(() => wallHeight(page), { timeout: 5000 })
        .toBeGreaterThan(height);
    } catch {
      // No growth in five seconds and no end marker: something is wrong, and the
      // caller's assertion on the returned size is where it should surface.
      break;
    }
    height = await wallHeight(page);
  }
  return feedSetSizeOf(page);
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

/**
 * The mounted DOM budget (ARCHITECTURE §6.2).
 *
 * Here rather than in `dom-budget.spec.ts`, because two specs assert it and the
 * second had a bare `50` with none of the reasoning. `PAST_PRELOAD_INDEX` above
 * was extracted for exactly that reason. The measurements behind the number are
 * in `dom-budget.spec.ts`'s header; M13 is where §6.2's overscan is tuned, and
 * this is the constant that moves with it.
 *
 * **56 → 64 on 9 December 2026, and the mechanism did not change.** The number
 * is a calibration against how *tall the tiles are*, which the museum library
 * moved: a wide artwork clamps to 0.42 of its column width (`clamp.ts`), so more
 * tiles fit the band than a stock-photograph fixture put there. Re-measured over
 * 21 depths of a fully loaded topic feed — worst case 32 at 390 px, 52 at 1024,
 * **60 at 1440**, 56 at 1600, 48 at 1920 — and 64 is that worst case plus the
 * same four tiles of headroom the previous calibration carried.
 *
 * It is still the guard it was: the property is that the count is bounded by the
 * visible band and does not grow with the feed, and 345 tiles with
 * virtualisation off is 345.
 */
export const MOUNT_BUDGET = 64;

/** The window's overscan, so a spec can say why the budget is what it is. */

/** Every mounted tile's box keyed by `href`, rounded to whole pixels. */
export const boxesByHref = async (page: Page) =>
  new Map(
    (await measureWall(page)).tiles.map(
      ({ href, left, top, width, height }) => [
        href,
        {
          left: Math.round(left),
          top: Math.round(top),
          width: Math.round(width),
          height: Math.round(height),
        },
      ],
    ),
  );

/** Which pin holds keyboard focus, or `null`. */
export const focusedPin = (page: Page) =>
  page.evaluate(
    () =>
      document.activeElement
        ?.closest("[data-pin-id]")
        ?.getAttribute("data-pin-id") ?? null,
  );

/** Every mounted tile's `aria-posinset`, in DOM order. */
export const mountedPositions = (page: Page) =>
  wall(page)
    .locator(".masonry-tile")
    .evaluateAll((tiles) =>
      tiles.map((tile) => Number(tile.getAttribute("aria-posinset"))),
    );

/** Is a given feed position mounted right now? */
export const isMounted = async (page: Page, position: number) =>
  (await wall(page).locator(`[aria-posinset="${position}"]`).count()) > 0;

/**
 * Scroll to a fraction of the wall's height and **wait for the window to move**.
 *
 * The waiting is the point. `settle` is two animation frames, and its own doc
 * says it is for asserting something has *not* happened — but the window update
 * is rAF → `setState` → React's scheduler, which can land later. Every
 * assertion built on `settle` as a positive wait was shaped so a stale read
 * passes: "at or under the budget", "the list is sorted", "the pinned tile is
 * still mounted" are all trivially true of a window that has not moved.
 *
 * The signal is **the mounted set settling**, which took four attempts to get
 * right. The first three looked for a *change*:
 *
 * - "the first mounted position has left" fails for a small scroll, because
 *   overscan keeps it mounted — and it is *defeated by the thing under test* in
 *   `focus-kept.spec.ts`, where position 1 is deliberately pinned.
 * - "the trailing edge moved" fails near the bottom of the feed, where the last
 *   tile stays in the window however far the reader scrolls.
 * - The whole set covers both ends: near the top the trailing edge moves, near
 *   the bottom the leading one does.
 *
 * And if the browser clamped the scroll to where it already was, nothing can
 * move and there is nothing to wait for.
 */
export const scrollToFraction = async (page: Page, fraction: number) => {
  const windowSignature = async () => (await mountedPositions(page)).join(",");

  const height = await wallHeight(page);
  const moved = await page.evaluate((y) => {
    const was = window.scrollY;
    window.scrollTo(0, y);
    // The browser clamps a target past the end of the document, so near the
    // bottom two different fractions land on the same position — and then the
    // window cannot move and there is nothing to wait for. Waiting anyway is how
    // the last two steps of a sweep timed out.
    return Math.abs(window.scrollY - was) > 1;
  }, height * fraction);
  if (!moved) return;

  /**
   * **Settled, not changed** — and the fourth attempt is the one that holds.
   *
   * Requiring the set to *change* was right while tiles were photographs: a
   * 1/20 step moved the page further than the overscan, so the window always
   * moved. The artwork library broke that assumption rather than the code —
   * paintings are taller, so at 1440 px a 643 px step can land entirely inside
   * the overscan and the window is legitimately identical. Measured: at 1/20 the
   * first mounted id was unchanged while the mounted count went 28 → 40, which
   * is virtualisation working, and the old wait failed it.
   *
   * So the wait is for the window to *stop moving*: two identical samples in a
   * row after a scroll that really moved the page. That still rules out the
   * failure this existed to prevent — sampling a window that has not been
   * recomputed yet, which passes a budget assertion for free — because an
   * un-recomputed window is still settling and the first sample differs from
   * the second.
   */
  // **A frame first, then stability** — and both halves are load-bearing.
  // Waiting only for stability can return before the virtualiser has run at
  // all: two samples of the *old* window match, and the caller then measures a
  // window that does not belong to this scroll position. That is the trap the
  // "changed" version avoided by construction, and the one `focus-kept` caught
  // within minutes of this helper being rewritten. The virtualiser recomputes on
  // a frame, so giving it two guarantees it has had the chance.
  await settle(page);

  let previous = await windowSignature();
  await expect
    .poll(
      async () => {
        const current = await windowSignature();
        const stable = current === previous && current !== "";
        previous = current;
        return stable;
      },
      {
        intervals: [100, 100, 150, 200, 300, 500],
        message: "the window never settled after a scroll that moved the page",
      },
    )
    .toBe(true);
};

/** Every mounted tile's pin id, in DOM order. */
export const mountedPinIds = (page: Page) =>
  wall(page)
    .locator("[data-pin-id]")
    .evaluateAll((tiles) =>
      tiles.map((tile) => tile.getAttribute("data-pin-id")!),
    );

/**
 * A tile that is already fully inside the viewport.
 *
 * **So that clicking it does not move the page.** `locator.click()` scrolls its
 * target into view first, through CDP rather than any JavaScript scroll API, and
 * that scroll is invisible to every probe — it cost an afternoon of hunting a
 * product bug that did not exist (`overlay-return.spec.ts` tells the story). A
 * tile the reader can already see needs no scrolling, which is also what a
 * reader actually clicks.
 *
 * Returns the tile's link, and the pin id so the caller can assert on it.
 */
export const tileInView = async (page: Page) => {
  const handle = await wall(page).evaluate((element) => {
    const tiles = [...element.querySelectorAll<HTMLElement>(".masonry-tile")];
    const inView = tiles.find((tile) => {
      const box = tile.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight;
    });
    return inView?.getAttribute("data-pin-id") ?? null;
  });
  if (!handle) throw new Error("no tile is fully in view");
  return {
    pinId: handle,
    // Scoped through `wall`, like everything else here: the overlay's related
    // wall and Next's retained DOM can both hold the same pin, and an unscoped
    // locator would be a strict-mode failure rather than a click.
    link: wall(page).locator(`[data-pin-id="${handle}"] .tile-link`),
  };
};

/**
 * Open the photo overlay from a tile the reader can see, and wait for it.
 *
 * Six copies of `click()` + "the dialog is visible" across three specs, and
 * `gotoWall` was extracted for exactly this reason. It also routes every spec
 * through `tileInView`, which is what keeps `locator.click()`'s CDP
 * scroll-into-view from moving the feed under the test — the trap that cost an
 * afternoon in this milestone and still caused a 1-in-20 focus flake in the one
 * spec that had not adopted it.
 */
export const openOverlay = async (page: Page) => {
  const { link, pinId } = await tileInView(page);
  await link.click();
  await page.getByRole("dialog").waitFor();
  return { pinId, link };
};

/** Close the overlay with Escape, and wait for it to be gone. */
export const closeOverlay = async (page: Page) => {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
};

/**
 * One tile's like control, scoped to the visible feed wall.
 *
 * Written out in two spec files — once as a local helper, four times inline —
 * and unscoped in both, which is the hazard `wall` above exists for: the
 * overlay's related wall and Next's retained DOM both hold `[data-pin-id]`
 * elements with hearts of their own.
 */
export const likeButton = (page: Page, pinId: string) =>
  wall(page).locator(`[data-pin-id="${pinId}"] .tile-like`);

/**
 * Put ids straight into a device list, before the page's own scripts run.
 *
 * **Because loading the feed to arrange a precondition is the expensive thing
 * in this suite.** Measured: `gotoWall` costs 54 external image requests and
 * about a second to quiesce, and three specs were paying it only to put one id
 * in local storage — a precondition, not the thing under test. The specs that
 * *do* test the round trip through the feed (and there are several) still take
 * the long way; these put the list there directly.
 *
 * `addInitScript` rather than an `evaluate` after navigating, so the value is
 * present for the first render and the page is never measured mid-change.
 *
 * **It seeds an initial state, so it writes only when the key is absent** —
 * which is not a nicety. An init script runs before *every* navigation,
 * including a reload, so a script that assigned unconditionally would put the
 * seed back after the app had emptied the list: "Clear empties it, and the
 * clear persists" failed exactly that way, asserting persistence against a
 * fixture that kept resurrecting. An emptied list is stored as `[]`, which is
 * present, so the app's own writes always win.
 */
export const seedDeviceList = (page: Page, key: string, value: unknown) =>
  page.addInitScript(
    ([storageKey, seed]) => {
      const name = storageKey as string;
      if (window.localStorage.getItem(name) !== null) return;
      window.localStorage.setItem(name, JSON.stringify(seed));
    },
    [key, value] as const,
  );

export const LIKED_KEY = "pinsplash.liked.v1";
export const VIEWED_KEY = "pinsplash.viewed.v1";
export const BOARDS_KEY = "pinsplash.boards.v1";

/**
 * A board, as storage holds it, with everything but the name defaulted.
 *
 * In the helper rather than in each spec because four specs need boards and the
 * shape has five fields — and because a fixture missing one of them is silently
 * *dropped* by `isBoard`, which looks exactly like a broken page.
 */
export const boardFixture = ({
  id,
  name,
  description = "",
  pinIds = [],
  updatedAt = Date.UTC(2026, 11, 1),
}: {
  id: string;
  name: string;
  description?: string;
  pinIds?: string[];
  updatedAt?: number;
}) => ({ id, name, description, pinIds, updatedAt });

/**
 * The board page's wall.
 *
 * Its own kind, and so its own helpers: `wall()` above matches
 * `[data-wall="feed"]` because every M6 claim — the mount budget, the sentinel,
 * the tab traversal — is about the feed and must not start matching a board.
 * `:visible` for the same reason it is there, Next's retained DOM after a client
 * navigation.
 */
export const boardWall = (page: Page) =>
  page.locator('[data-wall="board"]:visible');

export const waitForBoardWall = (page: Page) =>
  boardWall(page).locator(".masonry-tile").first().waitFor();

/** One board's tile, scoped to the board wall. */
export const boardTile = (page: Page, pinId: string) =>
  boardWall(page).locator(`[data-pin-id="${pinId}"]`);

/** The order the board wall is showing, by pin id. */
export const boardOrder = (page: Page) =>
  boardWall(page)
    .locator("[data-pin-id]")
    .evaluateAll((tiles) =>
      tiles.map((tile) => tile.getAttribute("data-pin-id")),
    );

/**
 * Every board as storage holds it.
 *
 * **The key is passed in, not written out.** `BOARDS_KEY` is versioned by
 * design — `device/store.ts` exists partly so a shape change cannot be handed
 * an old value — and the literal had reappeared inside two `page.evaluate`
 * closures, where a v2 bump would not find it. `seedDeviceList` above already
 * showed the pattern.
 */
export const storedBoards = (page: Page) =>
  page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw === null
      ? []
      : (JSON.parse(raw) as { id: string; name: string; pinIds: string[] }[]);
  }, BOARDS_KEY);

/** The order storage holds for one board, which is the thing that must persist. */
export const storedOrder = async (page: Page, boardId: string) =>
  (await storedBoards(page)).find((entry) => entry.id === boardId)?.pinIds ??
  null;

/** Every board's name, in order, for the delete specs. */
export const storedBoardNames = async (page: Page) =>
  (await storedBoards(page)).map((entry) => entry.name);

/**
 * Seed one board and open it, waiting for its wall.
 *
 * `gotoWall` was extracted at exactly this count and for exactly this reason —
 * its own comment records three specs writing the three lines themselves, one
 * with no wait at all — and it cannot be reused here because it waits on the
 * feed's wall.
 */
export const openBoard = async (
  page: Page,
  board: { id: string; name: string; description?: string; pinIds?: string[] },
  width = 1200,
) => {
  await seedDeviceList(page, BOARDS_KEY, [boardFixture(board)]);
  await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
  await page.goto(`/boards/${board.id}`);
  await waitForBoardWall(page);
};

/**
 * Drag one board tile onto another, by its handle.
 *
 * **The shape of this gesture is a workaround, so it belongs in one place.**
 * The first move is deliberately *inside* the source tile, so the drag starts
 * with no target under the pointer, and the `steps` matter because every
 * intermediate move reorders the wall. It was written out three times across
 * two specs, which a review pointed out is how one copy gets fixed and the
 * other quietly stops exercising a drag at all — a `mouse.down`/`mouse.up`
 * with no effective move still passes a "nothing navigated" assertion.
 */
export const dragTileOnto = async (
  page: Page,
  fromPinId: string,
  toPinId: string,
) => {
  const handle = boardTile(page, fromPinId).locator(".board-handle");
  const from = await handle.boundingBox();
  const to = await boardTile(page, toPinId).boundingBox();
  if (from === null || to === null) throw new Error("no boxes to drag between");

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
};

/**
 * Open one photo's own page and wait for its image.
 *
 * "goto `/photo/<id>`, wait for `article img`" appears in five specs. `gotoWall`
 * and `openOverlay` were extracted at exactly this count and for this reason.
 */
export const openPhotoPage = async (page: Page, pinId: string) => {
  await page.goto(`/photo/${encodeURIComponent(pinId)}`);
  await page.locator("article img").first().waitFor();
};

/**
 * Mounted pins whose orientation is not the one the filter asked for.
 *
 * Written three times across the race specs — build a `Map` from the fixture,
 * then `ids.filter(id => map.get(id) !== expected)`. `mountedPinIds` was just
 * scoped to the visible wall because a document-wide query counted Next's
 * retained DOM, and the next correction of that kind should have one place to
 * land rather than three hand-rolled copies.
 *
 * It asks the server for the mounted ids now rather than taking a fixture map
 * (`pinsById`), which is what makes it survive a re-seed.
 */
export const pinsNotOriented = async (
  page: Page,
  orientation: string,
): Promise<string[]> => {
  const ids = await mountedPinIds(page);
  const pins = await pinsById(ids);
  return ids.filter((id) => pins.get(id)?.orientation !== orientation);
};

/**
 * Mounted pins that are **not tagged** with the expected slug.
 *
 * Its own helper rather than a widened `pinsNotOriented`, which asks about a
 * single value, where equality is the right question. A topic
 * became a tag on 8 December, so a tile carries several and belongs under a tab
 * if *any* of them is the tab's slug. Two small functions, each asking one
 * question, beats one generic over a matcher.
 */
export const pinsNotTagged = async (
  page: Page,
  slug: string,
): Promise<string[]> => {
  const ids = await mountedPinIds(page);
  const pins = await pinsById(ids);
  return ids.filter((id) => !(pins.get(id)?.tags ?? []).includes(slug));
};

/**
 * Hold responses matching a predicate until the returned function releases them.
 *
 * For the two race specs. A delay in milliseconds would be a bet on the test
 * machine — too short and nothing is in flight when the second feed starts, too
 * long and the suite waits for it — so the response is held open until the test
 * says so. That also makes the race *certain* rather than likely, which is the
 * difference between a test that catches a stale generation landing and one that
 * usually does not.
 */
export const holdFeedResponses = async (
  page: Page,
  matches: (url: URL) => boolean,
  /**
   * Which requests to intercept. Defaults to the feed API; the search field's
   * race needs the *document* navigation instead, which is the only reason this
   * is a parameter rather than a constant.
   */
  pattern = "**/api/feed**",
) => {
  const held: (() => void)[] = [];

  await page.route(pattern, async (route) => {
    if (!matches(new URL(route.request().url()))) {
      await route.fallback();
      return;
    }
    await new Promise<void>((resolve) => held.push(resolve));
    await route.fallback();
  });

  return {
    /** How many matching responses are being held right now. */
    get count() {
      return held.length;
    },
    /** Let every held response through. */
    release: () => {
      for (const resume of held.splice(0)) resume();
    },
  };
};
