import { crc32 } from "node:zlib";
import { deflateSync } from "node:zlib";

import type { Page } from "@playwright/test";

/**
 * A real PNG of a given size and colour, built in the test.
 *
 * **Generated rather than committed.** A binary fixture tells a reader nothing
 * about what is being tested — "why is this file 600 × 400?" has no answer in
 * the repository — whereas `solidPng(600, 400, …)` says it in the call. It also
 * keeps the dimension and type gates honest: the spec that checks the 200 px
 * floor makes an image just under it, rather than hoping a committed file
 * happens to still be too small.
 *
 * Deliberately a *valid* PNG and not a renamed buffer: `measureImage` decodes
 * with `createImageBitmap`, which rejects bytes that do not match their type —
 * so a fake would exercise the failure path instead of the success one.
 */
export const solidPng = (
  width: number,
  height: number,
  [red, green, blue]: [number, number, number],
): Buffer => {
  // One filter byte per row, then RGB triples: the simplest encoding there is.
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: width }, () => [red, green, blue]).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));

  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, checksum]);
  };

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8 bits per channel, colour type 2 (truecolour, no alpha).
  header[8] = 8;
  header[9] = 2;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

/** Hand a file to the upload page's picker, as the file dialog would. */
export const choose = (
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
) => page.locator('input[type="file"]').setInputFiles(file);

/**
 * The 600 × 400 teal image most of these specs use, encoded once.
 *
 * **A constant, not a getter.** The first version re-encoded on every property
 * read — 720 KB of pixels deflated per test — and across six workers that was
 * enough contention to time out *other* specs' page loads: two unrelated tests
 * failed on two consecutive full runs and passed alone. Encoding once per
 * worker process costs nothing and the suite went quiet again.
 */
export const TEAL_PNG = {
  name: "teal.png",
  mimeType: "image/png",
  buffer: solidPng(600, 400, [0x11, 0x7a, 0x8b]),
};

/**
 * Stop the library's images being fetched from their real CDNs.
 *
 * **Because an upload spec should not depend on Unsplash being up.** These
 * specs land on the feed to check where the upload sits, and each landing pulled
 * about forty real photographs — roughly six hundred extra external requests per
 * suite run once M8c's specs existed. That was enough to make
 * `image-loading.spec.ts` and `image-rungs.spec.ts`, which measure the real
 * image path on purpose, fail intermittently on runs where nothing was wrong
 * with them.
 *
 * Safe for what these specs assert: a tile keeps its box and its dominant colour
 * when an image fails, by design (M2), so positions and names are unaffected —
 * and the upload's own image is a `blob:` URL, which this does not touch.
 */
export const blockLibraryImages = (page: Page) =>
  page.route(/images\.unsplash\.com|www\.artic\.edu/, (route) => route.abort());
