import { expect, test } from "@playwright/test";

import { gotoWall, waitForWall } from "./helpers/wall";

/**
 * The search field's dropdown, and the landing page it replaced (`ux-9`).
 *
 * **What is worth a browser here is the part that only exists in one**: the
 * panel is opened by focus and closed by where focus went next, and both of
 * those are real focus events rather than state a unit test could set. The
 * panel's *contents* are not re-asserted item by item — they are `TOPICS`,
 * which `topic-tabs.spec.ts` already checks against the same list.
 *
 * The redirect has its own test because it is the half of this change that is
 * invisible until someone follows an old link: `/search` with no query was a
 * page, and is now a bounce home. A reader who bookmarked it, or any surface
 * still pointing at it, must land somewhere useful rather than on an empty
 * results page with no heading.
 */

const WIDTH = 1200;

const field = (page: import("@playwright/test").Page) =>
  page.getByRole("searchbox", { name: "Search artworks" });

const panel = (page: import("@playwright/test").Page) =>
  page.getByRole("group", { name: "Suggestions" });

test("the field offers tags on focus, and a tag opens its feed", async ({
  page,
}) => {
  await gotoWall(page, WIDTH, { path: "/" });
  await expect(panel(page)).toHaveCount(0);

  await field(page).focus();
  await expect(panel(page)).toBeVisible();

  // The label, not the slug: these chips go through `TOPICS`, and a reader
  // reading "landscapes" where the tab bar says "Landscapes" would be two names
  // for one thing. It also pins the CSS — `.tag-chip` used to `capitalize`,
  // which rendered this label as "Fog & Forest".
  const tag = panel(page).getByRole("link", { name: "Landscapes" });
  await expect(tag).toBeVisible();
  await tag.click();

  await expect(page).toHaveURL(/\/topic\/landscapes$/);
  await waitForWall(page);
  // Shut on the way out. The panel is in the shell, which survives a client
  // navigation — so without closing it, it hangs open over the feed it just
  // loaded.
  await expect(panel(page)).toHaveCount(0);
});

test("the panel closes on Escape and on focus leaving it", async ({ page }) => {
  await gotoWall(page, WIDTH, { path: "/" });

  await field(page).focus();
  await expect(panel(page)).toBeVisible();
  await field(page).press("Escape");
  await expect(panel(page)).toHaveCount(0);

  /**
   * **Re-opened by clicking the field, and that is the bug this test found.**
   * Escape leaves focus in the field, so no further focus event ever fires —
   * the first version of the panel could only be recovered by tabbing away and
   * back, which no reader would guess. Clicking it and typing in it both open
   * it now.
   */
  await field(page).click();
  await expect(panel(page)).toBeVisible();

  // Leaving by Tab, which is the case `focusout` with a `relatedTarget` check
  // gets right and a bare `blur` handler gets wrong in the other direction:
  // blur also fires on the way *into* the panel, closing it before a click on a
  // suggestion can land.
  await expect(panel(page)).toBeVisible();
  // Any focusable neighbour outside the panel will do; the account control is
  // the nearest. It became a **link** at M10a, when sign-in arrived and
  // `app-shell.tsx`'s handler-less `Log in` button became a link to `/sign-in`
  // — hence the role here — and moved from the header to the foot of the rail
  // at M10c, which is why it is scoped: there are two copies, one per width.
  await page
    .locator("[data-account]:visible")
    .getByRole("link", { name: "Log in" })
    .focus();
  await expect(panel(page)).toHaveCount(0);
});

test("a tag in the panel can be reached and followed by keyboard", async ({
  page,
}) => {
  // The reason it is links and not an ARIA combobox: Tab moves through them and
  // Enter follows them, with nothing to implement. If this ever fails, the panel
  // has grown a focus trap or started stealing the key.
  await gotoWall(page, WIDTH, { path: "/" });
  await field(page).focus();
  await expect(panel(page)).toBeVisible();

  await field(page).press("Tab");
  const focused = panel(page).locator(":focus");
  await expect(focused).toHaveCount(1);
  await focused.press("Enter");

  await expect(page).toHaveURL(/\/topic\//);
});

test("/search with no query goes home, because there is no landing", async ({
  page,
}) => {
  // `gotoWall` waits for the wall, which here means waiting for the redirect to
  // land and the feed to draw.
  await gotoWall(page, WIDTH, { path: "/search" });

  await expect(page).toHaveURL(/\/$/);
  // The landing's own heading, which must not be anywhere any more.
  await expect(
    page.getByRole("heading", { name: "Search", exact: true }),
  ).toHaveCount(0);
});

test("filters with no query go home too, rather than showing an empty page", async ({
  page,
}) => {
  // A reachable URL: clear the words in the field and the swatches stay in the
  // URL. It is not a search, and before the landing was removed it was the
  // other way into that page.
  await gotoWall(page, WIDTH, {
    path: "/search?color=blue&orientation=landscape",
  });

  await expect(page).toHaveURL(/\/$/);
});

test("clicking the field focuses it and opens the panel", async ({ page }) => {
  /**
   * **The two bugs this is here for were invisible to every other spec**, and
   * for the same reason: they all open the panel with `.focus()`, which a
   * reader cannot do. A review clicked instead.
   *
   * The panel's `mousedown` handler prevents the default on its own padding, so
   * that pressing there cannot move focus to `<body>` and close the panel
   * mid-press — and the first version of that condition covered *everything*
   * that was not a link or a button, the input included. Clicking the search
   * box therefore did not focus it and typing produced nothing at all.
   */
  await gotoWall(page, WIDTH, { path: "/" });
  await field(page).click();

  await expect(field(page)).toBeFocused();
  await expect(panel(page)).toBeVisible();

  // And the field still takes text, which is the half a focus assertion alone
  // would not have caught.
  await field(page).pressSequentially("fog");
  await expect(field(page)).toHaveValue("fog");
});

test("clearing the query on the results page stays there, with the cursor", async ({
  page,
}) => {
  /**
   * **Emptying the field used to throw the reader home mid-word.** The
   * debounced refine builds `searchHref({ q: "" })`, which is `/search` — and
   * `/search` with no query now redirects to the feed. So selecting all and
   * deleting, the ordinary way to retype a search, navigated away: focus
   * dropped to `<body>` and the next keystrokes went nowhere. A review measured
   * it.
   *
   * Doing nothing is what the reader means. The assertion is the URL *and* the
   * focus, because the navigation was what destroyed the focus — checking only
   * one of them would pass against a version that still bounced but restored
   * the cursor, or vice versa.
   */
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });
  const box = field(page);
  await box.click();
  await box.fill("");

  // Longer than the 300 ms debounce, so this is "it did not navigate" rather
  // than "it has not navigated yet".
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/\/search\?q=sea$/);
  await expect(box).toBeFocused();

  // And typing again refines live, which is the behaviour the early return must
  // not have broken.
  await box.pressSequentially("landscapes");
  await expect(page).toHaveURL(/q=landscapes/);
});
