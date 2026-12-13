/**
 * Re-encode a chosen file into the one variant an upload gets (M11b).
 *
 * **One 1080 px WebP, and the browser is the only thing that produces it.** The
 * server never decodes an upload — `lib/images/probe.ts` carries why that is a
 * security position rather than only a dependency one — so there is no ladder
 * and no AVIF, and an upload's `srcset` has a single entry.
 *
 * Three things fall out of doing it here, and the first is the reason the design
 * survived every revision:
 *
 * - **The original never leaves the device.** A 12 MB phone photograph becomes
 *   roughly 400 KB before a byte is uploaded, so the upload is fast on the
 *   cellular connection uploads actually come from.
 * - **EXIF is discarded structurally.** A canvas has no metadata to carry, so
 *   GPS cannot reach the CDN even by mistake — not because a stripping step
 *   remembered to run, but because there is nothing to strip from.
 * - **`measureImage` has already decoded the file** for M8c's preview, so the
 *   bitmap is in hand and this adds one draw and one encode rather than a second
 *   decode.
 */

/** Matches `UPLOAD_WIDTH` in `lib/images/image-service.ts`. */
export const ENCODE_MAX_WIDTH = 1080;

/** What S3 is told the body is, and what `probe.ts` will insist it really is. */
export const ENCODE_TYPE = "image/webp";

export class EncodeFailed extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "EncodeFailed";
  }
}

/**
 * The size the upload will be: never longer than the rung on either edge, never
 * upscaled.
 *
 * **The cap is on the LONGEST edge, not on the width**, and a test caught that
 * being wrong. Capping width alone left a tall image — 1000 × 4000, a stitched
 * panorama or a long screenshot — completely unscaled, because its width was
 * already under the limit. The server would then refuse it: `probe.ts` rejects
 * anything over `MAX_UPLOAD_EDGE` (2048) as evidence the client never encoded
 * at all. So the one shape nobody tests by hand would have failed with a
 * message about the client not having encoded, after the client had.
 *
 * **An image already within the cap is left alone.** Upscaling would add bytes
 * and no detail, and the published key carries the real width — so a 640 px
 * upload is stored and served as 640 px rather than claiming to be 1080.
 *
 * The scaled edge is **rounded, not floored**, and that matters more than it
 * looks: flooring both axes can shift the aspect ratio by most of a pixel, and
 * the masonry positions every tile from that ratio, so the error is a visible
 * gap in a column rather than a rounding detail.
 */
export const encodedSize = (
  width: number,
  height: number,
): { width: number; height: number } => {
  const longest = Math.max(width, height);
  if (longest <= ENCODE_MAX_WIDTH) return { width, height };

  const scale = ENCODE_MAX_WIDTH / longest;
  return {
    /** `max(1, …)` so an extreme panorama cannot produce a zero edge. */
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

/**
 * Draw the file at its upload size and encode it as WebP.
 *
 * `createImageBitmap` for the same reasons `measureImage` gives: it decodes off
 * the main thread and **rejects** rather than silently producing a 0 × 0 image
 * for bytes that do not match their declared type.
 *
 * `OffscreenCanvas` where it exists, which is every browser this project
 * supports, with a `<canvas>` fallback so a test environment or an older engine
 * is not a hard failure.
 */
export const encodeForUpload = async (file: File): Promise<Blob> => {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new EncodeFailed("that file could not be decoded as an image");
  });

  const { width, height } = encodedSize(bitmap.width, bitmap.height);

  try {
    const blob =
      typeof OffscreenCanvas === "function"
        ? await drawOffscreen(bitmap, width, height)
        : await drawOnElement(bitmap, width, height);

    /**
     * **A browser that cannot encode WebP must fail loudly here.**
     * `canvas.toBlob` falls back to PNG when it does not recognise the type —
     * silently — and a PNG uploaded as `image/webp` would be refused by
     * `probe.ts` on the server with a message about the file's header, which is
     * a confusing way to learn your browser is too old.
     */
    if (blob.type !== ENCODE_TYPE) {
      throw new EncodeFailed(
        `this browser encoded ${blob.type || "an unknown type"} rather than WebP`,
      );
    }

    return blob;
  } finally {
    /**
     * Always, even on failure: an `ImageBitmap` holds decoded pixels — for a
     * 12 MB photograph that is tens of megabytes — until it is closed or
     * collected, and the upload page can be used repeatedly without a reload.
     */
    bitmap.close();
  }
};

const drawOffscreen = async (
  bitmap: ImageBitmap,
  width: number,
  height: number,
): Promise<Blob> => {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new EncodeFailed("no 2d canvas context");
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.convertToBlob({ type: ENCODE_TYPE, quality: 0.82 });
};

const drawOnElement = async (
  bitmap: ImageBitmap,
  width: number,
  height: number,
): Promise<Blob> => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new EncodeFailed("no 2d canvas context");
  context.drawImage(bitmap, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new EncodeFailed("the canvas produced no data")),
      ENCODE_TYPE,
      0.82,
    );
  });
};
