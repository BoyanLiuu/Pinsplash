"use client";

import { useEffect, useEffectEvent } from "react";

/**
 * Let Tab walk past the end of the mounted window (ARCHITECTURE §6.2).
 *
 * **A real gap that virtualisation creates, found by a test written to look for
 * it.** §6.2 says a focused tile stays mounted so focus is never dropped, and
 * that is only half of keyboard traversal. The other half: when the reader Tabs
 * off the *last* mounted tile, the next tile does not exist, so the browser
 * moves focus to whatever follows the wall — in practice `<body>`. A keyboard
 * reader simply cannot traverse the feed past the first window, while a mouse
 * reader scrolls through all two thousand. Nothing about the page looks wrong.
 *
 * The fix is to do what scrolling would have done: intercept the Tab, bring the
 * next tiles into the window, and then move focus into them. The browser's
 * default is prevented only in that one case — the last mounted tile, forward
 * Tab, more feed to come — so every other Tab, Shift-Tab and arrow key is
 * untouched.
 *
 * It cannot be done by widening the window instead: Tab is handled
 * synchronously, before React can render anything, so the element to focus has
 * to be made to exist first and then focused.
 */
export const useTabTraversal = ({
  container,
  hasMore,
}: {
  container: React.RefObject<HTMLElement | null>;
  /** Whether the feed has more pages, so the end of the wall is really the end. */
  hasMore: boolean;
}) => {
  const onTab = useEffectEvent((event: KeyboardEvent) => {
    const element = container.current;
    if (!element || event.key !== "Tab" || event.shiftKey) return;

    const tiles = [...element.querySelectorAll<HTMLElement>(".masonry-tile")];
    const last = tiles.at(-1);
    const focusedTile = (event.target as HTMLElement | null)?.closest(
      ".masonry-tile",
    );
    if (!last || focusedTile !== last) return;

    // The reader is on the last tile in the DOM. If that is also the last tile
    // of the feed, Tab should leave — there is genuinely nothing after it.
    const position = Number(last.getAttribute("aria-posinset"));
    const setSize = Number(last.getAttribute("aria-setsize"));
    const isLastOfFeed = setSize > 0 && position >= setSize;
    if (isLastOfFeed && !hasMore) return;

    event.preventDefault();

    // Scroll so the tiles after this one come into the window, then focus the
    // first tile that was not mounted before. A frame is enough: the window is
    // recomputed on the next animation frame.
    const previous = new Set(tiles);
    last.scrollIntoView({ block: "center", behavior: "instant" });
    requestAnimationFrame(() => {
      const next = [
        ...element.querySelectorAll<HTMLElement>(".masonry-tile"),
      ].find((tile) => !previous.has(tile));
      const link = next?.querySelector<HTMLElement>("a");
      // Nothing new arrived — the feed may still be fetching. Leaving focus
      // where it is beats throwing it to the document.
      link?.focus();
    });
  });

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const handle = (event: KeyboardEvent) => onTab(event);
    element.addEventListener("keydown", handle);
    return () => element.removeEventListener("keydown", handle);
  }, [container]);
};
