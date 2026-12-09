/**
 * The URL of one image's own page, built — and taken apart — in one place.
 *
 * Ids carry a source prefix and a colon — `unsplash:fVqKjePcClo`, `aic:23004` —
 * so whether and how to encode them is not a decision to re-make at each call
 * site. A tile builds this link, the overlay builds the same one, and
 * `app/photo/[id]/page.tsx` takes it apart again; the three have to agree.
 */

const PREFIX = "/photo/";

export const photoHref = (id: string): string =>
  `${PREFIX}${encodeURIComponent(id)}`;

/**
 * The id in a photo path, or `null` when the path is not one.
 *
 * **The inverse belongs beside the thing it inverts**, and it was written out by
 * hand in the overlay the day the dialog moved into `@modal`'s layout: a
 * `startsWith("/photo/")` guard and a `slice("/photo/".length)` with its own
 * `decodeURIComponent`. A review pointed out that put the prefix literal and the
 * encoding pairing in a third place — and that a drift there is invisible,
 * because an unknown id makes the overlay's chevrons disappear, which is also
 * the legitimate answer on a cold load.
 */
export const photoIdFromPath = (pathname: string): string | null =>
  pathname.startsWith(PREFIX)
    ? decodeURIComponent(pathname.slice(PREFIX.length))
    : null;
