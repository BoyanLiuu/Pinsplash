import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { FeedWall } from "@/components/feed-wall";
import { feedKey } from "@/lib/feed/fetch-page";
import { Skeleton } from "@/components/ui/skeleton";
import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { getFeedPage } from "@/lib/server/feed-service";

/**
 * The search page.
 *
 * With no query it is the prototype's search landing (`.slanding` in
 * `impeccable/index.html`); with one it names the query and shows the matches
 * through the same Masonry the home feed uses — which is the proof the component
 * lays out any feed, not just the Editorial one.
 *
 * M7 adds the filter bar (orientation and colour), the debounced client input,
 * the recent-search suggestions and paging. The results themselves are here
 * because the page would otherwise have to claim something untrue: the service
 * answers `?q=forest` with matches, and a page that said "no photos match" while
 * the API returned ten would be a lie with a test holding it in place.
 *
 * The page itself is synchronous so its chrome comes straight from the cache, and
 * the only part that reads the request sits inside `Suspense` — which
 * `cacheComponents` enforces at build time rather than silently making the whole
 * page per-request (ARCHITECTURE §6.4).
 */

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <AppShell current="/search">
      <Suspense fallback={<SearchResultsFallback />}>
        <SearchResults searchParams={searchParams} />
      </Suspense>
    </AppShell>
  );
}

const SearchResults = async ({
  searchParams,
}: Pick<PageProps<"/search">, "searchParams">) => {
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim() : "";

  if (!query) {
    return (
      <SearchMessage title="Search">
        Search the library by subject, place or mood. Filter by orientation and
        colour once you have results.
      </SearchMessage>
    );
  }

  const feedQuery = { kind: "search", q: query } as const;
  const firstPage = await getFeedPage(feedQuery, null, FIRST_PAGE_SIZE);
  const { pins } = firstPage;

  if (pins.length === 0) {
    return (
      <SearchMessage title={query}>
        No photos match “{query}”. Try a different word, or browse the feed.
      </SearchMessage>
    );
  }

  // No count under the heading. `pins.length` is one page, not the number of
  // matches, so "40 photos" would be wrong for every query with more than forty
  // — and M5 appending page 2 would not change the number. M7 adds a real total
  // alongside the filter bar, from the service rather than from the page.
  return (
    <>
      <h1 className="py-6 text-2xl font-semibold">{query}</h1>
      <FeedWall
        key={feedKey(feedQuery).join("|")}
        query={feedQuery}
        firstPage={firstPage}
        label={`Results for ${query}`}
      />
    </>
  );
};

/**
 * The page's one text-only state: the landing copy, or no matches.
 *
 * Both are a heading and a sentence at the same width, and they were two copies
 * of the same four lines of markup — which is how one of them ends up restyled
 * and the other not.
 */
const SearchMessage = ({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) => (
  <div className="max-w-xl py-10">
    <h1 className="text-2xl font-semibold">{title}</h1>
    <p className="mt-2 text-sm text-muted-foreground">{children}</p>
  </div>
);

const SearchResultsFallback = () => (
  <div className="max-w-xl py-10">
    <Skeleton className="h-8 w-40" />
    <Skeleton className="mt-3 h-4 w-full max-w-sm" />
  </div>
);
