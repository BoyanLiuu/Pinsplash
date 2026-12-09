"use client";

import { useSyncExternalStore } from "react";

/**
 * The ordered list a photograph was opened from, so the overlay can step
 * through it (`ux-7`'s prev/next, product doc capability 3).
 *
 * **The overlay cannot work this out for itself.** It is an intercepted route
 * rendered into a parallel slot, so it knows one id and nothing about where
 * that id sits — and "the current result set" is a property of the wall the
 * reader clicked, which might be the feed, a topic tab, a search, a board or
 * `/likes`. The tile knows; the overlay does not. So the tile records it.
 *
 * **Memory, not the URL.** A list of forty ids will not go in a query string,
 * and putting an index there would be a lie the moment a page is appended —
 * M6's whole argument for tracking the focused tile *by id* rather than by
 * position. A cold load has no list, which is correct: prev/next is an
 * affordance of the wall you came from, and someone arriving on a shared link
 * has no wall.
 *
 * Deliberately the same shape as a device store (`subscribe`/`snapshot`/
 * `serverSnapshot`) so it reads through `useSyncExternalStore` with the `null`
 * discipline every other list in this app already follows.
 */

/** The ids in the order the wall showed them, or `null` before any wall has. */
let order: readonly string[] | null = null;
const listeners = new Set<() => void>();

export const openedFrom = {
  subscribe: (onChange: () => void) => {
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  },

  snapshot: () => order,

  /** `null` on the server, which has no idea which wall a reader was looking at. */
  serverSnapshot: (): null => null,

  /**
   * Record the wall's current order.
   *
   * Called by a tile on its way to the detail, not on every render: the list is
   * only needed once a photograph is actually being opened, and writing it per
   * render would notify every mounted tile forty times a page.
   */
  remember: (ids: readonly string[]) => {
    order = ids;
    for (const listener of listeners) listener();
  },
};

export type Neighbours = {
  previous: string | null;
  next: string | null;
  /** 1-based, for "4 / 60". `null` when this id is not in the remembered list. */
  position: number | null;
  total: number;
};

/**
 * Where a photograph sits in the list it was opened from.
 *
 * Everything is `null` when there is no list, or when the id is not in it —
 * which happens on a cold load, after a reload, and when the reader has
 * clicked through to a *related* image, whose neighbours are not the ones they
 * were browsing. Returning nothing is right there: inventing neighbours from a
 * list this photograph is not part of would move the reader somewhere they
 * never asked to go.
 */
export const useNeighbours = (pinId: string): Neighbours => {
  const ids = useSyncExternalStore(
    openedFrom.subscribe,
    openedFrom.snapshot,
    openedFrom.serverSnapshot,
  );

  if (ids === null)
    return { previous: null, next: null, position: null, total: 0 };

  const at = ids.indexOf(pinId);
  if (at === -1) {
    return { previous: null, next: null, position: null, total: ids.length };
  }

  return {
    previous: at > 0 ? ids[at - 1] : null,
    next: at < ids.length - 1 ? ids[at + 1] : null,
    position: at + 1,
    total: ids.length,
  };
};
