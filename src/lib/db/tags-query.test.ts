import { describe, expect, it } from "vitest";

import {
  dbTestsEnabled,
  insertPhoto,
  validPhoto,
  withRollback,
} from "./testing";

/**
 * The containment query a topic tab becomes, and the index that serves it (M9).
 *
 * **This is the test the array shape was chosen against.** `tags` replaced a
 * `topic` column on 8 December, and the one thing that change could have cost
 * us is the feed's keyset cursor: `WHERE tags @> ARRAY['water']` has to page on
 * `(feed_rank, id)` exactly as equality on a column did. A join table would have
 * put that cursor behind an aggregate. So the questions here are whether the
 * containment query pages correctly across a boundary, and whether it can use
 * the GIN index at all — a plain B-tree, which is what declaring the index in
 * `schema.prisma` would have produced, cannot serve `@>` and would leave the
 * feed on a sequential scan at 2,000 rows.
 *
 * The weight bands are checked here too, because the trigger that builds them is
 * hand-written SQL and `searchScore` in `feed-service.ts` promises the same
 * order.
 */

/** Six rows, three of them under `coast`, with ranks that interleave. */
const seed = async (client: Parameters<typeof insertPhoto>[0]) => {
  const rows = [
    { id: "unsplash:a", feed_rank: -10, tags: ["water", "sea"] },
    { id: "unsplash:b", feed_rank: -9, tags: ["cities"] },
    { id: "unsplash:c", feed_rank: -8, tags: ["water", "religion"] },
    { id: "unsplash:d", feed_rank: -7, tags: ["landscapes"] },
    { id: "unsplash:e", feed_rank: -6, tags: ["water"] },
    { id: "unsplash:f", feed_rank: -5, tags: ["vessels"] },
  ];
  for (const row of rows) await insertPhoto(client, validPhoto(row));
};

const COAST = "SELECT id FROM pinsplash.photos WHERE tags @> ARRAY[$1]";

describe.skipIf(!dbTestsEnabled)("tags containment and paging", () => {
  it("returns every image carrying the tag, and no others", async () => {
    await withRollback(async (client) => {
      await seed(client);
      const { rows } = await client.query<{ id: string }>(
        `${COAST} AND feed_rank < 0 ORDER BY feed_rank`,
        ["water"],
      );
      expect(rows.map((r) => r.id)).toEqual([
        "unsplash:a",
        "unsplash:c",
        "unsplash:e",
      ]);
    });
  });

  it("pages across the keyset boundary without a gap or a repeat", async () => {
    /**
     * What this catches: the cursor losing its shape under containment. Two
     * pages of two, where the boundary falls *between* two matching rows that
     * have a non-matching row between them — which is the arrangement that
     * breaks a cursor built on `OFFSET` or on a row number, and the reason the
     * feed uses `(feed_rank, id)`.
     */
    await withRollback(async (client) => {
      await seed(client);

      const page = async (afterRank: number | null, afterId: string | null) => {
        const { rows } = await client.query<{ id: string; feed_rank: number }>(
          // `feed_rank` is selected, not only filtered on: the cursor is built
          // from the last row of the previous page, so a page that does not
          // return it passes `undefined` as the next cursor.
          `SELECT id, feed_rank FROM pinsplash.photos
            WHERE tags @> ARRAY[$1] AND feed_rank < 0
             ${afterRank === null ? "" : "AND (feed_rank, id) > ($2, $3)"}
           ORDER BY feed_rank, id
           LIMIT 2`,
          afterRank === null ? ["water"] : ["water", afterRank, afterId],
        );
        return rows;
      };

      const first = await page(null, null);
      expect(first.map((r) => r.id)).toEqual(["unsplash:a", "unsplash:c"]);

      const last = first.at(-1)!;
      const second = await page(last.feed_rank, last.id);
      expect(second.map((r) => r.id)).toEqual(["unsplash:e"]);

      // Every match, exactly once, across both pages.
      expect([...first, ...second].map((r) => r.id).sort()).toEqual([
        "unsplash:a",
        "unsplash:c",
        "unsplash:e",
      ]);
    });
  });

  it("can serve the containment query from the GIN index", async () => {
    /**
     * **`enable_seqscan = off`, and that is the honest way to ask this
     * question.** A test table holds a handful of rows, where a sequential scan
     * is genuinely cheaper and the planner is right to choose it — so asserting
     * "the plan uses the index" against six rows would be asserting nothing.
     * Turning the sequential scan off asks what the test is actually about:
     * whether an index that *can* serve `@>` exists. A plain B-tree cannot, so
     * this fails against the schema-DSL version of the index.
     *
     * `SET LOCAL`, so it dies with the transaction.
     */
    await withRollback(async (client) => {
      await seed(client);
      await client.query("SET LOCAL enable_seqscan = off");
      const { rows } = await client.query<{ plan: string }>(
        `EXPLAIN (FORMAT TEXT) ${COAST}`,
        ["water"],
      );
      const plan = rows
        .map((r) => r["QUERY PLAN" as keyof typeof r])
        .join("\n");
      expect(plan).toContain("photos_tags");
    });
  });

  it("weights the search vector title, tags, creator, alt text", async () => {
    /**
     * What this catches: the trigger's bands drifting from `searchScore`'s
     * weights. Both exist so that phase 1 and phase 2 rank the same results the
     * same way, and the two are written in different languages in different
     * files — the only thing tying them together is a test that compares their
     * order.
     *
     * Tags are band **B**, above creator and alt text (9 December 2026). Below
     * alt text, the detail page's tag chips linked to a search that matched
     * almost nothing.
     */
    await withRollback(async (client) => {
      await insertPhoto(
        client,
        validPhoto({
          feed_rank: -20,
          title: "Hosier Lane",
          creator_name: "Jay Wennington",
          alt_text: "a quiet cobbled lane",
          tags: ["cities", "graffiti"],
        }),
      );

      const { rows } = await client.query<{
        title_hit: number;
        tag_hit: number;
        creator_hit: number;
        alt_hit: number;
      }>(
        `SELECT
           ts_rank(search_tsv, to_tsquery('english', 'hosier')) AS title_hit,
           ts_rank(search_tsv, to_tsquery('english', 'graffiti')) AS tag_hit,
           ts_rank(search_tsv, to_tsquery('english', 'wennington')) AS creator_hit,
           ts_rank(search_tsv, to_tsquery('english', 'cobbled')) AS alt_hit
         FROM pinsplash.photos WHERE feed_rank = -20`,
      );

      const { title_hit, tag_hit, creator_hit, alt_hit } = rows[0];
      expect(title_hit).toBeGreaterThan(tag_hit);
      expect(tag_hit).toBeGreaterThan(creator_hit);
      expect(creator_hit).toBeGreaterThan(alt_hit);
      // And every band actually matched, or the ordering above is a comparison
      // of zeroes.
      expect(alt_hit).toBeGreaterThan(0);
    });
  });

  it("stems, so a plural finds the singular", async () => {
    // Not a nicety: `words()` in the fixture service does not stem, so this is
    // the one place phase 2 is *better* than phase 1 — recorded here so the
    // difference is a known improvement rather than a surprise at the swap.
    await withRollback(async (client) => {
      await insertPhoto(
        client,
        validPhoto({ feed_rank: -21, title: "A forest in fog" }),
      );
      const { rows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pinsplash.photos
          WHERE feed_rank = -21 AND search_tsv @@ to_tsquery('english', 'forests')`,
      );
      expect(rows[0].n).toBe(1);
    });
  });
});
