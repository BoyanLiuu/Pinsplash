import type { PhotoRow } from "../../src/lib/feed/pin.ts";

/**
 * Which columns the ingest writes, and which of those a re-ingest may overwrite.
 *
 * **A module of its own because a test has to import it, and importing
 * `ingest-aic.ts` runs the ingest.** That script ends in `main().catch(…)` at
 * module scope, so a test that imported it for one constant opened a real
 * connection to `DATABASE_URL` — loaded by the script's own
 * `import "dotenv/config"` — and started reading the library, on the way to
 * thirty museum requests and an upsert of all 2 582 rows. `pnpm test` usually
 * exited first, which made it a race rather than a reliable catastrophe:
 * verified with a local listener, which recorded the connection while the suite
 * reported four passes and exit 0.
 *
 * Found in the second review pass, on code written to fix the first. The lesson
 * generalises past this file: **a script that self-executes has no exports worth
 * importing.** Everything in `scripts/lib/` is a module precisely so that it can
 * be called and tested; `aic.ts`, `ladder.ts` and `publish.ts` all follow it,
 * and this is the one that did not.
 */

/** Every column the ingest writes, in the order `valuesOf` produces them. */
export const COLUMNS = [
  "id",
  "source",
  "width",
  "height",
  "dominant_color",
  "alt_text",
  "title",
  "creator_name",
  "creator_url",
  "source_url",
  "aic_image_id",
  "cdn_key",
  "orientation",
  "color_bucket",
  "tags",
  "date_display",
  "medium",
  "physical_dimensions",
  "feed_rank",
] as const;

/**
 * One row's values, in `COLUMNS` order.
 *
 * **Beside `COLUMNS` because the two are one fact in two shapes.** The order of
 * this array and the order of that list have to match exactly or every value
 * after the first difference lands in its neighbour's column — a silent
 * corruption, where a length mismatch would at least be a loud Postgres error.
 * They lived in different files for one review round, which is one round too
 * many for an invariant nothing enforces; `ingest-columns.test.ts` now walks
 * them against each other.
 */
export const valuesOf = (row: PhotoRow): unknown[] => [
  row.id,
  row.source,
  row.width,
  row.height,
  row.dominantColor,
  // `NOT NULL` in the database, and `altTextFor`'s fallback is the read path's
  // answer — but a row with neither alt text nor a title never leaves the
  // gatherer, so the title is always there to fall back to here.
  row.altText ?? row.title,
  row.title,
  row.creatorName,
  row.creatorUrl,
  row.sourceUrl,
  row.aicImageId,
  row.cdnKey,
  row.orientation,
  row.colorBucket,
  row.tags,
  row.dateDisplay,
  row.medium,
  row.physicalDimensions,
  row.feedRank,
];

/**
 * Columns an `ON CONFLICT (id) DO UPDATE` must leave alone.
 *
 * **`cdn_key` is here because leaving it out was a real bug.** `artworkRow`
 * returns `cdnKey: null`, so `EXCLUDED."cdn_key"` is always null, and one
 * `pnpm db:ingest` after a publish run would have set every artwork's prefix
 * back to null — reverting all 2 582 rows to the museum's server and orphaning
 * ~20 600 S3 objects that go on being billed with nothing pointing at them.
 * Nothing about it is loud: the ingest reports success and the feed looks
 * identical, because artworks render from IIIF either way.
 *
 * `views` and `downloads` share the property and were already safe by not being
 * in `COLUMNS` at all. The rule all three follow: **a column written by
 * something other than the ingest must not be in its update list.**
 */
export const NOT_INGESTED = ["id", "cdn_key"] as const;

export const updatedColumns = (): string[] =>
  COLUMNS.filter(
    (column) => !(NOT_INGESTED as readonly string[]).includes(column),
  );

/**
 * What `cdn_key` becomes on a re-ingest: kept, unless the dimensions moved.
 *
 * **Preserving it unconditionally was half a fix.** Excluding `cdn_key` from the
 * update list stopped a re-ingest wiping every published prefix — but
 * `width` and `height` are still overwritten from the museum, and the published
 * ladder is a function of exactly those two numbers (`laddersFor(width)`, and
 * each rung's height from both). So a re-photographed artwork would keep a
 * prefix describing files built for its *old* dimensions: the `srcset` would
 * advertise rungs that were never uploaded, every one of them a 403 behind a
 * one-year immutable cache, and the publish script would never revisit the row
 * because it only looks at `cdn_key IS NULL`. Permanently broken, silently, and
 * only for the artworks the museum happened to re-measure.
 *
 * Nulling the key on a dimension change puts the row back in the publish
 * script's queue, which is the one place that can rebuild the files to match.
 * Because the key hashes the dimensions too (`buildLadder`), the rebuild lands
 * on *new* keys rather than overwriting immutable ones — so the cost is eight
 * orphaned objects per changed artwork.
 *
 * **Nothing reaps those**, and an earlier version of this note claimed the
 * lifecycle rules did. They do not: the bucket has an abort rule for incomplete
 * multipart uploads and an expiry scoped to `pending/`, and `images/` has no
 * rule at all — deliberately, since a published object must live and age alone
 * cannot tell an orphan from a popular artwork. Clearing them means listing
 * `images/` against the `cdn_key`s in the table, which is a job for an operator
 * and is written down in `infrastructure/README.md` rather than automated
 * against live data. At eight objects per *changed* artwork this is a slow leak,
 * not a bill.
 *
 * It is SQL rather than a check in TypeScript because the comparison is against
 * the row *already in the table*, which the ingest has not read.
 */
export const cdnKeyUpdate = (): string =>
  `"cdn_key" = CASE
       WHEN pinsplash.photos."width" IS DISTINCT FROM EXCLUDED."width"
         OR pinsplash.photos."height" IS DISTINCT FROM EXCLUDED."height"
       THEN NULL
       ELSE pinsplash.photos."cdn_key"
     END`;
