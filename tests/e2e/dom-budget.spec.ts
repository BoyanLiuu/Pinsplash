import { expect, test } from "@playwright/test";

import {
  MOUNT_BUDGET,
  appendToEnd,
  feedTotal,
  gotoWall,
  mountedCount,
  scrollToFraction,
  wallHeight,
} from "./helpers/wall";

/**
 * Thousands of tiles cost the same as forty (ARCHITECTURE §6.2, N2).
 *
 * This is the whole milestone in one assertion. Without it the DOM grows with
 * the feed, which on a long read is a page that gets slower the longer someone
 * enjoys it — and the symptom is not a bug report, it is a reader leaving.
 * Nothing about the feed *looks* different either way, which is why only a node
 * count can see it.
 *
 * **The ceiling is measured, not guessed.** §6.2 takes "about 40 tiles on
 * desktop" from the reference and says the overscan is tuned at M13; the plan
 * wrote 45 before there was anything to measure. With half a viewport of
 * overscan, sampled at 21 depths down a fully loaded feed (re-measured on
 * 9 December 2026 against the museum library):
 *
 * | viewport | median | worst |
 * |---|---|---|
 * | 1920 × 1080 | 44 | 48 |
 * | 1600 × 900 | 48 | 56 |
 * | 1440 × 900 | 52 | **60** |
 * | 1024 × 900 | 48 | 52 |
 * | 390 × 900 | 28 | 32 |
 *
 * The window is inherently a little wider than the visible band, because the
 * clamp lookback can start it a row early and the forward scan includes every
 * tile *beginning* before the limit, which at five columns is up to five extra;
 * `find-window.ts` then rounds the window outwards to a block of 4 so the wall
 * stops re-rendering on 73% of frames.
 *
 * **The numbers above are a third higher than the fixture's were, and nothing
 * about the window changed.** A wide artwork clamps to 0.42 of its column width
 * (`clamp.ts`), where a stock photograph rarely reached the clamp at all — so
 * more short tiles fit the same band. The ceiling is **64**: the worst case plus
 * the same four tiles of headroom the earlier calibration carried, and still a
 * fifth of what losing the window entirely would produce here.
 *
 * Worth carrying to M13: the phone sits at 28 against §6.2's "10-20", so if the
 * overscan is tuned, that is the case to tune for.
 *
 * **It walks a topic, not the home feed, and that changed at M10.** The library
 * became 2,582 artworks, and loading all of it in a browser is 65 scroll-and-
 * fetch rounds before the first measurement — minutes of suite time for depth
 * that changes nothing about the window. `Water` is the smallest topic at ~345
 * rows: deeper than the 207-pin fixture this was written against, loaded in nine
 * rounds, and *fully* loaded, which is what keeps the 21 samples below stable —
 * on a partly loaded feed, sampling near the bottom triggers another fetch and
 * the wall grows under the measurement.
 *
 * `find-window.test.ts` covers 2,000 tiles in Node, where depth costs nothing.
 */

const BUDGET = MOUNT_BUDGET;
/** The smallest topic: enough depth to mean something, few enough to load. */
const FEED = "water";
const PATH = `/topic/${FEED}`;

test("mounts no more than the budget at any depth", async ({ page }) => {
  await gotoWall(page, 1440, { path: PATH });

  // **Load the whole feed first, then sample.** An earlier version scrolled and
  // sampled in one loop, waiting two frames for each append — and a round trip
  // takes longer than that, so the loop saw no growth and exited after one
  // round. It then reported the server's forty tiles as the worst case and
  // passed with virtualisation switched off entirely. Verified by mutation:
  // this version fails, that one did not.
  const total = await appendToEnd(page);
  expect(total, "the feed did not get long enough to mean anything").toBe(
    await feedTotal(`kind=topic&topic=${FEED}`),
  );

  // From 1/20 rather than 0: the page is already at the top after
  // `appendToEnd` scrolled back, and `scrollToFraction` waits for the window to
  // *move*, which a scroll to where you already are cannot do. A budget
  // assertion is trivially satisfied by a window that has not updated yet, so
  // the wait has to be real.
  const counts: number[] = [await mountedCount(page)];
  for (let step = 1; step <= 20; step += 1) {
    await scrollToFraction(page, step / 20);
    counts.push(await mountedCount(page));
  }

  const worst = Math.max(...counts);
  expect(
    worst,
    `mounted tile counts down the whole feed: ${counts.join(", ")}`,
  ).toBeLessThanOrEqual(BUDGET);
  // And every depth really did mount something, so the budget is not being met
  // by a window that collapsed to nothing.
  expect(Math.min(...counts)).toBeGreaterThan(0);
});

test("keeps the scrollbar honest while tiles are unmounted", async ({
  page,
}) => {
  // §6.2: the container's height is the tallest column's full extent whatever is
  // mounted. If it shrank to the window, the scrollbar would jump on every
  // scroll and the document would end somewhere other than the feed does — the
  // classic virtualisation failure, and one that looks like a browser bug.
  await gotoWall(page, 1440, { path: PATH });
  await appendToEnd(page);

  const atEnd = await wallHeight(page);
  await scrollToFraction(page, 0.5);
  await scrollToFraction(page, 0);

  expect(await mountedCount(page)).toBeLessThanOrEqual(BUDGET);
  // Unchanged after scrolling away from the tiles that defined it.
  expect(await wallHeight(page)).toBe(atEnd);
});
