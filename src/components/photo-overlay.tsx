"use client";

import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { FEED_WALL } from "@/components/masonry";
import { PhotoNav } from "@/components/photo-nav";
import { photoIdFromPath } from "@/lib/feed/photo-href";
import { Dialog, DialogContent } from "@/components/ui/dialog";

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
export const PhotoOverlay = ({ children }: { children: React.ReactNode }) => {
  const router = useRouter();

  /**
   * The photograph the dialog is showing, kept for the handlers rather than
   * read during render.
   *
   * **Because reading it here put `children` inside a `Suspense` boundary**, and
   * Next said so: under `cacheComponents` the segment hook is URL data, so this
   * component suspended, so the fallback replaced the page segment — and the dev
   * overlay reported "could not validate that a segment in your UI has instant
   * navigation. This segment was dropped from rendering." Which was true: the
   * only thing that needed the id *while rendering* was the pair of chevrons, and
   * they are a sibling of the content, not its wrapper.
   *
   * A ref and not state because nothing renders it: `close` and `focusTile` are
   * event handlers. Written by `OverlayNav` below, which is the piece that does
   * ask the router — inside its own boundary, where suspending costs nothing.
   *
   * `focusTile` cannot read the path instead, which was the first thing I tried:
   * by the time Radix runs `onCloseAutoFocus`, `router.back()` has already been
   * called and the URL may or may not have moved yet. The ref is the photograph
   * that *was* open, which is the one whose tile should get focus back.
   */
  const openPinRef = useRef<string | null>(null);

  /**
   * Whether a photograph is actually on screen.
   *
   * **The slot outlives the URL, and that is a real bug this guards.** Next keeps
   * a parallel slot's last render across a soft navigation *away* from it —
   * `default.tsx` is used when the slot has no state, which means a hard load, not
   * a click. So following a tag chip out of the overlay left the reader on
   * `/topic/cities` with the photograph still over it (Boyan, 9 December 2026,
   * with a screenshot; reproduced and measured).
   *
   * There was a `pathname.startsWith("/photo/")` guard that covered this, back
   * when the dialog was in the slot's own layout. Two reviews called it a
   * belt-and-braces special case and one of them warned it might not be — the
   * warning was right, and I removed it anyway. It is back as the dialog's `open`,
   * which is where it belongs: the overlay is open exactly while the URL names a
   * photograph.
   *
   * Reported by `PhotoPathWatch`, because asking the router is URL data and that
   * read has to stay inside its own boundary rather than wrapping `children`.
   *
   * **One thing this does not fix, and it is worth knowing.** Hiding the stale
   * overlay does not make Next let go of the slot's *route*: after following a
   * link out, the router's tree is still "this feed, plus photograph A", so
   * clicking A again computes an identical tree and the navigation is skipped
   * outright — a dead tile until the reader opens a different photograph,
   * presses Back, or reloads. Measured, and the two repairs tried are both
   * worse: `router.replace(pathname)` to force a recompute turns into a **full
   * document load** in a production build, which would destroy the session's
   * uploads (M8c's lesson), and dismissing before navigating needs the chips to
   * know they are inside an overlay — a context and a client chip for a
   * one-click edge. Left as it is, deliberately, with the trade written down.
   *
   * **The watcher is a sibling of the dialog, not a child of it**, and that
   * distinction cost a round trip: the first version put the read inside
   * `DialogContent`, where Radix unmounts it the moment the dialog closes — so
   * nothing was left to notice the URL becoming a photograph again, and opening a
   * second photo left the address bar right with no overlay on screen. The thing
   * that decides whether a dialog exists cannot live inside it.
   */
  const [pinId, setPinId] = useState<string | null>(null);

  /**
   * Whether the reader dismissed the overlay, rather than navigating out of it.
   *
   * Radix runs `onCloseAutoFocus` for both, and the two want opposite things:
   * a dismiss should put focus back on the tile that opened the photograph,
   * while following a link to another page should leave focus to the navigation.
   * Pulling focus back to a tile from the page they just left would undo the
   * click.
   */
  const dismissedRef = useRef(false);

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
    // "Is the overlay still open", asked of the URL rather than of a flag — and
    // it needs only *whether* a photograph is showing, not which one, so the
    // path answers it on its own.
    if (photoIdFromPath(window.location.pathname) === null) return;
    dismissedRef.current = true;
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
    const pinId = openPinRef.current;
    const tiles =
      pinId === null
        ? []
        : document.querySelectorAll<HTMLElement>(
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
    <>
      {/* Always mounted, inside its own boundary, rendering nothing. */}
      <Suspense fallback={null}>
        <PhotoPathWatch openPinRef={openPinRef} onPin={setPinId} />
      </Suspense>

      <Dialog
        open={pinId !== null}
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
          // last of each. The panel is `min(88vw, 1152px)`, which is what
          // `OVERLAY_TILE_SIZES` promises the browser — the two must change
          // together or every related thumbnail fetches the wrong rung.
          //
          // **88vw, not 96vw** (Boyan, 8 December 2026): the prev/next chevrons
          // sit *outside* the panel, so there has to be backdrop to put them on.
          //
          // **The scroll moved to an inner element.** It was on this box, and
          // `overflow-y: auto` makes the other axis `auto` too — so anything
          // positioned outside the panel was clipped, which is what kept the
          // chevrons inside it. This box now only positions and paints; its child
          // scrolls.
          className="h-[92vh] w-[88vw] max-w-6xl gap-0 px-0 py-0 sm:max-w-6xl"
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

            /**
             * **Only when the reader dismissed it.** This handler also runs when
             * the overlay closes because the URL moved on — following a tag chip
             * out of it, say — and pulling focus back to a tile on the page they
             * just left would undo the click they made. The navigation owns focus
             * then, as it does for every other link in the app.
             */
            if (!dismissedRef.current) return;
            dismissedRef.current = false;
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
          {/* Outside the scrolling child and inside the dialog, which is the
            only arrangement that gets both things we need: not clipped by the
            panel's overflow, and inside Radix's focus scope so Tab reaches it
            and the modal does not `aria-hidden` it. */}
          {/* **Beside the content, inside its own boundary.** This is the only
            part of the overlay that needs to know which photograph is on screen
            while rendering, and asking the router is URL data — so the boundary
            goes here, around the chevrons, and never around `children`. */}
          {/* The chevrons take the id as a prop: the one component that asks the
            router is outside this dialog, because it has to outlive it. */}
          {pinId === null ? null : <PhotoNav pinId={pinId} />}

          {/* The scrolling panel. It carries the horizontal padding, because
            `PhotoDetail` has none of its own — on the cold page `AppShell`'s
            `<main>` supplies it, and a component that padded itself would be
            inset twice there. */}
          <div className="h-full overflow-y-auto px-[var(--pad)]">
            {children}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

/**
 * The one component that asks the router which photograph the URL names.
 *
 * It renders nothing. Its whole job is to report the id — and crucially the
 * *absence* of one — to the overlay above it.
 *
 * **It is a sibling of the dialog, because it has to outlive it.** Put inside
 * `DialogContent`, Radix unmounts it with the panel, and then nothing is left to
 * notice that the URL has become a photograph again: measured, the second photo
 * a reader opened set the address bar correctly and showed no overlay at all.
 *
 * **`usePathname`, not `useSelectedLayoutSegment`, and the difference is the bug
 * this fixes.** Next keeps a parallel slot's last render across a soft
 * navigation away from it — `default.tsx` is for a slot with no state, which
 * means a hard load, not a click — so the segment still reports the photograph's
 * id on `/topic/cities` and cannot say the overlay is unwanted. The pathname is
 * the global truth. `photoIdFromPath` owns the route's shape, including that
 * `/photo/x/edit` names no photograph.
 *
 * The ref is for the overlay's handlers, which run after the URL has moved on:
 * it holds the photograph that *was* showing, whose tile should get focus back.
 */
const PhotoPathWatch = ({
  openPinRef,
  onPin,
}: {
  openPinRef: React.RefObject<string | null>;
  onPin: (pinId: string | null) => void;
}) => {
  const pinId = photoIdFromPath(usePathname());

  useEffect(() => {
    onPin(pinId);
    if (pinId !== null) openPinRef.current = pinId;
  }, [onPin, openPinRef, pinId]);

  return null;
};
