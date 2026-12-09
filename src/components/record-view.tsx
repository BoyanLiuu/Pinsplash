"use client";

import { useEffect } from "react";

import { recordViewed } from "@/lib/collections/viewed";
import { reportCount } from "@/lib/counts/report";

/**
 * Remember that this device opened a photograph (`impeccable/ux-28`), and count
 * it once (M10b).
 *
 * **Rendered by the detail view, not by the tile that was clicked** — the same
 * argument `record-search.tsx` makes for recent searches, and the same bug
 * avoided: a tile's click handler never sees a photo opened from a shared link,
 * a new tab, or the related wall, so the list would have quietly held only the
 * subset that came from the feed.
 *
 * Both routes render `PhotoDetail`, so both count, and the effect is keyed on
 * the id — opening a second photo inside the overlay records that one too.
 */
export const RecordView = ({ pinId }: { pinId: string }) => {
  useEffect(() => {
    /**
     * **`isNew` comes from `recordViewed`, which is the only thing that can say
     * so.** This used to ask the store first and then write — correct, and a
     * trap, because the write *moves* a repeat to the front and destroys the
     * evidence. A review pushed the question down into the store's own function,
     * where the `filter` was computing it anyway; there is now no order for a
     * caller to get wrong.
     *
     * **Suppression outlives the session, and that is stronger than M10b
     * planned.** The list is `localStorage` capped at 40, so a reader who comes
     * back next week and re-opens something still in it is not counted again.
     * The plan said "a repeat view in one session"; this is the mechanism it
     * named, and the stronger reading matches what the number is for — roughly
     * how many people have looked at this, not how many times a page rendered.
     *
     * What it is really there for is Back and Forward. Without it a reader
     * stepping through the overlay and back again inflates a count faster than
     * readers do, which is the only inflation that would otherwise happen every
     * day.
     */
    const { isNew } = recordViewed(pinId);
    if (isNew) reportCount({ pinId, counter: "views" });
  }, [pinId]);

  return null;
};
