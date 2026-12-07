/**
 * The URL of one image's own page, built in one place.
 *
 * Ids carry a source prefix and a colon — `unsplash:fVqKjePcClo`, `aic:23004` —
 * so whether and how to encode them is not a decision to re-make at each call
 * site. A tile builds this link, M8's overlay builds the same one, and
 * `app/photo/[id]/page.tsx` takes it apart again; the three have to agree.
 */
export const photoHref = (id: string): string =>
  `/photo/${encodeURIComponent(id)}`;
