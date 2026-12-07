"use client";

import { useSyncExternalStore } from "react";

import {
  BASE_COLUMNS,
  COLUMN_BREAKPOINTS,
  columnsForMatches,
} from "@/lib/masonry/breakpoints";
import type { ColumnCount } from "@/lib/masonry/breakpoints";

/**
 * How many columns are on screen, asked of the stylesheet's own media queries.
 *
 * **Not `columnsForViewport(window.innerWidth)`.** `innerWidth` includes the
 * scrollbar in some browsers and a media query does not, so the two can land
 * either side of a breakpoint — and a client one column out of step with the
 * stylesheet is M3's whole failure mode. Asking `matchMedia` the same questions
 * the stylesheet asks makes disagreement impossible. This is the use
 * `columnsForMatches` was kept for when M3 deleted its first caller.
 *
 * A `change` event fires only when a boundary is actually crossed, so dragging a
 * window from 1200 px to 1300 px costs nothing and a re-render happens exactly
 * once per crossing. That is what removes the need for §6.1's assumed 150 ms
 * resize debounce.
 *
 * **At M6 this decides what is mounted**, not just what the next page asks for.
 * The server snapshot below is still `BASE_COLUMNS`, which means the first
 * client value is a *correction* rather than a change — so `useResizeAnchor`
 * deliberately ignores it, because restoring a scroll position read against the
 * 2-column layout would throw a reader who reloaded deep in the feed. The
 * snapshot stays safe for markup for the M5 reason: the first paint's four
 * layouts are chosen by CSS, not by this hook.
 */

/**
 * The breakpoint media queries, created once.
 *
 * Module-level state is safe because nothing here runs on the server: both
 * functions below are reached only through `useSyncExternalStore`, which uses
 * the server snapshot during SSR.
 */
let columnMediaLists: MediaQueryList[] | null = null;

const columnMedia = (): MediaQueryList[] =>
  (columnMediaLists ??= COLUMN_BREAKPOINTS.map((breakpoint) =>
    window.matchMedia(`(min-width: ${breakpoint.minWidth}px)`),
  ));

const subscribe = (onChange: () => void): (() => void) => {
  const lists = columnMedia();
  for (const list of lists) list.addEventListener("change", onChange);
  return () => {
    for (const list of lists) list.removeEventListener("change", onChange);
  };
};

const snapshot = (): ColumnCount =>
  columnsForMatches(columnMedia().map((list) => list.matches));

/** The server has no screen; see the note above on why this is safe. */
const serverSnapshot = (): ColumnCount => BASE_COLUMNS;

export const useColumnCount = (): ColumnCount =>
  useSyncExternalStore(subscribe, snapshot, serverSnapshot);
