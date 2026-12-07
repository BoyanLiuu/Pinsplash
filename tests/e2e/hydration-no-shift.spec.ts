import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";

import { VIEWPORT_HEIGHT, measureWall, openWall } from "./helpers/wall";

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
 * One width, because nothing in the browser is width-aware yet. **M6 should
 * widen this to `WIDTH_PER_COLUMN_COUNT`**: once the client owns the wall, its
 * first render has to reproduce the server's markup at every column count, and
 * one width would only prove it at one.
 */

const WIDTH = 1200;

/** Every tile's box, rounded, so the two runs compare as plain integers. */
const roundedBoxes = async (
  browser: Browser,
  baseURL: string,
  javaScriptEnabled: boolean,
) => {
  const { context, page } = await openWall(browser, baseURL, {
    width: WIDTH,
    javaScriptEnabled,
  });
  const { tiles } = await measureWall(page);
  await context.close();
  return tiles.map(({ left, top, width, height }) => ({
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
  }));
};

test("the scripts put every tile exactly where the HTML alone did", async ({
  browser,
  baseURL,
}) => {
  const [withScripts, withoutScripts] = await Promise.all([
    roundedBoxes(browser, baseURL!, true),
    roundedBoxes(browser, baseURL!, false),
  ]);

  expect(withScripts).toHaveLength(withoutScripts.length);
  // Exact, to the pixel, because both runs are the same viewport and the same
  // HTML — any difference at all means something in the browser recomputed a
  // position the server had already decided.
  expect(withScripts).toEqual(withoutScripts);
});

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

  await page.setViewportSize({ width: WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto("/");
  await page.locator(".masonry-tile").first().waitFor();
  // Hydration and any effect that follows it have had their chance by the time
  // the network is idle.
  await page.waitForLoadState("networkidle");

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
