"use client";

import type { Pin } from "@/lib/feed/pin";
import { useMemo } from "react";

import { openedFrom } from "@/lib/feed/opened-from";

/**
 * Record the wall's order when a reader opens something from it.
 *
 * **On the wall, not on each tile.** One handler per wall rather than forty,
 * and it fires on the way to the detail rather than on every render — the list
 * only matters once a photograph is actually being opened.
 *
 * `onClickCapture` so it runs before the link navigates, and so it does not
 * depend on the click reaching this element: the tile's link is stretched over
 * the whole tile and stops propagation in places.
 *
 * Only the client walls use this. The related wall inside the overlay
 * deliberately does not: its images are a different list, so clicking one
 * should *not* redefine what prev and next mean — `useNeighbours` returns
 * nothing for an id outside the remembered order, which is the honest answer.
 */
export const RememberOpenedFrom = ({
  pins,
  children,
}: {
  pins: readonly Pin[];
  children: React.ReactNode;
}) => {
  /**
   * The ids, rebuilt when a page is appended rather than on every press.
   *
   * This wrapper spans the whole wall, so the handler fires for Like, Save,
   * Download and Retry too — and `pins` is the *accumulated* feed, not the
   * mounted window, so after a few pages each press was allocating several
   * hundred strings and notifying every listener. A review measured it. `pins`
   * keeps its identity across renders, which is what makes the dependency work.
   */
  const ids = useMemo(() => pins.map((pin) => pin.id), [pins]);

  return (
    <div
      onClickCapture={() => openedFrom.remember(ids)}
      // Not a focus or keyboard handler as well: Enter on a tile's link fires a
      // click, so this already covers the keyboard.
    >
      {children}
    </div>
  );
};
