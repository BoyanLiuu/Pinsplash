import { describe, expect, it } from "vitest";

import { altTextFor } from "@/lib/feed/pin";
import { COLOR_BUCKET_IDS, isColorBucket } from "@/lib/search/colors";
import { isTopic } from "@/lib/feed/topics";
import { resolveImages } from "@/lib/images/resolve-images";

import { FIXTURE_PINS } from "./pins";

/**
 * The fixture is phase 1's whole library, so a bad row here is a bug in every
 * screen at once — and one that looks like a layout bug rather than a data bug.
 * These are the invariants the database will enforce with `NOT NULL` and a
 * `CHECK` from M9 (ARCHITECTURE Appendix D.1); until then they are enforced here.
 */
describe("every fixture row", () => {
  it("can be laid out: width, height and a dominant colour", () => {
    // N1 as a constraint. A row without these cannot have a box reserved for it
    // before its image arrives, so it cannot be placed at all.
    for (const row of FIXTURE_PINS) {
      expect(row.width, row.id).toBeGreaterThan(0);
      expect(row.height, row.id).toBeGreaterThan(0);
      expect(row.dominantColor, row.id).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("can be named: alt text, or a title to fall back to", () => {
    // N9. An image with neither is one a screen reader announces as "link".
    for (const row of FIXTURE_PINS) {
      expect(altTextFor(row), row.id).not.toBe("");
    }
  });

  it("carries at least one tag and a real colour bucket", () => {
    // Every row is tagged and classified. The bucket matters most: it is what
    // the search filter's swatches match on, and an invalid one is a row no
    // swatch can ever return.
    for (const row of FIXTURE_PINS) {
      expect(row.tags.length, `${row.id} has no tags`).toBeGreaterThan(0);
      expect(
        isColorBucket(row.colorBucket),
        `${row.id} bucket=${row.colorBucket}`,
      ).toBe(true);
    }
  });

  it("puts nearly every row in a topic, and the exceptions are the shapes", () => {
    /**
     * **"Nearly every", and that is a change of fact rather than a weakened
     * test** (9 December 2026). It asserted that *every* row carried a topic
     * slug, which held while the fixture builder stamped its search's topic onto
     * whatever it found. The artwork ingest derives membership from the work's
     * own subjects instead — so a 1:12 Chinese handscroll fetched to exercise
     * the layout clamp carries `chinese (culture or style)` and no topic, which
     * is honest: it belongs in All and under no tab, and filing it under
     * Landscapes to satisfy a test would put a work in a tab it is not.
     *
     * The property still worth holding is that this is the exception. The
     * deliberate extras are three extreme shapes and up to eight colour top-ups,
     * so a tenth untagged row means the derivation has broken rather than that
     * one more scroll was added.
     */
    const untagged = FIXTURE_PINS.filter(
      (row) => !row.tags.some((tag) => isTopic(tag)),
    );

    // A share rather than a count, with room to move: measured at 8 of 233
    // (3.4%), and a count of 11 was both exactly the number of the day and
    // disagreed with the prose above it, which a review pointed out. One in ten
    // is the point at which the derivation, rather than the collection, is the
    // likely explanation.
    expect(
      untagged.length / FIXTURE_PINS.length,
      `untagged: ${untagged.map((r) => r.id).join(", ")}`,
    ).toBeLessThan(0.1);
  });

  it("carries the museum's identifier, because every row is one of theirs", () => {
    // The `CHECK` constraint from Appendix D.1. It used to say "exactly one
    // source's identifier, never both" and guarded against a row whose
    // `resolveImages` branch was ambiguous; with Unsplash gone the only shape
    // left is an artwork with an IIIF id, and a row without one is a tile the
    // layout places and can never fill.
    for (const row of FIXTURE_PINS) {
      expect(row.source, row.id).toBe("aic");
      expect(row.aicImageId, row.id).toBeTruthy();
    }
  });

  it("resolves to at least one image variant", () => {
    for (const row of FIXTURE_PINS) {
      const { images } = resolveImages(row);
      expect(Object.keys(images).length, row.id).toBeGreaterThan(0);
    }
  });

  it("asks for no variant wider than the image itself", () => {
    // The museum's server answers 403 rather than upscaling, and Unsplash's
    // `fit=max` silently returns the native width — which makes the `srcset`
    // entry's stated width a lie the browser chooses from. One row in this
    // library is narrower than the top rung, and it is the tall scroll.
    for (const row of FIXTURE_PINS) {
      const { images } = resolveImages(row);
      for (const variant of Object.values(images)) {
        expect(
          variant.width,
          `${row.id} ${variant.width}x`,
        ).toBeLessThanOrEqual(row.width);
      }
    }
  });

  it("points every row at the museum's IIIF server, until M12", () => {
    // What this catches: an ingest that recorded something other than an image
    // id — the whole ladder is built by interpolating it into a IIIF path, so a
    // wrong value is forty tiles that fail together. The Unsplash hotlink rule
    // that used to be here ("images.unsplash.com and nothing else, no query
    // string") went with the source.
    for (const row of FIXTURE_PINS) {
      const { images } = resolveImages(row);
      for (const variant of Object.values(images)) {
        const url = new URL(variant.url);
        expect(url.hostname, row.id).toBe("www.artic.edu");
        expect(url.pathname, row.id).toContain(`/iiif/2/${row.aicImageId}/`);
      }
    }
  });

  it("has a unique id and a unique feed rank", () => {
    // `feedRank` is the Editorial and topic feeds' keyset sort key. Two rows
    // sharing one would appear on two pages or on neither.
    expect(new Set(FIXTURE_PINS.map((row) => row.id)).size).toBe(
      FIXTURE_PINS.length,
    );
    expect(new Set(FIXTURE_PINS.map((row) => row.feedRank)).size).toBe(
      FIXTURE_PINS.length,
    );
  });
});

describe("the fixture as a whole", () => {
  it("holds roughly 200 artworks, and nothing from anywhere else", () => {
    /**
     * **One source, as of 9 December 2026.** This asked for at least 100 rows
     * that were *not* artworks, because the library was 1,850 Unsplash photos to
     * 150 artworks. The pivot to museum-only inverts it: every row is public
     * domain, which is what lets M12 re-host all of them rather than the 7% an
     * Unsplash-heavy library allowed.
     */
    expect(FIXTURE_PINS.length).toBeGreaterThanOrEqual(150);
    const sources = new Set(FIXTURE_PINS.map((row) => row.source));
    expect([...sources]).toEqual(["aic"]);
  });

  it("covers all nine topics", () => {
    // Otherwise a topic tab is empty and the empty state, not the feed, is what
    // M7 ends up building against.
    const topics = new Set(
      FIXTURE_PINS.flatMap((row) => row.tags.filter(isTopic)),
    );
    expect(topics.size).toBe(9);
  });

  it("includes the shapes that exercise the clamp at both ends", () => {
    // Appendix C rule 1. A fixture of ordinary photographs never reaches the
    // clamp, so `clamp.test.ts` in M2 would be testing a path no screen uses.
    //
    // The thresholds are past the clamp rather than at it — 4 against the tall
    // end's 2.2, and 3 against the wide end's 1/0.42 ≈ 2.38. A row that only
    // just crosses the clamp produces a tile cropped by a few pixels, which
    // would make the clamp's own test pass on a difference too small to see.
    const ratios = FIXTURE_PINS.map((row) => row.height / row.width);
    expect(Math.max(...ratios)).toBeGreaterThanOrEqual(4);
    expect(Math.min(...ratios)).toBeLessThanOrEqual(1 / 3);
  });

  it("has at least one pin in every colour bucket", () => {
    // Every bucket is a swatch in M7's filter row. A bucket with no rows is a
    // control that can only ever return the empty state — it looks broken, and
    // it is invisible in a test that only checks each row's bucket is valid.
    const counts = new Map(COLOR_BUCKET_IDS.map((bucket) => [bucket, 0]));
    for (const row of FIXTURE_PINS) {
      counts.set(row.colorBucket, (counts.get(row.colorBucket) ?? 0) + 1);
    }
    const empty = [...counts]
      .filter(([, count]) => count === 0)
      .map(([bucket]) => bucket);
    expect(empty, "colour buckets with no pins").toEqual([]);
  });

  it("includes a square and a row whose source gave no alt text", () => {
    expect(
      FIXTURE_PINS.some((row) => row.width === row.height),
      "no exactly square pin",
    ).toBe(true);
    expect(
      FIXTURE_PINS.some((row) => row.altText === null && row.title !== null),
      "no pin exercises the title fallback",
    ).toBe(true);
  });
});
