import { Tile } from "@/components/tile";
import type { Pin } from "@/lib/feed/pin";
import { EAGER_TILES, preloadFirstTiles } from "@/lib/images/preload";
import { masonryVars, tileVars } from "@/lib/masonry/first-paint";
import type { FirstPaint } from "@/lib/masonry/first-paint";

/**
 * The wall.
 *
 * **No state, no fetching, no measuring.** Every position is computed from the
 * pins it is handed, for all four column counts at once, and the media queries
 * in `globals.css` choose which set applies. So the first paint is the final
 * paint: no measuring step, no skeleton, and no moment where the tiles are
 * somewhere other than where they belong (N1, ARCHITECTURE §6.1 option C).
 *
 * It has no `"use client"` of its own, but **M5 made it client code anyway**, by
 * importing it from `feed-wall.tsx`: a module imported across a client boundary
 * is compiled into the client bundle. What is still true is that it does not
 * *behave* differently there — same inputs, same placements — which is why
 * hydration changes nothing.
 *
 * **M6 added `mounted`, and it is a list of indices rather than a slice of
 * pins.** The whole feed is still passed in and still laid out, because `y` for
 * tile 900 depends on all 899 before it — a slice would re-deal the wall from
 * wherever the slice began, which is the one thing virtualisation must not do.
 * The container also keeps its full height, so the scrollbar stays honest and
 * unmounting a tile moves nothing (§6.2).
 *
 * The four layouts are recomputed over the whole feed on every appended page
 * rather than continued from four saved `columnState`s. That is deliberate:
 * `computeLayout` is append-only and deterministic, so recomputing gives
 * byte-identical placements for everything already on screen, and it keeps
 * appended tiles correct at all four column counts instead of only the active
 * one. 207 pins across four counts measured at 10.7 µs, linear in the feed.
 */
export const Masonry = ({
  pins,
  paint,
  containerRef,
  mounted,
  setSize,
  label,
}: {
  pins: readonly Pin[];
  /**
   * The four layouts of exactly these pins.
   *
   * Passed in rather than computed here, because M6 needs the same placements
   * for three jobs — rendering, finding the visible window, and anchoring a
   * resize — and computing them three times would be three chances to disagree.
   * The invariant is only that `paint` was built from `pins`; `feed-wall.tsx` is
   * the one place that does it.
   */
  paint: FirstPaint;
  /** Attached to the positioned container, which the window hook measures. */
  containerRef: React.Ref<HTMLDivElement>;
  /**
   * Which feed indices to put in the DOM, in feed order.
   *
   * `undefined` means all of them, which is what the server renders — it has no
   * viewport, so it cannot know a window. The browser narrows it after
   * hydration.
   */
  mounted?: readonly number[];
  /**
   * `aria-setsize`: how many tiles the feed holds in total, or `-1` for unknown.
   *
   * `-1` is the honest answer while pages are still arriving, and it is what
   * ARIA reserves for exactly this. Claiming the loaded count instead would tell
   * a screen reader "40 of 40" on a feed of two thousand.
   */
  setSize: number;
  /** What the list is: "Photographs", "Results for sea". */
  label: string;
}) => {
  // Asked for during render, which is what lets React hoist them into the head
  // of the same streamed response.
  preloadFirstTiles(pins);

  const indices = mounted ?? pins.map((_, index) => index);

  return (
    <div className="masonry-frame">
      {/*
        `role="list"` with `role="listitem"` on each tile, because the tiles are
        absolutely positioned `<div>`s and a screen reader is otherwise told
        nothing about how many there are or where it is among them. With
        virtualisation that matters more rather than less: the DOM holds forty of
        two thousand, so `aria-posinset` and `aria-setsize` are the only way the
        set can be described at all (§6.2).
      */}
      <div
        ref={containerRef}
        role="list"
        // Named, because an unnamed list is announced as just "list". From M7
        // this is the only thing distinguishing "search results" from the
        // library, so it is a prop rather than a literal.
        aria-label={label}
        className="masonry"
        style={masonryVars(paint)}
      >
        {indices.map((index) =>
          // A `mounted` list is computed from a layout that could be one frame
          // behind a feed that shrank — a filter removing rows at M7. Skipping
          // is right: the next render has the correct window, and the
          // alternative is reading `undefined.id`. `scrollToAnchor` guards the
          // same case.
          pins[index] === undefined ? null : (
            <Tile
              // **By pin ID, never by slot.** §6.2: a node recycled under a
              // positional key would show another pin's reveal and retry state.
              key={pins[index].id}
              pin={pins[index]}
              vars={tileVars(paint, index)}
              eager={index < EAGER_TILES}
              position={index + 1}
              setSize={setSize}
            />
          ),
        )}
      </div>
    </div>
  );
};
