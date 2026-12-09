import { IMAGE_REFERRER_POLICY } from "@/lib/images/resolve-images";
import {
  COLUMN_BREAKPOINTS,
  PAGE_PADDING_BREAKPOINTS,
  RAIL_MIN_WIDTH,
  columnUnits,
  columnsForViewport,
  containerChrome,
  pagePaddingForViewport,
} from "@/lib/masonry/breakpoints";

/**
 * The `sizes` attribute: how wide a tile will be, told to the browser before it
 * has laid anything out (ARCHITECTURE §6.3).
 *
 * This is the hardest attribute in the whole image path to get right, and the
 * only one whose being wrong is completely invisible. `srcset` lists the widths
 * that exist; `sizes` is the promise about how wide the image will actually be
 * rendered. The browser multiplies that by the device pixel ratio and picks the
 * smallest rung that covers it — **before** any CSS has been applied, which is
 * why it cannot simply measure the tile. Promise too small and every image is
 * soft; promise too large and a phone downloads a 1080 px file for a 180 px
 * tile, which is exactly the waste N3 is about.
 *
 * A tile is one column wide, so the promise is the column width:
 *
 *     column = (100vw − chrome) / (columns + (columns − 1) × gutter)
 *
 * which is `columnWidth()` from `breakpoints.ts` with the container's width
 * spelled out in CSS terms. Every number comes from that module — the column
 * count, the gutter, and `containerChrome` for the rail and the page padding —
 * because this file previously kept its own copies of the rail width and the
 * padding scale, and so did its test, which left the one guard against a wrong
 * `sizes` unable to see a change to either.
 *
 * Three things change with the viewport — the column count, the page padding and
 * whether the rail is there — and they change at *different* widths, so the list
 * below is built over the **union** of both breakpoint tables.
 *
 * It deliberately over-promises by the width of the scrollbar: `100vw` includes
 * it and the container does not. That is the safe direction — a slightly larger
 * variant rather than a soft one — and at 2 columns on a phone there is no
 * scrollbar to speak of.
 */

/** Every width at which the column count, the padding or the rail changes. */
const SIZE_BREAKPOINTS = [
  ...new Set([
    RAIL_MIN_WIDTH,
    ...COLUMN_BREAKPOINTS.map((breakpoint) => breakpoint.minWidth),
    ...PAGE_PADDING_BREAKPOINTS.map((breakpoint) => breakpoint.minWidth),
  ]),
  // Descending, because a `sizes` list takes the first matching condition and an
  // ascending one would answer every screen with the narrowest rule.
].sort((a, b) => b - a);

/**
 * The CSS expression for one column's width at a given viewport width.
 *
 * `container` is how wide the wall itself is, in CSS. The feed's wall spans the
 * page, so it is `100vw` minus the rail and the padding; the overlay's related
 * wall spans a panel that is narrower than the viewport, and passing `100vw`
 * for it is a promise the layout does not keep.
 */
const columnExpression = (viewportWidth: number, container: string): string => {
  const unitsWide = columnUnits(columnsForViewport(viewportWidth));
  // Rounded to two decimals: `calc()` is evaluated by the browser at full
  // precision, and the divisor's trailing digits would be bytes in every tile's
  // `sizes` for a fraction of a pixel.
  return `calc(${container} / ${Number(unitsWide.toFixed(2))})`;
};

/** A `sizes` list over every breakpoint, for a wall of a given width. */
const sizesFor = (container: (viewportWidth: number) => string): string =>
  [
    ...SIZE_BREAKPOINTS.map(
      (minWidth) =>
        `(min-width: ${minWidth}px) ${columnExpression(minWidth, container(minWidth))}`,
    ),
    columnExpression(0, container(0)),
  ].join(", ");

/**
 * `sizes`, built once at module load.
 *
 * `SIZE_BREAKPOINTS` is already descending, which is the order a `sizes` list
 * needs: it is evaluated left to right and the first matching condition wins.
 * The last entry carries no condition — it is the default below every
 * breakpoint.
 */
