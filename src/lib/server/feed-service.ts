import { cache } from "react";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { decodeCursor, encodeCursor } from "@/lib/feed/cursor";
import { altTextFor } from "@/lib/feed/pin";
import type { PhotoRow, Pin } from "@/lib/feed/pin";
import { MAX_PAGE_SIZE } from "@/lib/feed/schema";
import type { FeedQuery } from "@/lib/feed/schema";
import { resolveImages } from "@/lib/images/resolve-images";

/**
 * The only way to read the library.
 *
 * **These signatures are final from M1 and do not change at M10**, when the body
 * stops reading `FIXTURE_PINS` and starts issuing keyset queries against Postgres
 * (ARCHITECTURE Appendix C). Every function is `async` from the start for the
 * same reason: no caller has to change when real I/O arrives.
 *
 * The M10 check is that every phase 1 Playwright spec passes unchanged. If one
 * breaks, the service has drifted from the contract the screens were built
 * against.
 */

export type FeedPage = { pins: Pin[]; nextCursor: string | null };

const ATTRIBUTION_LABEL = {
  unsplash: "Unsplash",
  aic: "Art Institute of Chicago",
} as const;

/**
 * A row becomes a pin here and nowhere else, so the shape every screen sees has
 * one producer. Note what is dropped on the way out: `source`, `feedRank`,
 * `colorBucket`, `cdnKey` and the raw URL columns. None of them is a tile's
 * business (`feed/pin.ts`).
 */
/**
 * What a reader may do with this image, from the two facts only the row has.
 *
 * Unsplash's terms require pinging `links.download_location` on every download
 * of their photographs; artworks are public domain and uploads are the reader's
 * own, so neither owes anyone a notification. An Unsplash row with no endpoint
 * collected is `unavailable` rather than `direct`: serving it without the ping
 * would be the breach.
 */
const downloadFor = (row: PhotoRow): Pin["attribution"]["download"] => {
  if (row.source !== "unsplash") return { kind: "direct" };
  const url = row.downloadTriggerUrl ?? null;
  return url === null ? { kind: "unavailable" } : { kind: "trigger", url };
};

const toPin = (row: PhotoRow): Pin => ({
  id: row.id,
  title: row.title,
  altText: altTextFor(row),
  dominantColor: row.dominantColor,
  width: row.width,
  height: row.height,
  orientation: row.orientation,
  tags: row.tags,
  ...resolveImages(row),
  attribution: {
    label: ATTRIBUTION_LABEL[row.source],
    creator: row.creatorName,
    creatorUrl: row.creatorUrl,
    url: row.sourceUrl,
    // **Decided here, because this is the only layer that holds `row.source`.**
    // Handing the raw trigger URL up left `null` meaning both "nobody to
    // notify" and "someone to notify, endpoint missing", and the button told
    // them apart by sniffing the id's `unsplash:` prefix — provenance above the
    // service layer, which Appendix A.1 forbids.
    download: downloadFor(row),
  },
});

/**
 * Lowercased words. The fixture's stand-in for `to_tsvector`.
 *
 * Every token is kept, however short. Dropping one-character tokens made
 * `?q=a` a silent empty 200 — a search that answers "no results" for a word the
 * library does contain — and it diverged from Postgres, which keeps them, so the
 * M10 swap would have changed what search returns.
 */
const words = (text: string | null): string[] =>
  text
    ? text
        .toLowerCase()
        .split(/[^a-z0-9]+/i)
        .filter((word) => word.length > 0)
    : [];

const countMatches = (
  haystack: readonly string[],
  needles: Set<string>,
): number =>
  haystack.reduce((total, word) => (needles.has(word) ? total + 1 : total), 0);

/**
 * One entry of a feed, in its final order, with the number the cursor remembers.
 *
 * `sortKey` is `feedRank` for the Editorial and topic feeds and a relevance score
 * for search and related. It is always an integer, because it goes into a cursor
 * and has to compare exactly after a round trip through JSON.
 */
type Ranked = { row: PhotoRow; sortKey: number };

/** Which way a feed's `sortKey` runs. Ties always break on `id` ascending. */
type Direction = "asc" | "desc";

/**
 * Search relevance, weighted title first, then creator, then alt text — the same
 * ordering `setweight` gives the `tsvector` at M10, so the two implementations
 * rank the same results the same way.
 *
 * Returns 0 for a row that matches nothing, and the caller drops those: a search
 * result that contains none of the words asked for is noise, not a weak match.
 */
