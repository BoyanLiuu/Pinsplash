import type { ImageSet, PhotoRow, Pin } from "@/lib/feed/pin";

import {
  AIC_IIIF_WIDTHS,
  LADDER_WIDTHS,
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
 * The two hosts a pin's image bytes can come from.
 *
 * Exported because this module calls itself "the ONE module that knows where a
 * pin's image bytes live", and the browser specs have to assert which origins a
 * page talks to. They each had their own copy; when M12 moves artworks to our
 * own CDN — a change to one branch of one function, which is this module's whole
 * reason for existing — those copies would have failed, inside the image path,
 * pointing at the image path, for a change that was meant to be one branch.
 */
export const UNSPLASH_ORIGIN = "https://images.unsplash.com";
export const AIC_ORIGIN = "https://www.artic.edu";

/**
 * One row's ladder, from the widths a source serves and how it spells a URL.
 *
 * The two sources differ only in those two things: the widths they will answer,
 * and the shape of the URL. Everything else — capping the ladder at the native
 * width, the `236x` keys, each rung's real height — is the same for both, and it
 * is the part that has to stay identical or `srcset` picks from wrong numbers.
 * So it lives here once rather than in two near-copies that can drift.
 */
const imageSet = (
  row: PhotoRow,
  widths: readonly number[],
  urlFor: (width: number) => string,
): ImageSet => {
  const images: ImageSet = {};
  for (const width of laddersUpTo(row.width, widths)) {
    images[widthKey(width)] = {
      width,
      height: variantHeight(width, row.width, row.height),
      url: urlFor(width),
    };
  }
  return images;
};

/**
 * Unsplash's CDN, which builds any width on request from the URL's parameters.
 *
 * `auto=format` lets their CDN answer AVIF or WebP from the browser's `Accept`
 * header, which is why an Unsplash pin needs no `avifImages`. `fit=max` scales
 * down without cropping, so the variant keeps the native aspect ratio the
 * masonry layout has already reserved a box for.
 */
const unsplashUrl = (baseUrl: string, width: number): string => {
  const url = new URL(baseUrl);
  url.searchParams.set("w", String(width));
  url.searchParams.set("auto", "format");
  url.searchParams.set("fit", "max");
  url.searchParams.set("q", "80");
  return url.toString();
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
 */
export const resolveImages = (
  row: PhotoRow,
): Pick<Pin, "images" | "avifImages"> => {
  if (row.source === "unsplash") {
    if (!row.unsplashBaseUrl) {
      throw new Error(`Unsplash row ${row.id} has no unsplashBaseUrl`);
    }
    const baseUrl = row.unsplashBaseUrl;
    return {
      images: imageSet(row, LADDER_WIDTHS, (width) =>
        unsplashUrl(baseUrl, width),
      ),
    };
  }

  if (!row.aicImageId) {
    throw new Error(`Artwork row ${row.id} has no aicImageId`);
  }
  // M12 adds the `cdnKey` branch here, which serves our own pre-built ladder in
  // WebP and AVIF. Until then — and for any artwork the publish script has not
  // finished — the museum's server answers, so a half-finished publish shows a
  // real image rather than a broken one.
  const imageId = row.aicImageId;
  return {
    images: imageSet(row, AIC_IIIF_WIDTHS, (width) =>
      aicIiifUrl(imageId, width),
    ),
  };
};
