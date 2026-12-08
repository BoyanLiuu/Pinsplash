import type { FeedQuery } from "@/lib/feed/schema";
import type { FeedPage } from "@/lib/server/feed-service";

/**
 * Asking `/api/feed` for one page, and what to do when it says no.
 *
 * Separate from the store so the retry policy and the URL building can be tested
 * without a `QueryClient`, a React tree or a browser.
 */

/**
 * A response the client refuses to retry.
 *
 * The distinction that matters is **"can asking again fix this?"**. A 400 means
 * the request itself was wrong — a cursor from a stale bookmark, a filter the
 * server does not accept — and sending it again produces the same 400, three
 * times, with backoff, before showing the reader an error it could have shown at
 * once. A 503 or a dropped connection is the opposite: the request was fine and
 * the next one may well work.
 */
export class FeedRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "FeedRequestError";
  }

  /** 4xx: the request is wrong, so it will be wrong next time too. */
  get permanent(): boolean {
    return this.status >= 400 && this.status < 500;
  }
}

/**
 * TanStack Query's `retry` option: two retries, and only for what a retry fixes.
 *
 * Anything that is not a `FeedRequestError` is a thrown `TypeError` from `fetch`
 * — DNS, a dropped connection, offline — which is exactly the case retrying
 * exists for.
 */
export const MAX_FEED_RETRIES = 2;

/**
 * The first backoff, doubling after it: 300 ms then 600 ms.
 *
 * TanStack's default is 1,000 ms doubling, which is 3,000 ms before the error
 * row can appear — three seconds of spinner for one dropped request. Same base
 * as the tile image's own retry, so a failing image and a failing page recover
 * at the same pace.
 */
export const RETRY_BASE_DELAY_MS = 300;

export const shouldRetryFeed = (
  failureCount: number,
  error: unknown,
): boolean =>
  failureCount < MAX_FEED_RETRIES &&
  !(error instanceof FeedRequestError && error.permanent);

/**
 * Everything about a feed that is not its `kind`: the filters that decide which
 * rows come back.
 *
 * **The single enumeration of that set.** `feedPageUrl` builds a request from it
 * and `feedKey` builds the store's cache key from it, and those two must agree
 * or a filter is applied to page one and not to page two — "the continuation is
 * the home feed wearing a search heading". Two lists would make that a
 * one-line omission; `schema.ts` rejects the same pattern one file over, where
 * `FILTER_PARAMS` is derived rather than listed again.
 *
 * Spelled out per kind rather than spread from the query object: the union's
 * members have different fields, and a blind spread sends an unset `orientation`
 * as the literal string `"undefined"`, which the server rejects — turning a
 * perfectly good search into a dead feed.
 */
export const feedParams = (query: FeedQuery): URLSearchParams => {
  const params = new URLSearchParams();
  switch (query.kind) {
    case "topic":
      params.set("topic", query.topic);
      break;
    case "search":
      // Trimmed and lowercased, matching `filterHash` on the server. Without
      // that the server thinks `?q=Sea` and `?q=sea` are one feed (it hashes the
      // normalised form) while the store thinks they are two — a wasted cache
      // entry today, and the kind of divergence that becomes a cursor rejection
      // once the two are compared.
      params.set("q", query.q.trim().toLowerCase());
      if (query.orientation) params.set("orientation", query.orientation);
      if (query.color) params.set("color", query.color);
      break;
    case "related":
      params.set("relatedTo", query.relatedTo);
      break;
    case "ids":
      params.set("ids", query.ids.join(","));
      break;
    case "home":
      break;
  }
  return params;
};

/** The URL for one page of one feed. */
export const feedPageUrl = (
  query: FeedQuery,
  cursor: string | null,
  size: number,
): string => {
  const params = feedParams(query);
  params.set("kind", query.kind);
  params.set("size", String(size));
  if (cursor) params.set("cursor", cursor);
  return `/api/feed?${params.toString()}`;
};

/**
 * The response body, checked rather than trusted — **by hand, not by Zod**.
 *
 * The boundary is real: a deploy rolls forward while an open tab keeps the old
 * bundle, and from M9 the rows come from Postgres rather than the fixture this
 * client was built against. Without a check the symptom is a tile dividing by
 * `undefined` — a blank wall, a long way from the cause.
 *
 * But `feedPageResponseSchema` lives in `schema.ts`, which builds about fifteen
 * Zod schemas at module scope, so importing it put the whole library in the
 * client bundle: **114,547 bytes raw / 32,419 gzipped, with 71% never executed**
 * (V8 coverage, after scrolling the entire feed). That is 69% of everything M5
 * added to the page's JavaScript, for a boundary whose producer is our own route
 * handler.
 *
 * So Zod stays where it is earning its size — the server's request parsing and
 * the fixture build, where bytes are free — and the client checks the fields it
 * would actually crash on. It is deliberately shallow about the rest: this is a
 * guard against a *shape* change, not a validator.
 */
