import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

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
 */
describe("Cache-Control on a feed page", () => {
  it("lets the edge hold it for an hour and serve it stale while rebuilding", async () => {
    const response = await call("?size=3");
    expect(response.status).toBe(200);
    const header = response.headers.get("Cache-Control");
    expect(header).toContain("public");
    expect(header).toContain("s-maxage=3600");
    expect(header).toContain("stale-while-revalidate=86400");
  });

  it("is the same for every feed kind, because none of them varies by viewer", async () => {
    for (const query of [
      "?size=3",
      "?kind=topic&topic=night&size=3",
      "?kind=search&q=forest&size=3",
    ]) {
      const response = await call(query);
      expect(response.status, query).toBe(200);
      expect(response.headers.get("Cache-Control"), query).toContain(
        "s-maxage=3600",
      );
    }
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
