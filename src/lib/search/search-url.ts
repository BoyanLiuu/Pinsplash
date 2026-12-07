import { MAX_QUERY_LENGTH } from "@/lib/feed/page-limits";
import { isOrientation } from "@/lib/feed/pin";
import type { Orientation } from "@/lib/feed/pin";
import { isColorBucket } from "@/lib/search/colors";
import type { ColorBucket } from "@/lib/search/colors";

/**
 * The search page's URL, read and written in one place (ARCHITECTURE §3).
 *
 * **Every piece of search state is in the URL and nowhere else**, which is M7's
 * objective: a link reproduces exactly what the sender saw, reload keeps it, and
 * back/forward move through it. That only holds if one module owns the shape —
 * the server page reads it, the filter bar writes it, and the two disagreeing
 * is a filter the heading claims and the results ignore.
 *
 * Imports nothing from Zod. `schema.ts` validates `/api/feed`'s query string,
 * which is a different and genuinely untrusted boundary; this is the *page's*
 * URL, read by a client component, and pulling Zod in here would put 32 KB back
 * in the bundle that M5 took out of it.
 */

/** The search state a URL can carry. Absent filters are `null`, never `""`. */
export type SearchState = {
  q: string;
  orientation: Orientation | null;
  color: ColorBucket | null;
};

export const EMPTY_SEARCH: SearchState = {
  q: "",
  orientation: null,
  color: null,
};

/**
 * What one `searchParams` says, with anything unrecognised dropped.
 *
 * **Dropped, not rejected**, and that is the opposite of what `/api/feed` does
 * with the same values — deliberately. The route is an API with a caller that
 * can be told it is wrong, so a bad `orientation` there is a 400. This is a URL
 * a person can edit, arrive at from an old link, or have mangled by a chat app,
 * and the useful answer to `?q=fog&orientation=sideways` is the results for
 * "fog" with the filter bar showing no orientation — not an error page. The
 * filter is dropped from the *state*, so the heading and the bar agree with the
 * results, which is the property §3 actually cares about.
 */
export const readSearchState = (
  params: URLSearchParams | Record<string, string | string[] | undefined>,
): SearchState => {
  const read = (name: string): string => {
    const value =
      params instanceof URLSearchParams ? params.get(name) : params[name];
    // An array means the parameter was repeated (`?q=a&q=b`). The first wins,
    // which is what `URLSearchParams.get` does, so both input shapes agree.
    const single = Array.isArray(value) ? value[0] : value;
    return typeof single === "string" ? single : "";
  };

  // Trimmed so " fog " and "fog" are one search everywhere — the heading, the
  // cache key, the recent list and the request — and truncated to the limit
  // `/api/feed` enforces, so a very long query cannot render a page whose own
  // continuations are rejected.
  //
  // A single shared `normaliseQuery` was considered and not taken: the three
  // places that enforce `MAX_QUERY_LENGTH` do genuinely different things with an
  // over-long value — a 400 at the API, a truncation here, a skipped entry in
  // the recent list — so a common function would return `string | null` and
  // each caller would still branch. The *constant* was the drift risk, and that
  // is now shared.
  const q = read("q").trim().slice(0, MAX_QUERY_LENGTH);

  // **No query means no filters.** A URL with filters and no words is reachable
  // (delete the query, keep the swatch) and it is not a search: the page shows
  // its landing, which has no filter bar, so an orientation left in the URL
  // would be invisible — and would then silently narrow the *next* query the
  // reader typed. Filters apply to results, and there are none.
  if (!q) return EMPTY_SEARCH;

  const orientation = read("orientation");
  const color = read("color");
  return {
    q,
    orientation: isOrientation(orientation) ? orientation : null,
    color: isColorBucket(color) ? color : null,
  };
};

/**
 * The path for a search state — the href of every filter control.
 *
 * Only set parameters are written, and in a fixed order, so one state has
 * exactly one URL. Two URLs for one state would show up as a duplicate history
 * entry that looks like a no-op to the reader, and as two cache entries for one
 * feed.
 */
export const searchHref = (state: SearchState): string => {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.orientation) params.set("orientation", state.orientation);
  if (state.color) params.set("color", state.color);
  const query = params.toString();
  return query ? `/search?${query}` : "/search";
};

/**
 * The patch that clears every filter, keeping the query.
 *
 * Named because two controls apply it — the quiet one in the bar and the
 * prominent one in the empty state — and because the next filter added has to
 * appear here or a control labelled "Clear filters" will clear all but one.
 */
export const NO_FILTERS: Partial<SearchState> = {
  orientation: null,
  color: null,
};

/**
 * The `FeedQuery` for a search state, or `null` when there is nothing to search.
 *
 * The one translation between the page's URL and the service's input, so the
 * filters a reader can see and the filters the query applies cannot drift. The
 * `kind: "search"` member's optional fields take `undefined`, not `null`, hence
 * the two conversions here rather than at each call site.
 */
export const searchFeedQuery = (state: SearchState) =>
  state.q
    ? ({
        kind: "search",
        q: state.q,
        ...(state.orientation ? { orientation: state.orientation } : {}),
        ...(state.color ? { color: state.color } : {}),
      } as const)
    : null;

/** Whether any filter is applied — what the "Clear filters" control keys off. */
export const hasFilters = (state: SearchState): boolean =>
  state.orientation !== null || state.color !== null;
