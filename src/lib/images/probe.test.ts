import { describe, expect, it } from "vitest";

import {
  MAX_UPLOAD_EDGE,
  NotAWebpError,
  assertUsableDimensions,
  probeWebp,
} from "@/lib/images/probe";

/**
 * Reading an upload's real dimensions and real format from its header (M11a).
 *
 * **Every test here is about a client that bypassed the browser.** A presigned
 * POST goes straight to S3, so `upload-form.spec.ts`'s "a renamed file is caught
 * by the decode, not by its name" — which runs in the browser — guarantees
 * nothing about what actually lands in `pending/`. These are the checks that do.
 *
 * The fixtures are built by hand rather than committed as binaries: a WebP
 * header is thirty bytes of documented layout, and a hand-built one makes the
 * offsets visible instead of hiding them in a blob nobody can read in a diff.
 */

/** A lossy (`VP8 `) header, which is what `canvas.toBlob("image/webp")` emits. */
const lossy = (width: number, height: number, bytes = 64): Uint8Array => {
  const buffer = new Uint8Array(bytes);
  const view = new DataView(buffer.buffer);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      buffer[offset + index] = text.charCodeAt(index);
    }
  };

  write(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  write(8, "WEBP");
  write(12, "VP8 ");
  view.setUint32(16, bytes - 20, true);
  // The VP8 start code, which a real encoder writes and this does not read.
  buffer[20] = 0x9d;
  buffer[21] = 0x01;
  buffer[22] = 0x2a;
  /**
   * **Written as-is, which is the correction.** The first version of this
   * helper wrote `width - 1` and the probe added one back, so the pair agreed
   * and the off-by-one was invisible. Verified against Google's reference
   * `1.webp`, a documented 550 × 368 whose header fields read 550 and 368.
   */
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return buffer;
};

/** Lossless (`VP8L`): both dimensions packed into one little-endian word. */
const lossless = (width: number, height: number): Uint8Array => {
  const buffer = new Uint8Array(64);
  const view = new DataView(buffer.buffer);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      buffer[offset + index] = text.charCodeAt(index);
    }
  };

  write(0, "RIFF");
  view.setUint32(4, 56, true);
  write(8, "WEBP");
  write(12, "VP8L");
  view.setUint32(16, 40, true);
  buffer[20] = 0x2f; // the VP8L signature byte
  view.setUint32(21, (width - 1) | ((height - 1) << 14), true);
  return buffer;
};

describe("reading dimensions", () => {
  it("reads a lossy header, which is what the browser produces", () => {
    expect(probeWebp(lossy(1080, 720))).toEqual({ width: 1080, height: 720 });
  });

  it("reads a lossless header too", () => {
    /**
     * `canvas.toBlob` emits lossy in every browser tested, but a browser
     * changing its encoder is not a reason for uploads to start failing — and
     * the two layouts are four lines apart.
     */
    expect(probeWebp(lossless(640, 480))).toEqual({ width: 640, height: 480 });
  });

  it("reads a square and a tall image, so the axes are not transposed", () => {
    /**
     * **The bug this catches is invisible in the common case.** Swapping width
     * and height reads correctly for every square test image and wrongly for
     * every other, and the symptom — tiles laid out at the wrong aspect ratio —
     * looks like a masonry bug rather than a parsing one.
     */
    expect(probeWebp(lossy(400, 400))).toEqual({ width: 400, height: 400 });
    expect(probeWebp(lossy(300, 900))).toEqual({ width: 300, height: 900 });
  });
});

describe("refusing what a bypassed browser could upload", () => {
  it("refuses a file that is not RIFF at all", () => {
    // A renamed JPEG, which is exactly the file upload-form.spec.ts catches in
    // the browser and which a presigned POST would otherwise accept.
    const jpeg = new Uint8Array(64);
    jpeg[0] = 0xff;
    jpeg[1] = 0xd8;
    expect(() => probeWebp(jpeg)).toThrow(NotAWebpError);
  });

  it("refuses a file whose only defect is the missing RIFF signature", () => {
    /**
     * **This test exists because mutation testing caught the one above
     * passing for the wrong reason.** Deleting the RIFF check entirely broke no
     * test: the "renamed JPEG" fixture is mostly zero bytes, so it also fails
     * the `WEBP` check at offset 8 and was being refused by the *next* guard.
     *
     * So this is a file that is valid in every respect except its first four
     * bytes — `WEBP` at 8, a real `VP8 ` chunk, readable dimensions. Nothing but
     * the signature check can refuse it.
     */
    const almost = lossy(640, 480);
    almost.set([0x00, 0x00, 0x00, 0x00], 0);
    expect(() => probeWebp(almost)).toThrow(/no RIFF signature/);
  });

  it("refuses a RIFF container that is not WEBP", () => {
    // A WAV file is RIFF too. Checking only the first four bytes would pass it.
    const wav = lossy(100, 100);
    wav[8] = "W".charCodeAt(0);
    wav[9] = "A".charCodeAt(0);
    wav[10] = "V".charCodeAt(0);
    wav[11] = "E".charCodeAt(0);
    expect(() => probeWebp(wav)).toThrow(/not WEBP/);
  });

  it("refuses a truncated file rather than reading past its end", () => {
    /**
     * **The crash this prevents.** A `DataView` read beyond the buffer throws a
     * `RangeError`, which would surface as an unhandled 500 with a stack rather
     * than a refusal — so the length check has to come before any read.
     */
    expect(() => probeWebp(lossy(1080, 720).subarray(0, 20))).toThrow(
      /only 20 bytes/,
    );
  });

  it("refuses an unknown chunk rather than guessing", () => {
    const unknown = lossy(100, 100);
    unknown[15] = "Z".charCodeAt(0);
    expect(() => probeWebp(unknown)).toThrow(/unknown chunk/);
  });
});

describe("the dimensions have to be usable, not merely present", () => {
  it("refuses zero, which the schema's NOT NULL does not catch", () => {
    /**
     * **Zero is the dangerous value, and it is not null.** The masonry divides
     * by the aspect ratio, so a zero edge produces `Infinity` or `NaN`
     * positions — which do not throw. Every tile lands at the same impossible
     * coordinate and the feed looks broken for everyone, from one upload.
     */
    expect(() => assertUsableDimensions({ width: 0, height: 100 })).toThrow(
      /must be positive/,
    );
    expect(() => assertUsableDimensions({ width: 100, height: 0 })).toThrow(
      /must be positive/,
    );
  });

  it("refuses an image larger than the client should ever send", () => {
    // Means the client did not run `encode.ts` — worth refusing even if the
    // bytes are a valid image.
    expect(() =>
      assertUsableDimensions({ width: MAX_UPLOAD_EDGE + 1, height: 100 }),
    ).toThrow(/larger than/);
  });

  it("accepts the widest rung the browser is asked to produce", () => {
    expect(assertUsableDimensions({ width: 1080, height: 1920 })).toEqual({
      width: 1080,
      height: 1920,
    });
  });
});
