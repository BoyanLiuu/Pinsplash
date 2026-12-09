import "dotenv/config";
import pg from "pg";

import { TOPICS } from "../src/lib/feed/topics.ts";
import type { PhotoRow } from "../src/lib/feed/pin.ts";

import { gatherLibrary } from "./lib/aic.ts";

/**
 * Fills `pinsplash.photos` and `pinsplash.tags` from the museum (M10).
 *
 * **The gathering is `scripts/lib/aic.ts`, shared with the fixture builder**, so
 * the database and the committed fixture cannot disagree about what a row is:
 * same subject queries, same per-row licence check, same colour and alt-text
 * rules, same tag order, same hash for `feed_rank`. The only difference is 300
 * per topic here against 25 there, and that this writes rows instead of a
 * TypeScript module.
 *
 * **Resumable, because it is an upsert.** Re-running it after a failure — or
 * after widening a topic's terms — updates the rows it finds again and adds the
 * ones it did not have. Nothing is deleted: a row that has left the museum's
 * search results is still a row somebody may have liked or saved.
 *
 * That claim needs the ranks the table already holds, which is why the first
 * thing this does is read them: `feed_rank` is `UNIQUE` and a hash modulo a
 * million collides constantly at this size, so a run that assigned ranks from
 * scratch would hand a stepped-aside rank to a row while the row holding it was
 * still there — a unique violation, and this whole transaction rolled back.
 * `assignFeedRanks` has the detail.
 *
 * **Not re-run casually.** It is about 30 requests at a second apart, and the
 * museum asks for restraint; the fixture is there for day-to-day work.
 *
 * Run with `pnpm db:ingest`. Requires `DATABASE_URL`.
 */

/** Boyan, 9 December 2026: *"we still want to use 300 per topic."* */
const ARTWORKS_PER_TOPIC = 300;

/**
 * Rows per `INSERT`.
 *
 * One statement per row would be ~2,400 round trips over a pooler; one statement
 * for all of them would build a query with 50,000 parameters, past what the
 * protocol allows (65,535) and far past what is readable in a log. 200 rows is
 * ~3,600 parameters a statement.
 */
const CHUNK = 200;

const COLUMNS = [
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

const valuesOf = (row: PhotoRow): unknown[] => [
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

const insertChunk = async (client: pg.Client, rows: PhotoRow[]) => {
  const params: unknown[] = [];
  const tuples = rows.map((row) => {
    const values = valuesOf(row);
    const placeholders = values.map((_, i) => `$${params.length + i + 1}`);
    params.push(...values);
    return `(${placeholders.join(", ")})`;
  });

  /**
   * **`ON CONFLICT (id) DO UPDATE`, and `feed_rank` is updated with the rest.**
   *
   * The rank is a hash of the id, so re-running produces the same number for the
   * same row and the keyset order is stable across ingests. It is still worth
   * writing: a row whose id somehow collided on a previous run would keep the
   * stepped-aside rank for ever otherwise.
   *
   * `views` and `downloads` are deliberately NOT in the update list. They are
   * activity *here* (Appendix D.1), and an ingest that reset them would quietly
   * erase the counters M10b increments.
   */
  const updates = COLUMNS.filter((column) => column !== "id")
    .map((column) => `"${column}" = EXCLUDED."${column}"`)
    .join(",\n    ");

  await client.query(
    `INSERT INTO pinsplash.photos (${COLUMNS.map((c) => `"${c}"`).join(", ")})
     VALUES ${tuples.join(", ")}
     ON CONFLICT ("id") DO UPDATE SET
    ${updates}`,
    params,
  );
};

/**
 * Rebuild `pinsplash.tags` from the rows just written.
 *
 * **Counted from `photos`, not accumulated as we go.** The table answers "which
 * tags start with `co`, commonest first" for the upload form's typeahead
 * (Appendix D.1a), and a count that drifts from the arrays is worse than no
 * count: the typeahead's `uses >= 2` rule would then offer or hide the wrong
 * words. Deriving it in one statement from the source of truth cannot drift.
 *
 * `DELETE` first rather than upserting, so a tag whose last row was re-ingested
 * without it does not keep a stale count. The table is small — 547 distinct tags
 * at fixture size — and only this script writes it.
 */
const rebuildTags = async (client: pg.Client) => {
  await client.query("DELETE FROM pinsplash.tags");
  const { rowCount } = await client.query(
    `INSERT INTO pinsplash.tags ("name", "uses")
     SELECT tag, count(*)::int
       FROM pinsplash.photos, unnest(tags) AS tag
      GROUP BY tag`,
  );
  return rowCount ?? 0;
};

const main = async () => {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. It belongs in `.env`, not `.env.local` — see .env.example.",
    );
  }

  /**
   * The ranks already in the table, read before a single museum request.
   *
   * Before the gathering, not after, because `gatherLibrary` needs them: it
   * assigns `feed_rank` to the rows it returns, and the ones the table already
   * holds must keep theirs. Its own connection, since the write below runs in a
   * transaction this must not be inside — a failed gather should leave the
   * database untouched, not hold a pooler connection open through thirty
   * throttled requests.
   */
  const reader = new pg.Client({ connectionString: url });
  await reader.connect();
  let existingRanks: Map<string, number>;
  try {
    const { rows } = await reader.query<{ id: string; feed_rank: number }>(
      `SELECT "id", "feed_rank" FROM pinsplash.photos`,
    );
    existingRanks = new Map(rows.map((row) => [row.id, row.feed_rank]));
  } finally {
    await reader.end();
  }
  process.stdout.write(`${existingRanks.size} artworks already stored\n`);

  process.stdout.write(
    `gathering ${ARTWORKS_PER_TOPIC} per topic from the museum ` +
      `(${TOPICS.length} topics, about one request a second)…\n\n`,
  );
  const rows = await gatherLibrary(ARTWORKS_PER_TOPIC, existingRanks);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    /**
     * **One transaction for the whole write.** A half-filled library is worse
     * than an empty one: the feed would page through what landed, the keyset
     * cursor would be valid, and nothing would say the rest is missing. Either
     * every row and the tag counts are there, or none of it is.
     */
    await client.query("BEGIN");
    for (let at = 0; at < rows.length; at += CHUNK) {
      const chunk = rows.slice(at, at + CHUNK);
      await insertChunk(client, chunk);
      process.stdout.write(`wrote ${at + chunk.length}/${rows.length}\n`);
    }
    const tags = await rebuildTags(client);
    await client.query("COMMIT");
    process.stdout.write(`\n${rows.length} artworks, ${tags} distinct tags\n`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
};

// `main().catch()` rather than top-level await, which `tsx` rejects for a `.ts`
// file in a package with no `"type": "module"` — the same shape
// `reset-schema.ts` uses.
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