const isUsablePin = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false;
  const pin = value as Record<string, unknown>;
  return (
    typeof pin.id === "string" &&
    pin.id.length > 0 &&
    // The layout divides by `width`, so a missing one is a tile of infinite
    // height and a wall with no bottom.
    typeof pin.width === "number" &&
    pin.width > 0 &&
    typeof pin.height === "number" &&
    pin.height > 0 &&
    // The tile's background before its image arrives, and its accessible name.
    typeof pin.dominantColor === "string" &&
    typeof pin.altText === "string" &&
    // At least one rung, or the tile has nothing to request.
    typeof pin.images === "object" &&
    pin.images !== null &&
    Object.keys(pin.images).length > 0 &&
    // A licence condition, not a detail (N11).
    typeof pin.attribution === "object" &&
    pin.attribution !== null
  );
};

const readPage = (body: unknown): FeedPage | null => {
  if (typeof body !== "object" || body === null) return null;
  const page = body as Record<string, unknown>;
  const pagination = page.pagination as Record<string, unknown> | undefined;
  const nextCursor = pagination?.nextCursor;

  if (nextCursor !== null && typeof nextCursor !== "string") return null;
  if (!Array.isArray(page.pins) || !page.pins.every(isUsablePin)) return null;

  return { pins: page.pins as FeedPage["pins"], nextCursor };
};

export const fetchFeedPage = async (
  url: string,
  signal: AbortSignal,
): Promise<FeedPage> => {
  // The signal comes from TanStack Query, which aborts it when the query key
  // changes — so switching topics or adding a filter cancels the request for the
  // feed nobody is looking at any more, rather than letting it finish and
  // compete for the connection with the one that is.
  const response = await fetch(url, { signal });

  if (!response.ok) {
    throw new FeedRequestError(
      response.status,
      `the feed request failed (${response.status})`,
    );
  }

  const page = readPage(await response.json());
  if (!page) {
    // Not a `FeedRequestError`, so it retries: a truncated body on a flaky
    // connection is exactly the shape of thing a second attempt fixes.
    throw new Error("the feed returned a page this app cannot read");
  }

  return page;
};

/**
 * The query key for a feed, which is also its generation.
 *
 * Derived from `feedParams` — the same function that builds the request URL — so
 * "every filter that changes the URL changes the key" is true by construction
 * rather than by two lists agreeing. Listing the fields here as well is how a
 * filter gets added to the request and not to the key, which shows the reader an
 * unfiltered page two under a filtered page one.
 *
 * `kind` stays its own segment so a future `invalidateQueries(['feed','search'])`
 * can match a prefix.
 *
 * **Here rather than in `store.ts`** because `store.ts` is `"use client"` and the
 * server pages need this to `key` the wall — a client module's export cannot be
 * called from a server component, and the build says so. It belongs beside
 * `feedParams` regardless, since that is what it is built from.
 */
/**
 * The query options every feed read shares.
 *
 * **One home for the retry policy**, beside `shouldRetryFeed` and
 * `RETRY_BASE_DELAY_MS` which already own it. The same three lines had been
 * written out in `store.ts`, `use-pins-by-ids.ts` and then a third time in
 * `upload-detail.tsx` — and the comment explaining *why* 300 ms doubling lived
 * in only one of them, so the other copies were three numbers with no argument
 * attached.
 *
 * `staleTime: Infinity` because a feed page is immutable: the cursor names
 * exactly which rows it holds, and the library only changes when someone runs
 * an ingest — so there is no fresher answer to the same question, and a
 * revalidation of page one is the very thing seeding it was meant to avoid.
 *
 * **300 ms doubling, not TanStack's 1,000 ms.** The default gives
 * 1,000 + 2,000 = 3,000 ms before the reader is told anything — three seconds
 * of spinner for a dropped request, which is the same "pretending" that the
 * 400 short-circuit in `shouldRetryFeed` exists to avoid. 300 + 600 = 900 ms
 * still absorbs a blip without making the reader wait through it. Same exponent
 * as the tile's image retry (`tile-image.tsx`), so the two feel alike.
 */
export const FEED_QUERY_OPTIONS = {
  staleTime: Infinity,
  retry: shouldRetryFeed,
  retryDelay: (attempt: number) => RETRY_BASE_DELAY_MS * 2 ** attempt,
} as const;

export const feedKey = (query: FeedQuery): readonly unknown[] => [
  "feed",
  query.kind,
  feedParams(query).toString(),
];
