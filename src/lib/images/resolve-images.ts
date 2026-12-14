import type { ImageSet, PhotoRow, Pin } from "@/lib/feed/pin";
import { cdnBaseUrl, tryCdnBaseUrl } from "@/lib/images/env";

import {
  AIC_IIIF_WIDTHS,
  type LadderFormat,
  laddersFor,
  laddersUpTo,
  variantHeight,
  widthKey,
} from "./widths";

/**
 * The ONE module that knows where a pin's image bytes live.
 *
 * Everything above it handles a single shape: an `images` map, and sometimes an
 * `avifImages` map. That is the seam that makes M12 — moving artworks from the
 * museum's IIIF server to our own CDN — a change to one branch of one function
 * instead of a change to every tile (ARCHITECTURE Appendix C).
 *
 * Each variant carries its own real width and height. Without them `srcset`
 * cannot choose, and the `<img>`'s intrinsic ratio would disagree with the box
 * the masonry layout reserved — which is a layout shift N1 counts.
 */

/**
 * The one host a pin's image bytes come from.
 *
 * Exported because this module calls itself "the ONE module that knows where a
 * pin's image bytes live", and the browser specs have to assert which origins a
 * page talks to. They each had their own copy; when M12 moves artworks to our
 * own CDN — a change to one branch of one function, which is this module's whole
 * reason for existing — those copies would have failed, inside the image path,
 * pointing at the image path, for a change that was meant to be one branch.
 *
 * **`UNSPLASH_ORIGIN` went with the pivot** (9 December 2026): nothing in the
 * library is Unsplash's any more, so an exported constant naming their CDN was
 * a host no page can talk to.
 */
export const AIC_ORIGIN = "https://www.artic.edu";

/**
 * The referrer policy every request for a pin's bytes carries.
 *
 * **Here for the same reason `AIC_ORIGIN` is here** — this module calls itself
 * the one that knows where a pin's image bytes live, and its own comment records
 * what per-file copies of the origin cost: a change meant to be one branch
 * failing "inside the image path, pointing at the image path". The policy is the
 * same kind of fact.
 *
 * The museum's CDN answers a foreign `Referer` with `403 text/html` — measured
 * in `tile-image.tsx` and again on 9 December 2026 against the download path,
 * which was the one request in the app not sending this and had therefore never
 * saved a single file. `IMAGE_REQUEST_ATTRS` spreads it onto every `<img>` and
 * preload; `use-download.ts` passes it to `fetch`, whose init key happens to be
 * spelled the same.
 */
export const IMAGE_REFERRER_POLICY = "no-referrer" as const;

/**
 * One row's ladder, from its rungs and how a source spells a URL.
 *
 * The sources differ only in those two things: which widths exist, and the shape
 * of the URL. Everything else — the `236x` keys, each rung's real height — is
 * the same for all three, and it is the part that has to stay identical or
 * `srcset` picks from wrong numbers. So it lives here once rather than in
 * near-copies that can drift.
 *
 * **The caller caps the ladder, not this function.** It used to apply
 * `laddersUpTo` itself, which was right while both sources shared that one rule.
 * Our own CDN does not share it — `laddersFor` adds a native rung where
 * `laddersUpTo` would leave an artwork capped below its own size — so a function
 * that silently re-filtered would have quietly dropped that rung back out.
 */
const imageSet = (
  row: PhotoRow,
  rungs: readonly number[],
  urlFor: (width: number) => string,
): ImageSet => {
  const images: ImageSet = {};
  for (const width of rungs) {
    images[widthKey(width)] = {
      width,
      height: variantHeight(width, row.width, row.height),
      url: urlFor(width),
    };
  }
  return images;
};

/**
 * The Art Institute of Chicago's IIIF image server, which also builds images
 * from the URL — `/full/843,/0/default.jpg` is "the whole image, 843 px wide".
 *
 * Paired with `AIC_IIIF_WIDTHS`, because it answers `403` for any other width,
 * and an image that 403s keeps its box and shows a Retry button for no reason
 * the reader can act on.
 */
const aicIiifUrl = (imageId: string, width: number): string =>
  `${AIC_ORIGIN}/iiif/2/${imageId}/full/${width},/0/default.jpg`;

