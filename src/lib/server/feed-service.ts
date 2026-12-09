import { cache } from "react";

import type { Counter, PinCounts } from "@/lib/counts/schema";
import { db } from "@/lib/db/client";
import { decodeCursor, encodeCursor } from "@/lib/feed/cursor";
import { altTextFor } from "@/lib/feed/pin";
import type { PhotoRow, Pin } from "@/lib/feed/pin";
import { MAX_PAGE_SIZE } from "@/lib/feed/schema";
import type { FeedQuery } from "@/lib/feed/schema";
import { resolveImages } from "@/lib/images/resolve-images";
import { Prisma } from "@/generated/prisma/client";

/**
 * The only way to read the library.
 *
 * **These signatures were final from M1 and did not change at M10**, which is
 * the whole point of the phase boundary (ARCHITECTURE Appendix C): the body
 * stopped reading a committed fixture and started issuing keyset queries against
 * Postgres, and every screen built in phase 1 kept working. Every function has
 * been `async` since M1 for exactly this moment.
 *
 * **The check is that phase 1's Playwright suite passes unchanged.** If a spec
 * breaks, the service has drifted from the contract the screens were built
 * against rather than the screens being wrong.
 *
 * **Why raw SQL and not the Prisma query builder.** Three of the five feed kinds
 * need expressions the builder cannot produce: a keyset comparison on the *pair*
 * `(sort_key, id)`, a `ts_rank` over the weighted `search_tsv`, and tag-overlap
 * arithmetic with `INTERSECT`. Expressing those as `findMany` filters would mean
 * sorting or filtering in JavaScript — which is the one thing a 2,582-row
 * library must not do per request, and which the GIN indexes exist to avoid.
 */

export type FeedPage = { pins: Pin[]; nextCursor: string | null };

const ATTRIBUTION_LABEL = {
  aic: "Art Institute of Chicago",
  upload: "You",
} as const;

/**
 * One row as Postgres returns it.
 *
 * Snake case, because the SQL is hand-written and selecting `"dominant_color" AS
 * "dominantColor"` nineteen times is a column list nobody reads. The mapping
 * happens once, here.
 */
type PhotoRecord = {
  id: string;
  source: string;
  width: number;
  height: number;
  dominant_color: string;
  alt_text: string;
  title: string | null;
  creator_name: string | null;
  creator_url: string | null;
  source_url: string;
  aic_image_id: string | null;
  cdn_key: string | null;
  orientation: string;
  color_bucket: string;
  tags: string[];
  date_display: string | null;
  medium: string | null;
  physical_dimensions: string | null;
  feed_rank: number;
  sort_key: number;
};

const rowOf = (record: PhotoRecord): PhotoRow => ({
  id: record.id,
  source: record.source as PhotoRow["source"],
  width: record.width,
  height: record.height,
  dominantColor: record.dominant_color,
  altText: record.alt_text,
  title: record.title,
  creatorName: record.creator_name,
  creatorUrl: record.creator_url,
  sourceUrl: record.source_url,
  aicImageId: record.aic_image_id,
  cdnKey: record.cdn_key,
  orientation: record.orientation as PhotoRow["orientation"],
  colorBucket: record.color_bucket as PhotoRow["colorBucket"],
  tags: record.tags,
  dateDisplay: record.date_display,
  medium: record.medium,
  physicalDimensions: record.physical_dimensions,
  feedRank: record.feed_rank,
});

/**
 * A row becomes a pin here and nowhere else, so the shape every screen sees has
 * one producer. Note what is dropped on the way out: `source`, `feedRank`,
 * `colorBucket`, `cdnKey` and the raw URL columns. None of them is a tile's
 * business (`feed/pin.ts`).
 */
