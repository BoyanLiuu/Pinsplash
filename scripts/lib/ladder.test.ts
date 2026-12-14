import { createHash } from "node:crypto";

import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";

import {
  LADDER_WIDTHS,
  laddersFor,
  variantHeight,
} from "../../src/lib/images/widths";
import {
  LADDER_FORMATS,
  type BuiltLadder,
  LADDER_VERSION,
  SourceTooSmall,
  buildLadder,
  variantKey,
} from "./ladder";

/**
 * The artwork ladder, built with real `sharp` (M12).
 *
 * **Not mocked, deliberately.** `sharp` is a devDependency and present here, so
 * the encoder's actual output is available — and what is worth asserting is
 * precisely what a mock would hide: that eight files really appear, that the
 * widths are what was asked for, that AVIF really is smaller than WebP. A test
 * against a mocked `sharp` would assert that `sharp` was called, which is the
 * shape of test this project deletes.
 *
 * The sources are generated rather than committed, so there is no binary in the
 * repo and no network call in the suite.
 */

/**
 * A gradient **with texture on it**, and the texture is the load-bearing part.
 *
 * **A smooth gradient is not a stand-in for a painting**, which a failing
 * assertion in this file proved. On a pure gradient AVIF comes out 10 % *larger*
 * than WebP at 236 px, and this test was briefly rewritten — along with the
 * encoder itself — to accept that as the truth about the formats. It is a truth
 * about gradients: they are the easiest input a codec ever sees, compress to
 * ~660 bytes at 236 px, and at that size AVIF's fixed container overhead is most
 * of the file.
 *
 * Measured against three real artworks (12 December 2026): AVIF at 50 beats WebP
 * at 80 at **every** rung, by 22–40 % at 236 px. With noise added here the
 * fixture gives −23 % at 236 px, inside that range, so the assertions below are
 * about the formats rather than about the fixture.
 *
 * The noise is a seeded LCG rather than `Math.random`, because a test whose
 * input changes per run has byte counts that change per run.
 */
const source = async (width: number, height: number): Promise<Buffer> => {
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 42;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 60;
  };
  const clamp = (value: number) => Math.max(0, Math.min(255, value));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 3;
      const grain = noise();
      pixels[offset] = clamp((x * 255) / width + grain);
      pixels[offset + 1] = clamp((y * 255) / height + grain);
      pixels[offset + 2] = clamp(((x + y) * 255) / (width + height) + grain);
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
};

