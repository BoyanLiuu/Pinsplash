"use client";

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

import { columnWidth } from "./breakpoints";
import type { ColumnCount } from "./breakpoints";
import type { Layout } from "./compute-layout";
import { perFrame } from "./per-frame";
import type { FrameScheduler } from "./per-frame";
import { anchorAt, scrollToAnchor } from "./resize-anchor";

/**
 * Keep the reader's place across any change of width (ARCHITECTURE §6.1).
 *
 * §6.1 says resizing inside one column count "changes no placement at all, only
 * `w`", and that is true — in *units*. In pixels every tile scales, so the
 * content under a fixed `scrollY` is different afterwards: measured, a reader
 * 4,000 px down at 1200 px wide is looking at a different part of the feed after
 * a drag to 1100 px, with no breakpoint crossed. So this anchors on any width
 * change, not only on a column-count change.
 *
 * **One path, driven by React.** The first version had two — a `resize` listener
 * for width-only changes and a layout effect for breakpoint crossings — and a
 * review found three bugs living in the seam: the listener decided "did a
 * breakpoint cross" with `columnsForViewport`, which `breakpoints.ts` declares
 * test-only precisely because it can disagree with `matchMedia` by the width of
 * a scrollbar; an early return skipped a bookkeeping assignment and could freeze
 * anchor recording permanently; and a height-only resize fired a restore, which
 * on a phone is a `scrollTo` mid-fling. Taking the width as *state* removes the
 * seam: any width change re-renders, so one layout effect sees the current
 * width, the current column count and the matching layout together.
 *
 * **Nothing measures the DOM on scroll.** The second version read the
 * container's rect in the scroll handler, and a trace said what that costs:
 * every one of 80 `Layout` events in a 100-frame scroll was *forced*, all from
 * that one `getBoundingClientRect`, because React commits the window change
 * after the frame's rendering step and leaves layout dirty — so the next frame's
 * scroll handler pays the flush, on the critical path. **0.55-0.84 ms per frame,
 * about 30% of the frame's main-thread cost**; removing it took the frame from
 * 2,284 µs to 1,387 µs.
 *
 * It is not needed: the anchor is only *consumed* when the width changes, and at
 * that moment everything required is already known — `window.scrollY`, which is
 * a scalar read that forces nothing, plus the container's offset and unit
 * recorded at the last width change, when a flush was being paid anyway.
 */
/**
 * The viewport's width, as state.
 *
 * Only the width, because only the width moves a tile: the layout is
 * proportional, so a height change — a mobile URL bar collapsing — must not
 * trigger anything.
 *
 * `subscribe` and both snapshots are module-level. Inside the hook they are new
 * identities every render, and `useSyncExternalStore` re-runs its subscription
 * whenever `subscribe` changes — which on this component is several times per
 * scroll, each one removing and re-adding the listener and cancelling any
 * pending frame. `use-column-count.ts` hoists its subscription for the same
 * reason.
 */
let widthFrame: FrameScheduler | null = null;
const widthListeners = new Set<() => void>();

const subscribeWidth = (onChange: () => void) => {
  widthListeners.add(onChange);
  if (!widthFrame) {
    widthFrame = perFrame(() => {
      for (const listener of widthListeners) listener();
    });
    window.addEventListener("resize", widthFrame.schedule, { passive: true });
  }
  return () => {
    widthListeners.delete(onChange);
  };
};

const currentWidth = () => window.innerWidth;
/** `0` on the server, where there is no viewport and nothing to anchor. */
const serverWidth = () => 0;

export const useResizeAnchor = ({
  layout,
  columns,
  container,
}: {
  layout: Layout;
  columns: ColumnCount;
  container: React.RefObject<HTMLElement | null>;
}) => {
  const width = useSyncExternalStore(subscribeWidth, currentWidth, serverWidth);

  /** The reader's scroll position, kept fresh without touching layout. */
  const scrollY = useRef(0);

  /**
   * The geometry and layout the current scroll position should be read against.
   *
   * `null` until the first browser render — which is what stops the hydration
   * correction from being treated as a resize. `useColumnCount` returns
   * `BASE_COLUMNS` during SSR because the server has no screen, so the first
   * real value is a *correction*, not a change, and restoring from an anchor
   * read against the 2-column layout would jump a reader who reloaded while
   * scrolled into the feed.
   */
  const recordedFor = useRef<{
    width: number;
    columns: ColumnCount;
    layout: Layout;
    containerTop: number;
    unit: number;
  } | null>(null);

  const restore = useEffectEvent(() => {
    const element = container.current;
    const against = recordedFor.current;
    if (!element || !against) return;

    const anchor = anchorAt(
      against.layout,
      (scrollY.current - against.containerTop) / against.unit,
    );
    if (!anchor) return;

    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return;
    window.scrollTo({
      top: scrollToAnchor(layout, anchor, {
        columns,
        containerWidth: rect.width,
        containerTop: rect.top + window.scrollY,
      }),
      behavior: "instant",
    });
  });

  useEffect(() => {
    // A scalar read. No `getBoundingClientRect`, so nothing is forced and this
    // costs the same whether the reader is at tile 1 or tile 2,000.
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    const element = container.current;
    const against = recordedFor.current;
    const changed =
      against && (against.width !== width || against.columns !== columns);

    // Restore *before* re-recording, so the anchor is read against the geometry
    // the reader was actually looking at.
    if (changed) restore();

    if (!element) return;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return;
    // **Always updated**, whether or not a restore happened. An early return
    // that skipped this froze recording for the rest of the session, so the next
    // breakpoint crossing had no anchor at all.
    recordedFor.current = {
      width,
      columns,
      layout,
      containerTop: rect.top + window.scrollY,
      unit: columnWidth(rect.width, columns),
    };
  }, [width, columns, layout, container]);
};
