/**
 * How tall a tile is allowed to be, in column-width units.
 *
 * A 1:12 hanging scroll would fill a column on its own and leave the other
 * columns empty for a screen and a half; a 13:1 panorama would be a line a few
 * pixels tall with nothing in it. Both shapes are real — the fixture holds a
 * 332×2250 scroll and a 40688×3096 panorama — and both come from the museum,
 * where the extremes live.
 *
 * The limits are the prototype's (`place()` in `impeccable/index.html`, render
 * `ux-31-panorama-clamp.png`), not the reference's. The reference recommends a
 * minimum and maximum height with `object-fit: cover`; we show a clamped image
 * **whole** with `object-fit: contain` on its dominant colour instead. Cropping a
 * hanging scroll to a square shows the middle of a painting, which for an artwork
 * is the wrong answer — and half of our extreme shapes are artworks. The detail
 * view always shows the whole image.
 *
 * The clamp lives in the layout, never in the stored row: `width` and `height`
 * stay the image's true dimensions, so the detail view and the `srcset` heights
 * are unaffected (ARCHITECTURE §6.1).
 */

/** The shortest a tile may be, in column widths. Below this a panorama is a line. */
export const MIN_TILE_HEIGHT = 0.42;

/** The tallest a tile may be, in column widths. Above this one image owns a column. */
export const MAX_TILE_HEIGHT = 2.2;

export type TileHeight = {
  /** The tile's height in column-width units, inside the limits. */
  height: number;
  /**
   * Whether a limit was applied — so the tile knows to letterbox the image on
   * its dominant colour rather than fill its box. Carried rather than re-derived
   * from the pin's dimensions, so the rule has one owner.
   */
  clamped: boolean;
};

/**
 * The tile height for an image's aspect ratio.
 *
 * `ratio` is `height / width`, which is exactly the tile's height in column
 * widths before clamping: a tile is one column wide, so a 3:4 portrait is 1.33
 * units tall at every screen width and every column count.
 */
export const clampAspect = (ratio: number): TileHeight => {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    // Not a degraded tile: `y` for every later tile in that column is computed
    // from this number, so one NaN or 0 silently stacks the rest of the column
    // on top of each other. The caller names the offending pin.
    throw new Error(
      `a tile's aspect ratio must be a positive number, got ${ratio}`,
    );
  }
  if (ratio > MAX_TILE_HEIGHT)
    return { height: MAX_TILE_HEIGHT, clamped: true };
  if (ratio < MIN_TILE_HEIGHT)
    return { height: MIN_TILE_HEIGHT, clamped: true };
  return { height: ratio, clamped: false };
};
