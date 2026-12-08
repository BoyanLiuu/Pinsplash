"use client";

import { useEffect } from "react";

import { recordViewed } from "@/lib/collections/viewed";

/**
 * Remember that this device opened a photograph (`impeccable/ux-28`).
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
    recordViewed(pinId);
  }, [pinId]);

  return null;
};
