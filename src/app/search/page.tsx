import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { FeedWall } from "@/components/feed-wall";
import { FilterBar } from "@/components/filter-bar";
import { FilterLink } from "@/components/filter-link";
import { RecentSearches } from "@/components/recent-searches";
import { RecordSearch } from "@/components/record-search";
import { PlainSearchForm } from "@/components/search-field";
import { SearchInput } from "@/components/search-input";
import { SearchIntentProvider } from "@/components/search-intent";
import { Skeleton } from "@/components/ui/skeleton";
import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { describeEmpty } from "@/lib/search/empty-state";
import {
  NO_FILTERS,
  hasFilters,
  readSearchState,
  searchFeedQuery,
} from "@/lib/search/search-url";
import type { SearchState } from "@/lib/search/search-url";
import { countFeed, getFeedPage } from "@/lib/server/feed-service";

/**
 * The search page: a query and two filters, all of it in the URL.
 *
 * Every piece of state here is a URL parameter, so a link reproduces exactly
 * what the sender saw, reload keeps it and back/forward move through it (§3).
 * `search-url.ts` owns the shape; this page reads it and the filter bar writes
 * it.
 *
 * **The shell is static and the two request-dependent parts stream.** The page
 * function reads nothing, so `AppShell` — the rail, the tab bars, `main#view`,
 * the skip link — is prerendered, and only what depends on `searchParams` sits
 * inside `Suspense`, which `cacheComponents` enforces at build time rather than
 * silently making the whole page per-request (§6.4). `/topic/[slug]` can be
 * cached whole instead, because its parameter is one of nine enumerable slugs;
 * a search query is not enumerable, so this is the page that has to stream.
 *
 * **Two boundaries, not one, and the shell outside both.** The first version put
 * `AppShell` *inside* the results boundary and also in its fallback, so the
 * prerendered shell and the streamed one were both in the document: two
 * `<nav aria-label="Main">`, two `<main id="view">`, and a skip link pointing at
 * a duplicated id — which is the skip link silently landing on the wrong one.
 * `shell.spec.ts` caught it by finding two elements where it expected one. The
 * field and the results read the same `searchParams`, so they cannot disagree
 * about what is being searched; they only arrive independently.
 */

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    // The provider is the one place the field and the filter bar can meet; it
    // wraps only this route, and `AppShell` stays a Server Component inside it
    // — `app/layout.tsx` already proves a client provider does not stop its
    // server children being prerendered.
    <SearchIntentProvider>
      <AppShell
        current="/search"
        // The fallback is the shell's own plain form, not a skeleton. Measured
        // with JavaScript disabled, a `Skeleton` here left the page with no
        // usable search box at all: the streamed field is in the HTML but stays
        // hidden until React's inline runtime moves it into place, so the
        // fallback is all a no-script reader ever sees.
        search={
          <Suspense fallback={<PlainSearchForm />}>
            <SearchField searchParams={searchParams} />
          </Suspense>
        }
      >
        <Suspense fallback={<ResultsFallback />}>
          <SearchResults searchParams={searchParams} />
        </Suspense>
      </AppShell>
    </SearchIntentProvider>
  );
}

/** The search field, prefilled from the URL it is answering. */
const SearchField = async ({
  searchParams,
}: Pick<PageProps<"/search">, "searchParams">) => (
  <SearchInput state={readSearchState(await searchParams)} />
);

const SearchResults = async ({
  searchParams,
}: Pick<PageProps<"/search">, "searchParams">) => {
  const state = readSearchState(await searchParams);
  const query = searchFeedQuery(state);

  // Filters with no query is a reachable URL — clear the words but not the
  // swatches — and it is not a search.
  if (query === null) return <Landing />;

  // **`Promise.all` buys nothing today, and is here for M10.** Measured: both
  // functions are synchronous CPU over an in-memory array, so they run in
  // sequence regardless — 521 µs together against 260 + 241 apart. At M10 they
  // become two queries, and then this is one round trip instead of two. Written
  // as intent rather than as a measured win, which an earlier version of this
  // comment implied.
  const [firstPage, total] = await Promise.all([
    getFeedPage(query, null, FIRST_PAGE_SIZE),
    countFeed(query),
  ]);

  return (
    <div className="pt-6">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold">{state.q}</h1>
        {/* The count comes from the service, not from `pins.length`, which is
            one page — "40 photos" for every search with more than forty
            matches, unchanged by M5's page 2. */}
        <p className="text-sm text-muted-foreground">
          {total === 1 ? "1 photo" : `${total.toLocaleString("en")} photos`}
        </p>
      </div>

      <div className="py-4">
        <FilterBar state={state} />
      </div>

      {firstPage.pins.length === 0 ? (
        <Empty state={state} />
      ) : (
        <>
          {/* Recorded here, so every arrival at a non-empty search counts —
              including one from the shell's form or a shared link, which the
              field's own submit handler never saw. */}
          <RecordSearch query={state.q} />
          <FeedWall
            query={query}
            firstPage={firstPage}
            label={`Results for ${state.q}`}
          />
        </>
      )}
    </div>
  );
};

/**
 * No matches — and the way out of it.
 *
 * A dead end is the failure `ux-13` is about: the sentence names the filters as
 * well as the query (`empty-state.ts`), and when filters are what emptied the
 * results, the one control that fixes it is right there. Without that, the
 * reader's only visible option is to retype a word that was never the problem.
 */
const Empty = ({ state }: { state: SearchState }) => (
  <TextPanel>
    <h2 className="text-lg font-semibold">{describeEmpty(state)}</h2>
    <p className="mt-2 text-sm text-muted-foreground">
      {hasFilters(state)
        ? "Try removing a filter, fewer words, or a broader subject."
        : "Try fewer words, or a broader subject."}
    </p>
    {hasFilters(state) ? (
      <FilterLink
        state={state}
        patch={NO_FILTERS}
        className="mt-4 inline-flex items-center rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Clear filters
      </FilterLink>
    ) : null}
  </TextPanel>
);

/**
 * The page's text column: the landing, the dead end and the loading state all
 * occupy the same box.
 *
 * M7 deleted the component that did this and immediately grew three copies of
 * `max-w-xl py-10` in one file. The deleted one carried the reason: "two copies
 * of the same four lines of markup — which is how one of them ends up restyled
 * and the other not." The heading level differs between the three (the results
 * heading owns the `h1`), which is a parameter, not a reason to duplicate the
 * wrapper.
 */
const TextPanel = ({ children }: { children: React.ReactNode }) => (
  <div className="max-w-xl py-10">{children}</div>
);

/** The landing (`.slanding`): what search is for, and what this device has run. */
const Landing = () => (
  <TextPanel>
    <h1 className="text-2xl font-semibold">Search</h1>
    <p className="mt-2 text-sm text-muted-foreground">
      Search the library by subject, place or mood. Filter by orientation and
      colour once you have results.
    </p>
    <RecentSearches />
  </TextPanel>
);

const ResultsFallback = () => (
  <TextPanel>
    <div aria-hidden>
      <Skeleton className="h-8 w-40" />
      <Skeleton className="mt-3 h-4 w-full max-w-sm" />
    </div>
    <span className="sr-only" role="status">
      Loading search
    </span>
  </TextPanel>
);
