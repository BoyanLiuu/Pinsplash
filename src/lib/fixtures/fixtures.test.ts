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

  it("carries at least one topic slug as a tag, and one colour bucket", () => {
    // **"At least one", not "exactly one"** (8 December 2026): a topic is a tag
    // now, so a row may honestly carry two — what must hold is that every row
    // is reachable from some tab, which is what a slug among its tags means.
    for (const row of FIXTURE_PINS) {
      expect(
        row.tags.some((tag) => isTopic(tag)),
        `${row.id} tags=${row.tags.join(",")}`,
      ).toBe(true);
      expect(
        isColorBucket(row.colorBucket),
        `${row.id} bucket=${row.colorBucket}`,
      ).toBe(true);
    }
  });

  it("carries exactly one source's identifier, never both and never neither", () => {
    // The `CHECK` constraint from Appendix D.1, which exists because a row with
    // both would make `resolveImages` ambiguous and a row with neither would be
    // a tile that can never be filled.
    for (const row of FIXTURE_PINS) {
      if (row.source === "unsplash") {
        expect(row.unsplashBaseUrl, row.id).toBeTruthy();
        expect(row.aicImageId, row.id).toBeNull();
      } else {
        expect(row.aicImageId, row.id).toBeTruthy();
        expect(row.unsplashBaseUrl, row.id).toBeNull();
      }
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

  it("hotlinks Unsplash from images.unsplash.com with no query string", () => {
    // Unsplash's API guidelines allow hotlinking from that host and nothing else;
    // `plus.unsplash.com` is the paid library this project has no licence for. A
    // base that already carried a query string would collide with the parameters
    // `resolveImages` adds.
    for (const row of FIXTURE_PINS) {
      if (!row.unsplashBaseUrl) continue;
      const url = new URL(row.unsplashBaseUrl);
      expect(url.hostname, row.id).toBe("images.unsplash.com");
      expect(url.search, row.id).toBe("");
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
  it("holds roughly 200 pins from both sources", () => {
    expect(FIXTURE_PINS.length).toBeGreaterThanOrEqual(150);
    const artworks = FIXTURE_PINS.filter((row) => row.source === "aic");
    expect(artworks.length).toBeGreaterThanOrEqual(30);
    expect(FIXTURE_PINS.length - artworks.length).toBeGreaterThanOrEqual(100);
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
