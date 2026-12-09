import { describe, expect, it } from "vitest";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";

import { COLOR_BUCKETS, COLOR_BUCKET_IDS, colorBucketFor } from "./colors";

describe("colorBucketFor", () => {
  it("splits the colourless range by lightness", () => {
    expect(colorBucketFor("#ffffff")).toBe("white");
    expect(colorBucketFor("#d9d9d9")).toBe("white");
    expect(colorBucketFor("#808080")).toBe("black_and_white");
    expect(colorBucketFor("#595959")).toBe("black_and_white");
    expect(colorBucketFor("#262626")).toBe("black");
    expect(colorBucketFor("#000000")).toBe("black");
  });

  it("places a saturated colour by its hue, however dark it is", () => {
    // What this catches: the first version of this function, which asked about
    // lightness before saturation and so filed every dark colour under
    // "Black and white". `#0c2626` is 14 rows of the fixture and is a dark teal;
    // `#260c0c` is 7 rows and is a dark red.
    expect(colorBucketFor("#0c2626")).toBe("teal");
    expect(colorBucketFor("#260c0c")).toBe("red");
    expect(colorBucketFor("#0c2640")).toBe("blue");
  });

  it("places each hue in its own bucket", () => {
    expect(colorBucketFor("#cc0000")).toBe("red");
    expect(colorBucketFor("#e07820")).toBe("orange");
    expect(colorBucketFor("#e8d020")).toBe("yellow");
    expect(colorBucketFor("#20a040")).toBe("green");
    expect(colorBucketFor("#20a0a0")).toBe("teal");
    expect(colorBucketFor("#2040c0")).toBe("blue");
    expect(colorBucketFor("#8020c0")).toBe("purple");
    expect(colorBucketFor("#c02080")).toBe("magenta");
  });

  it("files every chip under the bucket it is the chip for", () => {
    // What this catches: a filter row whose chips lie. It has already caught two:
    // an eyeballed `#1c1c1c` for black-and-white, which this function files
    // under *black*, and the prototype's 45.3° amber for yellow, which the
    // original 45° orange boundary filed under *orange*. Nothing else can see
    // this — both chips were valid colours and both buckets existed.
    const chips = COLOR_BUCKETS.filter((bucket) => bucket.swatch !== null);
    // Ten of eleven. Black-and-white has no chip colour by design.
    expect(chips).toHaveLength(COLOR_BUCKETS.length - 1);
    for (const bucket of chips) {
      expect(
        colorBucketFor(bucket.swatch),
        `${bucket.id} ${bucket.swatch}`,
      ).toBe(bucket.id);
    }
  });

  it("wraps the far end of the hue circle back to red", () => {
    // 350° is a pink-red. Without the fall-through it would fall off the end of
    // the ranges and have no bucket at all.
    expect(colorBucketFor("#bf2f4c")).toBe("red");
  });
});

describe("the buckets over the real library", () => {
  it("agrees with the bucket stored on every row", () => {
    // The bucket is computed once at ingest and stored, so the classifier and the
    // fixture can drift — and nothing on screen would show it: the filter would
    // simply return the wrong images. Changing the classifier means regenerating
    // the fixture, and this is the test that says so.
    for (const row of FIXTURE_PINS) {
      expect(colorBucketFor(row.dominantColor), row.id).toBe(row.colorBucket);
    }
  });

  it("keeps the hue swatches worth offering", () => {
    // Seeded with every bucket id, so a bucket nothing classifies into is a zero
    // rather than a missing key.
    const counts = new Map(COLOR_BUCKET_IDS.map((bucket) => [bucket, 0]));
    for (const row of FIXTURE_PINS) {
      const bucket = colorBucketFor(row.dominantColor);
      counts.set(bucket, counts.get(bucket)! + 1);
    }

    /**
     * What this catches: the ordering bug `colorBucketFor`'s doc comment
     * describes, which sent 38% of the library to "Black and white" and left
     * every hue swatch with two or three rows. Each bucket was still *valid* and
     * every row still had one, so only a distribution check can see it.
     *
     * **It asks two questions now, rather than capping each bucket at 25%**
     * (rewritten 9 December 2026, after a review). The flat cap was calibrated
     * against photographs, and an artwork library genuinely is not spread that
     * way: oil, ink and cream paper give a bimodal distribution — measured,
     * black-and-white 38.6% and orange 35.2% of 233 rows, with the remaining
     * hues sharing the rest. Raising the cap to accommodate that was the first
     * attempt and it was the wrong instinct: it weakened the guard to fit the
     * data instead of asking what the guard is for.
     *
     * The property worth holding is that **the hue swatches are collectively
     * worth offering** and that **no single swatch is the library**. The
     * original bug fails the first (hue buckets held ~5% between them); a
     * classifier that put everything in one bucket fails the second.
     */
    const total = FIXTURE_PINS.length;
    const achromatic = new Set(["black_and_white", "black", "white"]);
    const hued = [...counts]
      .filter(([bucket]) => !achromatic.has(bucket))
      .reduce((sum, [, count]) => sum + count, 0);

    expect(hued / total, "the hue swatches between them").toBeGreaterThan(0.4);

    for (const [bucket, count] of counts) {
      expect(count, `bucket ${bucket}`).toBeGreaterThan(0);
      expect(count / total, `bucket ${bucket}`).toBeLessThan(0.45);
    }
  });
});
