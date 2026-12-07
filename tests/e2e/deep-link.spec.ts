import { expect, test } from "@playwright/test";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { photoHref } from "@/lib/feed/photo-href";

import { gotoWall, openOverlay, tileInView } from "./helpers/wall";

/**
 * A photo's URL works on its own (`ux-34`).
 *
 * **The failure this catches is a detail view that only exists as an overlay.**
 * The overlay is an intercepted route, so it is easy to build one that renders
 * beautifully over the feed and 404s — or renders an empty panel — when the same
 * URL is pasted into a new tab, which is the only way anyone else will ever see
 * it. So the cold load is opened in its own context, with nothing carried over
 * but the URL, and compared against what the overlay shows.
 */

const WIDTH = 1200;

/**
 * An Unsplash row, chosen by **predicate rather than by index**.
 *
 * `FIXTURE_PINS[12]` happens to be an Unsplash photograph today. The fixture
 * holds `aic:` rows at indices 4, 9, 19, 20 and on, and the museum's CDN refuses
 * a headless user agent — so re-running the ingest could move an artwork to
 * index 12 and this spec's `naturalWidth > 0` assertion would fail as "the
 * detail image never decoded", i.e. as a product bug. The one assertion in the
 * suite that depends on real image bytes should not depend on a positional
 * accident.
 */
const subject = FIXTURE_PINS.find((row) => row.source === "unsplash")!;

test("a photo URL opened cold renders the full page with related images", async ({
  page,
}) => {
  // The shared `page` fixture, which inherits the project's `use` options —
  // including the Chrome user agent the museum's CDN requires. A hand-built
  // `browser.newContext()` was doing this with no page to isolate from, and
  // dropping that one line is what `openWall`'s doc comment exists to warn
  // about.
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.goto(photoHref(subject.id));

  // The image itself, at its own size — not a tile, and not a placeholder.
  const image = page.locator("article img").first();
  await expect(image).toBeVisible();
  expect(
    await image.evaluate((img: HTMLImageElement) => img.naturalWidth),
    "the detail image never decoded",
  ).toBeGreaterThan(0);

  // The credit, which Appendix A.1 item 9 makes non-optional.
  await expect(
    page.getByRole("link", { name: /Unsplash|Art Institute/ }),
  ).toBeVisible();

  // And the related wall, through the same Masonry as every other feed. One
  // query for both facts rather than a count and then a list.
  await expect(
    page.getByRole("heading", { name: "Related photos" }),
  ).toBeVisible();
  const relatedIds = await page
    .locator('[data-wall="related"] [data-pin-id]')
    .evaluateAll((tiles) => tiles.map((t) => t.getAttribute("data-pin-id")));

  expect(relatedIds.length).toBeGreaterThan(5);
  // Related images are a feed of their own: none of them is the subject.
  expect(relatedIds).not.toContain(subject.id);
});

test("the overlay and the cold page show the same photo", async ({
  page,
  browser,
}) => {
  // One component behind two routes, which is the claim worth holding: a reader
  // who clicks a tile and a reader who follows a shared link must see the same
  // thing, not two views that drifted apart.
  await gotoWall(page, WIDTH);
  const { pinId } = await openOverlay(page);

  const inOverlay = await page
    .getByRole("dialog")
    .locator("article h1")
    .textContent();

  const context = await browser.newContext({
    viewport: { width: WIDTH, height: 900 },
  });
  const cold = await context.newPage();
  await cold.goto(photoHref(pinId));
  await expect(cold.locator("article h1")).toHaveText(inOverlay!);
  await context.close();
});

test("a tile's link is a real URL, so it survives a middle click", async ({
  page,
}) => {
  // The overlay intercepts a *click*; the href is what makes the tile shareable,
  // openable in a new tab, and announced with a destination. A tile whose
  // navigation lived in an onClick would pass every other test here.
  // `gotoWall` already waits for the wall.
  await gotoWall(page, WIDTH);
  const { link, pinId } = await tileInView(page);
  await expect(link).toHaveAttribute("href", photoHref(pinId));
});
