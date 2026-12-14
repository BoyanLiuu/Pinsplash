import { createHash } from "node:crypto";

import sharp from "sharp";

import {
  LADDER_FORMATS,
  type LadderFormat,
  laddersFor,
  variantHeight,
} from "../../src/lib/images/widths";

/**
 * Build one artwork's variant ladder (M12).
 *
 * **Four widths in two formats, built once on a developer's machine.** This is
 * the other half of learning goal 2: the museum's IIIF server renders any width
 * on request and serves JPEG only, and ours serves files prepared in advance in
 * formats the museum cannot offer. The comparison is the point, and the byte
 * counts this returns are the measurement.
 *
 * **It lives in `scripts/`, not `src/`.** `sharp` is a native libvips binding
 * and a devDependency; no route imports it, so no Vercel function bundles it,
 * and the deployed app has no image processor at all (`src/lib/images/probe.ts`
 * records why that is a security position and not only a dependency one). An
 * earlier plan had this shared with M11a's upload-completion route — that route
 * no longer builds anything, so there is one caller and the code sits beside it.
 */

export type { LadderFormat };
export { LADDER_FORMATS };

/**
 * Bump when anything about the *encoding* changes — quality, effort, format set.
 *
 * **It is in the key, which is what turns "needs an invalidation" into "needs a
 * constant bump".** Objects are served `max-age=31536000, immutable` behind a
 * 365-day `minTtl`, so bytes written over an existing key are served stale for a
 * year by every cache that has them and cannot be corrected without an
 * invalidation somebody has to remember to run. Changing the hash instead means
 * new settings land on new keys and the old ones simply stop being referenced.
 */
export const LADDER_VERSION = 1;

/**
 * The source the museum delivered is too small for the ladder the row needs.
 *
 * **A skip, not a failure**, and the distinction matters to the run's exit code:
 * the row keeps its null `cdn_key`, goes on being served by IIIF — which renders
 * it better than we could — and no number of re-runs will change that, so it
 * must not be reported as something to retry.
 */
export class SourceTooSmall extends Error {
  constructor(
    /** `"width"` or `"height"` — whichever axis came up short. */
    readonly axis: "width" | "height",
    readonly needed: number,
    readonly delivered: number,
  ) {
    super(
      `source is ${delivered} px ${axis === "width" ? "wide" : "tall"}, ` +
        `the ladder's top rung needs ${needed}`,
    );
    this.name = "SourceTooSmall";
  }
}

export type Variant = {
  width: number;
  height: number;
  format: LadderFormat;
  body: Buffer;
};

export type BuiltLadder = {
  /**
   * The content hash of everything the ladder is built from, which becomes the
   * key prefix: the source bytes, the row's native dimensions, and
   * `LADDER_VERSION`.
   *
   * **All three, because all three change the output.** Hashing the source alone
   * was the shape for three review rounds and was wrong in a way only arithmetic
   * showed: two different stored dimensions can download byte-identical sources
   * (every request is clamped to 1686 px) and produce differently-sized
   * variants. `buildLadder` has the numbers.
   *
   * **Of the source, not of each variant**, which is still the right choice —
   * one prefix per artwork is what makes a re-publish discoverable and a
   * prefix listing able to find every file.
   *
   * With the dimensions and the version folded in, "different bytes are a
   * different URL" holds without qualification, and a one-year `immutable`
   * lifetime is safe without anyone having to remember an invalidation. Orphans
   * are the cost: a republished artwork leaves its old eight objects behind,
   * which is storage rather than correctness.
   */
  sha256: string;
  variants: Variant[];
};

/**
 * Decode once, resize and encode eight times.
 *
 * **One decode, which matters at 2 582 artworks.** A naive loop would decode the
 * 1686 px source for each of the eight outputs; `sharp(source)` is reused and
 * `.clone()` forks the pipeline per variant, so libvips decodes once and the
 * work is eight resizes rather than eight decode-and-resizes.
 *
 * **A narrow artwork gets fewer rungs, not upscaled ones.** `laddersUpTo` is
 * the app's rule for which widths exist for an image, and it is applied here so
 * the files that exist and the `srcset` that advertises them come from the same
 * function. An artwork 400 px wide gets 236 and 400 — never 736 or 1080 — so
 * nothing in the ladder is an upscale, and no `srcset` entry names a file that
 * was never built.
 */
