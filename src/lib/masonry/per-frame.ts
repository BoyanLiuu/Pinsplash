/**
 * Coalesce a callback to at most one call per animation frame.
 *
 * Both of the wall's listeners need exactly this and had their own copy: the
 * window range measures on scroll, the resize anchor reads the width on resize,
 * and in both cases the event can fire several times between paints while the
 * answer cannot change more than once a frame.
 *
 * It is deliberately not a hook. `useResizeAnchor` needs one instance *shared by
 * every subscriber* at module level, and `useWindowRange` needs one per
 * component in a ref — a hook would force the second shape on the first, which
 * is the bug `use-resize-anchor.ts` documents: a new `subscribe` identity each
 * render made `useSyncExternalStore` tear the listener down and back up several
 * times per scroll.
 *
 * `cancel` is for unmount. A frame left pending would fire into a component
 * that no longer exists — harmless for a state setter React ignores, but it also
 * keeps the whole closure alive until the next paint.
 */
export type FrameScheduler = {
  /** Request a call on the next frame, unless one is already requested. */
  schedule: () => void;
  /** Drop any pending call. */
  cancel: () => void;
};

export const perFrame = (run: () => void): FrameScheduler => {
  let frame = 0;
  return {
    schedule: () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        run();
      });
    },
    cancel: () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
};
