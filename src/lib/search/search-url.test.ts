import { describe, expect, it } from "vitest";

import { MAX_QUERY_LENGTH } from "@/lib/feed/page-limits";
import { parseFeedRequest } from "@/lib/feed/schema";
import { feedParams, feedPageUrl } from "@/lib/feed/fetch-page";
import {
  NO_FILTERS,
  hasFilters,
  readSearchState,
  searchFeedQuery,
  searchHref,
} from "./search-url";

/**
 * The search URL, which is the only place search state lives (§3).
 *
 * The bug this exists for is a disagreement: the heading and the filter bar read
 * the URL one way, the request is built another way, and the reader sees "blue,
 * portrait" above results that are neither. So the tests are about the round
 * trip and about the two consumers agreeing — not about the string format,
 * which is free to change.
 */

describe("readSearchState", () => {
  it("reads a query and both filters", () => {
    const state = readSearchState(
      new URLSearchParams("q=kyoto&orientation=portrait&color=blue"),
    );
    expect(state).toEqual({
      q: "kyoto",
      orientation: "portrait",
      color: "blue",
    });
  });

  it("drops an unrecognised filter rather than failing", () => {
    // Deliberately the opposite of `/api/feed`, which 400s on the same input.
    // A URL is something a person can edit or a chat app can mangle, and the
    // useful answer to `?q=fog&orientation=sideways` is the results for "fog"
    // with no orientation applied — not an error page. What must never happen is
    // the *bar* claiming a filter the results do not have, which is why the
    // value is dropped from the state rather than passed through.
    const state = readSearchState(
      new URLSearchParams("q=fog&orientation=sideways&color=chartreuse"),
    );
    expect(state).toEqual({ q: "fog", orientation: null, color: null });
  });

  it("trims the query, so one search has one spelling", () => {
    // `feedParams` trims for the request and the heading shows the state, so an
    // untrimmed state means a heading with visible padding and — worse — a
    // cache key that differs from the one the request produces.
    expect(readSearchState(new URLSearchParams("q=%20%20fog%20")).q).toBe(
      "fog",
    );
  });

  it("takes the first of a repeated parameter, from either input shape", () => {
    // `?q=a&q=b` is legal and reaches a Next page as an array. The two shapes
    // must not disagree: one is what the server page receives, the other is what
    // a client component reads from `useSearchParams`.
    expect(readSearchState(new URLSearchParams("q=a&q=b")).q).toBe("a");
    expect(readSearchState({ q: ["a", "b"] }).q).toBe("a");
  });

  it("truncates a query to the limit the feed API enforces", () => {
    // A review found what happens otherwise: a 239-character query rendered a
    // heading, a count and forty tiles, and then every continuation 400ed with
    // "q: Too big" — a permanent error row, retry button included, under
    // perfectly good results. Truncating keeps the page coherent: the heading,
    // the count, the tiles and page 2 all describe the same search.
    const long = "a".repeat(MAX_QUERY_LENGTH + 39);
    const state = readSearchState(new URLSearchParams({ q: long }));
    expect(state.q.length).toBe(MAX_QUERY_LENGTH);

    // And the request built from it is one the route accepts.
    const url = new URL(
      feedPageUrl(searchFeedQuery(state)!, null, 40),
      "http://x",
    );
    expect(parseFeedRequest(url.searchParams).ok).toBe(true);
  });

  it("drops filters when there is no query", () => {
    // Reachable by deleting the words and keeping the swatch. The page then
    // shows its landing, which has no filter bar — so a filter left in the state
    // would be invisible *and* would silently narrow the next query typed.
    expect(
      readSearchState(new URLSearchParams("orientation=portrait&color=blue")),
    ).toEqual({ q: "", orientation: null, color: null });

    // Whitespace is not a query either, since `q` is trimmed first.
    expect(readSearchState(new URLSearchParams("q=%20&color=blue")).color).toBe(
      null,
    );
  });

  it("is empty for no parameters", () => {
    expect(readSearchState(new URLSearchParams())).toEqual({
      q: "",
      orientation: null,
      color: null,
    });
  });
});