export const buildLadder = async (
  source: Buffer,
  nativeWidth: number,
  nativeHeight: number,
): Promise<BuiltLadder> => {
  /**
   * **Everything the output depends on goes into the key, not just the source
   * bytes** — which a fourth review pass caught, and which the comment on
   * `sha256` below had been quietly wrong about for three.
   *
   * The failure, verified by arithmetic rather than argued: `sourceWidthFor`
   * clamps every request to 1686 px, so an artwork already at or above that
   * width downloads *identical bytes* however its stored dimensions change. A
   * 1700×1133 row corrected to 1800×1133 therefore hashes the same, claims the
   * same eight keys, and asks for the same four rungs — while every rung's
   * height moves (157→149, 316→298, 491→463, 720→680). The republish would PUT
   * different bytes over keys served `max-age=31536000, immutable` behind a
   * 365-day `minTtl`: every cache keeps the old variant for up to a year while
   * the database advertises the new height, and the intrinsic ratio disagrees
   * with the reserved box on every tile.
   *
   * That path was not reachable until the ingest learned to null `cdn_key` on a
   * dimension change — a fix for a different bug, which turned a hazard this
   * file already documented ("a re-encode needs an invalidation") into something
   * a routine `pnpm db:ingest` would do by itself.
   *
   * The dimensions and the encoder version are what the *output* is a function
   * of, alongside the source. Hashing all three is what makes "different bytes
   * are a different URL" true rather than aspirational.
   */
  const sha256 = createHash("sha256")
    .update(source)
    .update(`\u0000${nativeWidth}x${nativeHeight}\u0000v${LADDER_VERSION}`)
    .digest("hex");

  const image = sharp(source, { failOn: "error" });
  const meta = await image.metadata();
  if (!meta.width || !meta.height) {
    throw new Error("source image has no dimensions");
  }

  /**
   * **The rungs come from the row's native width, not from the source's.**
   *
   * A review found these were different numbers. The script downloaded at a
   * fixed 1686 px and built `laddersFor(meta.width)`; the resolver advertises
   * `laddersFor(row.width)`. For an artwork over 1686 px wide both come to the
   * same four rungs, so the two agreed — by coincidence, for the rows that
   * happened to publish, which is the "two copies agreeing today" trap this
   * module's own docblock warns about.
   *
   * They now cannot differ: the ladder is a function of `nativeWidth` on both
   * sides, and this function is the one the resolver calls.
   */
  const widths = laddersFor(nativeWidth);
  const needed = widths[widths.length - 1];

  /**
   * **MEASURED, and it is why the fixed download width had to go.** The museum
   * does not serve an arbitrary width, and what it will serve is *per image*:
   * `info.json` declares a size pyramid, and a request above it is answered with
   * a `307` down to the largest size that exists — then `403` if that is still
   * above what the image has. A 736 px artwork asked for 1686 redirects to 843
   * and 403s there; a 1489 px artwork's own native width redirects down to 843.
   *
   * So the source that arrives can be narrower than the ladder requires, and
   * upscaling it would publish a blurry file under a key advertised as sharp.
   * Skipping leaves the row on IIIF, which serves it better than we can.
   */
  /**
   * **Both axes, which the first version of this guard missed.**
   *
   * `withoutEnlargement` clamps each axis independently (verified on sharp
   * 0.35.6: a 900×1150 source asked for 900×1200 `fill` writes 900×1150). So a
   * source wide enough but *shorter* than the promised height silently writes a
   * variant whose height is not the one the markup will state — the exact
   * mismatch `fit: "fill"` was added to prevent, slipping through the axis the
   * check did not cover.
   *
   * Not reachable with today's data, where every row's stored dimensions match
   * the museum's `info.json`. An unenforced invariant is still worth enforcing:
   * the rows are copied from an external API that is free to disagree with
   * itself, and the symptom would be a layout shift on one rung of one artwork.
   */
  /**
   * **Reported per axis, because a skip line that names the wrong one reads as
   * a contradiction.** The height check was added in a second review pass and
   * reused the width message, so a row failing on height logged "source is 900
   * px wide, ladder needs 900" — true, baffling, and the only record anyone will
   * have of why ~6 % of the library stayed on IIIF.
   */
  const neededHeight = variantHeight(needed, nativeWidth, nativeHeight);
  if (meta.width < needed) {
    throw new SourceTooSmall("width", needed, meta.width);
  }
  if (meta.height < neededHeight) {
    throw new SourceTooSmall("height", neededHeight, meta.height);
  }
  const variants: Variant[] = [];

  for (const width of widths) {
    for (const format of LADDER_FORMATS) {
      /**
       * **Resized to the exact box the markup will promise, both axes.**
       *
       * A test added during review caught the reason: resizing by width alone,
       * libvips wrote a 236×158 file where `variantHeight(236, 1686, 1124)` —
       * the number that goes into the `<img height>` and the box the masonry
       * reserves — says 157. sharp rounds that ratio up and `variantHeight`
       * rounds to nearest, so they disagree by a pixel at some rungs and agree
       * at others (474 is exact, 236 is not).
       *
       * One pixel is not nothing here: the `<img>`'s intrinsic ratio would
       * disagree with the reserved box on every published artwork, at whichever
       * rung the browser happened to pick, which is a layout shift N1 counts and
       * one that appears only after publishing.
       *
       * **The markup is the side that cannot bend.** There is no column to store
       * a per-variant height in, so the read path will always compute it from
       * the row's native dimensions; the file is the side that must match. The
       * cost is `fit: "fill"` stretching by under a pixel — 157 against 157.33
       * is 0.2 % on one axis, which is invisible, and the alternative is a
       * promise the file does not keep.
       */
      const pipeline = image.clone().resize({
        width,
        height: variantHeight(width, nativeWidth, nativeHeight),
        fit: "fill",
        withoutEnlargement: true,
      });

      /**
       * **Quality chosen per format, not shared.** AVIF at the same number as
       * WebP looks worse and takes longer; 50 is the usual sweet spot for AVIF
       * and 80 for WebP, which is roughly equal perceived quality at very
       * different sizes — and that difference is the number this milestone
       * exists to record.
       *
       * `effort` is AVIF's speed/size dial. The default (4) on 2 582 artworks is
       * a long evening; 3 is barely larger and noticeably faster, and this is a
       * one-off run whose output is cached for a year.
       *
       * **MEASURED on three real artworks** (12 December 2026, downloaded at
       * 1686 px and encoded at all four rungs). AVIF at 50 is smaller than WebP
       * at 80 at *every* rung, by 22–40 % at 236 px and 32–52 % at 1080:
       *
       * ```
       *        236        474        736       1080
       *  a   −40 %      −46 %      −52 %      −51 %
       *  b   −38 %      −42 %      −44 %      −40 %
       *  c   −22 %      −37 %      −36 %      −32 %
       * ```
       *
       * A synthetic gradient says the opposite at 236 px (+10 %), and this code
       * briefly carried an all-or-nothing mechanism built on that reading: AVIF
       * would be dropped for any artwork where it lost, because a `<picture>`
       * whose AVIF `srcset` starts at 474 makes an AVIF browser pull 474 bytes
       * into a 236 px slot. The premise was false. A gradient is the easiest
       * case a codec ever sees and compresses to ~660 bytes, where AVIF's fixed
       * container overhead is most of the file; a painting has texture, is ten
       * times the size, and is what the library is actually made of. The lesson
       * is the measurement's, not the codec's: a synthetic fixture measures the
       * fixture.
       */
      const body =
        format === "avif"
          ? await pipeline.avif({ quality: 50, effort: 3 }).toBuffer()
          : await pipeline.webp({ quality: 80 }).toBuffer();

      /**
       * The height is read back from the file that was actually written, not
       * calculated.
       *
       * **What that is and is not for**, which a review was right to press on.
       * It is *not* what the browser is told: the `<img height>` and the box the
       * masonry reserves both come from `variantHeight(width, row.width,
       * row.height)` in the read path, which never sees this number — nothing
       * here is stored, because the ladder has no column of its own.
       *
       * What it buys is a check that those two agree. libvips rounds its own
       * way, and a rounding difference between it and `Math.round(width *
       * height / nativeWidth)` would put a height in the markup that the real
       * file does not have — the intrinsic ratio disagreeing with the reserved
       * box, which is a layout shift N1 counts. `ladder.test.ts` asserts the
       * two against each other, which is only possible because this is the
       * encoder's answer rather than a second copy of the same arithmetic.
       */
      const written = await sharp(body).metadata();

      /**
       * **The file is checked against the markup's promise before it is
       * returned, not merely resized towards it.**
       *
       * `fit: "fill"` asks for the exact box and the guards above make it
       * reachable, so this should never fire — which is the argument for
       * having it rather than against. It is the one place both numbers exist
       * at once, it costs a comparison on a `metadata()` call already being
       * made, and the alternative is uploading a file under an immutable
       * one-year key whose dimensions the `srcset` misstates. There is no
       * fixing that afterwards without an invalidation.
       */
      const promisedHeight = variantHeight(width, nativeWidth, nativeHeight);
      if (written.width !== width || written.height !== promisedHeight) {
        throw new Error(
          `${width}.${format} came out ${written.width}×${written.height}, ` +
            `but the markup will say ${width}×${promisedHeight}`,
        );
      }

      variants.push({
        width,
        height: promisedHeight,
        format,
        body,
      });
    }
  }

  return { sha256, variants };
};

/** The key one variant is stored under. */
export const variantKey = (
  sha256: string,
  width: number,
  format: LadderFormat,
): string => `images/${sha256}/${width}.${format}`;