export const TILE_SIZES = sizesFor(
  (viewportWidth) => `(100vw - ${containerChrome(viewportWidth)}px)`,
);

/**
 * `sizes` for tiles inside the photo overlay's panel.
 *
 * **The same arithmetic against a different container**, because `sizes` is a
 * promise about the rendered width and the panel is not the page. The overlay is
 * `min(96vw, 72rem)` wide with `--pad` on each side, so at a 1,600 px viewport
 * the related wall's column is about 208 px while `TILE_SIZES` promises 278 px —
 * 34% over, which at a 2× device pixel ratio asks the browser to cover 556 px
 * instead of 416 px and fetches a rung too high, forty times per opening.
 *
 * The column *count* still comes from the viewport, because that is what the
 * stylesheet's media queries ask about — only the width being divided changes.
 *
 * **88vw since 8 December 2026**, when the panel narrowed to leave backdrop for
 * the prev/next chevrons. The number here and the panel's own width are one
 * decision in two files: `photo-overlay.tsx` says so too, because a mismatch is
 * invisible — every related thumbnail simply fetches a rung it does not need.
 */
export const OVERLAY_TILE_SIZES = sizesFor(
  (viewportWidth) =>
    // **No `var(--pad)` here**, which the first version used and which silently
    // broke the whole thing: custom properties are not available to the `sizes`
    // attribute — it is parsed before any CSS is applied — so the `calc()` was
    // invalid, the browser fell back to `100vw`, and every related thumbnail
    // fetched the *largest* rung (measured: 1,080 px for a 208 px tile, which is
    // worse than the bug this was fixing). The padding is a number from the same
    // breakpoint table the stylesheet uses, so it can simply be written out.
    `(min(88vw, 72rem) - ${2 * pagePaddingForViewport(viewportWidth)}px)`,
);

/**
 * The request attributes a tile's `<img>` and its preload must both carry.
 *
 * `srcset` and `sizes` are shared already, because a mismatch in either makes
 * the browser select a different rung for each and download the image twice.
 * These two are in the same class and were written out in both places, tied
 * together only by a comment:
 *
 * - `referrerPolicy` changes the *request*, so a preload sending a referrer that
 *   the `<img>` does not is a different request and is not reused — and against
 *   the museum's CDN it is the difference between 200 and 403.
 * - `fetchPriority` changes the queue position, which is the whole point of
 *   preloading in the first place.
 *
 * `auto`, not `high`: the preloads already put the first screen first, and
 * marking ten images `high` only makes them compete with each other and with
 * the stylesheet. The referrer policy comes from `IMAGE_REFERRER_POLICY` in
 * `resolve-images.ts`, which owns it along with the image origin: the museum's
 * CDN answers a foreign `Referer` with `403 text/html`, and not telling an image
 * CDN which page a reader is on is the better default anyway.
 */
export const IMAGE_REQUEST_ATTRS = {
  fetchPriority: "auto",
  referrerPolicy: IMAGE_REFERRER_POLICY,
} as const;

/**
 * `sizes` for the detail view's one large image, given its shape.
 *
 * **Not `TILE_SIZES`.** A tile is one column wide; the detail image is the
 * widest thing in the app, and declaring a tile's width here would have every
 * browser pick a rung several times too small and then upscale it — the one
 * place in this app where a soft image is actually visible, because it is shown
 * at full size rather than thumbnail size.
 *
 * The three rules follow the overlay's own layout rather than the wall's
 * columns: above 1024 px the image column is about 60% of the panel, which is
 * itself inset from the viewport; between 640 and 1024 the panel stacks, so the
 * image is the full panel; below that it is the full screen.
 *
 * **Each is capped by the image's own height**, which is what makes this a
 * function of the pin rather than a constant. `detail-image.tsx` limits the box
 * to `MAX_DETAIL_HEIGHT` and lets the width follow the aspect ratio, so for a
 * portrait pin the rendered width is nowhere near the viewport fraction — a
 * review measured a 2,441 × 3,254 image drawn **408 px** wide while this
 * declared 60vw (960 px), and the browser duly fetched the 1,080 px rung. The
 * `min()` makes the promise true for both shapes: landscape is bounded by the
 * column, portrait by the height.
 */
