"use client";

import { useEffect, useMemo, useState } from "react";

import type { Pin } from "@/lib/feed/pin";

/**
 * The feed index of the tile holding keyboard focus, or `null`.
 *
 * §6.2: a focused tile stays mounted even after it scrolls out of the window,
 * because unmounting it drops focus to the document body — the reader's next Tab
 * then starts from the top of the page rather than from where they were.
 *
 * Tracked with `focusin`/`focusout` on the container rather than per tile, so it
 * costs two listeners instead of two per mounted tile, and keeps working for
 * whatever M8's overlay puts inside a tile.
 */
export const useFocusedIndex = (
  container: React.RefObject<HTMLElement | null>,
  pins: readonly Pin[],
): number | null => {
  const [focusedId, setFocusedId] = useState<string | null>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;

    const onFocusIn = (event: FocusEvent) => {
      const tile = (event.target as HTMLElement | null)?.closest(
        "[data-pin-id]",
      );
      setFocusedId(tile?.getAttribute("data-pin-id") ?? null);
    };
    // Focus leaving the wall entirely releases the pin.
    //
    // **`relatedTarget` being null is not enough.** It is also null when the
    // *window* loses focus — switching tabs or applications — and releasing the
    // pin there unmounts the tile, so coming back leaves focus on `<body>`: the
    // exact §6.2 failure the pin exists to prevent, triggered by something as
    // ordinary as checking another tab. So the check is where focus actually
    // ended up, read after the event settles: if it is still inside the wall,
    // nothing has left.
    let frame = 0;
    const onFocusOut = () => {
      frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || !element.contains(active)) setFocusedId(null);
      });
    };

    element.addEventListener("focusin", onFocusIn);
    element.addEventListener("focusout", onFocusOut);
    return () => {
      element.removeEventListener("focusin", onFocusIn);
      element.removeEventListener("focusout", onFocusOut);
      // A feed-key remount would otherwise leave a stray callback behind.
      if (frame) cancelAnimationFrame(frame);
    };
  }, [container]);

  // By ID, not by index: a page arriving ahead of the focused tile would shift
  // every index after it, and the reader's focus would silently become a
  // different photograph.
  //
  // Through a memoised map rather than `findIndex`, which was the one O(depth)
  // operation left on the render path — in the milestone whose whole thesis is
  // that depth costs nothing, and three files from a comment rejecting a
  // scan-from-zero for exactly that reason. Measured at 5.9 µs per render at
  // 2,000 pins, so this is about consistency rather than speed.
  const indexById = useMemo(() => {
    const map = new Map<string, number>();
    for (const [index, pin] of pins.entries()) map.set(pin.id, index);
    return map;
  }, [pins]);

  return focusedId === null ? null : (indexById.get(focusedId) ?? null);
};
