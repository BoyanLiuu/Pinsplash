import { defineConfig, devices } from "@playwright/test";

// 3031 = project 31, not the shared default. Port 3000 is routinely occupied by
// another app in this workspace, and reusing a server on a shared port silently
// runs the whole suite against whatever answered.
const PORT = 3031;

// `localhost`, NOT `127.0.0.1`. `next start -H localhost` binds whatever
// `localhost` resolves to, which on macOS is `::1` first — so a config pointed at
// `127.0.0.1` waits for a server that is listening on the other loopback address
// and fails with "Timed out waiting 240000ms from config.webServer", which reads
// like a slow build rather than a wrong address.
const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  /**
   * One retry locally too.
   *
   * **Because about five specs deliberately fetch from live third-party CDNs**
   * — `image-loading`, `image-rungs` and `lazy-below` measure the real image
   * path against Unsplash and the museum, which is the point of them — and
   * under six parallel workers those requests time out often enough that a
   * different innocent spec fails on most full runs. Confirmed pre-existing:
   * the suite flakes the same way with M8c's specs excluded entirely.
   *
   * A retry rather than making them hermetic, which would delete the thing they
   * check, and rather than deleting them, which is what let three `sizes` bugs
   * through in M8. A spec that fails twice in a row is still a failure.
   */
  retries: process.env.CI ? 2 : 1,
  reporter: "list",
  use: {
    baseURL: ORIGIN,
    trace: "on-first-retry",
  },
  // One browser until M13, which adds Firefox and WebKit for the cross-browser
  // first-paint geometry check. Viewport is set per test rather than per project:
  // these specs assert layout at named widths (375 / 800 / 1024 / 1200 / 1440 /
  // 1600), and a project-level viewport would quietly override them.
  // `devices["Desktop Chrome"]` supplies a real `Chrome/…` user-agent, which
  // matters more than it looks: the museum's CDN answers `403` to any request
  // whose `User-Agent` says `HeadlessChrome`, which is Chromium's default. This
  // project fixture was never affected — the gap was `browser.newContext`, which
  // does not inherit `use` — so the fix lives in `tests/e2e/helpers/wall.ts`,
  // and `tests/e2e/helpers/user-agent.ts` records the measured matrix.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Production build, not `next dev`. The cache headers on `/api/feed`, the
    // `'use cache'` page lifetimes and the first-paint HTML are all things that
    // only behave correctly in a build, and a suite that passes under `dev` and
    // fails in production is worse than no suite.
    command: "pnpm build && pnpm start",
    url: ORIGIN,
    // Never reuse: the command rebuilds, so a leftover server would serve a stale
    // build and the run would look green against code that is not under test.
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