const searchScore = (row: PhotoRow, terms: Set<string>): number => {
  // Title, creator, alt text — and still deliberately NOT the topic *label*.
  // ARCHITECTURE Appendix D.1 defines `search_tsv` over the text columns, so
  // scoring a label would make phase 1 return results the M10 query never will,
  // and the match would be invisible: a result containing none of the words
  // asked for, matched because its tab is called "Coast & water".
  const title = countMatches(words(row.title), terms);
  const creator = countMatches(words(row.creatorName), terms);
  const alt = countMatches(words(row.altText), terms);

  /**
   * **Tags are searchable, which they were not until a review pointed out that
   * the new tag chips were dead links** (8 December 2026). A chip for a tag that
   * is not one of the nine topics goes to `/search?q=<tag>` — Boyan's item 6 —
   * and search covered only the three text columns, so a tile tagged "teal"
   * matched nothing at all for `teal` unless the word also happened to be in its
   * title. A link that cannot answer its own question.
   *
   * Ranked between the title and the creator: a tag is a deliberate statement
   * about the subject, which is stronger evidence than the alt text and weaker
   * than someone naming the photograph. **M10 must add `tags` to `search_tsv`**
   * — `setweight(to_tsvector(tags), 'B')` — or the swap silently takes this
   * back.
   */
  const tags = countMatches(row.tags, terms);

  return title * 4 + tags * 3 + creator * 2 + alt;
};

/**
 * Related images: the pin's own topic first, then the rest of the library, and
 * inside each group the number of words shared with the pin's title and alt text
 * (ARCHITECTURE §3).
 *
 * The topic bonus is larger than any achievable word score, so it partitions the
 * list rather than merely nudging it — "same topic first" has to mean first.
 */
const TOPIC_BONUS = 10_000;

/**
 * The subject's own words, tokenised once per request rather than once per
 * candidate row. It depends only on the subject, and the library is every other
 * row — so building it inside the scoring function meant one identical `Set` and
 * two identical tokenisations per row, 2 000 of each at M10's library size.
 */
const relatedScorer = (subject: PhotoRow) => {
  const subjectWords = new Set([
    ...words(subject.title),
    ...words(subject.altText),
  ]);
  // The subject's tags get the same treatment, and for the same reason: the
  // first version asked `subject.tags.includes(tag)` per candidate tag per row,
  // which is the linear scan this `Set` exists to avoid — invisible at one tag
  // per fixture row and quadratic at M10's 2,000.
  const subjectTags = new Set<string>(subject.tags);
  return (row: PhotoRow): number => {
    const shared =
      countMatches(words(row.title), subjectWords) * 2 +
      countMatches(words(row.altText), subjectWords);
    // **Shared tags, not an equal topic** (8 December 2026). With one tag per
    // fixture row this is the same ranking it was; with real tags at M10 it
    // becomes "how much do these two have in common", which is what the
    // prototype ranks on and what the architecture's related-images decision
    // was revised to.
    const overlap = countMatches(row.tags, subjectTags);
    return overlap * TOPIC_BONUS + shared;
  };
};

const rowsById = new Map(FIXTURE_PINS.map((row) => [row.id, row]));

/**
 * The whole feed, in order, before the cursor is applied.
 *
 * **Memoised per request**, because the search page asks for a page and a count
 * of the same feed and this is ~93% of both. Measured at the fixture's 207 rows:
 * `getFeedPage` 260 µs, `countFeed` 241 µs, so the second call was almost pure
 * duplication — 3% of an 8 ms response. `cache()` is keyed on the argument's
 * identity and the page builds the query object once, so the two calls hit.
 *
 * At M10 the two become different SQL and this no-ops, which is why it is a
 * wrapper here rather than a shared variable threaded through both.
 */
const rankFeed = cache(
  (query: FeedQuery): { ranked: Ranked[]; direction: Direction } => {
    switch (query.kind) {
      case "home":
        return {
          ranked: FIXTURE_PINS.map((row) => ({ row, sortKey: row.feedRank })),
          direction: "asc",
        };

      case "topic":
        return {
          // A containment check: the tab's slug is one of the row's tags.
          ranked: FIXTURE_PINS.filter((row) =>
            row.tags.includes(query.topic),
          ).map((row) => ({ row, sortKey: row.feedRank })),
          direction: "asc",
        };

      case "search": {
        const terms = new Set(words(query.q));
        const ranked = FIXTURE_PINS.filter((row) => {
          if (query.orientation && row.orientation !== query.orientation) {
            return false;
          }
          if (query.color && row.colorBucket !== query.color) return false;
          return true;
        })
          .map((row) => ({ row, sortKey: searchScore(row, terms) }))
          .filter((entry) => entry.sortKey > 0);
        return { ranked, direction: "desc" };
      }

      case "ids": {
        // **The caller's order, kept.** `/likes` is newest-first and a board is
        // in the order its owner arranged, so neither can be re-ranked here. The
        // index is the sort key, which keeps the cursor machinery below working
        // unchanged, and an id the library no longer holds is simply absent —
        // a device list outlives the library it points at, exactly as a shared
        // link does.
        const ranked = query.ids.flatMap((id, index) => {
          const row = rowsById.get(id);
          return row ? [{ row, sortKey: index }] : [];
        });
        return { ranked, direction: "asc" };
      }

      case "related": {
        const subject = rowsById.get(query.relatedTo);
        if (!subject) return { ranked: [], direction: "desc" };
        const score = relatedScorer(subject);
        const ranked = FIXTURE_PINS.filter((row) => row.id !== subject.id).map(
          (row) => ({ row, sortKey: score(row) }),
        );
        return { ranked, direction: "desc" };
      }
    }
  },
);