const toPin = (row: PhotoRow): Pin => ({
  id: row.id,
  title: row.title,
  altText: altTextFor(row),
  dominantColor: row.dominantColor,
  width: row.width,
  height: row.height,
  orientation: row.orientation,
  tags: row.tags,
  dateDisplay: row.dateDisplay,
  medium: row.medium,
  physicalDimensions: row.physicalDimensions,
  ...resolveImages(row),
  attribution: {
    label:
      ATTRIBUTION_LABEL[row.source as keyof typeof ATTRIBUTION_LABEL] ??
      "Art Institute of Chicago",
    creator: row.creatorName,
    creatorUrl: row.creatorUrl,
    url: row.sourceUrl,
  },
});

/** Which way a feed's `sort_key` runs. Ties always break on `id` ascending. */
type Direction = "asc" | "desc";

/**
 * The columns every feed selects, so the list has one owner.
 *
 * `search_tsv` is deliberately absent: it is a `tsvector` nothing above this
 * file can read, and shipping it would put a few hundred bytes of lexemes on
 * every row of every page.
 *
 * **Every name is qualified with `p.`, and the related feed is why.** That one
 * joins the subject as `s`, which has an `id`, `tags` and a `search_tsv` of its
 * own — so an unqualified `"id"` in this list is not merely untidy, it is
 * `42702 column reference "id" is ambiguous` and a 500 on every related feed.
 * The alias survives into the outer query because a qualified column still
 * comes back under its bare name.
 */
const COLUMNS = Prisma.sql`
  p."id", p."source", p."width", p."height", p."dominant_color", p."alt_text",
  p."title", p."creator_name", p."creator_url", p."source_url",
  p."aic_image_id", p."cdn_key", p."orientation", p."color_bucket", p."tags",
  p."date_display", p."medium", p."physical_dimensions", p."feed_rank"
`;

/**
 * Lowercased words, as a `tsquery` that ORs them.
 *
 * **`to_tsquery` with `|`, not `websearch_to_tsquery`.** The latter ANDs terms,
 * so "turquoise lake" would return only rows containing both — where phase 1's
 * scorer summed matches and ranked a row with one of the words below a row with
 * both. ORing and letting `ts_rank` order the results is the behaviour the
 * screens were built against.
 *
 * The words are split on anything that is not a letter or a digit rather than
 * escaped, which is what makes interpolating them safe: a `tsquery` is a little
 * language with operators of its own, and a stray `!` or `&` from a reader's
 * query would otherwise be syntax. Returns null for a query with no usable
 * words, and the caller then answers with nothing rather than with everything.
 *
 * **`\p{L}\p{N}`, not `a-z0-9`, and accented names are why.** `to_tsvector`
 * keeps accents inside a lexeme — `Francisco de Zurbarán` indexes as
 * `'zurbarán'` — so stripping them does not normalise a query, it cuts it into
 * pieces that match nothing. Measured against the library: `Chimú` found 0
 * artworks against 20, `café` 0 against 2, and `Édouard Manet` 10 against 13,
 * because `chimú` became `chim` and `édouard` became `douard`. The museum's
 * creator names are full of them.
 */
const tsQueryOf = (text: string): string | null => {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
  return words.length > 0 ? words.join(" | ") : null;
};

/**
 * `ts_rank` scaled to an integer.
 *
 * **The cursor is why.** It carries the sort key through JSON and compares it
 * exactly on the way back (`feed/cursor.ts`), and a float that has been through
 * `JSON.stringify` and back cannot be relied on to compare equal — which is the
 * one thing a keyset cursor needs. Scaling by a million keeps four decimal
 * places of a `ts_rank` that is almost always below 1.
 */
const RANK_SCALE = 1_000_000;

/**
 * Shared tags rank a related image above shared words, by a margin nothing can
 * close.
 *
 * The same `TOPIC_BONUS` idea phase 1 used: it partitions the list rather than
 * nudging it, because "shares a subject with this one" has to mean *first*. A
 * `ts_rank` cannot exceed 1, so scaled it cannot exceed `RANK_SCALE` — ten
 * million is comfortably clear of any number of shared words.
 */
const TAG_BONUS = 10_000_000;

/** The `WHERE` for a feed, and the expression its rows are ordered by. */
type Plan = {
  where: Prisma.Sql;
  sortKey: Prisma.Sql;
  direction: Direction;
  /** Extra tables the sort key needs, e.g. the subject of a related feed. */
  from?: Prisma.Sql;
};

