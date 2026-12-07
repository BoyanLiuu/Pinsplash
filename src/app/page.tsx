import { cacheLife } from "next/cache";

import { AppShell } from "@/components/app-shell";
import { FeedWall } from "@/components/feed-wall";
import { TopicTabs } from "@/components/topic-tabs";
import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { getFeedPage } from "@/lib/server/feed-service";

/**
 * The home feed — the Editorial feed, in its one fixed order.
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

  const query = { kind: "home" } as const;
  const firstPage = await getFeedPage(query, null, FIRST_PAGE_SIZE);

  return (
    <AppShell current="/">
      {/* Editorial is the current tab here, which is what `null` means — the
          home feed is not one of the nine topics. */}
      <TopicTabs current={null} />
      <h1 className="sr-only">Pinsplash</h1>
      {/* The page and its cursor are handed down, not re-fetched: the HTML
          already holds 40 pins and their four layouts, and the store continues
          from this cursor at page 2 (`infinite-scroll.spec.ts`). */}
      <FeedWall
        query={query}
        firstPage={firstPage}
        label="Photographs and artworks"
      />
    </AppShell>
  );
}
