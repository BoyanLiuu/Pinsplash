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
 * **Nothing rendered depends on this value at M5** — it sets how many pins the
 * *next* page asks for, which is a URL, not markup. So the server snapshot below
 * can be the base count without risking a hydration mismatch. M6 is where the
 * column count starts deciding what is mounted, and it will need more care.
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