/**
 * Sort by `(sortKey, id)` — the exact pair the cursor stores.
 *
 * The pair has to be a total order, or a page boundary can show one row twice or
 * skip it: that is the classic keyset fault, and it only ever appears where two
 * rows share a sort key. `id` is unique, so the pair never ties.
 */
const sortRanked = (ranked: Ranked[], direction: Direction): Ranked[] =>
  [...ranked].sort((a, b) => {
    if (a.sortKey !== b.sortKey) {
      return direction === "asc"
        ? a.sortKey - b.sortKey
        : b.sortKey - a.sortKey;
    }
    return a.row.id < b.row.id ? -1 : 1;
  });

/** Is this entry strictly after the cursor's position in the sorted order? */
const isAfterCursor = (
  entry: Ranked,
  direction: Direction,
  cursor: { sortKey: number; id: string },
): boolean => {
  if (entry.sortKey !== cursor.sortKey) {
    return direction === "asc"
      ? entry.sortKey > cursor.sortKey
      : entry.sortKey < cursor.sortKey;
  }
  return entry.row.id > cursor.id;
};

/** Thrown for a cursor that cannot be used. The route turns it into a 400. */
export class InvalidCursorError extends Error {
  constructor(readonly reason: "malformed" | "version" | "filters") {
    super(`invalid cursor: ${reason}`);
    this.name = "InvalidCursorError";
  }
}

export const getFeedPage = async (
  query: FeedQuery,
  cursor: string | null,
  size: number,
): Promise<FeedPage> => {
  const pageSize = Math.min(Math.max(1, Math.trunc(size)), MAX_PAGE_SIZE);
  const { ranked, direction } = rankFeed(query);
  const ordered = sortRanked(ranked, direction);

  let remaining = ordered;
  if (cursor) {
    const decoded = decodeCursor(query, cursor);
    if (!decoded.ok) throw new InvalidCursorError(decoded.reason);
    // Compared rather than looked up by position, so a row that has left the
    // feed since the cursor was issued does not shift the whole page by one.
    remaining = ordered.filter((entry) =>
      isAfterCursor(entry, direction, decoded.cursor),
    );
  }

  const page = remaining.slice(0, pageSize);
  const last = page.at(-1);
  // No cursor once the feed is exhausted. `pins.length === pageSize` is not the
  // test: a page that happens to end exactly on the last row would then promise
  // a next page that is empty, and the feed would never report its end.
  const hasMore = last !== undefined && remaining.length > page.length;

  return {
    pins: page.map((entry) => toPin(entry.row)),
    nextCursor: hasMore ? encodeCursor(query, last.sortKey, last.row.id) : null,
  };
};

/**
 * How many rows a feed holds in total, for the search heading's "N photos".
 *
 * **Not derivable from a page**, which is why this exists rather than the page
 * counting what it got: `pins.length` is one page, so it says 40 for every
 * search with more than forty matches, and M5's page 2 would not change it. The
 * search page had a comment promising exactly this function.
 *
 * At M10 this is `SELECT count(*)` over the same `WHERE` the page uses — which
 * is why it takes a whole `FeedQuery` and shares `rankFeed`, rather than taking
 * the filters again. Two independent filter implementations is how a heading
 * ends up counting rows the feed does not show.
 *
 * Deliberately a second call rather than a field on `FeedPage`. The count is
 * only wanted on one screen, and putting it in the page shape would make every
 * feed response carry a number that the home and topic feeds never read — and
 * at M10 it would make every page request pay for a `count(*)`, which is the
 * expensive half of this pair.
 */
export const countFeed = async (query: FeedQuery): Promise<number> =>
  rankFeed(query).ranked.length;

export const getPin = async (id: string): Promise<Pin | null> => {
  const row = rowsById.get(id);
  return row ? toPin(row) : null;
};
