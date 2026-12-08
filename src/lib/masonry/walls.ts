/**
 * Which wall a `Masonry` is, and what that means for the image path.
 *
 * **Here rather than in `masonry.tsx` because non-components need it.** M8b's
 * reorder hook has to scope a hit test to the board's wall and M8b's cover hook
 * needs the cover size; importing those from a component module made
 * `src/lib` depend on `src/components` for the first time in the project, which
 * a review caught. `src/lib/masonry/` is already where this component's
 * non-rendering vocabulary lives — `breakpoints`, `first-paint`, `find-window`
 * — so the names belong beside them.
 *
 * The constants exist at all because the readers were string literals: the
 * overlay's focus fallback, the spec helpers' scope, and two assertions. Rename
 * the attribute with those spelled out and the focus fallback silently stops
 * finding the wall, which is a branch no spec covers.
 */

export const FEED_WALL = "feed";
export const RELATED_WALL = "related";

/**
 * M8b's board wall.
 *
 * **Its own identity so the specs can tell it apart.** `boardOrder`,
 * `boardTile` and `waitForBoardWall` scope to it, and the reorder gesture
 * hit-tests inside it — while M6's claims (the mount budget, the sentinel, the
 * tab traversal) are about the feed and must not start matching a board.
 *
 * Honest about what is *not* resolved: `/likes` and `/history` are not the feed
 * either and still render `wall="feed"`, so that value means "the virtualised
 * feed" to the M6 helpers and "a page-width device wall" on two pages. Giving
 * the device walls their own kind would need the M6 helpers scoped by page
 * instead of by attribute, which is a change to specs this milestone did not
 * touch.
 */
export const BOARD_WALL = "board";

export type WallKind =
  typeof FEED_WALL | typeof RELATED_WALL | typeof BOARD_WALL;

/**
 * The two things about a wall that the image path actually turns on.
 *
 * **A table rather than `wall !== RELATED_WALL`**, which is what this was and
 * which a review was right about: a negation makes "page-width, first screen,
 * preload ten images into the `<head>`" the *silent default* for every wall kind
 * added later, where the original `=== FEED_WALL` at least failed in the safe
 * direction. `Record<WallKind, …>` makes the compiler ask the question instead.
 *
 * - `width` picks the `sizes` list: a promise about the *rendered* width, and
 *   the overlay's panel is a third narrower than the page.
 * - `firstScreen` decides preloading and eager decoding. The related wall is
 *   below the detail image on a cold page and arrives with it in the overlay,
 *   so preloading its thumbnails put them in the head *ahead of* the one image
 *   the reader opened.
 *
 * They are separate because they are separate facts — a page-width wall that is
 * not a first screen is expressible here, where the negation could not say it.
 */
export const WALL_TRAITS: Record<
  WallKind,
  { width: "page" | "panel"; firstScreen: boolean }
> = {
  [FEED_WALL]: { width: "page", firstScreen: true },
  [BOARD_WALL]: { width: "page", firstScreen: true },
  [RELATED_WALL]: { width: "panel", firstScreen: false },
};
