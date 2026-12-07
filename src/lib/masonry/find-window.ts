import { MAX_TILE_HEIGHT } from "./clamp";
import type { Placement } from "./compute-layout";

/**
 * Which tiles could be on screen (ARCHITECTURE §6.2).
 *
 * **A lookup, not a measurement.** Every position is already known, and §6.1
 * established that `y` never decreases along the feed — each tile is placed at
 * the shortest column's height at that moment, and a column only grows. So the
 * window is a binary search plus a forward scan, with no index to build and
 * nothing to measure from the DOM (N1). A previous revision of the architecture
 * kept a 500 px row-band index for this; monotonic `y` makes it unnecessary.
 *
 * Everything is in **column-width units**, the same as the layout, so a window
 * is valid at every screen width inside a breakpoint.
 */

/** A half-open range of feed indices: `[start, end)`. */
export type WindowRange = { start: number; end: number };

/**
 * The first index whose tile could reach `top`.
 *
 * **The lookback is what makes this correct**, and it is the one subtle part. A
 * tile *starting* above the viewport can still extend into it, so searching for
 * the first `y >= top` would drop it — a tall tile vanishing exactly when its
 * bottom half is what the reader is looking at. The clamp caps a tile at
 * `MAX_TILE_HEIGHT` units (2.2), so no tile starting earlier than
 * `top - MAX_TILE_HEIGHT` can reach `top`, and that bound is therefore enough.
 *
 * Binary search rather than a scan because the whole point is that depth costs
 * nothing: at 2,000 tiles this is eleven comparisons wherever the reader is.
 * Measured flat — 0.052 µs at the top of a 2,000-pin feed and 0.071 µs at the
 * bottom.
 *
 * Exported because `resize-anchor.ts` needs the identical search with the
 * identical lookback: it had its own copy, with a comment saying "the same bound
 * `find-window.ts` uses for the same reason" — prose doing the job an import
 * should, and two places to miss if the clamp is ever retuned.
 */
export const firstIndexReaching = (
  placements: readonly Placement[],
  top: number,
): number => {
  const cutoff = top - MAX_TILE_HEIGHT;
  let low = 0;
  let high = placements.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (placements[middle].y < cutoff) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

/**
 * How much the window's edges are rounded off, in tiles.
 *
 * **Hysteresis.** Without it the exact window changes on **73% of frames**: a
 * 293-frame pass down the full feed at 1440x900 re-renders the wall 215 times to
 * move 207 tiles, because almost every frame shifts the range by one tile at one
 * end. The search itself is free (0.07 µs); it is the re-render that costs.
 *
 * Measured over that same pass, varying only this constant:
 *
 * | quantum | wall re-renders | worst mounted |
 * |---|---|---|
 * | 1 (none) | 215 | 49 |
 * | **4** | **78** | **52** |
 * | 8 | 44 | 56 |
 * | 12 | 30 | 60 |
 *
 * 4, because it takes the bulk of the win — most of the saving is in not
 * re-rendering for a one-tile shift — while staying inside the mounted-tile
 * budget `dom-budget.spec.ts` measured at 56. Every larger block trades DOM
 * against renders roughly one-for-one and would mean moving that budget, which
 * is the dial §6.2 defers to M13; this does not touch it.
 *
 * **What this does not claim.** 137 fewer React commits per pass is work
 * genuinely removed, but at 60 Hz on this machine scrolling was already smooth
 * and the saving does not show up in wall-clock frame time — the harness's own
 * vsync wait dominates it. The value is headroom on slower devices, where a
 * commit costs far more than it does here, not a speed-up visible today.
 */
const WINDOW_QUANTUM = 4;

/** Round down to a block boundary, clamped at the start of the feed. */
const blockStart = (index: number) =>
  Math.max(0, Math.floor(index / WINDOW_QUANTUM) * WINDOW_QUANTUM);

/**
 * The tiles to mount for a viewport, plus overscan on both sides.
 *
 * `top` and `bottom` are the viewport's edges in column-width units, measured
 * from the top of the masonry container. `overscan` is added to each side: it is
 * what stops a fast scroll from reaching un-mounted space, and it is the dial
 * M13 tunes against the 40-on-desktop budget §6.2 takes from the reference.
 *
 * The range is half-open and clamped to the feed, so it is directly usable as
 * `slice(start, end)` — and `end` is exclusive so an empty window is
 * `start === end` rather than a negative length.
 */
export const findWindow = (
  placements: readonly Placement[],
  { top, bottom, overscan }: { top: number; bottom: number; overscan: number },
): WindowRange => {
  if (placements.length === 0) return { start: 0, end: 0 };

  const first = firstIndexReaching(placements, top - overscan);
  const limit = bottom + overscan;

  // Forward from `first` while tiles still begin before the limit. A scan rather
  // than a second binary search because the answer is a handful of tiles away:
  // the window is the thing being mounted, so its size is the budget.
  let last = first;
  while (last < placements.length && placements[last].y <= limit) last += 1;

  // Snapped outwards to block boundaries, so a one-tile shift does not re-render
  // the wall. Outwards on both sides, never inwards: a window that rounded *in*
  // would stop mounting a tile the reader can see, which is the one thing it
  // must never do.
  return {
    start: blockStart(first),
    end: Math.min(
      placements.length,
      blockStart(last) + (last % WINDOW_QUANTUM === 0 ? 0 : WINDOW_QUANTUM),
    ),
  };
};

/**
 * Every index that must be mounted: the window, plus the pinned tile if any.
 *
 * The pin is the focused tile (§6.2: unmounting it would drop keyboard focus to
 * the document body). It is spliced in rather than folded into the range,
 * because a focused tile a thousand tiles above the viewport would otherwise
 * widen the window to a thousand mounted tiles.
 *
 * **One pin, not a set.** The first version took `readonly number[]` and ended
 * with `[...new Set(indices)].sort()` — generality with no caller, since the one
 * call site passes the focused index or nothing. Removing the `Set` and the sort
 * left every existing expectation passing, which is the definition of dead code,
 * and one of the two tests was naming a bug the loop structure already prevents.
 *
 * The three statements below *are* the N6 ordering claim — a pinned index below
 * the range comes first, the range is ascending, a pinned index above comes last
 * — which is now readable rather than delegated to a comparator.
 */
export const mountedIndices = (
  range: WindowRange,
  pinned: number | null,
): number[] => {
  const indices: number[] = [];
  if (pinned !== null && pinned < range.start) indices.push(pinned);
  for (let index = range.start; index < range.end; index += 1) {
    indices.push(index);
  }
  if (pinned !== null && pinned >= range.end) indices.push(pinned);
  return indices;
};
