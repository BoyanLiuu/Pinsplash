"use client";

import { useRouter } from "next/navigation";

import { FEED_WALL } from "@/components/masonry";
import { photoHref } from "@/lib/feed/photo-href";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The detail view drawn over the still-mounted feed (`ux-7`).
 *
 * **The feed never unmounts**, which is the whole reason this is an intercepted
 * route rather than a navigation: the wall keeps its scroll position, its loaded
 * pages and its window, so closing the overlay restores nothing — there is
 * nothing to restore. `overlay-return.spec.ts` is the assertion that no feed
 * request is made across an open-and-close.
 *
 * **Closing is `router.back()`**, not a state flag. The overlay's existence *is*
 * the URL: it was opened by a navigation to `/photo/[id]`, so the way out is the
 * inverse of the way in, and Back, Escape and the close button are then the same
 * operation rather than three that can disagree. A `useState(true)` here would
 * leave the URL at the photo with no overlay on screen.
 *
 * **Focus returns to the tile that opened it**, found by pin id. shadcn's
 * `Dialog` restores focus to whatever was focused when it opened, which is
 * usually that tile already — but not when the reader arrived by keyboard from
 * somewhere else, and not when the window moved while the overlay was open. So
 * the tile is focused explicitly, and `onCloseAutoFocus` is prevented so the two
 * do not fight.
 */
export const PhotoOverlay = ({
  pinId,
  title,
  children,
}: {
  /** The pin this overlay is showing, so its tile can be found again. */
  pinId: string;
  /** The dialog's accessible name — a dialog without one announces as "dialog". */
  title: string;
  children: React.ReactNode;
}) => {
  const router = useRouter();

  /**
   * Close once per opening, without keeping a flag.
   *
   * **Why not a flag: it wedged, and the bug was mine twice over.** The first
   * version kept a `closing` ref so a second Escape could not call
   * `router.back()` twice — going back two entries drops the reader out of the
   * feed — and reset it in a mount effect. A review called that effect a no-op
   * and I removed it; measured afterwards, the overlay could then be closed
   * *exactly once per page load*: this component is not remounted between
   * openings (Next keeps the slot's instance), so the flag stayed true and every
   * later Escape did nothing at all.
   *
   * The URL is the honest state, and it needs no resetting. The overlay exists
   * because the path is this photo's, so "already closing" is just "the path has
   * moved on". A second Escape finds a different path and does nothing; opening
   * the same photo again sets the path back and closing works, which is the case
   * the flag got wrong.
   */
  const close = () => {
    if (window.location.pathname !== photoHref(pinId)) return;
    router.back();
  };

  // Scoped to the live document rather than `document.querySelector` alone:
  // after a client-side navigation Next retains the outgoing page's DOM, so an
  // id or attribute can match twice (`feed-wall.tsx` and `current-topic-tab.tsx`
  // have the measurements). `:not([hidden])` is not enough — the retained tree
  // has no box, so the visible one is the one with an offset parent.
  /**
   * Focus something, and **report whether it worked** rather than whether it
   * looked likely to.
   *
   * `focus()` on an element inside a hidden subtree silently does nothing, so
   * "I found an element" and "focus moved" are different facts — and this has to
   * deal with hidden elements, because Next retains the outgoing route's DOM
   * after a client navigation and the same pin or the same wall can match twice.
   * An earlier version filtered on `offsetParent` for the tile and then, two
   * lines later, took the *first* `[data-wall="feed"]` match with no check at
   * all: a review found that after a topic or search navigation that can be the
   * retained, boxless wall, so this returned `true`, Radix's own restore was
   * prevented, and focus landed on `<body>` — the exact failure the focus spec
   * exists to prevent. Asking `document.activeElement` cannot lie.
   */
  const focused = (element: HTMLElement | null): boolean => {
    if (!element) return false;
    element.focus();
    return document.activeElement === element;
  };

  const focusTile = (): boolean => {
    // `.tile-link` by class, which is the name this project owns — `helpers/
    // wall.ts` makes the same point: an overlay may well put another anchor in
    // a tile.
    const tiles = document.querySelectorAll<HTMLElement>(
      `[data-pin-id="${CSS.escape(pinId)}"] .tile-link`,
    );
    for (const tile of tiles) {
      if (focused(tile)) return true;
    }

    /**
     * **The tile may not exist any more, and then focus must still land
     * somewhere.** The feed mounts a window of about forty tiles (M6), so a
     * reader who scrolls while the overlay is open can close it with the pin
     * they opened no longer in the DOM. Reproduced by a review: focus went to
     * `<body>`, which is the exact failure `overlay-focus.spec.ts` exists to
     * prevent — the next Tab starts from the top of the page.
     *
     * The wall itself is the fallback: it is focusable for this purpose, it is
     * where the reader is looking, and Tab from there continues into the feed
     * rather than restarting at the skip link.
     */
    // Every matching wall, for the same reason: the first in document order may
    // be the retained one.
    for (const feed of document.querySelectorAll<HTMLElement>(
      `[data-wall="${FEED_WALL}"]`,
    )) {
      if (focused(feed)) return true;
    }
    return false;
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        // The panel, not a centred card: the detail view is a page's worth of
        // content with a related wall under it, so it scrolls inside itself and
        // fills most of the screen — which is what the prototype shows.
        // The panel supplies the horizontal padding, because `PhotoDetail` has
        // none of its own — on the cold page `AppShell`'s `<main>` supplies it
        // instead, and a component that padded itself would be inset twice
        // there.
        //
        // **Both `max-w-6xl` classes are needed**, which reads like a mistake:
        // the unprefixed one replaces shadcn's own `max-w-[calc(100%-2rem)]` and
        // the `sm:` one beats its `sm:max-w-lg`, and `tailwind-merge` keeps the
        // last of each. Measured: the panel is `min(96vw, 1152px)` at 1600, 900
        // and 500 px, which is what `OVERLAY_TILE_SIZES` promises the browser.
        className="h-[92vh] w-[96vw] max-w-6xl gap-0 overflow-y-auto px-[var(--pad)] py-0 sm:max-w-6xl"
        onCloseAutoFocus={(event) => {
          /**
           * **On the next frame, not in this handler.**
           *
           * Focusing synchronously here passed and then failed 2 runs in 15
           * under parallel load, which is the worst kind of green. The reason is
           * a race rather than a flake: the feed re-renders as the overlay goes
           * away — the pin that was held mounted because it had focus is no
           * longer focused — so a tile focused inside this handler can be
           * unmounted a moment later, and focus falls to `<body>`. A frame later
           * the wall has settled and the answer is stable.
           *
           * Radix's own restore is always prevented, because it would land in
           * the same race and we would be fighting it for one frame. The
           * fallback inside `focusTile` is what guarantees focus lands
           * somewhere: the wall is always mounted.
           */
          event.preventDefault();
          focusTile();

          // And again next frame **only if something took it back**. Focusing
          // synchronously is what the reader needs — it is the same tick as the
          // close, so no frame is painted with focus adrift — but it was
          // measured failing 2 runs in 15 under parallel load: the feed
          // re-renders as the overlay goes away, and whatever Radix's focus
          // scope does on unmount can land after this handler. Re-asserting
          // costs nothing when focus is already right, and the `body` check is
          // what keeps it from stealing focus the reader has since moved
          // themselves.
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) focusTile();
          });
        }}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">
          The full image, its credit, and related photographs.
        </DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
};
