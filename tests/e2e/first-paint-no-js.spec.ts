import { expect, test } from "@playwright/test";

import { photoHref } from "@/lib/feed/photo-href";
import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { columnWidth } from "@/lib/masonry/breakpoints";
import { computeLayout } from "@/lib/masonry/compute-layout";
import { getFeedPage } from "@/lib/server/feed-service";

import {
  WIDTH_PER_COLUMN_COUNT,
  expectPixels,
  measureWall,
  openWall,
} from "./helpers/wall";

/**
 * The first paint, with JavaScript disabled.
 *
 * This is the spec that holds M3 up. Every claim option C makes — the server
 * placed the tiles, CSS chose the column count, nothing had to run — is only
 * true if the page is already right with no script at all. Disabling JavaScript
 * is the only way to see that: with it on, a client that recomputed the whole
 * layout on load would pass every other test in the suite.
 *
 * Its job is units → pixels: that `calc()`, `100cqw`, `transform` and the
 * container query turn `computeLayout`'s numbers into the right boxes. The
 * numbers and the variable names themselves are compared in Node by
 * `src/lib/masonry/css-contract.test.ts`, which runs inside `pnpm check` and can
 * see a breakpoint moved between two of these widths — which this spec cannot.
 */

/** The first page the server rendered, read through the same service it used. */
const firstPage = () => getFeedPage({ kind: "home" }, null, FIRST_PAGE_SIZE);

for (const { width, columns } of WIDTH_PER_COLUMN_COUNT) {
  test(`places every tile where computeLayout says, at ${width} px with no JS`, async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await openWall(browser, baseURL!, {
      width,
      javaScriptEnabled: false,
    });
    const measured = await measureWall(page);
    await context.close();

    // The HTML carries the whole first page — not a skeleton, and not a subset
    // for this screen. The same HTML is sent to every device.
    expect(measured.tiles).toHaveLength(FIRST_PAGE_SIZE);

    // The expectation is computed here, in Node, from the same function the
    // server used. The only number taken from the browser is the container's
    // width: everything else has to follow from it, or the CSS and the layout
    // function disagree.
    const { pins } = await firstPage();
    const expected = computeLayout(pins, columns);
    const unit = columnWidth(measured.containerWidth, columns);

    for (const [index, placement] of expected.placements.entries()) {
      const tile = measured.tiles[index];
      const label = `${width}px tile ${index} (${placement.id})`;
      // The href is the pairing: it proves tile *i* really is pin *i*, so the
      // coordinates below are compared against the right placement.
      expect(tile.href, label).toBe(photoHref(placement.id));
      expectPixels(tile.left, placement.x * unit, `${label} left`);
      expectPixels(tile.top, placement.y * unit, `${label} top`);
      expectPixels(tile.width, unit, `${label} width`);
      expectPixels(tile.height, placement.h * unit, `${label} height`);
    }

    // The container's own height, which from M6 the scrollbar depends on while
    // most tiles do not exist.
    expectPixels(
      measured.containerHeight,
      expected.height * unit,
      `${width}px container height`,
    );
  });
}

test("sends one response body, whatever the request says about the screen", async ({
  request,
  baseURL,
}) => {
  // What this catches: a server that read the request and chose a column count —
  // the thing option C exists to avoid, and the thing that would make the page
  // uncacheable (§6.4).
  //
  // Plain HTTP requests, not browsers: a viewport is never sent to the server,
  // so two browsers at different widths issue byte-identical GETs and prove
  // nothing. These vary what a server *could* sniff, and compare real bytes
  // rather than `page.content()`'s re-serialised DOM.
  const headerSets: Record<string, string>[] = [
    { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" },
    { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
    { "sec-ch-viewport-width": "1600" },
  ];
  const bodies = await Promise.all(
    headerSets.map(async (headers) =>
      (await request.get(baseURL!, { headers })).text(),
    ),
  );

  expect(bodies[1]).toBe(bodies[0]);
  expect(bodies[2]).toBe(bodies[0]);
  // And it really does carry four layouts, not one.
  for (const variable of ["--c2", "--c5", "--y2", "--y5", "--H2", "--H5"]) {
    expect(bodies[0]).toContain(variable);
  }
});