describe("searchHref", () => {
  it("round-trips every state through its own URL", () => {
    // The property that matters: whatever the filter bar links to, the page
    // reads back as the same state. A mismatch is a control that appears to do
    // nothing, or one that cannot be turned off.
    const states = [
      { q: "fog", orientation: null, color: null },
      { q: "fog", orientation: "portrait" as const, color: null },
      { q: "fog", orientation: null, color: "teal" as const },
      {
        q: "turquoise lake",
        orientation: "squarish" as const,
        color: "blue" as const,
      },
    ];
    for (const state of states) {
      const href = searchHref(state);
      expect(readSearchState(new URL(href, "http://x").searchParams)).toEqual(
        state,
      );
    }
  });

  it("writes one URL per state, in a fixed order", () => {
    // Two URLs for one state is a duplicate history entry that looks like a
    // no-op to the reader, and two cache entries for one feed.
    expect(
      searchHref({ q: "fog", orientation: "portrait", color: "blue" }),
    ).toBe("/search?q=fog&orientation=portrait&color=blue");
  });

  it("omits what is not set, and sends an empty query home", () => {
    expect(searchHref({ q: "fog", orientation: null, color: null })).toBe(
      "/search?q=fog",
    );

    /**
     * **`/` and not `/search`**, which this asserted until 8 December 2026.
     * With the landing deleted, `/search` with no query redirects to the feed —
     * so returning it handed callers a URL that bounces, and one caller took it:
     * clearing the field threw the reader out of their results mid-word and
     * dropped focus to `<body>`. The rule "an empty query is not a search" has
     * one owner again.
     */
    expect(searchHref({ q: "", orientation: null, color: null })).toBe("/");
    // Filters without words are not a search either, so nothing is carried.
    expect(searchHref({ q: "", orientation: "portrait", color: "blue" })).toBe(
      "/",
    );
  });

  it("keeps the query when filters are cleared", () => {
    // `NO_FILTERS` is applied by two controls — the bar's and the empty state's
    // — and what must survive it is the query: a "Clear filters" that also
    // cleared the words would throw the reader back to the landing page.
    const state = {
      q: "fog",
      orientation: "portrait" as const,
      color: "blue" as const,
    };
    expect(searchHref({ ...state, ...NO_FILTERS })).toBe("/search?q=fog");
  });
});

describe("searchFeedQuery", () => {
  it("is null with no query, so the page shows its landing", () => {
    // Filters with no query is a reachable URL — clear the words but not the
    // swatches — and it is not a search. A `kind: "search"` with an empty `q`
    // would be rejected by `schema.ts` at the request boundary, which is a dead
    // feed rather than a landing page.
    expect(
      searchFeedQuery({ q: "", orientation: "portrait", color: "blue" }),
    ).toBe(null);
  });

  it("produces a query the feed API accepts, with the same filters", () => {
    // The end-to-end agreement: what the page reads from its URL becomes a
    // request that the route's own parser accepts and reads back identically.
    // This is the seam where a filter gets lost between the heading and page 2.
    const state = {
      q: "fog",
      orientation: "portrait" as const,
      color: "blue" as const,
    };
    const query = searchFeedQuery(state)!;
    const url = new URL(feedPageUrl(query, null, 40), "http://x");

    const parsed = parseFeedRequest(url.searchParams);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.request.query).toEqual({
      kind: "search",
      q: "fog",
      orientation: "portrait",
      color: "blue",
    });
  });

  it("omits an unset filter instead of sending it empty", () => {
    // `{ orientation: undefined }` serialises to the literal string
    // "undefined", which the route rejects — a perfectly good search turned
    // into a dead feed. `fetch-page.ts` has the same note for the same reason.
    const query = searchFeedQuery({
      q: "fog",
      orientation: null,
      color: null,
    })!;
    expect("orientation" in query).toBe(false);
    expect(feedParams(query).has("orientation")).toBe(false);
  });
});

describe("hasFilters", () => {
  it("is false only when neither filter is applied", () => {
    expect(hasFilters({ q: "fog", orientation: null, color: null })).toBe(
      false,
    );
    expect(hasFilters({ q: "fog", orientation: "portrait", color: null })).toBe(
      true,
    );
    expect(hasFilters({ q: "fog", orientation: null, color: "blue" })).toBe(
      true,
    );
  });
});
