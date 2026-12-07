import { columnWidth } from "./breakpoints";
import type { ColumnCount } from "./breakpoints";
import type { Layout } from "./compute-layout";
import { firstIndexReaching } from "./find-window";

/**
 * Keeping the reader's place across a column-count change (ARCHITECTURE §6.1).
 *
 * Every tile's `y` is in column-width units, so a change of column count moves
 * every tile — the wall is re-dealt. Pinterest scrolls to the top at this point
 * and the reference calls keeping the reader's place "probably not worth
 * handling". For us it is two lookups, because the placements are already known:
 * note which pin is at the top of the screen and how far into it the viewport
 * is, then put that same pin back at that same offset afterwards.
 *
 * Without it, rotating a phone or dragging a window across 1024 px throws the
 * reader back to the start of a feed they may be five hundred tiles into.
 */

/** Where the reader is, in a form that survives the wall being re-dealt. */
export type ScrollAnchor = {
  /** The first pin whose tile reaches the top of the viewport. */
  index: number;
  /**
   * How far into that tile the viewport's top sits, as a fraction of the tile's
   * height.
   *
   * A fraction rather than a pixel offset, because the tile's height in pixels
   * changes with the column count — the whole reason an anchor is needed. Half
   * way down a tile stays half way down it.
   */
  withinTile: number;
};

/**
 * What the reader is looking at, from the layout and the scroll position.
 *
 * `scrollTop` is the viewport's top edge in column-width units, measured from
 * the top of the masonry container. Returns `null` above the wall, where there
 * is nothing to anchor to and the browser's own scroll restoration is right.
 */
export const anchorAt = (
  layout: Layout,
  scrollTop: number,
): ScrollAnchor | null => {
  const { placements } = layout;
  if (placements.length === 0 || scrollTop <= 0) return null;

  // **Binary search, not a scan from zero.** This used to run on every scroll,
  // and a scan is O(depth) — exactly the cost N2 and §6.2 exist to remove, so a
  // reader a thousand tiles down would pay for their own progress. Shared with
  // `findWindow`, which needs the identical search: `y` is monotonic and the
  // clamp caps a tile's height, so the first tile that can reach `scrollTop` is
  // no earlier than `scrollTop - MAX_TILE_HEIGHT`.
  const low = firstIndexReaching(placements, scrollTop);

  // Forward to the first tile that actually crosses the line. Bounded by the
  // tiles within one clamp height, which is at most a row or two.
  for (let index = low; index < placements.length; index += 1) {
    const placement = placements[index];
    if (placement.y + placement.h > scrollTop) {
      return {
        index,
        withinTile: Math.min(
          1,
          Math.max(0, (scrollTop - placement.y) / placement.h),
        ),
      };
    }
  }
  return null;
};

/**
 * Where to scroll so the anchored pin is back where it was, in **pixels**.
 *
 * Pixels rather than units because the caller's next act is `window.scrollTo`.
 * `containerTop` is the masonry container's offset from the top of the document,
 * which is the chrome above it and does not change with the column count.
 */
export const scrollToAnchor = (
  layout: Layout,
  anchor: ScrollAnchor,
  {
    columns,
    containerWidth,
    containerTop,
  }: { columns: ColumnCount; containerWidth: number; containerTop: number },
): number => {
  const placement = layout.placements[anchor.index];
  // A feed that shrank under the anchor — a filter removing rows, say. Nothing
  // sensible to restore, so stay where we are rather than jumping somewhere
  // arbitrary.
  if (!placement) return containerTop;

  const unit = columnWidth(containerWidth, columns);
  const into = placement.h * anchor.withinTile;
  return containerTop + (placement.y + into) * unit;
};
