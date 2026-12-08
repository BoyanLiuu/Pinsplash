"use client";

import { useEffect, useRef, useState } from "react";

import { BOARD_WALL } from "@/lib/masonry/walls";

/**
 * Rearranging a board, by pointer **and** by keyboard (`impeccable/ux-22`).
 *
 * **Both paths or neither.** The prototype spells the keyboard one out on the
 * page itself — "focus the handle, press Space, then use the arrow keys" — and
 * the plan says it outright: a reorder only a mouse can do is not a reorder. So
 * this hook owns one model and two ways to drive it, rather than a drag
 * implementation with keys bolted on.
 *
 * The model is deliberately small: the order lives in the store, every move is
 * written through immediately, and the only thing held here is *which* image is
 * being moved and where it started. Writing through on each step is what makes
 * the wall reflow under the reader's hand, and it is also what makes Escape
 * meaningful — cancelling moves the image back rather than discarding a
 * pending edit nobody could see.
 *
 * **Why the pointer path hit-tests instead of doing arithmetic.** The wall is
 * absolutely positioned in column units with four layouts in CSS variables, so
 * working out which tile is under the pointer from the layout would be a second
 * implementation of the stylesheet's job — and M6 already measured how that goes
 * wrong when the two disagree. `elementFromPoint` asks the browser what is
 * actually there.
 */

export type Reorder = {
  /** The image being moved, by id, or `null` when nothing is. */
  activeId: string | null;
  /** What just happened, for a polite live region. */
  announcement: string;
  /** Props for one tile's handle. */
  handleProps: (pinId: string) => {
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    "aria-pressed": boolean;
  };
};

/**
 * One arrow press, as a step through the order.
 *
 * **Both axes step by one, because the order is a sequence.** A masonry's
 * visual "up" is not "one earlier" — the tile above in the same column can be
 * four positions back — so mapping ArrowUp to the geometry would move the image
 * somewhere the reader did not point at, differently at each column count. One
 * step per press, in the order the board actually has, is the honest reading and
 * it is what the live region announces.
 *
 * A lookup rather than a chain of ternaries, and at module scope so it is not
 * rebuilt per render.
 */
const ARROW_STEP: Record<string, number> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

/**
 * What is being moved: one value, not three.
 *
 * `id` and "is it held by the keyboard" and "where did it start" are one fact
 * about one gesture, and holding them separately admitted a state that cannot
 * happen (held with nothing active) while making every transition set three
 * things in step. A review pointed out the four places that then spelled out
 * `grabbed && activeId === pinId`.
 */
type Active = {
  id: string;
  /** Where the gesture began, so Escape can put a keyboard move back. */
  from: number;
  /** Picked up by keyboard, which is the state Escape cancels and Space drops. */
  byKeyboard: boolean;
};