const planFor = (query: FeedQuery): Plan | null => {
  switch (query.kind) {
    case "home":
      return {
        where: Prisma.sql`TRUE`,
        sortKey: Prisma.sql`p."feed_rank"`,
        direction: "asc",
      };

    case "topic":
      // `@>` so the GIN index on `tags` serves it: a topic is one of the row's
      // tags, and a row may honestly carry two.
      return {
        where: Prisma.sql`p."tags" @> ARRAY[${query.topic}]::text[]`,
        sortKey: Prisma.sql`p."feed_rank"`,
        direction: "asc",
      };

    case "search": {
      const tsquery = tsQueryOf(query.q);
      // No usable words is not an error and not everything: it is no results,
      // which is what the empty state is written for.
      if (tsquery === null) return null;

      const filters = [
        Prisma.sql`p."search_tsv" @@ to_tsquery('english', ${tsquery})`,
      ];
      if (query.orientation) {
        filters.push(Prisma.sql`p."orientation" = ${query.orientation}`);
      }
      if (query.color) {
        filters.push(Prisma.sql`p."color_bucket" = ${query.color}`);
      }

      return {
        where: Prisma.join(filters, " AND "),
        sortKey: Prisma.sql`(ts_rank(p."search_tsv", to_tsquery('english', ${tsquery})) * ${RANK_SCALE})::int`,
        direction: "desc",
      };
    }

    case "ids":
      /**
       * **The caller's order, kept.** `/likes` is newest-first and a board is in
       * the order its owner arranged, so neither can be re-ranked here — the
       * position in the given array *is* the sort key, which is also what keeps
       * the cursor working unchanged.
       *
       * An id the library no longer holds is simply absent, exactly as a shared
       * link to a withdrawn work is: a device list outlives the library it
       * points at.
       */
      return {
        where: Prisma.sql`p."id" = ANY(${query.ids}::text[])`,
        sortKey: Prisma.sql`(array_position(${query.ids}::text[], p."id") - 1)`,
        direction: "asc",
      };

    case "related":
      /**
       * Shared tags first, then shared words, and never the subject itself.
       *
       * `INTERSECT` over the two tag arrays rather than `&&`, because what is
       * wanted is *how many* are shared and not whether any are. The subject
       * joins as a one-row CTE so its tags and its text are read once per
       * request instead of once per candidate row.
       */
      return {
        from: Prisma.sql`, "subject" s`,
        where: Prisma.sql`p."id" <> s."id"`,
        sortKey: Prisma.sql`(
          cardinality(ARRAY(
            SELECT unnest(p."tags") INTERSECT SELECT unnest(s."tags")
          )) * ${TAG_BONUS}
          + COALESCE((ts_rank(p."search_tsv", s."query") * ${RANK_SCALE})::int, 0)
        )`,
        direction: "desc",
      };
  }
};

/**
 * The subject of a related feed, as a CTE.
 *
 * Its `tsquery` is built from the subject's own title and alt text — the same
 * two fields phase 1's `relatedScorer` tokenised — and `to_tsquery` with `|`
 * keeps the OR semantics that made "how much do these two have in common" a
 * score rather than a filter.
 *
 * **`[[:alnum:]]`, not `a-z0-9`**, for the reason `tsQueryOf` gives: the split
 * has to keep accented letters inside a word or a subject titled *Chimú* asks
 * for `chim` and finds none of its own siblings. Posix classes are collation
 * aware, and this database is `en_US.UTF-8`.
 */
