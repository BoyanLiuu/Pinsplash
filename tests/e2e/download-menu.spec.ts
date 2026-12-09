import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { COUNTS_ENDPOINT } from "@/lib/counts/endpoint";

import { feedIds, gotoWall, openOverlay, openPhotoPage } from "./helpers/wall";

/**
 * Every `POST /api/counts` the page makes, with its body.
 *
 * **Observed inside the page, and `postDataBuffer` is why.** The body is a
 * `Blob` — `sendBeacon` takes its Content-Type from one — and Playwright
 * returns nothing for either body accessor on a beacon, so a network listener
 * sees the request and reports an empty string, which reads as "no count was
 * sent". Wrapping `sendBeacon` records what the app asked for *and* still calls
 * through, so the request below is a real one: the `page.on("request")`
 * assertion in each test is what proves it left the browser.
 */
const watchCounts = async (page: Page) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes(COUNTS_ENDPOINT) &&
      request.method() === "POST"
    ) {
      requests.push(request.url());
    }
  });

  await page.addInitScript(() => {
    const sent: string[] = [];
    (window as unknown as { __counts: string[] }).__counts = sent;
    const original = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, body) => {
      if (body instanceof Blob)
        void body.text().then((text) => sent.push(text));
      return original(url, body);
    };
  });

  return {
    /** How many increments left the browser, per the network. */
    requests,
    /** The bodies the page handed to `sendBeacon`, parsed. */
    bodies: async () =>
      (
        await page.evaluate(
          () => (window as unknown as { __counts: string[] }).__counts ?? [],
        )
      ).map((text) => JSON.parse(text) as unknown),
    /**
     * Forget what has been seen so far.
     *
     * **It empties the array in place rather than assigning a new one**, because
     * the wrapper above closed over the original: replacing `window.__counts`
     * left the wrapper pushing into an array nothing reads, and every assertion
     * after a reset saw an empty list. A reload is the one case where assigning
     * is correct, and the init script does that itself.
     */
    reset: async () => {
      requests.length = 0;
      await page.evaluate(() => {
        (window as unknown as { __counts: string[] }).__counts.length = 0;
      });
    },
  };
};

/**
 * The download menu, and the counter a download increments (`ux-8`, M10b).
 *
 * **In a browser because the thing being tested is a browser mechanism.** The
 * sizes themselves have unit tests (`lib/images/download-sizes.test.ts`); what
 * only a real page can show is that choosing a row *saves a file* rather than
 * navigating to the image, which is what a cross-origin `<a download>` does and
 * which no amount of unit testing would have caught. The download is intercepted
 * rather than written to disk — Playwright's `download` event fires on the same
 * signal the browser acts on.
 */

const WIDTH = 1200;

/** The first artwork in the library, so the ladder is a large one with four rungs. */
const firstArtwork = async () => (await feedIds("kind=home"))[0];

test("lists the sizes that exist, widest last, with their real dimensions", async ({
  page,
}) => {
  const pinId = await firstArtwork();
  await openPhotoPage(page, pinId);

  await page.locator(".detail-download").click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();

  const rows = menu.getByRole("menuitem");
  // Four for a large artwork: 236, 400, 600 and 843. Asserted as a count rather
  // than as widths, because the ladder is the service's business and
  // `download-sizes.test.ts` owns its shape — what matters here is that the
  // menu rendered one row per rung rather than a fixed list.
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText("Small");
  await expect(rows.last()).toContainText("Largest");

  // Each row states a pixel size, which is the thing a reader chooses on.
  for (const row of await rows.all()) {
    await expect(row).toContainText(/\d+ × \d+/);
  }
});

test("saves a file rather than navigating to the image", async ({ page }) => {
  const pinId = await firstArtwork();
  await openPhotoPage(page, pinId);

  await page.locator(".detail-download").click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem").first().click();

  const saved = await download;
  // The width is in the name, so three downloads of one artwork do not
  // overwrite each other in the reader's folder.
  expect(saved.suggestedFilename()).toMatch(
    /^aic-.+-236\.(jpg|png|webp|avif)$/,
  );
  // Still on the photograph: a navigation here is the failure a cross-origin
  // `<a download>` produces, and it looks like the download "not working".
  await expect(page.locator("article img").first()).toBeVisible();
});

test("counts the download, and only after the file arrives", async ({
  page,
}) => {
  const pinId = await firstArtwork();
  // Before navigating: `addInitScript` only applies to documents loaded after
  // it is registered, so a watcher installed afterwards records nothing.
  const counted = await watchCounts(page);
  await openPhotoPage(page, pinId);

  // The view this visit counts is not the download, and asserting on a list
  // holding both would pass with the download missing.
  await counted.reset();

  await page.locator(".detail-download").click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem").first().click();
  await download;

  await expect
    .poll(() => counted.requests.length, { message: "no download was counted" })
    .toBeGreaterThan(0);
  expect(await counted.bodies()).toEqual([{ pinId, counter: "downloads" }]);
});

test("shows the view and download figures, and counts the view once", async ({
  page,
}) => {
  const pinId = await firstArtwork();

  const counted = await watchCounts(page);

  await openPhotoPage(page, pinId);

  /**
   * `ux-7`'s pair of figures. Zero is a real answer — "nobody has downloaded
   * this yet" — so the assertion is on each label and a number beside it.
   *
   * By text, not by `getByRole("term")`: a `<dt>` does map to `term`, but the
   * role has no accessible name computed from its own content, so a name filter
   * matches nothing. That cost a red test run before it cost a reader anything.
   */
  const activity = page.locator("dl", { has: page.getByText("Views") }).first();
  await expect(activity.getByText("Views", { exact: true })).toBeVisible();
  await expect(activity.getByText("Downloads", { exact: true })).toBeVisible();
  await expect(activity.locator("dd").first()).toHaveText(/^[\d,]+$/);

  await expect
    .poll(() => counted.requests.length, {
      message: "the view was not counted",
    })
    .toBeGreaterThan(0);
  expect(await counted.bodies()).toEqual([{ pinId, counter: "views" }]);

  // **Reloading does not count it again.** The device's recently-viewed list is
  // what suppresses it, so this is the one assertion that needs a second visit
  // in the same context.
  await counted.reset();
  await page.reload();
  await page.locator("article img").first().waitFor();
  await page.waitForTimeout(500);
  expect(counted.requests, "a reload counted a second view").toEqual([]);
  expect(await counted.bodies()).toEqual([]);
});

test("the overlay's download menu behaves the same as the page's", async ({
  page,
}) => {
  // Both routes render one `PhotoDetail`, and this is the check that the claim
  // survives a control with a portal in it: Radix renders the menu outside the
  // dialog's DOM, which is exactly where a dialog's focus trap can swallow it.
  await gotoWall(page, WIDTH);
  // `openOverlay`, not three hand-written lines: it goes through `tileInView`,
  // which is what keeps `locator.click()`'s scroll-into-view from moving the
  // feed under the test — the flake its own docblock was extracted for.
  await openOverlay(page);

  await page.locator(".detail-download").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem").first()).toBeVisible();

  // Escape closes the menu and leaves the overlay open — the two-layer
  // dismissal `overlay-focus.spec.ts` covers for the dialog itself.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(page.getByRole("dialog")).toBeVisible();
});
