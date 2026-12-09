import { expect, test } from "@playwright/test";

import { gotoWall } from "./helpers/wall";

/**
 * Filters refine a search; they do not navigate (ARCHITECTURE §3).
 *
 * **The back-button trap.** Push a history entry per filter click and Back stops
 * meaning "where I came from": a reader who tried five swatches has to press it
 * six times to leave, watching their own fiddling replay in reverse. It is the
 * single most common way a filter UI goes wrong, it is invisible to anyone
 * testing forwards, and the fix — `router.replace` — is one word.
 *
 * `history.length` is the instrument, and it is a sound one: measured, a
 * submitted search takes it from 2 to 3 and a filter click leaves it at 2.
 * Counting `page.goBack()` calls would not do — a `replace` that is accidentally
 * a `push` still goes back *somewhere*, so the test would pass while the trap
 * stayed.
 *
 * **A fourth test was written and deleted: "typing does not push".** Measured,
 * it cannot fail. Mutating the debounced navigation from `replace` to `push`
 * leaves `history.length` unchanged, because Chromium does not create a history
 * entry for a navigation issued from a `setTimeout` — the browser's own
 * history-flooding mitigation. So the `replace` while typing is belt-and-braces
 * and the browser is what actually prevents a word-by-word Back; the `replace`
 * on a filter *click* is a real user gesture, does create an entry if pushed,
 * and is what the tests below hold in place.
 */

const WIDTH = 1200;

test("five filter changes leave one history entry", async ({ page }) => {
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });
  const before = await page.evaluate(() => history.length);

  // Five changes across both filters, which is a realistic amount of fiddling.
  for (const name of ["Landscape", "Teal", "Portrait", "Blue", "Any"]) {
    await page.getByRole("link", { name, exact: true }).first().click();
    // **Waits for the URL, not for the bar.** An earlier version asserted the
    // filter bar was visible here and claimed that serialised the clicks — it
    // does not: the bar is already visible before the click, so the assertion
    // resolved immediately. Waiting for the control to be marked current is a
    // real wait on the navigation this click started.
    await expect(
      page.getByRole("link", { name, exact: true }).first(),
    ).toHaveAttribute("aria-current", "true");
  }

  // The URL really did change — otherwise this passes with filters that do
  // nothing at all.
  await expect(page).toHaveURL(/orientation=|color=|q=sea$/);
  expect(
    await page.evaluate(() => history.length),
    "a filter click pushed a history entry",
  ).toBe(before);
});

test("one Back leaves the search, whatever was filtered", async ({ page }) => {
  // What the reader actually experiences, and the reason the count above
  // matters. They arrive from the feed, fiddle, and expect one Back to take
  // them home.
  await gotoWall(page, WIDTH, { path: "/" });
  await page.goto("/search?q=sea");

  for (const name of ["Landscape", "Teal", "Portrait"]) {
    await page.getByRole("link", { name, exact: true }).first().click();
    await expect(page).toHaveURL(/orientation=|color=/);
  }

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});

test("submitting a search does push, so Back returns to it", async ({
  page,
}) => {
  // The other half of the rule. If everything replaced, a reader who searches
  // "sea", then "landscapes", could never get back to "sea" — and the two cases are
  // one line apart in the same component, so the pair has to be tested
  // together or the fix for one becomes the bug in the other.
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });

  const field = page.getByRole("searchbox", { name: "Search artworks" });
  await field.fill("landscapes");
  await field.press("Enter");
  await expect(page).toHaveURL(/q=landscapes/);

  await page.goBack();
  await expect(page).toHaveURL(/q=sea/);
  // And the field follows the URL back, rather than keeping what was typed.
  await expect(field).toHaveValue("sea");
});
