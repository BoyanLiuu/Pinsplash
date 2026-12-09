import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { dbTestsEnabled } from "@/lib/db/testing";
import { feedPageResponseSchema } from "@/lib/feed/schema";

import { GET } from "./route";

/**
 * `GET /api/feed`, in two halves.
 *
 * **Why it is split.** Until M10 these tests ran against the committed fixture,
 * so every one of them ran everywhere. The route now reaches Postgres, and the
 * tests divide cleanly by whether they get that far:
 *
 *   * The **rejections** — a bad kind, a filter that does not belong to it, a
 *     page size over the cap, an undecodable cursor — are answered by
 *     `parseFeedRequest` before a connection is opened. They still run on every
 *     clone, which is where most of this file's value is: they are the contract
 *     the client's error handling is written against.
 *   * Everything that needs **rows** is opt-in behind `PINSPLASH_DB_TESTS=1`,
 *     for the reason `lib/db/testing.ts` gives: the Supabase session pooler
 *     allows 15 connections for the whole project, shared with five other apps,
 *     so a suite that connected by default would be a decision about them.
 *
 * **The paging tests moved from the home feed to a topic.** The library is 2,582
 * rows; walking all of it at the 50-row cap is 52 round trips over a pooler for
 * no extra coverage, because a topic feed orders by the same `feed_rank` column
 * through the same keyset comparison. `water` is 345 rows — enough boundaries to
 * catch a skip, small enough to run.
 *
 * **Expectations come from the responses, not from a fixture.** Nothing here
 * hard-codes an id or a count: the database holds 300 artworks per topic as the
 * museum returned them, and a re-ingest moves those numbers. What is asserted
 * are the invariants that must hold whatever the library contains.
 */

const call = (query: string) =>
  GET(new NextRequest(`http://localhost:3031/api/feed${query}`));

/** A successful page, parsed with the schema the browser uses. */
const page = async (query: string) => {
  const response = await call(query);
  expect(response.status, query).toBe(200);
  return feedPageResponseSchema.parse(await response.json());
};

/** Page through a feed to its end, collecting ids in the order they arrived. */
const pageThrough = async (query: string, size: number) => {
  const ids: string[] = [];
  let cursor: string | null = null;
  // A bound, so a cursor that fails to advance fails the test instead of hanging
  // the suite. 345 rows at the smallest size used here needs 27.
  for (let request = 0; request < 60; request++) {
    const url = `${query}${query.includes("?") ? "&" : "?"}size=${size}${
      cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
    }`;
    const body = await page(url);
    ids.push(...body.pins.map((pin) => pin.id));
    cursor = body.pagination.nextCursor;
    if (!cursor) return ids;
  }
  throw new Error("the feed never reported its end");
};

/** A real id from the library, for the tests that need to name one. */
const someIds = async (count: number) => {
  const body = await page(`?size=${count}`);
  expect(body.pins).toHaveLength(count);
  return body.pins.map((pin) => pin.id);
};

const TOPIC = "water";

