import { expect, test } from "@playwright/test";

import {
  boxesByHref,
  gotoWall,
  resultCount,
  waitForWall,
} from "./helpers/wall";

/**
 * A search is its URL, and nothing else (ARCHITECTURE §3).
 *
 * **The bug this exists for is state kept beside the URL.** A filter held in
 * React state looks perfect to whoever built it: click, results change, done.
 * It fails only for the two things people actually do with a search — send it
 * to someone, and press Back — and it fails silently, showing the *unfiltered*
 * feed under a heading that names the filters. So the test opens the URL cold in
 * a second context, which is what a shared link is, and compares the grid pixel
 * for pixel.
 */

const WIDTH = 1200;
// **Chosen against the real library, not by taste.** This was
// `q=sea&orientation=landscape&color=teal`, which matched 23 photographs and
// matches 0 artworks — teal holds 19 rows of 2,582 in a collection of oil and
// paper, so the wall never appeared and three specs timed out waiting for a
// tile. Measured at M10: `water` + landscape + black-and-white is 86 rows.
const FILTERED = "/search?q=water&orientation=landscape&color=black_and_white";

test("a filtered search opened cold renders the identical grid", async ({
  page,
  browser,
}) => {
  await gotoWall(page, WIDTH, { path: FILTERED });
  const first = await boxesByHref(page);
  expect(first.size, "no tiles to compare").toBeGreaterThan(0);

  // A second context, not a second page: no shared memory, no shared storage,
  // nothing carried over but the URL — which is exactly the situation of a link
  // pasted into a chat.
  const other = await browser.newContext({
    viewport: { width: WIDTH, height: 900 },
  });
  const copied = await other.newPage();
  await copied.goto(FILTERED);
  await waitForWall(copied);

  expect(await boxesByHref(copied)).toEqual(first);
  await other.close();
});

test("the filters are applied, not merely displayed", async ({ page }) => {
  // The failure the pixel comparison above cannot see: both pages agreeing on
  // the *wrong* feed. A filter that is parsed and then dropped shows the whole
  // search under a bar claiming two filters, identically in every tab.
  // **The same query as `FILTERED`, unfiltered**, or the comparison is between
  // two different searches: the baseline was `q=sea` (7 rows) against a filtered
  // `q=water` (23), so "filtered < unfiltered" failed on arithmetic rather than
  // on a dropped filter.
  //
  // **Compared by the heading's count, not by mounted tiles** (9 December 2026).
  // Counting tiles compares windows: the wall mounts about forty whatever the
  // feed holds, so against the 2,582-artwork library this read 28 tiles for the
  // *filtered* search and 20 for the unfiltered one — the filter working,
  // reported as the filter being dropped. Measured at M10: `water` is 355
  // artworks, 86 of them landscape and black-and-white.
  await gotoWall(page, WIDTH, { path: "/search?q=water" });
  const unfiltered = await resultCount(page);

  await gotoWall(page, WIDTH, { path: FILTERED });
  const filtered = await resultCount(page);

  expect(filtered).toBeGreaterThan(0);
  expect(filtered).toBeLessThan(unfiltered);
  // And the bar says what was applied, so the heading and the results agree.
  await expect(
    page.getByRole("link", { name: "Black and white", exact: true }),
  ).toHaveAttribute("aria-current", "true");
  await expect(
    page.getByRole("link", { name: "Landscape", exact: true }),
  ).toHaveAttribute("aria-current", "true");
});

test("back and forward move through the searches that were submitted", async ({
  page,
}) => {
  // Each of these is a *push*: a topic is a destination, and a submitted search
  // is the reader saying "this is the search I meant". Filter toggles are not,
  // which `history-entries.spec.ts` covers — and that difference is the whole
  // design: Back should undo navigations, not keystrokes.
  await gotoWall(page, WIDTH, { path: "/" });
  // Scoped to the nav: tile alt text contains words like "religion", so an
  // unscoped name matches photographs as well as the tab.
  await page
    .getByRole("navigation", { name: "Topics" })
    .getByRole("link", { name: "Religion & myth", exact: true })
    .click();
  await expect(page).toHaveURL(/\/topic\/religion$/);

  await gotoWall(page, WIDTH, { path: "/search?q=sea" });
  await expect(page).toHaveURL(/q=sea/);

  await page.goBack();
  await expect(page).toHaveURL(/\/topic\/religion$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);

  await page.goForward();
  await expect(page).toHaveURL(/\/topic\/religion$/);
  // And the restored page is a working wall, not an empty shell: a feed keyed
  // by its generation can come back mounted but with no pins if the key and the
  // data disagree.
  await waitForWall(page);
});

test("an empty result names the query and the filters that emptied it", async ({
  page,
}) => {
  // The dead end from `ux-13`. "No artworks match 'sea'" in front of a reader
  // whose portrait filter is what emptied the results blames their word for
  // their filter — and retyping the word, the obvious next move, cannot work.
  // `empty-state.test.ts` owns the sentence; this checks the screen really
  // shows it, with the way out.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/search?q=sea&orientation=portrait&color=yellow");

  await expect(
    page.getByRole("heading", {
      name: /No artworks match “sea” in portrait, yellow/,
    }),
  ).toBeVisible();

  // Clearing them is one click, and it keeps the query.
  await page.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page).toHaveURL(/\/search\?q=sea$/);
  await waitForWall(page);
});

test("an unreadable filter is dropped, not fatal", async ({ page }) => {
  // A URL is editable, and arrives mangled from chat apps and old links. The
  // useful answer to `?orientation=sideways` is the results for the query with
  // no orientation applied — and critically, a bar that does *not* claim one.
  // `/api/feed` 400s on the same value on purpose; this is the page's own URL,
  // where a 400 would be an error screen for a typo.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/search?q=sea&orientation=sideways");

  await waitForWall(page);
  await expect(
    page.getByRole("link", { name: "Any", exact: true }),
  ).toHaveAttribute("aria-current", "true");
});

test("the topic tabs work with no JavaScript; the filter bar is hidden", async ({
  browser,
}) => {
  // **Both halves, because the honest answer is split.** A topic page is cached
  // whole, so its tab row is in the served HTML and a click is a plain
  // navigation — that works with no script at all. The search page's filter bar
  // is *not* in the visible document without scripts: everything that reads
  // `searchParams` lives inside a `Suspense` boundary, and React's inline
  // runtime is what moves streamed content into place. Measured, not assumed —
  // the first version of this test asserted that filtering worked without
  // JavaScript and timed out clicking a control that is in the DOM but hidden.
  //
  // What a no-script reader must still get is a way in, which is the shell's
  // plain GET form — the fallback for the streamed field for exactly this
  // reason.
  const context = await browser.newContext({
    viewport: { width: WIDTH, height: 900 },
    javaScriptEnabled: false,
  });
  const page = await context.newPage();

  // Topic navigation: fully working.
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Topics" })
    .getByRole("link", { name: "Religion & myth", exact: true })
    .click();
  await expect(page).toHaveURL(/\/topic\/religion$/);
  await waitForWall(page);

  // The search page still offers a usable search box, un-prefilled.
  await page.goto("/search?q=sea");
  await expect(
    page.getByRole("searchbox", { name: "Search artworks" }),
  ).toBeVisible();

  // And the filter bar is present in the markup but not shown — the limitation,
  // written down as an assertion so it cannot change silently in either
  // direction.
  const filters = page.locator("[role=group][aria-label=Filters]");
  await expect(filters).toHaveCount(1);
  await expect(filters).not.toBeVisible();

  await context.close();
});