const subjectCte = (query: FeedQuery): Prisma.Sql => {
  if (query.kind !== "related") return Prisma.empty;
  return Prisma.sql`WITH "subject" AS (
    SELECT
      "id",
      "tags",
      to_tsquery(
        'english',
        COALESCE(
          NULLIF(
            array_to_string(
              ARRAY(
                SELECT DISTINCT lexeme
                  FROM unnest(
                    regexp_split_to_array(
                      lower(COALESCE("title", '') || ' ' || COALESCE("alt_text", '')),
                      '[^[:alnum:]]+'
                    )
                  ) AS lexeme
                 WHERE lexeme <> ''
              ),
              ' | '
            ),
            ''
          ),
          'zzzznothingmatchesthis'
        )
      ) AS "query"
      FROM pinsplash."photos"
     WHERE "id" = ${query.relatedTo}
  )`;
};

/**
 * One page of a feed, by keyset.
 *
 * **`LIMIT size + 1`, and the extra row is how the end of a feed is known.**
 * `pins.length === size` is not the test: a page that happens to end exactly on
 * the last row would promise a next page that is empty, and the feed would never
 * report its end. Asking for one more row answers the question directly.
 */
export const getFeedPage = async (
  query: FeedQuery,
  cursor: string | null,
  size: number,
): Promise<FeedPage> => {
  const pageSize = Math.min(Math.max(1, Math.trunc(size)), MAX_PAGE_SIZE);
  const plan = planFor(query);
  if (plan === null) return { pins: [], nextCursor: null };

  let keyset = Prisma.sql`TRUE`;
  if (cursor) {
    const decoded = decodeCursor(query, cursor);
    if (!decoded.ok) throw new InvalidCursorError(decoded.reason);
    const { sortKey, id } = decoded.cursor;
    /**
     * **The pair, not the key alone.** `(sort_key, id)` has to be a total order
     * or a page boundary can show one row twice or skip it — the classic keyset
     * fault, which only appears where two rows share a sort key. Ties break on
     * `id` ascending in both directions, which is what phase 1's comparison did.
     */
    keyset =
      plan.direction === "asc"
        ? Prisma.sql`("ranked"."sort_key", "ranked"."id") > (${sortKey}, ${id})`
        : Prisma.sql`("ranked"."sort_key" < ${sortKey} OR ("ranked"."sort_key" = ${sortKey} AND "ranked"."id" > ${id}))`;
  }

  const order =
    plan.direction === "asc"
      ? Prisma.sql`"ranked"."sort_key" ASC, "ranked"."id" ASC`
      : Prisma.sql`"ranked"."sort_key" DESC, "ranked"."id" ASC`;

  // A score of zero means the row matched nothing asked for, and phase 1 dropped
  // those: "a search result that contains none of the words asked for is noise,
  // not a weak match". Only the scored feeds can produce one.
  const positiveOnly =
    query.kind === "search" || query.kind === "related"
      ? Prisma.sql`AND "ranked"."sort_key" > 0`
      : Prisma.empty;

  const records = await db.$queryRaw<PhotoRecord[]>(Prisma.sql`
    ${subjectCte(query)}
    SELECT * FROM (
      SELECT ${COLUMNS}, ${plan.sortKey} AS "sort_key"
        FROM pinsplash."photos" p${plan.from ?? Prisma.empty}
       WHERE ${plan.where}
    ) "ranked"
    WHERE ${keyset} ${positiveOnly}
    ORDER BY ${order}
    LIMIT ${pageSize + 1}
  `);

  const page = records.slice(0, pageSize);
  const last = page.at(-1);
  const hasMore = records.length > pageSize && last !== undefined;

  return {
    pins: page.map((record) => toPin(rowOf(record))),
    nextCursor: hasMore
      ? encodeCursor(query, Number(last.sort_key), last.id)
      : null,
  };
};

/**
 * How many rows a feed holds in total, for the search heading's "N artworks".
 *
 * **Not derivable from a page**: `pins.length` is one page, so it would say 40
 * for every search with more than forty matches. It shares `planFor` with the
 * page rather than taking the filters again — two independent filter
 * implementations is how a heading ends up counting rows the feed does not show.
 *
 * Deliberately a second call rather than a field on `FeedPage`, so the home and
 * topic feeds — which never read it — do not pay for a `count(*)` on every page.
 */
