import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FeedRequestError,
  feedKey,
  MAX_FEED_RETRIES,
  feedPageUrl,
  fetchFeedPage,
  shouldRetryFeed,
} from "./fetch-page";

/**
 * What to ask for, and what to do when the answer is no.
 *
 * Both halves are invisible when wrong. A URL missing a filter returns an
 * unfiltered page 2 under a filtered page 1 — more results, all plausible, none
 * matching what the reader asked for. And a retry policy that retries a 400
 * shows the reader a spinner for three round trips before an error it could have
 * shown at once.
 */

describe("shouldRetryFeed", () => {
  it("retries a 5xx, because the next request may well work", () => {
    const error = new FeedRequestError(503, "unavailable");
    expect(shouldRetryFeed(0, error)).toBe(true);
    expect(shouldRetryFeed(1, error)).toBe(true);
  });

  it("never retries a 4xx, because asking again cannot fix the request", () => {
    // The concrete case: a cursor from a bookmark made before the filter
    // changed. The server rejects it on its filter hash (§3), and it will reject
    // it identically every time.
    for (const status of [400, 404, 422]) {
      expect(
        shouldRetryFeed(0, new FeedRequestError(status, "bad request")),
        `status ${status}`,
      ).toBe(false);
    }
  });

  it("retries a thrown fetch error, which is what a dropped connection is", () => {
    // `fetch` rejects with a `TypeError` for DNS, offline and a reset
    // connection. None of them is a `FeedRequestError`, and all of them are
    // exactly what retrying is for.
    expect(shouldRetryFeed(0, new TypeError("Failed to fetch"))).toBe(true);
  });

  it("gives up after two retries", () => {
    const error = new FeedRequestError(503, "unavailable");
    expect(shouldRetryFeed(MAX_FEED_RETRIES, error)).toBe(false);
    expect(MAX_FEED_RETRIES).toBe(2);
  });
});

describe("feedPageUrl", () => {
  const params = (url: string) =>
    Object.fromEntries(new URL(url, "http://x").searchParams);

  it("sends only the parameters the feed's kind accepts", () => {
    // The server rejects a parameter that does not belong to the kind rather
    // than ignoring it (M1's decision), so a URL carrying a stray field is a
    // 400 — and a 400 is never retried, so the feed simply stops.
    expect(params(feedPageUrl({ kind: "home" }, null, 32))).toEqual({
      kind: "home",
      size: "32",
    });
    expect(
      params(feedPageUrl({ kind: "topic", topic: "landscapes" }, null, 16)),
    ).toEqual({ kind: "topic", topic: "landscapes", size: "16" });
    expect(
      params(feedPageUrl({ kind: "related", relatedTo: "aic:1" }, null, 16)),
    ).toEqual({ kind: "related", relatedTo: "aic:1", size: "16" });
  });

  it("carries every search filter that is set, and omits the ones that are not", () => {
    // What this catches: spreading the query object, which sends an unset
    // `orientation` as the literal string "undefined" — a value the server
    // rejects, turning a perfectly good search into a dead feed.
    expect(
      params(
        feedPageUrl(
          { kind: "search", q: "sea", orientation: "portrait" },
          null,
          40,
        ),
      ),
    ).toEqual({
      kind: "search",
      q: "sea",
      orientation: "portrait",
      size: "40",
    });

    expect(params(feedPageUrl({ kind: "search", q: "sea" }, null, 40))).toEqual(
      {
        kind: "search",
        q: "sea",
        size: "40",
      },
    );
  });

  it("includes the cursor only when continuing", () => {
    expect(params(feedPageUrl({ kind: "home" }, "c1", 32)).cursor).toBe("c1");
    expect(params(feedPageUrl({ kind: "home" }, null, 32))).not.toHaveProperty(
      "cursor",
    );
  });

  it("escapes a query that would otherwise change the URL's shape", () => {
    const url = feedPageUrl({ kind: "search", q: "a&b=c" }, null, 40);
    expect(params(url).q).toBe("a&b=c");
    expect(url).toContain("q=a%26b%3Dc");
  });
});

