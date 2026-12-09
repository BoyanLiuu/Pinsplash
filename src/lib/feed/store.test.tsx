// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Pin } from "./pin";
import type { FeedQuery } from "./schema";
import { useFeed } from "./store";

/**
 * An abandoned feed's page must never appear in the feed that replaced it
 * (ARCHITECTURE §6.5, N5).
 *
 * `feedKey`'s own tests show that two feeds which should differ get different
 * keys, and TanStack Query owns the aborting and the filing-under-the-old-key.
 * What neither of those covers is the **composition** this app performs:
 * `useFeed` is seeded with `initialData` from `firstPage`, which is a *different
 * prop* from `query`, and the whole thing is only correct because the two always
 * change together. Nothing states that invariant and nothing else tests it.
 *
 * The failure it names is the one a reader would see as "I filtered and got
 * unfiltered results": feed A's page 2 arrives after the component has moved to
 * feed B, and lands in B's wall.
 */

/**
 * A complete pin, because the response is validated on the way in.
 *
 * A first version of this test used `{ id } as Pin`, which type-checks and then
 * fails `feedPageResponseSchema` — the fake page was rejected and the feed
 * reported an error instead of pins. Annoying, and also the schema proving it
 * does something.
 */
const pin = (id: string): Pin => ({
  id,
  title: id,
  altText: id,
  dominantColor: "#112233",
  width: 100,
  height: 150,
  orientation: "portrait",
  tags: ["landscapes"],
  images: {
    "236x": { width: 236, height: 354, url: "https://example.test/i.jpg" },
  },
  dateDisplay: null,
  medium: null,
  physicalDimensions: null,
  attribution: {
    label: "Example",
    creator: null,
    creatorUrl: null,
    url: "https://example.test/p",
  },
});

const page = (ids: string[], nextCursor: string | null) => ({
  pins: ids.map(pin),
  nextCursor,
});

/** A harness that reports every `pins` array the store hands out. */
const Harness = ({
  query,
  firstPage,
  onPins,
}: {
  query: FeedQuery;
  firstPage: ReturnType<typeof page>;
  onPins: (ids: string[]) => void;
}) => {
  const feed = useFeed({ query, firstPage, columns: 4 });
  useEffect(() => {
    onPins(feed.pins.map((p) => p.id));
  }, [feed.pins, onPins]);

  // The sentinel's job, driven directly. `loadMore` is guarded inside the store
  // (`hasNextPage && !isFetchingNextPage && !error`), so calling it on every
  // render is how the real sentinel behaves when it stays in view — and it is
  // what makes this fire for the second feed too.
  feed.loadMore();
  return null;
};

describe("useFeed across a change of feed", () => {
  it("never shows the old feed's page in the new feed", async () => {
    // Feed A's page 2 is held open; feed B's answers at once.
    let releaseA = () => {};
    const aHeld = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url.includes("q=a")
          ? (await aHeld, { ids: ["a-2a", "a-2b"] })
          : { ids: ["b-2a"] };
        return new Response(
          JSON.stringify({
            pagination: { size: body.ids.length, nextCursor: null },
            pins: body.ids.map(pin),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const seen: string[][] = [];
    const onPins = (ids: string[]) => seen.push(ids);

    const view = render(
      <QueryClientProvider client={client}>
        <Harness
          key="a"
          query={{ kind: "search", q: "a" }}
          firstPage={page(["a-1"], "cursor-a")}
          onPins={onPins}
        />
      </QueryClientProvider>,
    );

    // The reader changes the search before A's page 2 lands. A new `query` *and*
    // a new `firstPage`, together — which is the invariant under test.
    view.rerender(
      <QueryClientProvider client={client}>
        <Harness
          key="b"
          query={{ kind: "search", q: "b" }}
          firstPage={page(["b-1"], "cursor-b")}
          onPins={onPins}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(seen.at(-1)).toContain("b-2a"));

    // Now let the abandoned request answer. It must land under the old key,
    // where nothing renders it.
    releaseA();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const everShown = seen.flat();
    expect(
      everShown.filter((id) => id.startsWith("a-2")),
      `feed A's page 2 reached the wall: ${JSON.stringify(seen)}`,
    ).toEqual([]);
    // And feed B is intact rather than mixed.
    expect(seen.at(-1)).toEqual(["b-1", "b-2a"]);

    vi.unstubAllGlobals();
  });
});