export const useReorder = ({
  order,
  label,
  onMove,
}: {
  /** The current order, by pin id. The source of every index below. */
  order: readonly string[];
  /** How to name a position to a screen reader: "Fog studies". */
  label: string;
  /** Write the move through. Called once per step, not once per gesture. */
  onMove: (from: number, to: number) => void;
}): Reorder => {
  const [active, setActive] = useState<Active | null>(null);
  const [announcement, setAnnouncement] = useState("");

  /**
   * The current order, readable from inside a gesture.
   *
   * **A pointer drag outlives the render it started in**, and every step of it
   * rewrites the board — so a handler closing over the `order` prop is reading
   * a list that no longer exists by its second move. The mirror is written
   * after each commit, which is before any later pointer event can be
   * dispatched.
   */
  const live = useRef(order);
  useEffect(() => {
    live.current = order;
  }, [order]);

  const say = (position: number, what: string) =>
    setAnnouncement(`${label}, ${position + 1} of ${order.length}: ${what}`);

  /** Move within range, and say whether anything happened. */
  const step = (from: number, to: number) => {
    if (to < 0 || to >= order.length || to === from) return false;
    onMove(from, to);
    return true;
  };

  const handleProps = (pinId: string) => ({
    "aria-pressed": active?.id === pinId && active.byKeyboard,

    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      const at = order.indexOf(pinId);
      if (at === -1) return;

      const held = active?.id === pinId && active.byKeyboard ? active : null;

      // Space picks up and puts down; **Enter only ever puts down, and only the
      // handle that is actually held.** A review pointed out that Enter on a
      // second handle used to fall through to the pick-up branch and silently
      // abandon the first.
      if (event.key === "Enter" && held === null) return;

      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        if (held !== null) {
          setActive(null);
          say(at, "dropped");
          return;
        }
        setActive({ id: pinId, from: at, byKeyboard: true });
        say(
          at,
          "picked up. Use the arrow keys to move it, then Space to drop.",
        );
        return;
      }

      if (held === null) return;

      if (event.key === "Escape") {
        event.preventDefault();
        // All the way back, not one step: the gesture is cancelled, not undone.
        if (held.from !== at) onMove(at, held.from);
        setActive(null);
        say(held.from, "put back");
        return;
      }

      const by = ARROW_STEP[event.key];
      if (by !== undefined) {
        event.preventDefault();
        if (step(at, at + by)) say(at + by, "moved");
        else say(at, by < 0 ? "already first" : "already last");
        return;
      }

      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const to = event.key === "Home" ? 0 : order.length - 1;
        if (step(at, to)) say(to, "moved");
      }
    },

    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      // Only the primary button, and never a secondary click that is on its way
      // to a context menu.
      if (event.button !== 0) return;
      const from = order.indexOf(pinId);
      if (from === -1) return;

      // The handle sits above the tile's stretched link; stopping the default
      // here also stops the text selection a drag across tiles would otherwise
      // leave behind.
      event.preventDefault();
      setActive({ id: pinId, from, byKeyboard: false });

      /**
       * The last place the pointer was, and the frame that will read it.
       *
       * **One hit test per frame, not one per `pointermove`.**
       * `elementFromPoint` forces a synchronous layout, and the move *right
       * after* a reorder step is the expensive case because that step has just
       * rewritten the wall's CSS variables: measured by a review at 0.9 ms for
       * a 20-pin board, 1.8 ms at 40 and **11.25 ms at 200** — against
       * 0.012 ms when layout is already clean. A pointer can emit moves far
       * faster than a frame, and every one of them paid that.
       */
      let at: { x: number; y: number } | null = null;
      let frame = 0;

      const onPointerMove = (moveEvent: PointerEvent) => {
        at = { x: moveEvent.clientX, y: moveEvent.clientY };
        if (frame !== 0) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          if (at !== null) hitTest(at.x, at.y);
        });
      };

      const hitTest = (x: number, y: number) => {
        // What is under the pointer, asked of the browser rather than derived
        // from the layout. Scoped to this wall, so dragging over the rail or
        // the overlay's wall does nothing.
        const over = document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>(`[data-wall="${BOARD_WALL}"] [data-pin-id]`);
        const overId = over?.getAttribute("data-pin-id");
        if (overId === undefined || overId === null || overId === pinId) return;

        /**
         * **Both ends resolved by id against the live order, every move.**
         *
         * The first version read the target's `aria-posinset` instead, which a
         * review showed to be a *different index space*: the wall renders
         * `displayIds`, which includes the slot a pending undo is holding open,
         * while the store's `pinIds` does not. With an undo standing, dragging
         * onto the fourth tile moved the photograph to the third place — and
         * dragging onto the last one did nothing at all. The same mismatch
         * appears whenever an id no longer resolves in the library.
         *
         * Resolving by id also deletes the bookkeeping that went with it: a
         * `current` tracked by hand meant a *rejected* move left it pointing at
         * a position the image was never in, and the rest of that gesture moved
         * nothing. An id not in the order — the undo placeholder, a missing
         * image — simply returns -1 and is skipped, which is the right answer
         * for both.
         */
        const now = live.current;
        const from_ = now.indexOf(pinId);
        const to = now.indexOf(overId);
        if (from_ === -1 || to === -1 || to === from_) return;

        onMove(from_, to);
      };

      const finish = () => {
        if (frame !== 0) window.cancelAnimationFrame(frame);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        const ended = live.current.indexOf(pinId);
        if (ended !== -1 && ended !== from) say(ended, "moved");
        setActive(null);
      };

      /**
       * **On the window, and `setPointerCapture` is deliberately not used.**
       *
       * The first version captured the pointer on the handle and listened
       * there, reasoning that capture would deliver every move even once the
       * pointer had left the element. That is true until the element *moves*,
       * which is the first thing this gesture does: reordering rewrites the
       * wall, React re-inserts the tile at its new index, and a node removed
       * from the document — even for an instant, even to be put straight back —
       * loses pointer capture per spec.
       *
       * Measured, because the spec failed and the handler looked right: the
       * instrumented handler logged `over=…`, `over=…`, `move 0->1` and then
       * **nothing at all**. Exactly one step per gesture, every time, which
       * from the outside reads as "drag does not work" rather than "drag works
       * once". The window cannot be re-inserted, so it hears the whole gesture.
       */
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
  });

  return { activeId: active?.id ?? null, announcement, handleProps };
};
