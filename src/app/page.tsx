import { cacheLife } from "next/cache";

import { AppShell } from "@/components/app-shell";
import { FeedWall } from "@/components/feed-wall";
import { TopicTabs } from "@/components/topic-tabs";
import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { getFeedPage } from "@/lib/server/feed-service";

/**
 * The home feed — All, in its one fixed order.
 *
 * The first page is read on the server through the service, not fetched from
 * `/api/feed`: the route exists for pages 2 and on (M5), and fetching page one
 * from the browser would mean the HTML carried no pins at all.
 *
 * `Masonry` computes all four column counts' positions here, and CSS picks one —
 * so this one HTML response is correct for every screen, which is also what
 * makes it cacheable (ARCHITECTURE §6.1 option C, §6.4).
 *
 * **`'use cache'` with the `hours` profile**, which is §6.4's option A. Checked
 * against the installed Next 16.4.6 rather than assumed: `cacheLife('hours')` is
 * `stale: 300`, `revalidate: 3600`, `expire: 86400`. So a visitor after the hour
 * is served the existing copy immediately while the rebuild happens behind them
 * — nobody waits for an ingest's worth of new images — and an untouched copy is
 * dropped after a day instead of being kept forever.
 *
 * The page reads nothing from the request, which is what makes this legal with
 * no `Suspense` boundary: under `cacheComponents`, reading `params`, cookies or
 * headers inside a cached component fails the build rather than quietly turning
 * the whole page per-request.
 */
export default async function HomePage() {
  "use cache";
  cacheLife("hours");

  /**
   * **NOTHING INSIDE THIS BOUNDARY MAY READ THE REQUEST** — not `headers()`,
   * `cookies()`, `params` or `auth()`. Next fails the *build* on it, not the
   * request: *"`headers()` can't be read inside `use cache`"*. `<Suspense>`
   * does not rescue it, which is the first thing anyone tries.
   *
   * That includes `AppShell`, which is inside this call. So **per-reader
   * chrome cannot go in the header on this route** — a greeting, an avatar, a
   * "saved" badge. M10a met this with the sign-in control and left it a plain
   * link for everyone.
   *
   * It is the boundary's *placement*, not the architecture: `/search` and
   * `/photo/[id]` render `AppShell` outside their request-dependent part and
   * keep it prerendered, and this page could too by moving `'use cache'` down
   * around the feed. What settles it is the cost of doing that, which is not
   * §6.1's — one HTML correct for every screen survives, because the four
   * column layouts are computed inside `Masonry`. The cost is §6.4's first
   * table row: this route and the nine topic pages stop being one edge-served
   * response for everyone, and `/` and `/topic/:slug*` have to enter
   * `proxy.ts`'s matcher — the session-lookup-in-front-of-the-hot-path that
   * file exists to avoid. Whoever wants the avatar owns that trade.
   */

  const query = { kind: "home" } as const;
  const firstPage = await getFeedPage(query, null, FIRST_PAGE_SIZE);

  return (
    <AppShell current="/">
      {/* All is the current tab here, which is what `null` means — the
          home feed is not one of the nine topics. */}
      <TopicTabs current={null} />
      <h1 className="sr-only">Pinsplash</h1>
      {/* The page and its cursor are handed down, not re-fetched: the HTML
          already holds 40 pins and their four layouts, and the store continues
          from this cursor at page 2 (`infinite-scroll.spec.ts`). */}
      <FeedWall query={query} firstPage={firstPage} label="Artworks" />
    </AppShell>
  );
}