describe("a wide artwork gets the whole ladder", () => {
  let built: BuiltLadder;

  beforeAll(async () => {
    built = await buildLadder(await source(1686, 1124), 1686, 1124);
  }, 60_000);

  it("produces every declared width in both formats", () => {
    /**
     * **Eight files, and the test names all eight.** The failure this catches is
     * a width or a format quietly going missing from a 20 000-object run —
     * which would not throw, would not fail a build, and would surface as a
     * `srcset` entry pointing at a 403 for one size on one artwork.
     */
    const made = built.variants.map(
      (variant) => `${variant.width}.${variant.format}`,
    );

    for (const width of LADDER_WIDTHS) {
      for (const format of LADDER_FORMATS) {
        expect(made).toContain(`${width}.${format}`);
      }
    }
    expect(built.variants).toHaveLength(
      LADDER_WIDTHS.length * LADDER_FORMATS.length,
    );
  });

  it("reads each height back from the file rather than calculating it", () => {
    /**
     * The `srcset` carries these, and the layout divides by the aspect ratio —
     * so a rounding difference between our arithmetic and libvips' would put a
     * wrong height in the markup. Asserting the ratio survives is how a
     * transposition or an off-by-one shows up.
     */
    for (const variant of built.variants) {
      expect(variant.height).toBeGreaterThan(0);
      const ratio = variant.width / variant.height;
      expect(Math.abs(ratio - 1686 / 1124)).toBeLessThan(0.01);
    }
  });

  it("makes AVIF smaller than WebP at every width", () => {
    /**
     * **This is learning goal 2's measurement, as an assertion.** The museum's
     * IIIF server serves JPEG only and negotiates no format; ours serves both,
     * and the reason that is worth the trouble is this number. If AVIF stops
     * being smaller, the quality settings have drifted and the second format is
     * costing storage for nothing.
     *
     * Asserted per width *and* on the total, because they fail for different
     * reasons: a per-width regression means one rung's settings are wrong, and
     * a total that flips while every rung still wins cannot happen — so the
     * total is the one a reader can compare against the numbers in `ladder.ts`.
     */
    const bytes = (width: number, format: string) =>
      built.variants.find((v) => v.width === width && v.format === format)!.body
        .length;

    for (const width of LADDER_WIDTHS) {
      expect(bytes(width, "avif")).toBeLessThan(bytes(width, "webp"));
    }

    const total = (format: string) =>
      built.variants
        .filter((v) => v.format === format)
        .reduce((sum, v) => sum + v.body.length, 0);

    expect(total("avif")).toBeLessThan(total("webp") * 0.6);
  });

  it("hashes the source, so the same artwork is the same key", () => {
    expect(built.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("a narrow artwork gets fewer rungs, never upscaled ones", () => {
  it("stops at the widths that fit, plus its own", async () => {
    /**
     * **This test found a regression and the code changed, not the test.**
     * `laddersUpTo(400, LADDER_WIDTHS)` is `[236]` — 474 and up all exceed the
     * source — so a 400 px artwork would have been published at 236 and nowhere
     * else, and a browser filling a wide column would upscale it. The museum's
     * IIIF server renders 400 on request, so our CDN would have been visibly
     * worse for exactly these artworks. `laddersFor` now appends the native
     * width; see its docblock.
     */
    const built = await buildLadder(await source(400, 300), 400, 300);
    const widths = [...new Set(built.variants.map((v) => v.width))].sort(
      (a, b) => a - b,
    );

    expect(widths).toEqual([236, 400]);
    expect(laddersFor(400)).toEqual([236, 400]);
  }, 60_000);

  it("gives a tiny artwork its own native width as the only rung", async () => {
    /**
     * **The trap the plan warns about, from the producing side.** `laddersUpTo`
     * returns the native width when no rung fits — correct against IIIF, which
     * renders any width, and a `srcset` entry pointing at nothing against our
     * CDN. It is safe only because this script calls the *same* function, so the
     * file it writes is the file the resolver will advertise.
     *
     * 180 is below every rung, so the native width is the only one — and no
     * `[236]` entry is advertised for a file that cannot exist.
     */
    const built = await buildLadder(await source(180, 120), 180, 120);
    const widths = [...new Set(built.variants.map((v) => v.width))];

    expect(widths).toEqual([180]);
    expect(laddersFor(180)).toEqual([180]);
  }, 60_000);

  it("never writes a variant wider than its source", async () => {
    const built = await buildLadder(await source(300, 200), 300, 200);
    for (const variant of built.variants) {
      expect(variant.width).toBeLessThanOrEqual(300);
    }
  }, 60_000);
});

describe("the key one variant is stored under", () => {
  it("names the hash, the width and the format", () => {
    expect(variantKey("a".repeat(64), 474, "avif")).toBe(
      `images/${"a".repeat(64)}/474.avif`,
    );
  });

  it("puts every variant under the artwork's own prefix", () => {
    /**
     * One prefix per artwork is what makes a re-publish discoverable and a
     * deletion possible with a prefix listing — and `images/` is one of the two
     * prefixes the IAM policy grants, so a key outside it would be refused by
     * AWS rather than by us.
     */
    const key = variantKey("b".repeat(64), 236, "webp");
    expect(key.startsWith(`images/${"b".repeat(64)}/`)).toBe(true);
  });
});

describe("the same bytes give the same key, different bytes a different one", () => {
  /**
   * **What immutable caching rests on.** Each object is served with
   * `max-age=31536000, immutable`, so a key that could be reused for different
   * bytes would serve a stale image for a year with no way to correct it short
   * of an invalidation.
   */
  it("is stable for identical sources", async () => {
    const bytes = await source(300, 200);
    const first = await buildLadder(bytes, 300, 200);
    const second = await buildLadder(Buffer.from(bytes), 300, 200);
    expect(first.sha256).toBe(second.sha256);
  }, 60_000);

  it("differs for different sources", async () => {
    const first = await buildLadder(await source(300, 200), 300, 200);
    const second = await buildLadder(await source(301, 200), 301, 200);
    expect(first.sha256).not.toBe(second.sha256);
  }, 60_000);
});

describe("the encoder's heights agree with the ones the browser is told", () => {
  /**
   * **The invariant the read-back height exists for**, and it was untested until
   * a review pointed out that nothing consumed it.
   *
   * The publish script writes files; the read path writes markup. The height in
   * the markup comes from `variantHeight(width, row.width, row.height)` — pure
   * arithmetic over the row's native dimensions — and the height of the real
   * file comes from libvips. Nothing ties them together, and they are computed
   * in different processes months apart.
   *
   * If they disagree by even a pixel, the `<img>`'s intrinsic ratio disagrees
   * with the box the masonry reserved, which is a layout shift that appears only
   * once the artwork is published and only on the rung the browser happens to
   * pick. Asserting it here is the one place both numbers exist at once.
   */
  it("matches variantHeight at every rung", async () => {
    const nativeWidth = 1686;
    const nativeHeight = 1124;
    const built = await buildLadder(
      await source(nativeWidth, nativeHeight),
      nativeWidth,
      nativeHeight,
    );

    for (const variant of built.variants) {
      expect(
        variant.height,
        `${variant.width}.${variant.format}: libvips wrote ${variant.height}, ` +
          `the markup would say ${variantHeight(variant.width, nativeWidth, nativeHeight)}`,
      ).toBe(variantHeight(variant.width, nativeWidth, nativeHeight));
    }
  }, 60_000);
});

describe("a source that cannot fill the ladder is skipped, not published", () => {
  /**
   * **Both axes, and the height one is what a second review pass added.**
   *
   * `withoutEnlargement` clamps each axis independently — a 900×1150 source
   * asked for 900×1200 `fill` writes 900×1150, not an error. So a row whose
   * stored height implies more than the delivered image has would have published
   * a variant whose height the markup misstates, under an immutable one-year
   * key, past the `fit: "fill"` that exists to prevent exactly that.
   *
   * The rows come from an external API that is free to disagree with itself, so
   * "today's data is consistent" is not the same as "this cannot happen".
   */
  it("refuses a source narrower than the top rung", async () => {
    // Declared 1686 wide, delivered 800: the 1080 rung cannot be built.
    await expect(
      buildLadder(await source(800, 533), 1686, 1124),
    ).rejects.toThrow(SourceTooSmall);
  }, 60_000);

  it("refuses a source shorter than the top rung's promised height", async () => {
    /**
     * The axis the first version of the guard missed. 900 px wide is enough for
     * every rung `laddersFor(900)` asks for, so the width check passes — but the
     * row claims 900×1200, which makes the top rung 900×1200, and a 1150 px tall
     * source cannot reach it.
     */
    await expect(
      buildLadder(await source(900, 1150), 900, 1200),
    ).rejects.toThrow(SourceTooSmall);
  }, 60_000);

  it("accepts a source that covers both axes exactly", async () => {
    // The boundary on the other side: equal is enough, and must not be refused.
    const built = await buildLadder(await source(736, 981), 736, 981);
    expect(built.variants.length).toBeGreaterThan(0);
  }, 60_000);
});

describe("the key covers everything the output depends on", () => {
  /**
   * **What a one-year `immutable` lifetime actually rests on.** Objects are
   * served `max-age=31536000, immutable` behind a 365-day `minTtl` with no
   * invalidation, so a key that can ever carry two different bodies serves a
   * stale image for a year to every cache that holds it, uncorrectably.
   *
   * Hashing the source alone was not enough, and only arithmetic showed it: all
   * requests are clamped to 1686 px, so two different stored dimensions can
   * download byte-identical sources and still produce differently-sized
   * variants. These tests are the three inputs, one at a time.
   */
  const bytes = async () => source(1700, 1133);

  it("changes when the stored dimensions change, on identical bytes", async () => {
    /**
     * **The regression, with the measured numbers.** 1700×1133 corrected to
     * 1800×1133 downloads the same source and asks for the same four rungs,
     * while every height moves — 157→149, 316→298, 491→463, 720→680. Before
     * this, the republish wrote those different bytes over the same eight keys.
     */
    const same = await bytes();
    const before = await buildLadder(same, 1700, 1133);
    const after = await buildLadder(Buffer.from(same), 1800, 1133);

    expect(after.sha256).not.toBe(before.sha256);
    // And the heights really did change, so this is not a hash of nothing.
    const heightAt = (built: BuiltLadder, width: number) =>
      built.variants.find((v) => v.width === width && v.format === "webp")!
        .height;
    expect(heightAt(before, 236)).toBe(157);
    expect(heightAt(after, 236)).toBe(149);
  }, 60_000);

  it("changes on a height-only correction", async () => {
    // The other axis, which leaves the rung widths untouched entirely.
    const same = await bytes();
    const before = await buildLadder(same, 1700, 1133);
    const after = await buildLadder(Buffer.from(same), 1700, 1200);
    expect(after.sha256).not.toBe(before.sha256);
  }, 60_000);

  it("is stable when nothing changes", async () => {
    /**
     * The property the whole scheme needs in the other direction: a re-run after
     * an interrupted publish must rewrite the *same* keys, or an interrupted
     * artwork would scatter orphans on every attempt.
     */
    const same = await bytes();
    const first = await buildLadder(same, 1700, 1133);
    const second = await buildLadder(Buffer.from(same), 1700, 1133);
    expect(second.sha256).toBe(first.sha256);
  }, 60_000);

  it("folds in the encoder version", async () => {
    /**
     * `LADDER_VERSION` is what turns "a re-encode needs an invalidation" into "a
     * re-encode needs a constant bump". Asserted by construction rather than by
     * mutating the constant: the hash must depend on it, so the digest of the
     * same inputs at a different version must differ.
     */
    const same = await bytes();
    const digest = (version: number) =>
      createHash("sha256")
        .update(same)
        .update(`\u0000${1700}x${1133}\u0000v${version}`)
        .digest("hex");

    const built = await buildLadder(same, 1700, 1133);
    expect(built.sha256).toBe(digest(LADDER_VERSION));
    expect(digest(LADDER_VERSION + 1)).not.toBe(built.sha256);
  }, 60_000);
});
