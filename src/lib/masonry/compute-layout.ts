import { GUTTER_FRACTION } from "./breakpoints";
import type { ColumnCount } from "./breakpoints";
import { clampAspect } from "./clamp";
import type { TileHeight } from "./clamp";

/**
 * The masonry layout, written by hand (learning goal 1).
 *
 * Every tile is absolutely positioned inside one container, and each new tile
 * goes into the currently shortest column. Heights come from the pin's stored
 * dimensions — **nothing is ever measured from the DOM** (N1), and no image has
 * to have loaded for a tile to have its final box.
 *
 * Everything here is in **column-width units**: a tile is 1 unit wide, and a
 * position of `y: 3.5` means three and a half column widths down. That is the one
 * change from the reference's pixel version, and it is what makes the rest
 * possible — a placement is valid at every screen width inside a breakpoint, so
 * the server can compute it without knowing the screen (ARCHITECTURE §6.1), and
 * resizing inside one column count changes no number at all.
 *
 * Three properties the rest of the app leans on:
 *
 * - **Pure and deterministic.** The same pins and column count give the same
 *   placements in Node and in the browser, which is what M3's four-layout first
 *   paint requires: a client that computed anything different would move every
 *   tile on hydration.
 * - **Append-only.** A later page continues from the returned `columnState`, so
 *   loading more never moves a tile already on screen.
 * - **`y` never decreases along the feed.** Each tile's `y` is the shortest
 *   column's height when it is placed, and a column only grows — so feed order is
 *   also top-to-bottom order. M6's virtualisation finds its window by binary
 *   search over `y` because of this, and Tab order needs no sorting (§6.2).
 */

/** What the layout needs from a pin, and nothing else. */
export type LayoutPin = {
  id: string;
  width: number;
  height: number;
};

/** One tile's box, in units of the column width. */
export type Placement = {
  id: string;
  /** Which column, from 0. Kept alongside `x` because M3's CSS needs the index. */
  col: number;
  /** Units from the container's left edge, gutters included. */
  x: number;
  /** Units from the container's top edge. */
  y: number;
  /** Units tall, after the clamp. */
  h: number;
  /** Whether the clamp changed the height — see `clamp.ts`. */
  clamped: boolean;
};

/**
 * Where each column has reached, in units. The handle for append-only paging.
 *
 * One entry per column, so a state saved at one column count cannot be continued
 * at another — `computeLayout` rejects that rather than placing into a column
 * that does not exist.
 */
export type ColumnState = { heights: readonly number[] };

export type Layout = {
  placements: Placement[];
  columnState: ColumnState;
  /** The container's height in units: the tallest column, trailing gutter removed. */
  height: number;
};

/** The leftmost of the shortest columns. */
const shortestColumn = (heights: readonly number[]): number => {
  let shortest = 0;
  // Strictly less than, so a tie keeps the earlier column — which is what makes
  // equal `y` run left to right and gives Tab order the same order as the feed.
  for (let column = 1; column < heights.length; column++) {
    if (heights[column] < heights[shortest]) shortest = column;
  }
  return shortest;
};

/**
 * A pin's tile height, with the pin named if its dimensions are unusable.
 *
 * Outside the placement loop so the loop body stays one `const` destructuring
 * rather than two `let`s and a try/catch. A bad row is otherwise invisible: the
 * tile is simply in the wrong place, and so is every tile below it in that
 * column.
 */
const tileHeightFor = (pin: LayoutPin): TileHeight => {
  try {
    return clampAspect(pin.height / pin.width);
  } catch (cause) {
    throw new Error(
      `pin ${pin.id} cannot be laid out (${pin.width}x${pin.height})`,
      { cause },
    );
  }
};

export type LayoutOptions = {
  /** As a fraction of a column's width. Defaults to the project's `GUTTER_FRACTION`. */
  gutter?: number;
  /** Where a previous page's columns reached, for append-only paging. */
  start?: ColumnState;
};

export const computeLayout = (
  pins: readonly LayoutPin[],
  columns: ColumnCount,
  // One options object rather than two positional parameters: `gutter` has no
  // production caller — it exists so tests can use a value whose arithmetic is
  // exact — and sitting in front of `start` it forced every append call site to
  // write `undefined` for it.
  { gutter = GUTTER_FRACTION, start }: LayoutOptions = {},
): Layout => {
  if (start && start.heights.length !== columns) {
    throw new Error(
      `column state has ${start.heights.length} columns, layout asked for ${columns}`,
    );
  }

  const heights = start
    ? [...start.heights]
    : new Array<number>(columns).fill(0);

  const placements = pins.map((pin) => {
    const column = shortestColumn(heights);
    const { height, clamped } = tileHeightFor(pin);

    const placement: Placement = {
      id: pin.id,
      col: column,
      // A column occupies 1 unit and is followed by a gutter, so column `n`
      // starts at `n * (1 + gutter)`.
      x: column * (1 + gutter),
      y: heights[column],
      h: height,
      clamped,
    };
    heights[column] += height + gutter;
    return placement;
  });

  // Every column that holds a tile carries one trailing gutter, so the tallest
  // column minus one gutter is the content's height. `max(0, …)` for the empty
  // case, where the expression would otherwise make the container a negative
  // gutter tall.
  const height = Math.max(0, Math.max(...heights) - gutter);

  return { placements, columnState: { heights }, height };
};