describe.skipIf(!dbTestsEnabled)("paging a topic feed", () => {
  it("returns every artwork of that topic exactly once", async () => {
    // What this catches: a skipped or repeated artwork at a page boundary — the
    // classic keyset fault. It is invisible at a glance in a masonry feed,
    // because one missing tile out of 345 just looks like the feed.
    const ids = await pageThrough(`?kind=topic&topic=${TOPIC}`, 13);
    expect(ids.length).toBeGreaterThan(50);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("returns them in one fixed order, whatever the page size", async () => {
    // What this catches: an order that depends on the page size, which would make
    // the four cursor chains (one per column count, ARCHITECTURE §6.4) disagree
    // about what page 2 is — and is also how a deterministic skip shows itself,
    // since where the boundaries fall changes with the size.
    const small = await pageThrough(`?kind=topic&topic=${TOPIC}`, 13);
    const large = await pageThrough(`?kind=topic&topic=${TOPIC}`, 50);
    expect(small).toEqual(large);
  });

  it("returns nothing that does not carry the topic", async () => {
    const body = await page(`?kind=topic&topic=${TOPIC}&size=50`);
    expect(body.pins.length).toBeGreaterThan(0);
    for (const pin of body.pins) expect(pin.tags, pin.id).toContain(TOPIC);
  });

  it("stops rather than promising an empty page", async () => {
    // What this catches: `nextCursor` set whenever a page came back full. Asked
    // for exactly as many artworks as the feed holds, such a server hands out a
    // cursor to nothing — and the feed never reports its end, so the loading row
    // stays on screen forever. `kind=ids` is the feed whose exact size is known.
    const ids = await someIds(3);
    const body = await page(
      `?kind=ids&ids=${ids.map(encodeURIComponent).join(",")}&size=3`,
    );
    expect(body.pins).toHaveLength(3);
    expect(body.pagination.nextCursor).toBeNull();
  });

  it("keeps the caller's order for an id list", async () => {
    // `/likes` is newest-first and a board is in the order its owner arranged,
    // so the position in the given array *is* the sort key. Reversing the input
    // must reverse the output.
    const ids = await someIds(4);
    const reversed = [...ids].reverse();
    const body = await page(
      `?kind=ids&ids=${reversed.map(encodeURIComponent).join(",")}&size=4`,
    );
    expect(body.pins.map((pin) => pin.id)).toEqual(reversed);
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

  it.skipIf(!dbTestsEnabled)(
    "never exceeds the cap for a valid request",
    async () => {
      const body = await page("?size=50");
      expect(body.pins.length).toBeLessThanOrEqual(50);
      expect(body.pagination.size).toBe(body.pins.length);
    },
  );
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
    ["?kind=search&q=sea&relatedTo=aic:129884", "relatedTo"],
    ["?kind=related&relatedTo=aic:129884&orientation=portrait", "orientation"],
  ])("answers 400 to %s, naming %s", async (query, parameter) => {
    const response = await call(query);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain(parameter);
  });
});

describe.skipIf(!dbTestsEnabled)("search", () => {
  /**
   * **`river`, not `woman`, and English stemming is why.**
   *
   * The fixture-backed scorer matched substrings; `to_tsquery('english', …)`
   * matches lexemes, so `woman` and `women` are different words to it and a test
   * asserting the response text contains the query would fail on a correct
   * server. For a regular noun the stem is a prefix of every form that matches
   * it — `river`, `rivers` — so the assertion below is true of exactly the rows
   * Postgres returns.
   */
  const QUERY = "river";

  it("only returns artworks whose own words match, tags included", async () => {
    /**
     * **Tags are in the haystack now, and this comment used to argue they must
     * not be** (reversed 8 December 2026). The old reasoning: scoring tags
     * returns every artwork of the "Landscapes" tab for `?q=woman`, including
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
    const body = await page(`?kind=search&q=${QUERY}&size=50`);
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
      expect(haystack, pin.id).toContain(QUERY);
    }
  });

  it("puts a title match above a match only in the alt text", async () => {
    /**
     * The weighting the trigger writes: title A, tags B, creator C, alt text D —
     * what phase 1's 4/3/2/1 scorer approximated. Without it the first screen is
     * whatever order the library happens to be in.
     *
     * **It asserts the ordering of a pair, not a prefix.** Requiring every title
     * match to precede every non-title match holds only by accident of one
     * occurrence each: `ts_rank` sums the weights, so a strong `B`+`D` can beat
     * a weak `A`. Asserting the pair is asserting what Postgres guarantees.
     */
    const body = await page(`?kind=search&q=${QUERY}&size=50`);

    const matches = (text: string | null | undefined) =>
      (text ?? "").toLowerCase().includes(QUERY);

    const firstTitleMatch = body.pins.findIndex((pin) => matches(pin.title));
    const firstAltOnly = body.pins.findIndex(
      (pin) =>
        !matches(pin.title) &&
        !pin.tags.some((tag) => tag.includes(QUERY)) &&
        matches(pin.altText),
    );
    expect(firstTitleMatch).toBeGreaterThanOrEqual(0);
    if (firstAltOnly !== -1) {
      expect(firstTitleMatch).toBeLessThan(firstAltOnly);
    }
  });

  it("applies the orientation filter", async () => {
    const body = await page(
      `?kind=search&q=${QUERY}&orientation=portrait&size=50`,
    );
    for (const pin of body.pins) expect(pin.orientation).toBe("portrait");
  });

  it("answers an unmatchable query with nothing rather than failing", async () => {
    const body = await page("?kind=search&q=zzzzznothingmatches");
    expect(body.pins).toEqual([]);
    expect(body.pagination.nextCursor).toBeNull();
  });

  it("finds an accented name, which stripping accents could not", async () => {
    /**
     * **The bug: `Chimú` returned 0 artworks of 20, and `café` 0 of 2.**
     * `tsQueryOf` split the query on `[^a-z0-9]`, so an accented letter was a
     * separator — `chimú` became `chim | ú` and `édouard` became `douard`. The
     * lexemes keep their accents (`to_tsvector` indexes `'zurbarán'`), so the
     * query had to as well.
     *
     * The term is taken from the library rather than written here: the museum's
     * creator names are full of accents, but *which* ones is the ingest's
     * business. Skipped, with a message, if a page somehow holds none — a test
     * that quietly passes on no data is worse than one that says so.
     */
    const body = await page("?size=50");
    const accented = body.pins
      .flatMap((pin) => (pin.attribution.creator ?? "").split(/[^\p{L}]+/u))
      .find((word) => word.length > 3 && /[^\p{ASCII}]/u.test(word));
    expect(accented, "no accented creator name on the first page").toBeTruthy();

    const found = await page(
      `?kind=search&q=${encodeURIComponent(accented!)}&size=50`,
    );
    expect(found.pins.length, accented).toBeGreaterThan(0);
  });

  it("answers a query of only punctuation with nothing", async () => {
    // `tsQueryOf` strips to `[a-z0-9]+` and finds no words. The empty state is
    // what this is for — the alternative, an unescaped `!` reaching
    // `to_tsquery`, is a 500 from a reader typing a stray character.
    const body = await page(`?kind=search&q=${encodeURIComponent("!!! &")}`);
    expect(body.pins).toEqual([]);
    expect(body.pagination.nextCursor).toBeNull();
  });
});

describe.skipIf(!dbTestsEnabled)("related artworks", () => {
  it("never include the artwork itself, and put its own subjects first", async () => {
    const [subjectId] = await someIds(1);
    const subject = (
      await page(`?kind=ids&ids=${encodeURIComponent(subjectId)}&size=1`)
    ).pins[0];
    expect(subject.tags.length).toBeGreaterThan(0);

    const body = await page(
      `?kind=related&relatedTo=${encodeURIComponent(subject.id)}&size=20`,
    );
    expect(body.pins.map((pin) => pin.id)).not.toContain(subject.id);
    expect(body.pins.length).toBeGreaterThan(0);

    /**
     * **The tag-sharers are a prefix**, which is what `TAG_BONUS` actually
     * guarantees: shared tags outrank shared words by a margin no number of
     * words can close, so once a result shares no tag with the subject nothing
     * after it can either.
     *
     * An earlier version asserted all twenty results shared a tag. That is a
     * claim about the *library* — that this particular subject has twenty
     * siblings — and the subject is whichever artwork the rank hash puts first,
     * which on a re-ingest could be one carrying a single uncommon tag.
     */
    const sharesTag = body.pins.map((pin) =>
      pin.tags.some((tag) => subject.tags.includes(tag)),
    );
    expect(sharesTag[0], "the first result shares no tag").toBe(true);
    expect(sharesTag).toEqual(
      [...sharesTag].sort((a, b) => Number(b) - Number(a)),
    );
  });

  it("is empty for an artwork that does not exist", async () => {
    const body = await page("?kind=related&relatedTo=aic:does-not-exist");
    expect(body.pins).toEqual([]);
  });
});

describe.skipIf(!dbTestsEnabled)("the response shape", () => {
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
        "aicImageId",
      ]) {
        expect(pin).not.toHaveProperty(forbidden);
      }
    }
  });
});
