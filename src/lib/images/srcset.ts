import type { ImageSet, ImageVariant } from "@/lib/feed/pin";

/**
 * A pin's `images` map as the two attributes an `<img>` needs.
 *
 * `srcset` is the list of rungs with their real widths, and `src` is what a
 * browser that ignores `srcset` downloads. Both come from the same map in one
 * place, because a `src` that is not also in the `srcset` is a variant the
 * browser may download *in addition* to the one it picked.
 */

/**
 * The rungs of one pin's ladder, widest last.
 *
 * Exported since 8 December for the download control, which wants the largest —
 * and which must take it from the same ordering the `srcset` is built from, or
 * a download could fetch a width the browser never offered.
 */
export const rungs = (images: ImageSet): ImageVariant[] =>
  Object.values(images).sort((a, b) => a.width - b.width);

/*
 * On the `w` descriptor in `srcSet` below: it is a promise about the *file*, not
 * about layout — the browser combines it with `sizes` and the device pixel ratio
 * to choose. A rung whose stated width is not the width the file comes back at
 * makes that choice on a wrong number, which is why `laddersUpTo` caps the
 * ladder at the image's own width rather than declaring widths the source will
 * not serve.
 */

/**
 * One ladder as a `srcset` string.
 *
 * Split out at M12 for `<picture>`'s AVIF `<source>`, which needs this and none
 * of `imageAttrs`'s other three values — it has no `src` of its own, and the
 * intrinsic ratio comes from the `<img>` whichever source wins. Shared rather
 * than copied so both formats describe their rungs identically: a `w` descriptor
 * that disagreed between the two would make the browser choose the AVIF rung on
 * the WebP's numbers.
 */
export const srcSetOf = (images: ImageSet): string =>
  rungs(images)
    .map((variant) => `${variant.url} ${variant.width}w`)
    .join(", ");

/**
 * Every attribute an `<img>` or a preload takes from a pin's ladder, together.
 *
 * One function because the four values are only correct *as a set*: `src` must
 * be one of the `srcSet` rungs, or the browser may download it **in addition**
 * to the one it chose, and `width`/`height` must be that same rung's real pixel
 * size or the intrinsic ratio disagrees with the box the layout reserved. The
 * tile and the preload both used to assemble them from two exports, which left
 * that invariant to a comment.
 *
 * `src` is the **narrowest** rung, not the widest. Every browser this app
 * targets supports `srcset`, so `src` is reached only by something very old or
 * a tool that strips attributes — and there a soft image is a better failure
 * than a 1080 px download on a phone.
 */
export const imageAttrs = (
  images: ImageSet,
): { src: string; srcSet: string; width: number; height: number } => {
  const ladder = rungs(images);
  if (ladder.length === 0) {
    throw new Error("a pin reached the tile with no image variants");
  }
  const fallback: ImageVariant = ladder[0];
  return {
    src: fallback.url,
    srcSet: srcSetOf(images),
    width: fallback.width,
    height: fallback.height,
  };
};

/** Every URL a pin could be asked for, which is what the browser specs route on. */
export const variantUrls = (images: ImageSet): string[] =>
  rungs(images).map((variant) => variant.url);