export const countFeed = cache(async (query: FeedQuery): Promise<number> => {
  const plan = planFor(query);
  if (plan === null) return 0;

  const positiveOnly =
    query.kind === "search" || query.kind === "related"
      ? Prisma.sql`AND (${plan.sortKey}) > 0`
      : Prisma.empty;

  const [{ count }] = await db.$queryRaw<[{ count: bigint }]>(Prisma.sql`
    ${subjectCte(query)}
    SELECT count(*) AS "count"
      FROM pinsplash."photos" p${plan.from ?? Prisma.empty}
     WHERE ${plan.where} ${positiveOnly}
  `);

  // `count(*)` is `bigint`, which the driver hands back as a BigInt — and
  // `JSON.stringify` throws on one of those, so it must not reach a response.
  return Number(count);
});

/**
 * One pin and its counters, in one query.
 *
 * **This replaced `getPin`**, which M1 listed as a final signature and which the
 * detail view was its only caller of. The counters must not cost a second round
 * trip — `views` and `downloads` are columns of the row being fetched anyway
 * (M10b's whole argument for putting them on the detail view at all) — and a
 * `getPin` left beside this one would be an export with no callers inviting
 * exactly that second query.
 */
export const getPinWithCounts = async (
  id: string,
): Promise<{ pin: Pin; counts: PinCounts } | null> => {
  const records = await db.$queryRaw<(PhotoRecord & PinCounts)[]>(Prisma.sql`
    SELECT ${COLUMNS}, p."views", p."downloads", 0 AS "sort_key"
      FROM pinsplash."photos" p
     WHERE p."id" = ${id}
     LIMIT 1
  `);
  const record = records.at(0);
  if (!record) return null;
  return {
    pin: toPin(rowOf(record)),
    counts: { views: record.views, downloads: record.downloads },
  };
};

/**
 * Add one to a counter, for an image that exists.
 *
 * **The one function in this file that is not raw SQL, on purpose.** Everything
 * else here needs an expression Prisma's builder cannot produce — the keyset
 * comparison on a pair, `ts_rank` over a weighted `tsvector`, tag overlap with
 * `INTERSECT`. An increment by primary key needs none of that, and the builder
 * means the field is named by the generated model rather than interpolated into
 * a statement. That is worth having because `/api/counts` is the app's one
 * unauthenticated write.
 *
 * **The `data` object is chosen by a conditional, not built with a computed
 * key**, and a review is why: `{ [counter]: … }` over a *union*-typed key infers
 * an index signature, so the generated types checked nothing and a comment
 * claiming otherwise was false.
 *
 * Be precise about what the conditional buys, since the measurement showed the
 * obvious reading is wrong too: it does **not** make the compiler reject a bad
 * `counter` — the `else` branch would simply increment `downloads`. What it
 * guarantees is that *no string from anywhere* can become a field name, because
 * both branches are written-out literals the generated types verify. Which
 * counter a caller may ask for is decided at the boundary, by the zod enum in
 * `lib/counts/schema.ts`.
 *
 * **`updateMany`, not `update`**, and that is the whole reason an unknown id is
 * a no-op rather than an error: `update` throws `P2025` for a row that is not
 * there, which the route would have to catch and translate. `updateMany`
 * matches nothing, changes nothing, creates nothing, and tells the caller
 * nothing about what the library holds. Uploads land here too — they have no
 * row until M11a — and are the same no-op.
 */
export const bumpCounter = async (
  id: string,
  counter: Counter,
): Promise<void> => {
  await db.photo.updateMany({
    where: { id },
    data:
      counter === "views"
        ? { views: { increment: 1 } }
        : { downloads: { increment: 1 } },
  });
};

/**
 * Thrown for a cursor that does not belong to the feed asking for it.
 *
 * `reason` is read by `/api/feed`, which turns it into a 400 naming which of the
 * three faults it was — a malformed string, a cursor from an older encoding, or
 * one issued for different filters.
 */
export class InvalidCursorError extends Error {
  constructor(readonly reason: "malformed" | "version" | "filters") {
    super(`invalid cursor: ${reason}`);
    this.name = "InvalidCursorError";
  }
}
