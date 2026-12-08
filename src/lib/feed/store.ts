"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import {
  FEED_QUERY_OPTIONS,
  fetchFeedPage,
  feedKey,
  feedPageUrl,
} from "@/lib/feed/fetch-page";
import { mergePins } from "@/lib/feed/merge";
import { pageSizeFor } from "@/lib/feed/page-size";
import type { FeedQuery } from "@/lib/feed/schema";
import type { ColumnCount } from "@/lib/masonry/breakpoints";
import type { FeedPage } from "@/lib/server/feed-service";

/**
 * The feed, page by page (ARCHITECTURE §6.5).
 *
 * **Masonry never fetches.** It says "the reader is near the end" and this
 * decides whether that means anything. Keeping the two apart is what lets the
 * wall stay a pure function of the pins it is given, which is what M3's
 * server-rendered first paint and M6's virtualisation both depend on.
 *
 * **A feed's identity is its query key.** `['feed', kind, …filters]` — so adding
 * a filter or switching topics is not a mutation of this feed, it is a different
 * feed. TanStack Query then does three things for free that are each fiddly by
 * hand: it aborts the old feed's in-flight request through its `AbortSignal`, it
 * files a response that arrives anyway under the *old* key where nothing renders
 * it, and it still has the old feed's pages if the reader goes back. That is the
 * whole of N5's "a late answer for an abandoned feed is never shown".
 */

export type FeedStore = {
  pins: FeedPage["pins"];
  /** True while a page is on its way, which is what the loading row shows. */
  loading: boolean;
  /** Set once a page has failed every retry it was allowed. */
  error: Error | null;
  /** False once the server has no more pages for this feed. */
  hasMore: boolean;
  /**
   * How many pages have been fetched, including the server's.
   *
   * What the sentinel re-arms on. The deduped pin count is the wrong signal: a
   * page that contributes no new pins leaves it unchanged, so the observer is
   * never rebuilt and the chain stalls with neither a spinner nor an end marker.
   * `mergePins` makes that impossible today and M9's real queries are where it
   * stops being impossible.
   */
  pageCount: number;
  /** What Masonry's sentinel calls. Safe to call repeatedly. */
  loadMore: () => void;
  /** What the error state's Retry calls — the same cursor, not a fresh feed. */
  retry: () => void;
};

/**
 * Flatten the pages, at module level so the identity never changes.
 *
 * An inline arrow here is a new `select` every render, which makes TanStack
 * re-run it — a full merge over every page — and then lean on
 * `structuralSharing`'s deep compare of the result to hand back the previous
 * object. That deep compare was the only thing keeping `pins` referentially
 * stable, and `pins` identity is what stops `FeedContinuation`'s notify effect
 * firing on every render. Hoisted, TanStack caches the result while `data` and
 * `select` are both unchanged, and the merge runs once per page instead of once
 * per render.
 */
const selectFeed = (data: { pages: FeedPage[] }) => ({
  pins: mergePins(data.pages),
  pageCount: data.pages.length,
});

export const useFeed = ({
  query,
  firstPage,
  columns,
}: {
  query: FeedQuery;
  /**
   * The page already in the HTML, with its cursor.
   *
   * Seeded as `initialData` rather than fetched, which is the point of
   * `infinite-scroll.spec.ts`: the server put 40 pins and their four
   * layouts in the response, and a client that asked for them again would
   * download the same page twice and have nothing to show for it.
   */
  firstPage: FeedPage;
  /** The active column count, which sets how big later pages are. */
  columns: ColumnCount;
}): FeedStore => {
  const size = pageSizeFor(columns);

  const result = useInfiniteQuery({
    queryKey: feedKey(query),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchFeedPage(feedPageUrl(query, pageParam, size), signal),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialData: { pages: [firstPage], pageParams: [null] },
    // `staleTime` and the retry policy, from the module that owns them — the
    // same three lines were written out here, in `use-pins-by-ids.ts` and then
    // a third time in `upload-detail.tsx`, with the argument for 300 ms
    // doubling attached to only one of the copies.
    ...FEED_QUERY_OPTIONS,
    // Long enough that opening the detail overlay and coming back never loses
    // the feed. The overlay is an intercepted route so the feed stays mounted
    // anyway (§6.5), but a cold `/photo/[id]` and a browser Back should not
    // start the wall over either. This one *is* the feed's own, so it stays.
    gcTime: 30 * 60 * 1000,
    select: selectFeed,
  });

  return {
    pins: result.data?.pins ?? firstPage.pins,
    pageCount: result.data?.pageCount ?? 1,
    loading: result.isFetchingNextPage,
    // Narrowed rather than cast: `useInfiniteQuery`'s error type widens to
    // `unknown` because `queryFn` can throw anything, and the error state needs
    // something it can show.
    error: result.error instanceof Error ? result.error : null,
    hasMore: result.hasNextPage,
    loadMore: () => {
      // Three guards, each for a request that should not be sent:
      //
      // - `hasNextPage` — the feed is over.
      // - `isFetchingNextPage` — the sentinel can cross the viewport several
      //   times during one fast scroll, and a second `fetchNextPage` would queue
      //   a request for a page already coming.
      // - `error` — **a page that has already failed every retry must not be
      //   asked for again automatically.** The error row with its Retry button
      //   is the contract: the reader decides. Without this the sentinel
      //   re-fetches on every re-arm, so a 400 that is never retried by policy
      //   gets retried anyway by the observer — measured as two requests where
      //   the test expected one, and against a down host it is an unbounded
      //   loop with the error row flickering.
      if (result.hasNextPage && !result.isFetchingNextPage && !result.error) {
        void result.fetchNextPage();
      }
    },
    // `fetchNextPage` again, not `refetch`: the cursor is still the one that
    // failed, so this continues the feed. `refetch` would re-request every page
    // the reader already has — which is what `fetch-error.spec.ts` guards.
    retry: () => void result.fetchNextPage(),
  };
};
