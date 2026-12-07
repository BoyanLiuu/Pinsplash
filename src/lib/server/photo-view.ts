import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import type { Pin } from "@/lib/feed/pin";
import { getFeedPage, getPin } from "@/lib/server/feed-service";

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
 */
export type PhotoView = { pin: Pin; related: Pin[] };

export const getPhotoView = async (
  pinId: string,
): Promise<PhotoView | null> => {
  const pin = await getPin(pinId);
  if (!pin) return null;

  const related = await getFeedPage(
    { kind: "related", relatedTo: pinId },
    null,
    FIRST_PAGE_SIZE,
  );
  return { pin, related: related.pins };
};
