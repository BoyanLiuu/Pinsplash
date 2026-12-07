import { cacheLife } from "next/cache";

import { AppShell } from "@/components/app-shell";
import { Masonry } from "@/components/masonry";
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

  const { pins } = await getFeedPage({ kind: "home" }, null, FIRST_PAGE_SIZE);

  return (
    <AppShell current="/">
      <h1 className="sr-only">Pinsplash</h1>
      <Masonry pins={pins} />
    </AppShell>
  );
}
