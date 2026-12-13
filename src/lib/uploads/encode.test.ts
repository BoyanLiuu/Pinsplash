import { describe, expect, it } from "vitest";

import { ENCODE_MAX_WIDTH, encodedSize } from "@/lib/uploads/encode";
import { MAX_UPLOAD_EDGE } from "@/lib/images/probe";
import { UPLOAD_WIDTH } from "@/lib/images/image-service";

/**
 * The size an upload is re-encoded to (M11b).
 *
 * **Only the arithmetic is tested here, deliberately.** The encode itself is
 * `createImageBitmap` plus a canvas, neither of which exists under `node` and
 * neither of which jsdom implements usefully — a mock of both would assert that
 * the mocks were called, which is the shape of test this project deletes rather
 * than writes. What is worth pinning is the part that can be wrong while every
 * API behaves: the dimensions the server will then store and the layout will
 * divide by.
 *
 * The browser half — that a real file produces a real WebP with no EXIF — is
 * manually verified, which is the cost of not having a browser here.
 */

describe("the size an upload is stored at", () => {
  it("caps the longest edge, whichever one it is", () => {
    // Landscape: the width is the long edge.
    expect(encodedSize(4000, 3000)).toEqual({ width: 1080, height: 810 });
    // Portrait, which a phone photograph almost always is.
    expect(encodedSize(3024, 4032)).toEqual({ width: 810, height: 1080 });
  });

  it("scales a tall image whose WIDTH is already under the cap", () => {
    /**
     * **The bug a failing test found.** The cap was on width alone, so a
     * 1000 × 4000 image — a stitched panorama, a long screenshot — passed
     * through untouched, and the server then refused it: `probe.ts` rejects
     * anything over `MAX_UPLOAD_EDGE` as evidence the client never encoded.
     * The reader would have been told their client did not encode the image,
     * after it had.
     */
    expect(encodedSize(1000, 4000)).toEqual({ width: 270, height: 1080 });
    expect(encodedSize(1000, 4000).height).toBeLessThanOrEqual(MAX_UPLOAD_EDGE);
  });

  it("leaves a narrower image alone rather than upscaling it", () => {
    /**
     * **Upscaling would add bytes and no detail**, and the published key
     * carries the real width — so a 640 px upload is served as 640 px rather
     * than claiming to be 1080. `image-service.ts` builds the key from the
     * probed width for exactly this reason.
     */
    expect(encodedSize(640, 480)).toEqual({ width: 640, height: 480 });
    expect(encodedSize(1080, 1080)).toEqual({ width: 1080, height: 1080 });
  });

  it("keeps the aspect ratio as close as integers allow", () => {
    /**
     * **Rounded, not floored, and this is the bug it prevents.** Flooring both
     * axes can shift the ratio by most of a pixel, and the masonry positions
     * every tile from that ratio — so a one-pixel error is a visible gap in a
     * column, not a rounding detail.
     *
     * 1537 ÷ 2000 × 1080 is 829.98: floors to 829, rounds to 830.
     */
    expect(encodedSize(2000, 1537)).toEqual({ width: 1080, height: 830 });

    const { width, height } = encodedSize(3000, 2000);
    expect(Math.abs(width / height - 3000 / 2000)).toBeLessThan(0.001);
  });

  it("never produces a zero edge, however extreme the panorama", () => {
    /**
     * **Zero is the dangerous value**, as `probe.ts` records: the layout divides
     * by the ratio, so a zero edge gives `Infinity` or `NaN` positions, which
     * do not throw — every tile lands at the same impossible coordinate and the
     * feed breaks for everyone. A 20 000 × 1 strip scales to a height of 0.054.
     */
    expect(encodedSize(20_000, 1).height).toBeGreaterThanOrEqual(1);
  });
});

describe("the constants agree across the three modules that need them", () => {
  it("encodes to the width the service names", () => {
    /**
     * Three files hold a view of this number: the browser encodes to it, the
     * service names it, and the probe refuses anything far beyond it. A
     * mismatch would not fail a build — it would silently refuse every upload,
     * or accept one the key then misdescribes.
     */
    expect(ENCODE_MAX_WIDTH).toBe(UPLOAD_WIDTH);
  });

  it("stays inside the edge the server will accept", () => {
    // `probe.ts` refuses anything over `MAX_UPLOAD_EDGE` as evidence the client
    // did not encode at all, so the encoder's ceiling has to sit below it.
    expect(ENCODE_MAX_WIDTH).toBeLessThan(MAX_UPLOAD_EDGE);
  });
});
