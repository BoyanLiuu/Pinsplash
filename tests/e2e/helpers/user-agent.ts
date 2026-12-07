import { devices } from "@playwright/test";

/**
 * A real Chrome user-agent, used by every context in this suite.
 *
 * **Measured, and load-bearing.** The Art Institute's CDN answers `403
 * text/html` to any request whose `User-Agent` contains `HeadlessChrome`, which
 * is what Chromium sends by default — so the artwork tiles failed in the suite
 * while working perfectly in a real browser. The full matrix, probed directly
 * against one IIIF URL:
 *
 * | User-Agent | `Referer` | Answer |
 * |---|---|---|
 * | `Chrome/…` | none | **200** |
 * | `Chrome/…` | `http://localhost:3031/` | 403 |
 * | `HeadlessChrome/…` | none | 403 |
 * | `HeadlessChrome/…` | `http://localhost:3031/` | 403 |
 *
 * The referrer half is a real product problem, and it is fixed in the product:
 * `referrerPolicy="no-referrer"` on every image and every preload. The
 * user-agent half is the suite's alone — no reader's browser sends
 * `HeadlessChrome`, so a suite that does is testing a request nobody will ever
 * make, and would report a broken feed for a reason that does not exist outside
 * CI.
 *
 * Taken from Playwright's own `Desktop Chrome` descriptor rather than written
 * out, so it tracks the bundled Chromium's version instead of rotting.
 */
export const CHROME_USER_AGENT = devices["Desktop Chrome"].userAgent!;