/**
 * A row's image URLs.
 *
 * Throws rather than returning an empty map when a row has neither source's
 * identifier. A pin with no image is not a degraded tile — it is a tile the
 * layout places, reserves space for, and can never fill, and the schema's
 * `CHECK` constraint exists to make it impossible (Appendix D.1). If one gets
 * here, the fixture or the ingest is wrong and it should be loud.
 *
 * **The `upload` branch arrived at M11a, and this comment used to be a warning
 * about its absence.** It read: *"the first stored upload reaches the `throw`
 * below and takes down every feed page it appears on. Nothing writes one today,
 * which is the only reason this is a note rather than a bug."* M11a writes
 * them, so it became a bug — caught by review, in the same sitting, which is
 * the second time this week a comment predicting a failure turned out to be the
 * bug report.
 */
export const resolveImages = (
  row: PhotoRow,
): Pick<Pin, "images" | "avifImages"> => {
  /**
   * **An upload addresses its bytes by `cdn_key` alone**, and has exactly one
   * variant rather than a ladder — the plan's decision on 11 December, so that
   * the browser can produce it with `canvas.toBlob` and nothing in the deployed
   * app has to decode an image.
   *
   * So its `srcset` carries a single entry at the image's own width. A tile
   * shows a 1080 px file where an artwork would fetch 236, which is negligible
   * across 2 582 artworks and a handful of uploads — and `avifImages` stays
   * absent, which `<picture>` already handles by rendering the WebP `<img>`.
   */
  if (row.source === "upload") {
    if (!row.cdnKey) {
      throw new Error(`Upload row ${row.id} has no cdnKey`);
    }
    /**
     * `cdnBaseUrl()` is read here rather than imported at module scope, so a
     * feed with no CDN-served rows in it never needs `CLOUDFRONT_BASE_URL` —
     * which is what keeps every phase-1 test and `next build` working with none
     * of the AWS configuration present. This module is server-only (checked: no
     * `"use client"` file imports it), so `process.env` is really available.
     *
     * It is `cdnBaseUrl()` rather than `imageEnv()` for a second reason: see
     * that function. The read path needs one value, not five.
     */
    const url = `${cdnBaseUrl()}/${row.cdnKey}`;
    return {
      images: {
        [widthKey(row.width)]: {
          url,
          width: row.width,
          height: row.height,
        },
      },
    };
  }

  if (!row.aicImageId) {
    throw new Error(`Artwork row ${row.id} has no aicImageId`);
  }

  /**
   * **Our own CDN once the publish script has finished this row** (M12), and the
   * museum's server until then.
   *
   * `cdn_key` is the switch, per row rather than per deploy, which is what makes
   * a 2 582-artwork publish safe to interrupt: the script writes the key only
   * after all eight variants are uploaded, so a row either has every file or
   * points at IIIF. A half-finished run shows real images throughout — never a
   * tile whose `srcset` names a file that was never written.
   */
  /**
   * **`cdnBaseUrl()` throws when `CLOUDFRONT_BASE_URL` is unset, and a
   * published row must not take the page down with it.**
   *
   * Found by review. A developer pulling the shared database after a publish run
   * has rows with a `cdn_key` and no CloudFront configuration — `.env.example`
   * carries the key but leaves it blank, since its value is a CDK output that
   * does not exist until M14 deploys — and every feed and detail page would have
   * thrown a 500 while a perfectly good IIIF URL sat one branch below.
   *
   * Falling back is right because the fallback is *correct*, not merely
   * survivable: these rows render from the museum today and did so for the whole
   * of phase 2. A misconfigured deploy is caught by the deploy, not by making
   * every reader's page fail.
   */
  const cdnBase = row.cdnKey ? tryCdnBaseUrl() : null;

  if (row.cdnKey && cdnBase) {
    const prefix = row.cdnKey;
    /**
     * **`laddersFor`, not `laddersUpTo`** — the two differ in exactly the way
     * this branch cares about, and its docblock in `widths.ts` is the
     * explanation. The publish script calls the same function, so the widths
     * advertised here are the widths that exist.
     */
    const rungs = laddersFor(row.width);
    const urlFor = (format: LadderFormat) => (width: number) =>
      `${cdnBase}/${prefix}/${width}.${format}`;

    return {
      images: imageSet(row, rungs, urlFor("webp")),
      avifImages: imageSet(row, rungs, urlFor("avif")),
    };
  }

  const imageId = row.aicImageId;
  return {
    images: imageSet(row, laddersUpTo(row.width, AIC_IIIF_WIDTHS), (width) =>
      aicIiifUrl(imageId, width),
    ),
  };
};
