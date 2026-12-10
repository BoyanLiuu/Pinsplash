import { expect, test } from "@playwright/test";

import { RAIL_WIDTH, pagePaddingForViewport } from "@/lib/masonry/breakpoints";

/**
 * The shell renders cleanly at every breakpoint.
 *
 * What this catches: a hydration mismatch in the shell. React logs those to the
 * console and then silently re-renders, so the page looks right and nothing
 * fails — which is exactly why this asserts on the console rather than on
 * pixels.
 */
const WIDTHS = [
  { width: 375, height: 800, rail: false },
  { width: 1024, height: 900, rail: true },
  { width: 1440, height: 900, rail: true },
] as const;

for (const { width, height, rail } of WIDTHS) {
  test(`shell renders with no console errors at ${width} px`, async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;

      /**
       * **Clerk's development-keys warning, and nothing else of Clerk's.**
       *
       * It arrives on every page since the provider became global (M10c), and it
       * is a property of the *instance* rather than of this code: Clerk prints
       * it whenever a `pk_test_…` key is in use, and it is gone on production
       * keys. Failing the shell on it would mean this test could never pass in
       * development, which is the only place it runs.
       *
       * Matched on its exact subject rather than on the word "Clerk", so the
       * things worth catching still fail: the `401`s Clerk's client makes
       * against its own origin, and anything thrown out of `useAuth()` or
       * `<UserButton />`. An earlier draft of this filter dropped every message
       * mentioning Clerk and would have hidden all of those.
       */
      if (message.text().includes("loaded with development keys")) return;

      problems.push(`${message.type()}: ${message.text()}`);
    });
    page.on("pageerror", (error) =>
      problems.push(`pageerror: ${error.message}`),
    );

    await page.setViewportSize({ width, height });
    await page.goto("/");

    const nav = page.getByRole("navigation", { name: "Main" });
    // Both navs are in the HTML; CSS shows exactly one, and the other is
    // `display: none` so it is not in the accessibility tree either.
    await expect(nav).toHaveCount(1);
    await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Boards" })).toBeVisible();
    // **Search is not in the rail and the field is the reason.** The rail's
    // Search item pointed at the landing, and with that page gone it would
    // bounce the reader home — so searching is the field, which is in this
    // header on every page and at every width.
    await expect(nav.getByRole("link", { name: "Search" })).toHaveCount(0);
    await expect(
      page.getByRole("searchbox", { name: "Search artworks" }),
    ).toBeVisible();

    // The rail is the vertical nav; below 640 px it is replaced by the bottom
    // tab bar. The brand link only exists in the rail, so it tells them apart.
    await expect(page.getByRole("link", { name: "Pinsplash" })).toBeVisible({
      visible: rail,
    });

    expect(problems).toEqual([]);
  });

  test(`the current destination is marked at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });

    // Both widths matter: the rail and the tab bar mark the current page
    // separately, and a prop threaded to only one of them looks correct in
    // whichever one the reviewer happened to open.
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Likes" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await page.goto("/likes");
    await expect(nav.getByRole("link", { name: "Likes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Home" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
  });
}

test("the content is inset by the page padding, clear of the rail", async ({
  page,
}) => {
  // What this catches: content rendered flush to the viewport edge or underneath
  // the 80 px rail. `--pad` is duplicated between `breakpoints.ts` and
  // `globals.css`, and this is the only thing measuring the CSS side of it.
  const width = 1440;
  await page.setViewportSize({ width, height: 900 });
  // **With a query**, because `/search` with none redirects home now — and the
  // `h1` this measures was the landing's. The results page's own `h1` is the
  // query, in the same place.
  await page.goto("/search?q=sea");

  const main = page.locator("main#view");
  const mainBox = await main.boundingBox();
  expect(mainBox).not.toBeNull();
  expect(mainBox!.x).toBe(RAIL_WIDTH);

  // The expected padding comes from `pagePaddingForViewport`, not a literal, so
  // changing `PAGE_PADDING_BREAKPOINTS` without changing `globals.css` fails
  // here instead of passing against the old number.
  const heading = page.getByRole("heading", { level: 1 });
  const headingBox = await heading.boundingBox();
  expect(headingBox!.x).toBe(RAIL_WIDTH + pagePaddingForViewport(width));
});

test("a submitted search names the query it answered", async ({ page }) => {
  // What this catches: a search box that navigates and then throws the query
  // away. The page answered, so it has to say what it answered.
  await page.goto("/");
  await page
    .getByRole("searchbox", { name: "Search artworks" })
    .fill("turquoise lake");
  await page.getByRole("searchbox", { name: "Search artworks" }).press("Enter");

  await expect(page).toHaveURL(/\/search\?q=turquoise\+lake/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "turquoise lake",
  );
});

test("a search that matches shows the matches, not an empty state", async ({
  page,
}) => {
  // What this catches: a search page that renders fixed copy instead of asking
  // the service. It said "No artworks match" for every query, including the ones
  // `/api/feed?kind=search` answers with ten pins — and the test above passed
  // the whole time, because the heading was right.
  await page.goto("/search?q=landscapes");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "landscapes",
  );
  await expect(page.getByText(/No artworks match/)).toBeHidden();

  const tiles = page.locator(".masonry-tile");
  await expect(tiles.first()).toBeVisible();
  // The tiles themselves, not a count beside the heading: `pins.length` is one
  // page rather than the number of matches, so the page no longer claims one.
  // M7 adds a real total from the service.
  expect(await tiles.count()).toBeGreaterThan(0);
});

test("a search that matches nothing says so", async ({ page }) => {
  await page.goto("/search?q=zzzzznothingmatchesthis");
  await expect(page.getByText(/No artworks match/)).toBeVisible();
  await expect(page.locator(".masonry-tile")).toHaveCount(0);
});

test("the skip link moves focus to the content", async ({ page }) => {
  // What this catches: a bypass link that scrolls but does not move focus, which
  // leaves a keyboard user tabbing back through the whole rail. `tabindex="-1"`
  // on the target is what makes the difference, and nothing visual shows it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  await page.keyboard.press("Tab");
  const skipLink = page.getByRole("link", { name: "Skip to content" });
  await expect(skipLink).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(page.locator("main#view")).toBeFocused();
});

test("the whole site is disallowed to crawlers", async ({ page }) => {
  const response = await page.goto("/robots.txt");
  expect(response?.status()).toBe(200);
  expect(await response?.text()).toContain("Disallow: /");
});
