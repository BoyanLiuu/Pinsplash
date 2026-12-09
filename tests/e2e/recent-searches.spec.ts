import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { gotoWall, waitForWall } from "./helpers/wall";

/**
 * Recent searches, recorded wherever the search came from.
 *
 * **The bug this exists for made the feature almost inert.** Recording lived in
 * the search field's submit handler, so only a search *re-typed on* `/search`
 * was ever kept: one run from the shell's header form — the entry point on
 * every other page — or opened from a shared link was forgotten. A reader could
 * search all day and still be told "Nothing yet".
 *
 * **Every query here is asked of the list, not of the page**, and that is not
 * tidiness. Playwright matches an accessible name as a *substring* by default,
 * so `getByRole("link", { name: "sea" })` also matches the rail's "**Sea**rch"
 * link — two earlier versions of these tests passed for exactly that reason,
 * one of them asserting a recent entry was present when the list was empty.
 * Scoping to the named list and passing `exact` removes both ways to be fooled.
 */

const WIDTH = 1200;

const recentList = (page: Page) =>
  page.getByRole("list", { name: "Recent searches" });

/**
 * Open the list, which now means putting the cursor in the search field.
 *
 * **It used to mean `goto("/search")`.** The list lived on the search landing,
 * and the landing is gone (Boyan, 8 December 2026) — it was a page a reader
 * reached by clicking Search and had to leave again to do anything. The list
 * moved into the field's dropdown, so these tests open it the way a reader now
 * does. `/` rather than any page because the field is in the shell and the feed
 * is where a reader starts.
 */
const openSuggestions = async (page: Page) => {
  await gotoWall(page, WIDTH, { path: "/" });
  await page.getByRole("searchbox", { name: "Search artworks" }).focus();
};

/**
 * Wait until a search has actually been written to this device.
 *
 * **Recording needs hydration**, because it happens in an effect once the
 * results are on screen — so navigating away immediately is a race with it, and
 * under full-suite parallel load these specs failed about 1 run in 15, a
 * different one each time. Awaiting the storage write is the positive wait: it
 * is the thing the next assertion depends on, rather than a proxy for it.
 */
const waitForRecent = (page: Page, query: string) =>
  expect
    .poll(
      () =>
        page.evaluate(
          () => window.localStorage.getItem("pinsplash.recent.v1") ?? "",
        ),
      { message: `"${query}" was never recorded` },
    )
    .toContain(query);

const entry = (page: Page, query: string) =>
  recentList(page).getByRole("link", { name: query, exact: true });

test("a search run from the header form is remembered", async ({ page }) => {
  await gotoWall(page, WIDTH, { path: "/" });

  const header = page.getByRole("searchbox", { name: "Search artworks" });
  await header.fill("landscapes");
  await header.press("Enter");
  await expect(page).toHaveURL(/q=landscapes/);
  await waitForWall(page);
  await waitForRecent(page, "landscapes");

  await openSuggestions(page);
  await expect(entry(page, "landscapes")).toBeVisible();
});

test("a search opened from a link is remembered", async ({ page }) => {
  // The shared-link case: no typing happened at all, so nothing in the field
  // could have recorded it.
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });
  await waitForRecent(page, "sea");

  await openSuggestions(page);
  await expect(entry(page, "sea")).toBeVisible();
});

test("a search with no results is not remembered", async ({ page }) => {
  // The recent list is a shortcut, and a shortcut to an empty page is a trap.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/search?q=zzzznothingmatchesthis");
  await expect(
    page.getByRole("heading", { name: /No artworks match/ }),
  ).toBeVisible();

  await openSuggestions(page);
  // The list is absent entirely, which is the "Nothing yet" state.
  await expect(recentList(page)).toHaveCount(0);
  await expect(page.getByText("Nothing yet")).toBeVisible();
});

test("a remembered search can be removed, and stays removed", async ({
  page,
}) => {
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });
  await waitForRecent(page, "sea");
  await openSuggestions(page);
  await expect(entry(page, "sea")).toBeVisible();

  await recentList(page)
    .getByRole("button", { name: /Remove .sea. from recent searches/ })
    .click();

  await expect(entry(page, "sea")).toHaveCount(0);
  // Across a reload, which is the only proof it was written rather than hidden.
  // Re-opened after it, because the panel is state and a reload clears it.
  await page.reload();
  await page.getByRole("searchbox", { name: "Search artworks" }).focus();
  await expect(recentList(page)).toHaveCount(0);
});

test("the list keeps the most recent first, without duplicates", async ({
  page,
}) => {
  // Case-insensitive de-duplication, because `feedParams` lowercases `q` for
  // the request — so "Sea" and "sea" are one search everywhere else, and two
  // entries differing only in case would look like a bug in the list.
  //
  // **Each search is awaited to its results.** Recording happens in an effect,
  // so it needs the page to hydrate: a first version fired three `goto`s back
  // to back and recorded only the first, which is a property of the test rather
  // than of the list. It is also true of a reader who leaves instantly, and
  // deliberately so — the prototype waits 1.2 s before recording at all.
  for (const q of ["sea", "landscapes", "Sea"]) {
    await gotoWall(page, WIDTH, { path: `/search?q=${q}` });
    await waitForRecent(page, q);
  }
  await openSuggestions(page);

  await expect(recentList(page).getByRole("listitem").locator("a")).toHaveText([
    "Sea",
    "landscapes",
  ]);
});