export const detailSizes = (pin: { width: number; height: number }): string => {
  const cap = `calc(${MAX_DETAIL_HEIGHT} * ${(pin.width / pin.height).toFixed(3)})`;
  // **Minus the padding, which the first version forgot below 640 px.** The
  // image is drawn inside `main`'s or the panel's padding, so `100vw` promised
  // 375 px where 351 px is rendered — and at a 2× ratio that crosses a rung:
  // 750 needs the 1,080 px file, 702 does not. Measured on a 375 px phone,
  // 189 KB wasted for a portrait and 75 KB for a landscape, on both routes. The
  // wider rules had slack and were right by luck; now all three say what they
  // mean.
  const inset = (viewportWidth: number) =>
    2 * pagePaddingForViewport(viewportWidth);
  return [
    `(min-width: 1024px) min(calc(60vw - ${inset(1024)}px), ${cap})`,
    `(min-width: 640px) min(calc(92vw - ${inset(640)}px), ${cap})`,
    `min(calc(100vw - ${inset(0)}px), ${cap})`,
  ].join(", ");
};

/**
 * The tallest the detail image may be drawn.
 *
 * Here rather than in `detail-image.tsx` because `detailSizes` above has to
 * agree with it exactly: the component caps the box at this height, and the
 * `sizes` attribute promises a width derived from the same number. Two copies
 * would make the promise quietly wrong, which is the failure that produced a
 * 1,080 px download for a 408 px image.
 */
export const MAX_DETAIL_HEIGHT = "68vh";

/**
 * The widest a board card is drawn, in pixels (`impeccable/ux-20`).
 *
 * The grid is `repeat(auto-fill, minmax(BOARD_CARD_MIN, BOARD_CARD_MAX))`, so a
 * card is somewhere between the two and `BOARD_COVER_SIZES` can promise the
 * upper bound exactly — which is why the stretch is bounded at all. An unbounded
 * `1fr` would make a card as wide as the page on a two-board device, and then no
 * honest single number exists.
 */
export const BOARD_CARD_MIN = 240;
export const BOARD_CARD_MAX = 320;
/** The cover's own padding and the gap between its four cells, in pixels. */
const COVER_INSET = 8;
const COVER_GAP = 6;

/**
 * `sizes` for one cell of a board's four-up cover.
 *
 * A cover fills the card and holds a 2 × 2 grid, so a cell is half the card less
 * its padding and gap. One number, no media queries, because the card's width is
 * bounded on both sides — and it promises the **widest** cell, which is the safe
 * direction: a slightly larger variant rather than a soft one, the same trade
 * `TILE_SIZES` makes for the scrollbar.
 */
export const BOARD_COVER_SIZES = `${Math.ceil(
  (BOARD_CARD_MAX - 2 * COVER_INSET - COVER_GAP) / 2,
)}px`;

/**
 * `sizes` for one cell of the save popover's row thumbnail (`ux-18`).
 *
 * The thumbnail is 32 px square, so a cell is about 15 px — far below the
 * narrowest rung either CDN serves, which means the browser picks the smallest
 * one and nothing is wasted. Written out rather than reusing
 * `BOARD_COVER_SIZES`, which promises 149 px: a five-fold over-promise is how
 * the overlay came to download the wrong rung forty times per opening.
 */
export const BOARD_ROW_COVER_SIZES = "16px";

/**
 * `sizes` for the save popover's header thumbnail (`ux-18`).
 *
 * One 40 px square showing the photograph being filed. Like the row covers it
 * sits below every rung either CDN serves, so the browser takes the smallest.
 */
export const SAVE_THUMB_SIZES = "40px";
