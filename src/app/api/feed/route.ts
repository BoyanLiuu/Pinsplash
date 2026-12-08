import type { NextRequest } from "next/server";

import { parseFeedRequest } from "@/lib/feed/schema";
import type { FeedQuery } from "@/lib/feed/schema";
import { InvalidCursorError, getFeedPage } from "@/lib/server/feed-service";

/**
 * `GET /api/feed` — the only data route in the app (ARCHITECTURE §3).
 *
 * A Route Handler rather than a Server Action or an RSC payload, because TanStack
 * Query on the client drives this page by page and needs a plain cacheable URL.
 * The pages call `getFeedPage` directly for their own first page, so this route
 * only ever serves pages 2 and on — and the M5 spec
 * `infinite-scroll.spec.ts` is what holds that true.
 */

/**
 * One hour at Vercel's edge, then a background rebuild.
 *
 * The Editorial, topic, search and related feeds have a fixed order and no
 * personalisation, so a page's URL and response are identical for every visitor
 * — which is the whole reason this is cacheable (ARCHITECTURE §6.4).
 * `stale-while-revalidate` means a visitor after the hour still gets the old
 * copy immediately while the edge refetches behind them, so nobody waits for a
 * rebuild.
 */
const SHARED_CACHE_HEADER =
  "public, s-maxage=3600, stale-while-revalidate=86400";

/**
 * **`kind=ids` is never shared, and that is the point of it.**
 *
 * It is the app's first per-reader request: the id list *is* someone's likes or
 * their viewing history, sent as a query string. The header above assumes the
 * opposite — its own comment says "identical for every visitor" — so inheriting
 * it would mean a reader's liked list sitting in a shared edge cache key, and in
 * edge logs, marked cacheable by any intermediary between them and us. That
 * contradicts the reason this data is kept on the device at all (`recent.ts`:
 * "nothing here should reach the server").
 *
 * It also would not work as a cache: the key is the id combination, so there is
 * one entry per device — the opposite of what an edge cache is for. And it has
 * nothing to gain, being forty primary-key lookups.
 */
const PRIVATE_CACHE_HEADER = "private, no-store";

/** The header a kind's answer may be stored under. */
const cacheHeaderFor = (kind: FeedQuery["kind"]): string =>
  kind === "ids" ? PRIVATE_CACHE_HEADER : SHARED_CACHE_HEADER;

/**
 * An error is never cached. A 400 cached for an hour would pin a transient
 * mistake — a bad cursor from a stale bookmark — to that URL for every visitor
 * who follows the same link.
 */
const NO_STORE_HEADER = "no-store";

const badRequest = (message: string) =>
  Response.json(
    { error: message },
    { status: 400, headers: { "Cache-Control": NO_STORE_HEADER } },
  );

export async function GET(request: NextRequest) {
  const parsed = parseFeedRequest(request.nextUrl.searchParams);
  // The message names the bad field, which is what makes a 400 actionable; it
  // never echoes the submitted value back into the response.
  if (!parsed.ok) return badRequest(parsed.message);

  const { query, cursor, size } = parsed.request;

  try {
    const { pins, nextCursor } = await getFeedPage(query, cursor, size);
    return Response.json(
      { pagination: { size: pins.length, nextCursor }, pins },
      { headers: { "Cache-Control": cacheHeaderFor(query.kind) } },
    );
  } catch (error) {
    if (error instanceof InvalidCursorError) {
      return badRequest(`cursor: ${error.reason}`);
    }
    throw error;
  }
}
