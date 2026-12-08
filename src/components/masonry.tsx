import { Tile } from "@/components/tile";
import type { Pin } from "@/lib/feed/pin";
import { EAGER_TILES, preloadFirstTiles } from "@/lib/images/preload";
import { OVERLAY_TILE_SIZES, TILE_SIZES } from "@/lib/images/sizes";
import { WALL_TRAITS, type WallKind } from "@/lib/masonry/walls";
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
/**
 * The wall vocabulary lives in `lib/masonry/walls.ts` and is re-exported here.
 *
 * Re-exported rather than moved outright because every reader of these names
 * imports them from this module, and because a hook that is not a component
 * now needs them too — `src/lib` must not import `src/components`.
 */
export {
  BOARD_WALL,
  FEED_WALL,
  RELATED_WALL,
  type WallKind,
} from "@/lib/masonry/walls";

export const Masonry = ({
  pins,
  paint,
  containerRef,
  mounted,
  setSize,
  label,
  actions,
  placeholder,
  wall,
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
  /**
   * What a tile offers, when it is not the feed's like-and-save pair.
   *
   * **A render prop, because "what a tile offers" is the host's business and
   * "where tiles go" is this component's.** M8b's board wall puts a reorder
   * handle and Remove where the feed puts a heart; switching on `wall` inside
   * `tile.tsx` would make the tile know about boards, and every later wall would
   * add another branch to it. Omitted means the feed's own actions, so the three
   * existing callers are unchanged.
   */
  actions?: (pin: Pin) => React.ReactNode;
  /**
   * Something other than an image occupying a slot.
   *
   * Returning a node replaces the tile's contents — image, link and actions —
   * while keeping its box, its key and its ARIA position. `ux-23`'s undo is why:
   * a removed photograph leaves a "Removed from this board · Undo" panel **in
   * its own place**, which is what makes the undo restore a position rather than
   * a membership. Returning `null` leaves the tile alone.
   */
  placeholder?: (pin: Pin) => React.ReactNode;
  /**
   * Which wall this is, as a stable hook for the specs.
   *
   * There can be two on screen at once from M8: the feed, and the related wall
   * inside the photo overlay. Every "what is mounted" helper has to mean the
   * feed, and both alternatives for telling them apart are bad — DOM order (the
   * dependency the feed sentinel and the current topic tab were just fixed for)
   * or matching the accessible label, which is copy and moves. This is neither.
   */
  wall: WallKind;
}) => {
  /**
   * `sizes` follows the wall, not the viewport.
   *
   * The feed's wall spans the page, and so do search results and a board; the
   * overlay's related wall spans a panel narrower than any of them. `sizes` is a promise about the *rendered* width, so one
   * constant for both over-promises by a third inside the panel and fetches a
   * rung too high for every thumbnail (`OVERLAY_TILE_SIZES` has the numbers).
   */
  const traits = WALL_TRAITS[wall];
  const tileSizes = traits.width === "panel" ? OVERLAY_TILE_SIZES : TILE_SIZES;
  /**
   * **Only a first screen preloads, and `WALL_TRAITS` is what says so.**
   *
   * §6.3 preloads the first ten tiles because they are the first screen — true
   * of the feed, of search results and of a board. The related wall is not a
   * first screen: on the cold photo page it is *below* the
   * detail image, and in the overlay it arrives with it — so preloading ten of
   * its thumbnails put them in the head ahead of the one image the reader
   * actually opened, which is `fetchPriority="high"` in body markup with no
   * preload of its own. Whether a wall is the first screen is a property of the
   * host, not of this component, which is exactly what `wall` already carries.
   */
  if (traits.firstScreen) preloadFirstTiles(pins);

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
        data-wall={wall}
        // Focusable only by script, never by Tab. The photo overlay focuses the
        // wall when the tile that opened it has since left the window, so that
        // closing an overlay can never drop focus to the document
        // (`photo-overlay.tsx`). `-1` keeps it out of the tab order, so the
        // reader's own Tab sequence is unchanged.
        tabIndex={-1}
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
              // Eager only on the feed's wall: §6.3's "first screen" is the
              // page's, and the related wall is below the detail image on the
              // cold page and arrives with it in the overlay.
              eager={traits.firstScreen && index < EAGER_TILES}
              position={index + 1}
              setSize={setSize}
              sizes={tileSizes}
              actions={actions?.(pins[index])}
              placeholder={placeholder?.(pins[index])}
            />
          ),
        )}
      </div>
    </div>
  );
};
