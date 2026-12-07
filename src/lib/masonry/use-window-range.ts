"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { columnWidth } from "./breakpoints";
import type { ColumnCount } from "./breakpoints";
import type { Layout } from "./compute-layout";
import { findWindow } from "./find-window";
import type { WindowRange } from "./find-window";
import { perFrame } from "./per-frame";
import type { FrameScheduler } from "./per-frame";

/**
 * Which tiles to mount, kept in step with the scroll (ARCHITECTURE §6.2).
 *
 * The only thing read from the DOM is **one rectangle per frame**: the masonry
 * container's position relative to the viewport. Everything else — which tiles
 * that implies, how tall they are, where they sit — comes from the layout, which
 * was computed without measuring anything (N1). That one read is what tells us
 * how far the reader has scrolled *into the wall*, as opposed to into the page,
 * and it is cheaper and more robust than tracking the chrome above it.
 *
 * Work per frame is a `getBoundingClientRect`, a binary search and a comparison.
 * State is only set when the window actually changes, so a scroll inside one
 * tile's worth of movement costs no render at all.
 */

/**
 * Half a viewport above and below, as §6.2 specifies.
 *
 * It is the dial between DOM size and the chance of reaching un-mounted space
 * during a fast flick. M13 tunes it against the reference's figures — about 40
 * tiles mounted on desktop, 10–20 on a phone — and `dom-budget.spec.ts` is what
 * fails if it grows.
 */
export const OVERSCAN_VIEWPORTS = 0.5;

export const useWindowRange = ({
  layout,
  columns,
  container,
}: {
  layout: Layout;
  columns: ColumnCount;
  container: React.RefObject<HTMLElement | null>;
}): WindowRange | null => {
  // `null` until the first measurement, which is how the caller knows to mount
  // everything: before the first frame there is no viewport to window against,
  // and guessing one would unmount tiles the server correctly rendered.
  const [range, setRange] = useState<WindowRange | null>(null);

  // The layout changes when a page is appended, and `columns` when a breakpoint
  // is crossed. `useEffectEvent` keeps the scroll listener stable across both
  // while still seeing the current values — a listener re-attached on every
  // append would be re-attached while the reader is scrolling fastest.
  const measure = useEffectEvent(() => {
    const element = container.current;
    if (!element) return;

    const rect = element.getBoundingClientRect();
    const width = rect.width;
    if (width === 0) return;

    const unit = columnWidth(width, columns);
    // `-rect.top` is how far the wall's top is above the viewport's top, so the
    // visible band in units starts there and runs one viewport further.
    const top = -rect.top / unit;
    const bottom = (window.innerHeight - rect.top) / unit;
    const overscan = (window.innerHeight * OVERSCAN_VIEWPORTS) / unit;

    const next = findWindow(layout.placements, { top, bottom, overscan });
    setRange((previous) =>
      previous && previous.start === next.start && previous.end === next.end
        ? previous
        : next,
    );
  });

  /**
   * The frame-coalesced measurement, created once per mount.
   *
   * A ref rather than module state: unlike the resize anchor's shared width
   * subscription, each wall measures its own container. `perFrame` is also how
   * the *first* measurement happens — calling `measure()` straight from an
   * effect body sets state synchronously during the commit, which React's lint
   * rule flags as a cascading render, correctly. One frame of everything-mounted
   * is the right cost, and it is the state the server rendered anyway.
   */
  const scheduler = useRef<FrameScheduler | null>(null);
  const schedule = useEffectEvent(() => {
    scheduler.current ??= perFrame(() => measure());
    scheduler.current.schedule();
  });

  useEffect(() => {
    const onChange = () => schedule();
    window.addEventListener("scroll", onChange, { passive: true });
    window.addEventListener("resize", onChange, { passive: true });
    return () => {
      window.removeEventListener("scroll", onChange);
      window.removeEventListener("resize", onChange);
      scheduler.current?.cancel();
    };
  }, []);

  // Measure on mount, and re-measure when the wall itself changes: a new page
  // extends it, and a new column count re-deals it. Without this the window is
  // one scroll event stale after every append, which on a feed appended at the
  // bottom is exactly where the reader is looking.
  //
  // This covers mount too, so the listener effect above does not also call
  // `schedule()` — it did, and the two calls coalesced into one frame anyway,
  // leaving a line that looked load-bearing and was not.
  useEffect(() => {
    schedule();
  }, [layout, columns]);

  return range;
};
