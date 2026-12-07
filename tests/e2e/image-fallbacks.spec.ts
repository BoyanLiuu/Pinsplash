import { expect, test } from "@playwright/test";

import { openWall } from "./helpers/wall";

/**
 * The two decisions in M4 that nothing else can see.
 *
 * Both are the kind a later simplification undoes without noticing, because
 * with JavaScript on and motion unrestricted the page looks identical either
 * way.
 */

const WIDTH = 1200;

test("shows every image with no JavaScript at all", async ({
  browser,
  baseURL,
}) => {
  // The whole reason the reveal is built the way it is. `tile-image.tsx` renders
  // `data-revealed="true"` and the client only ever sets it to `"false"` on an
  // image that had not loaded by hydration — so the fade is *added* to something
  // invisible, never removed from something visible.
  //
  // The obvious implementation — `opacity: 0` in the stylesheet, revealed by
  // script — would leave a reader with no JavaScript looking at a wall of
  // coloured boxes forever, and would pass all 31 of the other browser tests:
  // the geometry specs do not look at opacity, and every other spec runs with
  // scripts on.
  const { context, page } = await openWall(browser, baseURL!, {
    width: WIDTH,
    javaScriptEnabled: false,
  });

  const states = await page.locator(".tile-image").evaluateAll((images) =>
    images.map((image) => ({
      revealed: image.getAttribute("data-revealed"),
      opacity: getComputedStyle(image).opacity,
    })),
  );
  await context.close();

  expect(states.length).toBeGreaterThan(0);
  for (const [index, state] of states.entries()) {
    expect(state.revealed, `tile ${index}`).toBe("true");
    expect(state.opacity, `tile ${index}`).toBe("1");
  }
});

test("does not fade images in under reduced motion", async ({ browser }) => {
  // §6.3: "shows it at once under reduced motion". A 200 ms fade in forty places
  // at once is precisely what the preference exists to switch off, and a CSS
  // media query is easy to drop in a refactor with nothing to notice it.
  const context = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: WIDTH, height: 900 },
  });
  const page = await context.newPage();
  await page.goto("/");
  await page.locator(".tile-image").first().waitFor();

  const durations = await page
    .locator(".tile-image")
    .evaluateAll((images) =>
      images.map((image) => getComputedStyle(image).transitionDuration),
    );
  await context.close();

  expect(durations.length).toBeGreaterThan(0);
  expect(new Set(durations)).toEqual(new Set(["0s"]));
});

test("draws a focus ring on the tile the keyboard is on", async ({ page }) => {
  // What this catches, because it already happened: the ring was on the link
  // inside the tile, and `.masonry-tile`'s `overflow: hidden` — which the tile
  // needs to clip the image to its rounded corners — clipped every pixel of it
  // away. An ancestor's overflow clips a descendant's `box-shadow` *and* its
  // `outline`, so there was no focus indicator anywhere in the feed, and nothing
  // in the suite could tell: the accessible name and the click both still worked.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto("/");

  const firstLink = page.locator(".tile-link").first();
  await firstLink.focus();
  await expect(firstLink).toBeFocused();

  const ring = await page
    .locator(".masonry-tile")
    .first()
    .evaluate((tile) => getComputedStyle(tile).boxShadow);

  // A real shadow, not `none` — and on the tile, which is the element that owns
  // the rounding the ring follows and the clipping that broke it.
  expect(ring).not.toBe("none");
  expect(ring).toContain("px");
});
