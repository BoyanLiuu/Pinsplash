import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { dbTestsEnabled } from "@/lib/db/testing";

import { GET } from "./route";

const call = (query: string) =>
  GET(new NextRequest(`http://localhost:3031/api/feed${query}`));

/**
 * What these catch: the edge caching the wrong thing.
 *
 * A feed page that is NOT cached sends every scroll to the database — the thing
 * ARCHITECTURE §6.4's whole argument is about. An ERROR that IS cached is worse:
 * a 400 from one reader's stale bookmark would be served to every visitor who
 * followed the same link for the next hour, and nothing on the page would
 * suggest why.
 *
 * **The success cases are opt-in from M10**, because a 200 now means the route
 * reached Postgres (`route.test.ts` has the full reasoning). The error cases are
 * answered before a connection is opened, so they run everywhere — and they are
 * the half that is easy to get wrong, since `no-store` on a 400 is a line
 * somebody has to have remembered to write.
 */
describe.skipIf(!dbTestsEnabled)("Cache-Control on a feed page", () => {
  it("lets the edge hold it for an hour and serve it stale while rebuilding", async () => {
    const response = await call("?size=3");
    expect(response.status).toBe(200);
    const header = response.headers.get("Cache-Control");
    expect(header).toContain("public");
    expect(header).toContain("s-maxage=3600");
    expect(header).toContain("stale-while-revalidate=86400");
  });

  it("is the same for every *shared* feed kind, because none of those varies by viewer", async () => {
    for (const query of [
      "?size=3",
      "?kind=topic&topic=religion&size=3",
      "?kind=search&q=river&size=3",
      "?kind=related&relatedTo=aic%3A129884&size=3",
    ]) {
      const response = await call(query);
      expect(response.status, query).toBe(200);
      expect(response.headers.get("Cache-Control"), query).toContain(
        "s-maxage=3600",
      );
    }
  });

  it("never lets a shared cache hold an id list, because that list is a person", async () => {
    /**
     * **The one kind that does vary by viewer**, and the test that was here
     * before M8a said the opposite: "the same for every feed kind, because none
     * of them varies by viewer". `kind=ids` is someone's likes or their viewing
     * history, sent as a query string — so the shared header's own premise,
     * "identical for every visitor", is false for it.
     *
     * Inheriting that header would have put a reader's liked list in a shared
     * edge cache key and in edge logs, marked cacheable by any intermediary,
     * which is the opposite of why this data is kept on the device. It would
     * also not have worked as a cache: one entry per id combination is one entry
     * per device.
     *
     * The id need not exist — the header follows from the *kind*, which is the
     * property being tested, and an absent id is a 200 with no rows.
     */
    const response = await call("?kind=ids&ids=aic%3A129884&size=3");
    expect(response.status).toBe(200);

    const header = response.headers.get("Cache-Control");
    expect(header).toContain("private");
    expect(header).toContain("no-store");
    expect(header).not.toContain("public");
    expect(header).not.toContain("s-maxage");
  });

  it("does not vary on anything, so one entry serves everyone", async () => {
    // `Vary` on a request header the client controls would split the cache per
    // visitor and make the hit ratio in N4 unreachable.
    const response = await call("?size=3");
    expect(response.headers.get("Vary")).toBeNull();
  });
});

describe("Cache-Control on an error", () => {
  it.each([
    ["?cursor=not-a-cursor", "an undecodable cursor"],
    ["?kind=topic&topic=nonsense", "an unknown topic"],
    ["?size=500", "a page size over the cap"],
  ])("is no-store for %s (%s)", async (query) => {
    const response = await call(query);
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
