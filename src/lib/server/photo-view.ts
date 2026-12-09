import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import type { Pin } from "@/lib/feed/pin";
import type { PinCounts } from "@/lib/counts/schema";
import { getFeedPage, getPinWithCounts } from "@/lib/server/feed-service";

/**
 * Everything one photo's view needs, for both routes that render it.
 *
 * **Two routes, one load.** The cold page and the intercepted overlay were each
 * decoding the id, calling `getPin`, and then running a byte-identical
 * `getFeedPage({ kind: "related", relatedTo }, null, FIRST_PAGE_SIZE)`. Both
 * files claim in their own comments to show "the same thing"; below the
 * component they were two implementations, and `deep-link.spec.ts` compares only
 * the heading — so a different related page size or a different ranking in one
 * of them would have passed.
 *
 * `null` for a pin the library does not hold, which each route renders its own
 * way: a page offers the feed, the overlay already has it behind the panel.
 *
 * **`counts` arrives in the pin's own query** (M10b). Neither photo route is
 * cached — both read `params` — so the figures are current without a second
 * round trip and without anything going stale. The 8 December assumption that
 * view counts would be expensive was wrong, and it was wrong because it assumed
 * this payload was cached like the feed's.
 */
export type PhotoView = { pin: Pin; related: Pin[]; counts: PinCounts };

export const getPhotoView = async (
  pinId: string,
): Promise<PhotoView | null> => {
  const found = await getPinWithCounts(pinId);
  if (!found) return null;

  const related = await getFeedPage(
    { kind: "related", relatedTo: pinId },
    null,
    FIRST_PAGE_SIZE,
  );
  return { pin: found.pin, related: related.pins, counts: found.counts };
};
