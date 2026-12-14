import { describe, expect, it } from "vitest";

import {
  COLUMNS,
  NOT_INGESTED,
  cdnKeyUpdate,
  updatedColumns,
  valuesOf,
} from "./ingest-columns";

/**
 * What a re-ingest is allowed to overwrite (M10, corrected at M12).
 *
 * **This file exists because of a bug a review caught.** The update list was
 * "every column except `id`", and `cdn_key` was in it. `artworkRow` returns
 * `cdnKey: null`, so one `pnpm db:ingest` after a publish run would have set
 * every artwork's prefix back to null: all 2 582 rows reverted to the museum's
 * server, and ~20 600 S3 objects orphaned and still billed, with nothing
 * pointing at them.
 *
 * Nothing about that is loud. The ingest reports success, the feed looks
 * identical — artworks render from IIIF either way — and the only symptoms are a
 * storage bill and 43 minutes of publishing to redo.
 *
 * The rule, which these tests hold rather than restate in a comment: **a column
 * written by something other than the ingest must not be in its update list.**
 *
 * **It imports `lib/ingest-columns.ts`, not `ingest-aic.ts`**, and the second
 * review pass is why. The first version of this file imported the script, whose
 * module scope ends in `main().catch(…)` — so running the suite opened a real
 * connection to `DATABASE_URL` and began the ingest. That module exists to make
 * this importable without side effects.
 */

describe("the columns a re-ingest overwrites", () => {
  it("never overwrites cdn_key", () => {
    /**
     * The specific regression. A `COLUMNS.filter(c => c !== "id")` restores the
     * bug in one edit, and this is the only thing that would notice.
     */
    expect(updatedColumns()).not.toContain("cdn_key");
  });

  it("never overwrites the activity counters", () => {
    // M10b's views and downloads are activity here, not facts from the museum.
    // They were already excluded — by not being in `COLUMNS` at all — and this
    // asserts that rather than assuming it.
    expect(updatedColumns()).not.toContain("views");
    expect(updatedColumns()).not.toContain("downloads");
  });

  it("still overwrites everything the museum is the source of", () => {
    /**
     * The other direction, and the reason this is not just a denylist test: an
     * over-broad exclusion would silently stop the ingest from picking up a
     * retitled or re-tagged artwork, which is most of why it is re-run.
     */
    for (const column of [
      "title",
      "alt_text",
      "creator_name",
      "width",
      "height",
      "dominant_color",
      "tags",
      "feed_rank",
    ]) {
      expect(updatedColumns()).toContain(column);
    }
  });

  it("excludes exactly the two columns it means to", () => {
    expect([...NOT_INGESTED]).toEqual(["id", "cdn_key"]);
  });
});

describe("values line up with the columns they are written into", () => {
  /**
   * **A reorder in either list is a silent corruption.** The `INSERT` names
   * `COLUMNS` and binds `valuesOf`'s array positionally, so a value moved past
   * its neighbour lands in the wrong column — `title` into `creator_name`,
   * `width` into `height`. A *length* mismatch is loud (Postgres counts the
   * parameters); an order mismatch is not, and would be discovered by a reader
   * noticing that an artwork is attributed to its own title.
   *
   * The two lived in different files for one review round. They are adjacent
   * now, and this walks them against each other so adjacency is not the only
   * thing holding it.
   */
  const row = {
    id: "aic:1",
    source: "aic" as const,
    width: 1686,
    height: 1124,
    dominantColor: "#abcdef",
    altText: "the alt text",
    title: "the title",
    creatorName: "the creator",
    creatorUrl: "https://example.test/artist",
    sourceUrl: "https://example.test/artwork",
    aicImageId: "image-id",
    cdnKey: null,
    orientation: "landscape" as const,
    colorBucket: "blue" as const,
    tags: ["a", "b"],
    dateDisplay: "1888",
    medium: "Oil on canvas",
    physicalDimensions: "10 × 20 cm",
    feedRank: 7,
  };

  it("produces one value per column", () => {
    expect(valuesOf(row)).toHaveLength(COLUMNS.length);
  });

  it("puts each value under the column that names it", () => {
    /**
     * Every field whose value is distinctive enough to identify, checked against
     * the column it must land in. The ones left out — `source`, `orientation`,
     * `color_bucket` — are covered by the length check and by the database's own
     * `CHECK` constraints.
     */
    const at = (column: string) =>
      valuesOf(row)[COLUMNS.indexOf(column as never)];

    expect(at("id")).toBe(row.id);
    expect(at("width")).toBe(row.width);
    expect(at("height")).toBe(row.height);
    expect(at("dominant_color")).toBe(row.dominantColor);
    expect(at("alt_text")).toBe(row.altText);
    expect(at("title")).toBe(row.title);
    expect(at("creator_name")).toBe(row.creatorName);
    expect(at("creator_url")).toBe(row.creatorUrl);
    expect(at("source_url")).toBe(row.sourceUrl);
    expect(at("aic_image_id")).toBe(row.aicImageId);
    expect(at("cdn_key")).toBe(row.cdnKey);
    expect(at("tags")).toEqual(row.tags);
    expect(at("date_display")).toBe(row.dateDisplay);
    expect(at("medium")).toBe(row.medium);
    expect(at("physical_dimensions")).toBe(row.physicalDimensions);
    expect(at("feed_rank")).toBe(row.feedRank);
  });

  it("falls back to the title when a row has no alt text", () => {
    // `alt_text` is NOT NULL; the gatherer guarantees a title to fall back to.
    expect(
      valuesOf({ ...row, altText: null })[COLUMNS.indexOf("alt_text")],
    ).toBe(row.title);
  });
});

describe("a re-ingest and the published ladder", () => {
  it("drops cdn_key when either dimension changes", () => {
    /**
     * **The published ladder is a function of `width` and `height`**, both of
     * which a re-ingest overwrites. Keeping the prefix across a dimension change
     * would advertise rungs that were never uploaded — 403s behind a one-year
     * immutable cache, on a row the publish script never revisits because it
     * only looks for `cdn_key IS NULL`.
     */
    const sql = cdnKeyUpdate();
    expect(sql).toContain('"cdn_key" = CASE');
    expect(sql).toContain('"width" IS DISTINCT FROM EXCLUDED."width"');
    expect(sql).toContain('"height" IS DISTINCT FROM EXCLUDED."height"');
    expect(sql).toContain("THEN NULL");
    // And keeps it otherwise, which is the bug the exclusion fixed.
    expect(sql).toContain('ELSE pinsplash.photos."cdn_key"');
  });

  it("is not also in the plain EXCLUDED update list", () => {
    // Both would be a syntax error — one column, two assignments.
    expect(updatedColumns()).not.toContain("cdn_key");
  });
});
