import { describe, expect, it } from "vitest";

import {
  dbTestsEnabled,
  insertPhoto,
  validPhoto,
  withRollback,
} from "./testing";

/**
 * The constraints that make an unusable row impossible (M9, Appendix D.1).
 *
 * **Every one of these is invisible to `schema.prisma`**, which is the reason
 * the file exists: the `CHECK`s and the `NOT NULL`s on the layout columns are
 * hand-written SQL in the migration, so the only thing that can tell you they
 * were applied is the database. A missing constraint does not fail a build or a
 * type-check; it fails much later, as a tile the layout cannot place or an
 * artwork resolving through Unsplash's CDN.
 *
 * Each test names the row it refuses and the failure that row would have caused.
 * Nothing is committed — `withRollback`.
 */

describe.skipIf(!dbTestsEnabled)("photos constraints", () => {
  it("refuses a row with no width", async () => {
    // What this catches: the `NOT NULL` dropped from a layout column. The
    // masonry divides by width and height to reserve a tile's space before the
    // image loads (N1), so a null there is a tile that cannot be placed — and
    // the failure surfaces as a broken wall, nowhere near the insert.
    await withRollback(async (client) => {
      // Built by omission rather than by destructuring, so there is no unused
      // binding for the linter to object to.
      const noWidth = Object.fromEntries(
        Object.entries(validPhoto()).filter(([key]) => key !== "width"),
      );
      await expect(insertPhoto(client, noWidth)).rejects.toMatchObject({
        code: "23502", // not_null_violation
      });
    });
  });

  it("refuses an artwork carrying an Unsplash hotlink base", async () => {
    /**
     * What this catches: `photos_source_shape` missing. The resolver picks a
     * URL strategy from the source, so an `aic` row with
     * `unsplash_base_url` set is an artwork whose tiles would be requested
     * from Unsplash's CDN — a 404 per tile, and a licence problem rather than
     * only a bug.
     *
     * It is one constraint over three columns because the rule is about the
     * *combination*: no per-column constraint can see this.
     */
    await withRollback(async (client) => {
      await expect(
        insertPhoto(
          client,
          validPhoto({
            id: "aic:test-row",
            source: "aic",
            aic_image_id: "abc-123",
            unsplash_base_url: "https://images.unsplash.com/photo-test",
          }),
        ),
      ).rejects.toMatchObject({ code: "23514" }); // check_violation
    });
  });

  it("refuses an artwork with no IIIF identifier", async () => {
    // The other half of the same constraint, and the one a one-sided `CHECK`
    // would let through: an `aic` row with neither a hotlink base nor an image
    // id resolves to nothing at all.
    await withRollback(async (client) => {
      await expect(
        insertPhoto(
          client,
          validPhoto({
            id: "aic:test-row",
            source: "aic",
            aic_image_id: null,
            unsplash_base_url: null,
          }),
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });
  });

  it("accepts the two ingested shapes and an upload", async () => {
    // The negative tests above all pass against a schema that refuses
    // *everything*, so the positive case is what makes them mean something.
    await withRollback(async (client) => {
      await insertPhoto(client, validPhoto());
      await insertPhoto(
        client,
        validPhoto({
          id: "aic:test-row",
          source: "aic",
          feed_rank: -2,
          aic_image_id: "abc-123",
          unsplash_base_url: null,
        }),
      );
      await insertPhoto(
        client,
        validPhoto({
          id: "upload:test-row",
          source: "upload",
          feed_rank: -3,
          unsplash_base_url: null,
          owner_id: "user_test",
        }),
      );

      const { rows } = await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pinsplash.photos WHERE feed_rank < 0",
      );
      expect(rows[0].n).toBe(3);
    });
  });

  it("ties owner_id to uploads in both directions", async () => {
    /**
     * What this catches: `photos_owner_shape` missing, which would allow the
     * two states that have no meaning — an ingested photograph with an owner
     * (whose account could then delete someone else's library row) and an
     * upload with none (whose `/boards` and `/likes` rows would reference a
     * photograph nobody can be shown as having posted).
     *
     * There is deliberately no `visibility` column, so `owner_id` is the only
     * thing distinguishing an upload's row from an ingested one, which is what
     * makes the equality worth enforcing rather than documenting.
     */
    await withRollback(async (client) => {
      await expect(
        insertPhoto(client, validPhoto({ owner_id: "user_test" })),
      ).rejects.toMatchObject({ code: "23514" });
    });

    await withRollback(async (client) => {
      await expect(
        insertPhoto(
          client,
          validPhoto({
            id: "upload:test-row",
            source: "upload",
            unsplash_base_url: null,
            owner_id: null,
          }),
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });
  });

  it("caps tags at ten", async () => {
    // What this catches: the cap living only in `lib/uploads/tags.ts`. That
    // normaliser runs in one browser; this is the boundary that cannot be
    // bypassed, and an uncapped array is how a single upload bloats the
    // typeahead's vocabulary for everyone.
    const eleven = Array.from({ length: 11 }, (_, i) => `tag${i}`);

    await withRollback(async (client) => {
      await expect(
        insertPhoto(client, validPhoto({ tags: eleven })),
      ).rejects.toMatchObject({ code: "23514" });
    });

    // **Its own transaction**, because a rejected statement aborts the one it
    // was in: Postgres answers `25P02 current transaction is aborted` to
    // everything afterwards, so a positive case sharing a block with a negative
    // one tests the abort rather than the constraint.
    //
    // Ten exactly is allowed: the boundary is inclusive, which is the half of a
    // `<` that silently refuses the last tag someone typed.
    await withRollback(async (client) => {
      await insertPhoto(client, validPhoto({ tags: eleven.slice(0, 10) }));
    });
  });

  it("keeps feed_rank unique, which is what makes the keyset cursor total", async () => {
    // What this catches: the unique dropped from `feed_rank`. The Editorial and
    // topic feeds page on `(feed_rank, id)`, and duplicate ranks make that
    // order ambiguous — which presents as a tile appearing on two pages or on
    // none, the hardest kind of paging bug to reproduce.
    await withRollback(async (client) => {
      await insertPhoto(client, validPhoto());
      await expect(
        insertPhoto(client, validPhoto({ id: "unsplash:other-row" })),
      ).rejects.toMatchObject({ code: "23505" }); // unique_violation
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the hand-written objects", () => {
  it("still exist, because `db:diff` asks to drop every one of them", async () => {
    /**
     * **What this catches: somebody applying `pnpm db:diff`, or running
     * `prisma db push`.** Measured 9 December 2026 — the diff against this
     * schema is seven statements, six of them `DROP INDEX` for the GIN and
     * `text_pattern_ops` indexes and one for the DEFERRABLE unique. Prisma is
     * not wrong; it simply cannot model those objects, so from `schema.prisma`
     * they look like drift. Applying that diff leaves a schema that passes
     * every type-check, every build and most of this suite, while the topic
     * feed falls back to a sequential scan and a board reorder fails
     * mid-transaction.
     *
     * The names are the assertion because the names are what the migration
     * creates. A plain B-tree called `photos_tags` would pass this test and
     * fail `tags-query.test.ts`'s index check, which is the pair that covers
     * it.
     */
    await withRollback(async (client) => {
      const { rows: indexes } = await client.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes
          WHERE schemaname = 'pinsplash' ORDER BY indexname`,
      );
      const names = indexes.map((r) => r.indexname);
      for (const expected of [
        "photos_tsv",
        "photos_tags",
        "photos_title_trgm",
        "photos_filters",
        "tags_prefix",
        "board_items_board_id_position_key",
      ]) {
        expect(names, `${expected} is missing`).toContain(expected);
      }

      // The trigger, which is what keeps `search_tsv` in step with the row.
      const { rows: triggers } = await client.query<{ tgname: string }>(
        `SELECT t.tgname FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'pinsplash' AND NOT t.tgisinternal`,
      );
      expect(triggers.map((r) => r.tgname)).toContain(
        "photos_search_tsv_trigger",
      );

      // And the unique is DEFERRABLE, not merely present: a non-deferrable one
      // passes the name check above and then refuses a legitimate reorder.
      const { rows: deferrable } = await client.query<{
        condeferrable: boolean;
      }>(
        `SELECT con.condeferrable FROM pg_constraint con
           JOIN pg_namespace n ON n.oid = con.connamespace
          WHERE n.nspname = 'pinsplash'
            AND con.conname = 'board_items_board_id_position_key'`,
      );
      expect(deferrable[0]?.condeferrable).toBe(true);
    });
  });
});
