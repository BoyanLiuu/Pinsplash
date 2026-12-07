/**
 * Measure the hysteresis: how often the mounted set changes over one scroll
 * pass, and the worst-case mounted count. Run against the production server
 * that `pnpm test:e2e` uses:
 *
 *   pnpm build && pnpm start -p 3031 &
 *   pnpm exec tsx tests/measure-window.mts
 */
import { chromium } from "@playwright/test";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://localhost:3031/", { waitUntil: "load" });

// Load the whole feed.
for (let round = 0; round < 40; round += 1) {
  const before = await page.locator(".masonry-tile").count();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(400);
  const after = await page.locator(".masonry-tile").count();
  const setsize = Number(
    await page.locator(".masonry-tile").first().getAttribute("aria-setsize"),
  );
  if (setsize >= 207 && after === before) break;
}
const total = await page
  .locator(".masonry-tile")
  .first()
  .getAttribute("aria-setsize");

await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(300);

// Watch the mounted set change, frame by frame, over a slow pass down the feed.
const MEASURE = `(async () => {
  const key = () => {
    const tiles = document.querySelectorAll(".masonry-tile");
    return tiles.length + ":" + (tiles[0] ? tiles[0].getAttribute("aria-posinset") : "");
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  let changes = 0;
  let previous = key();
  let worst = document.querySelectorAll(".masonry-tile").length;
  const height = document.body.scrollHeight - window.innerHeight;
  const started = performance.now();

  for (let y = 0; y <= height; y += 35) {
    window.scrollTo(0, y);
    await frame();
    await frame();
    const now = key();
    if (now !== previous) { changes += 1; previous = now; }
    worst = Math.max(worst, document.querySelectorAll(".masonry-tile").length);
  }
  const frames = Math.ceil(height / 35);
  const perFrameUs = Math.round(((performance.now() - started) / frames) * 1000);
  return { changes, worst, frames, height, perFrameUs };
})()`;

const result = (await page.evaluate(MEASURE)) as {
  changes: number;
  worst: number;
  frames: number;
  height: number;
  perFrameUs: number;
};

console.log(JSON.stringify({ total: Number(total), ...result }, null, 2));
await browser.close();
