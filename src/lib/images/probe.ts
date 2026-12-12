/**
 * What an uploaded object actually is, read from its first bytes (M11a).
 *
 * **This exists so the deployed app never decodes an image**, which is both a
 * dependency decision and a security one.
 *
 * The plan briefly had the completion route decode uploads with `sharp`, on the
 * argument that `width`, `height` and `dominantColor` are `NOT NULL` and the
 * masonry divides by them — so a client must not be trusted to report them,
 * because a wrong aspect ratio breaks the layout for *every* reader rather than
 * only the uploader. The first half of that is right. The conclusion was not:
 * **width and height are in the header**, and reading them needs no decoder.
 *
 * And declining to decode is the stronger position anyway. A presigned POST
 * lets a client put arbitrary bytes into `pending/`; `sharp` wraps libvips,
 * which has a history of CVEs parsing malformed images, and a decompression
 * bomb turns a small file into gigabytes of pixels. This reads **30 bytes** and
 * allocates nothing.
 *
 * `dominantColor` does need pixels, and is cosmetic — a wrong one is an ugly
 * placeholder, not broken geometry — so the browser computes it from the canvas
 * it already has for M8c's preview.
 *
 * ### Why the format check is not redundant
 *
 * `upload-form.spec.ts` already asserts that "a renamed file is caught by the
 * decode, not by its name" — in the *browser*. That check cannot be relied on
 * here: a presigned POST goes **straight to S3**, so a caller who skips the app
 * entirely never runs it. Whatever the browser validates, this validates again.
 */

/** The only format an upload may be, because `encode.ts` produces exactly this. */
export const UPLOAD_CONTENT_TYPE = "image/webp";

/**
 * How many bytes are enough.
 *
 * A WebP header is 30 bytes: `RIFF` + size + `WEBP` + a chunk tag, then the
 * dimensions. 64 is read for margin and to leave room for the extended (`VP8X`)
 * form, whose dimensions sit further in. **Capped deliberately** — the point of
 * this module is to look at a fixed, tiny prefix of an object a stranger wrote,
 * so the cap is the safety property, not an optimisation.
 */
export const PROBE_BYTES = 64;

export type Probed = { width: number; height: number };

/** Thrown for anything that is not a WebP whose dimensions can be read. */
export class NotAWebpError extends Error {
  constructor(reason: string) {
    super(`not a readable WebP: ${reason}`);
    this.name = "NotAWebpError";
  }
}

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length));

/**
 * Read width and height from a WebP header, or refuse.
 *
 * Handles the two forms an upload can take. `canvas.toBlob("image/webp")`
 * produces lossy `VP8 ` in every browser tested, but the lossless (`VP8L`) and
 * extended (`VP8X`) forms are read too — a browser changing its encoder is not
 * a reason for uploads to start failing, and the three layouts are a few lines
 * apart.
 *
 * Every refusal is deliberate and named. A caller that bypasses the browser can
 * put anything at all in `pending/`, so "unrecognised" must mean rejected
 * rather than guessed at.
 */
export const probeWebp = (bytes: Uint8Array): Probed => {
  if (bytes.length < 30) {
    throw new NotAWebpError(`only ${bytes.length} bytes, need at least 30`);
  }

  // RIFF container, then the form type. Both must be exact.
  if (ascii(bytes, 0, 4) !== "RIFF") {
    throw new NotAWebpError("no RIFF signature");
  }
  if (ascii(bytes, 8, 4) !== "WEBP") {
    throw new NotAWebpError("RIFF container is not WEBP");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = ascii(bytes, 12, 4);

  /**
   * **Lossy**, which is what `canvas.toBlob("image/webp")` produces. After the
   * 20-byte header comes a 3-byte start code, then two little-endian 16-bit
   * values whose top two bits are scaling hints rather than size — hence the
   * 14-bit mask.
   *
   * **Stored as-is, NOT minus one**, unlike the two branches below. A review
   * caught the `+ 1` here, and it was measured rather than argued: Google's
   * reference `1.webp` is a documented **550 × 368**, and its header fields read
   * exactly 550 and 368. Every browser-produced upload would have recorded
   * width+1 × height+1 — a one-pixel aspect-ratio error on every tile, and a
   * legitimate 2048 px image refused as 2049.
   *
   * The off-by-one survived its own test because the fixture was built from the
   * same wrong assumption. `probe.test.ts` now writes the raw value, so the
   * fixture asserts the spec rather than the implementation.
   */
  if (chunk === "VP8 ") {
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  }

  /**
   * **Lossless.** Width and height are 14 bits each, packed across four bytes
   * after a one-byte signature. These **are** stored minus one — the WebP
   * Lossless specification says "14 bits: width - 1" — which is exactly the
   * inconsistency that made the lossy branch's `+ 1` look plausible.
   */
  if (chunk === "VP8L") {
    const packed = view.getUint32(21, true);
    return {
      width: (packed & 0x3fff) + 1,
      height: ((packed >> 14) & 0x3fff) + 1,
    };
  }

  /**
   * **Extended**, which is what an alpha channel or metadata produces. Canvas
   * sizes are 24-bit, little-endian, and stored minus one like the lossless
   * form — "Canvas Width Minus One" in the container specification.
   */
  if (chunk === "VP8X") {
    const width = (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)) + 1;
    const height = (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) + 1;
    return { width, height };
  }

  throw new NotAWebpError(`unknown chunk ${JSON.stringify(chunk)}`);
};

/**
 * The dimensions must be usable by the layout, not merely present.
 *
 * **`0` is the dangerous value, not a negative one.** The masonry divides by
 * the aspect ratio, so a zero width or height is a division by zero that
 * produces `Infinity` or `NaN` positions — which do not throw, they silently
 * place every tile at the same impossible coordinate. The schema's `NOT NULL`
 * does not catch it, because zero is not null.
 *
 * The upper bound is the widest rung the browser is asked to produce, with
 * headroom: anything larger means the client did not run `encode.ts`, which is
 * itself worth refusing even though the bytes might be fine.
 */
export const MAX_UPLOAD_EDGE = 2048;

export const assertUsableDimensions = ({ width, height }: Probed): Probed => {
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    throw new NotAWebpError(`non-integer dimensions ${width}x${height}`);
  }
  if (width <= 0 || height <= 0) {
    throw new NotAWebpError(
      `dimensions must be positive, got ${width}x${height}`,
    );
  }
  if (width > MAX_UPLOAD_EDGE || height > MAX_UPLOAD_EDGE) {
    throw new NotAWebpError(
      `larger than ${MAX_UPLOAD_EDGE}px on an edge (${width}x${height}), so the client did not encode it`,
    );
  }
  return { width, height };
};
