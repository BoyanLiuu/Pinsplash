import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { feedPageResponseSchema } from "@/lib/feed/schema";

import { GET } from "./route";

const call = (query: string) =>
  GET(new NextRequest(`http://localhost:3031/api/feed${query}`));

/** Page through a feed to its end, collecting ids in the order they arrived. */
const pageThrough = async (query: string, size: number) => {
  const ids: string[] = [];
  const pages: number[] = [];
  let cursor: string | null = null;
  // A bound, so a cursor that fails to advance fails the test instead of hanging
  // the suite. Any correct run needs far fewer.
  for (let request = 0; request < 50; request++) {
    const url = `${query}${query.includes("?") ? "&" : "?"}size=${size}${
      cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
    }`;
    const response = await call(url);
    expect(response.status).toBe(200);
    const body = feedPageResponseSchema.parse(await response.json());
    ids.push(...body.pins.map((pin) => pin.id));
    pages.push(body.pins.length);
    cursor = body.pagination.nextCursor;
    if (!cursor) return { ids, pages, requests: request + 1 };
  }
  throw new Error("the feed never reported its end");
};

describe("paging the home feed", () => {
  it("returns every pin exactly once", async () => {
    // What this catches: a skipped or repeated pin at a page boundary — the
    // classic keyset fault. It is invisible at a glance in a masonry feed,
    // because one missing tile out of 200 just looks like the feed.
    const { ids } = await pageThrough("", 7);
    expect(ids).toHaveLength(FIXTURE_PINS.length);
    expect(new Set(ids).size).toBe(FIXTURE_PINS.length);
    expect(new Set(ids)).toEqual(new Set(FIXTURE_PINS.map((row) => row.id)));
  });

  it("returns them in one fixed order, whatever the page size", async () => {
    // What this catches: an order that depends on the page size, which would make
    // the four cursor chains (one per column count, ARCHITECTURE §6.4) disagree
    // about what page 2 is.
    const small = await pageThrough("", 5);
    const large = await pageThrough("", 40);
    expect(small.ids).toEqual(large.ids);
  });

  it("stops rather than promising an empty page", async () => {
    // What this catches: `nextCursor` set whenever a page came back full. Asked
    // for exactly as many pins as the feed holds, such a server hands out a
    // cursor to nothing — and the feed never reports its end, so the loading row
    // stays on screen forever.
    const topicTotal = FIXTURE_PINS.filter((row) =>
      row.tags.includes("religion"),
    ).length;
    expect(topicTotal).toBeLessThanOrEqual(50);

    const response = await call(
      `?kind=topic&topic=religion&size=${topicTotal}`,
    );
    const body = feedPageResponseSchema.parse(await response.json());
    expect(body.pins).toHaveLength(topicTotal);
    expect(body.pagination.nextCursor).toBeNull();
  });
});

describe("paging a topic feed", () => {
  it("returns every pin of that topic and nothing else", async () => {
    const expected = FIXTURE_PINS.filter((row) =>
      row.tags.includes("religion"),
    );
    const { ids } = await pageThrough("?kind=topic&topic=religion", 4);
    expect(new Set(ids)).toEqual(new Set(expected.map((row) => row.id)));
  });
});

describe("the page size", () => {
  it("is capped at 50 however large a size is asked for", async () => {
    const response = await call("?size=500");
    // Rejected rather than silently clamped: a client asking for 500 has a bug,
    // and answering 50 to it hides the bug until someone wonders why the feed
    // stalls.
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/size/);
  });

  it("never exceeds the cap for a valid request", async () => {
    const response = await call("?size=50");
    const body = feedPageResponseSchema.parse(await response.json());
    expect(body.pins.length).toBeLessThanOrEqual(50);
    expect(body.pagination.size).toBe(body.pins.length);
  });
});

describe("a request the server cannot answer", () => {
  it.each([
    ["?kind=topic", "a topic feed with no topic"],
    ["?kind=topic&topic=nonsense", "a topic that is not one of the nine"],
    ["?kind=search", "a search with no query"],
    ["?kind=search&q=", "a search with an empty query"],
    ["?kind=search&q=sea&orientation=sideways", "an unknown orientation"],
    ["?kind=search&q=sea&color=beige", "an unknown colour bucket"],
    ["?kind=related", "a related feed with no subject"],
    ["?kind=nonsense", "an unknown kind"],
    ["?size=0", "a page size of zero"],
    ["?size=-3", "a negative page size"],
    ["?size=abc", "a page size that is not a number"],
    ["?cursor=not-a-cursor", "a cursor that cannot be decoded"],
  ])("answers 400 to %s (%s)", async (query) => {
    const response = await call(query);
    expect(response.status).toBe(400);
  });
});

describe("a filter that does not belong to the kind of feed asked for", () => {
  // Dropping it silently is the failure here, not a crash: the server answers
  // 200 with the whole unfiltered feed while the UI shows the filter as applied,
  // so the reader is looking at results that contradict the controls. The
  // message names the offending parameter so the caller can see which one.
  it.each([
    ["?kind=home&orientation=portrait", "orientation"],
    ["?kind=home&q=sea", "q"],
    ["?kind=home&topic=religion", "topic"],
    ["?kind=topic&topic=religion&color=blue", "color"],
    ["?kind=topic&topic=religion&q=sea", "q"],
    ["?kind=search&q=sea&topic=religion", "topic"],
    ["?kind=search&q=sea&relatedTo=unsplash:abc", "relatedTo"],
    [
      "?kind=related&relatedTo=unsplash:abc&orientation=portrait",
      "orientation",
    ],
  ])("answers 400 to %s, naming %s", async (query, parameter) => {
    const response = await call(query);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain(parameter);
  });
});

