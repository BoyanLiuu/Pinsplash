import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";

import {
  VIEWPORT_HEIGHT,
  WIDTH_PER_COLUMN_COUNT,
  boxesByHref,
  imagesSettled,
  openWall,
} from "./helpers/wall";

/**
 * Nothing moves once the page is on screen.
 *
 * At M3 the wall is a Server Component with no client code, so this spec is
 * close to tautological — and that is the point of writing it now rather than
 * later. M5 adds a client component that appends pages, M6 one that mounts only
 * the visible window, and either could start computing positions of its own. The
 * failure mode is the one option C was chosen to avoid: every tile moves a
 * fraction of a second after the reader sees it (N1).
 *
 * Two ways of catching it, because neither is sufficient alone:
 *
 * - **The browser's own layout-shift entries.** The real measurement, and the
 *   one N1 is written in terms of. It would miss a shift that happened before
 *   the observer started.
 * - **JavaScript on against JavaScript off.** Compares the positions scripts
 *   produce with the positions the HTML alone produces. This catches a client
 *   layout that is wrong but *stable*, which a CLS of 0 would report as fine.
 *
 * **M6 changed what "every tile" means.** The scripts now legitimately *remove*
 * tiles — the wall mounts a window of about forty and the server rendered all
 * forty of page one — so comparing the two lists by length is no longer the
 * property. What still has to hold, and is what N1 is about, is that every tile
 * the browser keeps is in exactly the box the HTML gave it. So the comparison is
 * keyed by `href`: for each tile mounted with scripts on, the same tile with
 * scripts off must have the same box.
 *
 * **Every column count, from M6.** The note here used to say one width was
 * enough "because nothing in the browser is width-aware yet", and M6 made that
 * false: the client now reads the column count from `matchMedia` to window the
 * feed and to anchor a resize. One width would prove the agreement at one
 * column count and say nothing about the other three — and the scrollbar-width
 * disagreement between `matchMedia` and a pixel measurement is exactly the kind
 * of bug that only appears at one breakpoint.
 */

/** The wall's tile boxes at a width, with scripts on or off. */
const boxesAt = async (
  browser: Browser,
  baseURL: string,
  width: number,
  javaScriptEnabled: boolean,
) => {
  const { context, page } = await openWall(browser, baseURL, {
    width,
    javaScriptEnabled,
  });
  const boxes = await boxesByHref(page);
  await context.close();
  return boxes;
};

for (const { width, columns } of WIDTH_PER_COLUMN_COUNT) {
  test(`the scripts put every tile where the HTML did, at ${columns} columns`, async ({
    browser,
    baseURL,
  }) => {
    const [withScripts, withoutScripts] = await Promise.all([
      boxesAt(browser, baseURL!, width, true),
      boxesAt(browser, baseURL!, width, false),
    ]);

    // The window is a non-empty subset of what the HTML rendered.
    expect(withScripts.size).toBeGreaterThan(0);
    expect(withScripts.size).toBeLessThanOrEqual(withoutScripts.size);

    // Exact, to the pixel, for every tile the browser kept: both runs are the
    // same viewport and the same HTML, so any difference means something
    // recomputed a position the server had already decided.
    for (const [href, box] of withScripts) {
      expect(
        withoutScripts.get(href),
        `tile ${href} is not in the HTML`,
      ).toEqual(box);
    }
  });
}

test("reports no layout shift while the feed loads", async ({ page }) => {
  // The observer is installed before any of the page's own code runs, so it sees
  // shifts from the very first paint.
  await page.addInitScript(() => {
    const scores: number[] = [];
    const target = window as unknown as {
      __shifts: number[];
      __observed: boolean;
    };
    target.__shifts = scores;
    target.__observed =
      PerformanceObserver.supportedEntryTypes.includes("layout-shift");
    if (!target.__observed) return;

    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        };
        // Shifts within 500 ms of a real interaction are excluded from CLS by
        // definition, and there is no interaction in this test anyway.
        if (!shift.hadRecentInput) scores.push(shift.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });

  await page.setViewportSize({ width: 1200, height: VIEWPORT_HEIGHT });
  await page.goto("/");
  await page.locator(".masonry-tile").first().waitFor();
  // Hydration and any effect that follows it have had their chance by the time
  // the network is idle.
  await imagesSettled(page);

  const { shifts, observed } = await page.evaluate(() => ({
    shifts: (window as unknown as { __shifts: number[] }).__shifts,
    observed: (window as unknown as { __observed: boolean }).__observed,
  }));

  // Without this, the test is vacuous in any browser that does not report
  // `layout-shift`: the list would be empty, the score would be zero, and it
  // would go green while measuring nothing at all. M13 adds Firefox and WebKit
  // to the project list, and neither supported this entry type when the suite
  // was written — this is what will say so, instead of a silent pass.
  expect(
    observed,
    "this browser does not report layout-shift entries, so this test measured nothing",
  ).toBe(true);

  // Zero, not merely "good". N1 is a wall that never moves, and a shift small
  // enough to pass the 0.1 Core Web Vitals threshold is still every tile
  // jumping: a 25 px move of half the viewport scores about 0.014. That is
  // exactly the M5/M6 regression this file exists to catch, so the bar is the
  // absence of shifts rather than a score.
  expect(shifts).toEqual([]);
});
