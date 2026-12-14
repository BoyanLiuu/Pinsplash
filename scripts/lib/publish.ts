import { buildLadder, variantKey } from "./ladder.ts";

/**
 * Publishing one artwork: download, build the ladder, upload, then claim it
 * (M12).
 *
 * **Separated from `publish-aic-variants.ts` so the order can be tested.** The
 * script around this owns the database connection, the S3 client, the throttle
 * and the progress output — none of which a test can assert anything useful
 * about. What a test must pin is the *sequence*, because getting it wrong is
 * invisible until a reader opens a tile: a `cdn_key` written before the uploads
 * finish points the resolver at files that do not exist, and the tile shows its
 * Retry state for ever behind a one-year immutable cache.
 *
 * So the effects are parameters. `publishArtwork` is the order, and nothing
 * else.
 */

/** One artwork, as much of it as publishing needs. */
export type PublishTarget = {
  id: string;
  aicImageId: string;
  /**
   * The artwork's native width, as the row holds it.
   *
   * **The ladder is a function of this and nothing else**, which is what makes
   * the files uploaded and the `srcset` advertised the same set — see
   * `buildLadder`. It is deliberately not the width of whatever the museum
   * delivers.
   */
  nativeWidth: number;
  /** The artwork's native height, which fixes each rung's height — see `buildLadder`. */
  nativeHeight: number;
};

export type PublishDeps = {
  /** The source bytes from the museum's IIIF server, as wide as it will serve. */
  download: (target: PublishTarget) => Promise<Buffer>;
  /** One variant into S3. Called once per file, never in a batch. */
  upload: (key: string, body: Buffer, contentType: string) => Promise<void>;
  /** The row's claim on its prefix, written last. */
  setCdnKey: (id: string, cdnKey: string) => Promise<void>;
};

/**
 * The widest source worth asking the museum for.
 *
 * 1686 is the largest width their server answers at all, and the ladder tops out
 * at 1080, so every rung is a downscale — resizing from a larger source is what
 * makes the 1080 rung sharp.
 *
 * **A ceiling, not a fixed width**, which a review corrected. Each image
 * declares its own size pyramid in `info.json`, so asking every artwork for 1686
 * answers `307` then `403` for the ~6 % that are narrower (15 of the fixture's
 * 233 rows, so roughly 165 of the library) — permanently, since a 403 is not
 * retried. The request is `min(nativeWidth, SOURCE_CEILING)` and the ladder
 * adapts to what arrives.
 */
export const SOURCE_CEILING = 1686;

/** The width to request for one artwork. */
export const sourceWidthFor = (nativeWidth: number): number =>
  Math.min(nativeWidth, SOURCE_CEILING);

/** The prefix a row claims once every one of its variants is uploaded. */
export const prefixFor = (sha256: string): string => `images/${sha256}`;

/** The `Content-Type` each format is stored and served under. */
const CONTENT_TYPE: Record<string, string> = {
  webp: "image/webp",
  avif: "image/avif",
};

/**
 * Publish one artwork, in the only order that is safe to interrupt.
 *
 * **Download, build, upload every variant, and only then write `cdn_key`.** The
 * key is the row's assertion that all of its files exist, so it is written once,
 * after the last upload resolves. A run killed anywhere before that leaves the
 * row exactly as it was — pointing at the museum, rendering real images — and a
 * re-run redoes it from the start.
 *
 * **Re-running is free of consequence because the keys are content-addressed.**
 * A row that was interrupted after five of its eight uploads has five orphans
 * in the bucket; the next run writes the same five keys with the same bytes,
 * because the key is the hash of the source. Nothing is duplicated and nothing
 * has to be cleaned up, which is why this needs no journal of its own progress
 * beyond `cdn_key IS NULL`.
 *
 * **It returns the ladder rather than logging it**, so the caller can report
 * bytes and the byte table M12 asks for comes out of a real run.
 */
export const publishArtwork = async (
  deps: PublishDeps,
  target: PublishTarget,
): Promise<{ cdnKey: string; variants: number; bytes: number }> => {
  const source = await deps.download(target);
  const { sha256, variants } = await buildLadder(
    source,
    target.nativeWidth,
    target.nativeHeight,
  );

  if (variants.length === 0) {
    throw new Error(`${target.id} produced no variants`);
  }

  /**
   * **One at a time, not `Promise.all`.** Eight parallel uploads per artwork
   * across 2 582 artworks is a burst this script has no reason to create, and a
   * partial failure inside `Promise.all` leaves the other seven still in flight
   * while the error propagates — so the row would be abandoned with uploads
   * still running, which is the one state the ordering above cannot describe.
   */
  let bytes = 0;
  for (const variant of variants) {
    const contentType = CONTENT_TYPE[variant.format];
    if (!contentType) {
      throw new Error(`no Content-Type for format ${variant.format}`);
    }
    await deps.upload(
      variantKey(sha256, variant.width, variant.format),
      variant.body,
      contentType,
    );
    bytes += variant.body.length;
  }

  const cdnKey = prefixFor(sha256);
  await deps.setCdnKey(target.id, cdnKey);

  return { cdnKey, variants: variants.length, bytes };
};