describe("search", () => {
  it("only returns pins whose own words match, tags included", async () => {
    /**
     * **Tags are in the haystack now, and this comment used to argue they must
     * not be** (reversed 8 December 2026). The old reasoning: scoring tags
     * returns every pin of the "Landscapes" tab for `?q=woman`, including
     * ones whose title, alt text and creator never say it — "a result whose
     * match the reader cannot see anywhere on the tile".
     *
     * What changed is that a tag is no longer a hidden column. The detail page
     * shows an image's tags as chips, and a chip that is not one of the nine
     * topics links to `/search?q=<tag>` — so with tags unscored, the app had a
     * link that could not answer its own question: an upload tagged "teal"
     * matched nothing for `teal`. A review caught it. Between a search that
     * sometimes matches something the tile does not spell out and a link that is
     * dead by construction, the first is the honest one — and it is what the
     * reference does.
     */
    const response = await call("?kind=search&q=woman&size=50");
    const body = feedPageResponseSchema.parse(await response.json());
    expect(body.pins.length).toBeGreaterThan(0);
    for (const pin of body.pins) {
      const haystack = [
        pin.title ?? "",
        pin.altText,
        pin.attribution.creator ?? "",
        ...pin.tags,
      ]
        .join(" ")
        .toLowerCase();
      expect(haystack, pin.id).toContain("woman");
    }
  });

  it("puts a title match above a match only in the alt text", async () => {
    /**
     * The weighting from `searchScore`: title 4, tags 3, creator 2, alt 1 — the
     * `A`/`B`/`C`/`D` ordering `setweight` gives the `tsvector` at M10. Without
     * it the first screen is whatever order the library happens to be in.
     *
     * **It asserts the ordering of a pair, not a prefix**, and that is the
     * correction tags forced. The earlier version required every title match to
     * precede every non-title match, which held only by accident of 4/2/1 with
     * one occurrence each: a row matching in both its tags and its alt text now
     * scores 4 and ties with a title-only match. Postgres does not promise a
     * partition either — `ts_rank` sums the weights, so a strong `B`+`D` beats a
     * weak `A` there too. Asserting the pair is asserting what both
     * implementations actually guarantee.
     */
    const response = await call("?kind=search&q=woman&size=50");
    const body = feedPageResponseSchema.parse(await response.json());

    const matches = (text: string | null | undefined) =>
      (text ?? "").toLowerCase().includes("woman");

    const firstTitleMatch = body.pins.findIndex((pin) => matches(pin.title));
    const firstAltOnly = body.pins.findIndex(
      (pin) =>
        !matches(pin.title) &&
        !pin.tags.some((tag) => tag.includes("woman")) &&
        matches(pin.altText),
    );
    expect(firstTitleMatch).toBeGreaterThanOrEqual(0);
    if (firstAltOnly !== -1) {
      expect(firstTitleMatch).toBeLessThan(firstAltOnly);
    }
  });

  it("applies the orientation filter", async () => {
    const response = await call(
      "?kind=search&q=woman&orientation=portrait&size=50",
    );
    const body = feedPageResponseSchema.parse(await response.json());
    for (const pin of body.pins) expect(pin.orientation).toBe("portrait");
  });

  it("names the query in an empty result rather than failing", async () => {
    const response = await call("?kind=search&q=zzzzznothingmatches");
    const body = feedPageResponseSchema.parse(await response.json());
    expect(body.pins).toEqual([]);
    expect(body.pagination.nextCursor).toBeNull();
  });
});

describe("related images", () => {
  it("never include the pin itself, and put its own topic first", async () => {
    const subject = FIXTURE_PINS.find((row) => row.tags.includes("religion"))!;
    const response = await call(
      `?kind=related&relatedTo=${encodeURIComponent(subject.id)}&size=20`,
    );
    const body = feedPageResponseSchema.parse(await response.json());

    expect(body.pins.map((pin) => pin.id)).not.toContain(subject.id);
    const sameTopicCount = FIXTURE_PINS.filter(
      (row) =>
        row.tags.some((tag) => subject.tags.includes(tag)) &&
        row.id !== subject.id,
    ).length;
    // Every pin of the subject's own topic comes before any other topic, so the
    // first `min(sameTopicCount, pageSize)` results are all from it.
    const leading = body.pins.slice(0, Math.min(sameTopicCount, 20));
    for (const pin of leading) {
      expect(pin.tags.some((tag) => subject.tags.includes(tag))).toBe(true);
    }
  });

  it("is empty for a pin that does not exist", async () => {
    const response = await call("?kind=related&relatedTo=unsplash:nope");
    const body = feedPageResponseSchema.parse(await response.json());
    expect(body.pins).toEqual([]);
  });
});

describe("the response shape", () => {
  it("matches the schema the client parses", async () => {
    // The route and the client share one schema, so this is the check that the
    // server cannot answer something the browser will refuse.
    const response = await call("?size=3");
    const body = await response.json();
    expect(() => feedPageResponseSchema.parse(body)).not.toThrow();
  });

  it("carries no fields a tile has no business branching on", async () => {
    // Appendix A.1 item 1: no tile may reveal its source except through its
    // attribution. Leaking `source`, `colorBucket` or `feedRank` into the
    // payload is how that rule gets broken by accident.
    const response = await call("?size=5");
    const body = (await response.json()) as { pins: Record<string, unknown>[] };
    for (const pin of body.pins) {
      for (const forbidden of [
        "source",
        "feedRank",
        "colorBucket",
        "cdnKey",
        "unsplashBaseUrl",
        "aicImageId",
      ]) {
        expect(pin).not.toHaveProperty(forbidden);
      }
    }
  });
});