describe("fetchFeedPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("passes the abort signal to fetch", async () => {
    // The signal is how an abandoned feed's request is cancelled: switching
    // topics or adding a filter changes the query key, TanStack Query aborts the
    // old one, and the connection is freed for the feed the reader is actually
    // looking at. Forget to forward it and the old request runs to completion,
    // competing for the connection — invisible except as a slower new feed.
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      return new Response(
        JSON.stringify({ pagination: { size: 0, nextCursor: null }, pins: [] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await fetchFeedPage("/api/feed?kind=home", controller.signal);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("throws a permanent error for a 4xx and a retryable one for a 5xx", async () => {
    for (const [status, permanent] of [
      [400, true],
      [503, false],
    ] as const) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("no", { status })),
      );
      const error = await fetchFeedPage(
        "/api/feed?kind=home",
        new AbortController().signal,
      ).catch((caught: unknown) => caught);

      expect(error, `status ${status}`).toBeInstanceOf(FeedRequestError);
      expect((error as FeedRequestError).permanent, `status ${status}`).toBe(
        permanent,
      );
    }
  });

  it("rejects a page whose pins are not pins", async () => {
    // A deploy rolls forward while an open tab keeps the old bundle, so a
    // renamed or dropped field arrives at a client built against the old shape.
    // Without the schema the symptom is a tile dividing by `undefined` — a blank
    // wall, a long way from the cause. This error is deliberately *not* a
    // `FeedRequestError`, so it retries: a truncated body is what a second
    // attempt fixes.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              pagination: { size: 1, nextCursor: null },
              pins: [{ id: "x", width: 0 }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );

    const error = await fetchFeedPage(
      "/api/feed?kind=home",
      new AbortController().signal,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(FeedRequestError);
    expect(shouldRetryFeed(0, error)).toBe(true);
  });
});

/**
 * A feed's generation, which is its query key (ARCHITECTURE §6.5).
 *
 * This is the whole of N5. Changing a filter is not a mutation of the current
 * feed — it is a *different* feed, with its own key, so TanStack Query aborts the
 * old request, files any answer that arrives anyway under the old key where
 * nothing renders it, and still has the old pages if the reader goes back.
 *
 * All of that depends on one thing: two feeds that should differ must produce
 * different keys. A key that ignored a filter would show the reader an
 * unfiltered page 2 under a filtered page 1 — plausible results, none of them
 * matching what was asked.
 */

const key = (...args: Parameters<typeof feedKey>) =>
  JSON.stringify(feedKey(...args));

describe("feedKey", () => {
  it("gives every kind of feed its own key", () => {
    const keys = [
      key({ kind: "home" }),
      key({ kind: "topic", topic: "landscapes" }),
      key({ kind: "search", q: "landscapes" }),
      key({ kind: "related", relatedTo: "landscapes" }),
    ];
    // Four kinds that all mention "landscapes" and must not collide.
    expect(new Set(keys).size).toBe(4);
  });

  it("separates two topics", () => {
    expect(key({ kind: "topic", topic: "landscapes" })).not.toBe(
      key({ kind: "topic", topic: "water" }),
    );
  });

  it("separates a search by each filter independently", () => {
    // The failure this names: adding the portrait filter keeps the key, so the
    // store thinks it already has pages 1-3 of this feed and shows unfiltered
    // results under a filtered heading.
    const plain = key({ kind: "search", q: "sea" });
    expect(key({ kind: "search", q: "sea", orientation: "portrait" })).not.toBe(
      plain,
    );
    expect(key({ kind: "search", q: "sea", color: "blue" })).not.toBe(plain);
    expect(
      key({ kind: "search", q: "sea", orientation: "portrait", color: "blue" }),
    ).not.toBe(key({ kind: "search", q: "sea", orientation: "portrait" }));
  });

  // No test for "the same query gives the same key": `feedKey` is a pure
  // function of its argument, so comparing it against itself for two identical
  // literals cannot fail — the failure it named ("a key that changed between
  // renders") would need something like `Date.now()` inside it, which no input
  // can produce.
});
