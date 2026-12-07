/**
 * The image width ladders.
 *
 * A ladder is the set of widths one pin's image exists at. The browser picks from
 * it through `srcset`/`sizes`, so each rung needs a real width and a real height
 * or the browser cannot choose (ARCHITECTURE §6.3).
 */

/**
 * Pinterest's four widths, used for Unsplash photographs now and for our own
 * CDN's artwork variants from M12. Unsplash's CDN builds any width on request,
 * so these are a choice rather than a constraint.
 */
export const LADDER_WIDTHS = [236, 474, 736, 1080] as const;

/**
 * The widths the Art Institute of Chicago's IIIF server will actually serve,
 * which is what artwork tiles use until M12 moves them to our own CDN.
 *
 * **MEASURED, not assumed.** Their server answers `403` for a width it does not
 * like, and the set is not the obvious one: every width up to 250 px is served,
 * and above that only 400, 600, 800, 843, 1200 and 1686. Probed on 6 December
 * 2026 against `/iiif/2/<id>/full/<w>,/0/default.jpg`, which answered `200` for
 * 50, 100, 120, 128, 150, 160, 180, 200, 220, 236, 240, 250, 400, 600, 800, 843,
 * 1200 and 1686, and `403` for 256, 300, 320, 360, 375, 420, 440, 474, 500, 512,
 * 640, 700, 736, 768, 900, 1000, 1024, 1080, 1280, 1500, 1536, 1600, 1685, 1687
 * and 2000.
 *
 * So the ladder shares only its first rung with `LADDER_WIDTHS`. 843 is the
 * largest rung here because it is the size their documentation recommends; 1200
 * and 1686 are served but are far more than a feed tile needs, and putting them
 * in a `srcset` invites a phone at 3× density to download one.
 */
export const AIC_IIIF_WIDTHS = [236, 400, 600, 843] as const;

/**
 * The rungs that actually exist for an image this wide.
 *
 * **MEASURED.** The museum's IIIF server refuses to upscale: `aic:23004` is
 * 332 px wide and answers 200 at 236 and at 332, and `403` at 400, 600 and 843.
 * Without this filter that one row — the fixture's deliberately-included tall
 * scroll — would carry three variants in its `srcset` that every browser fails
 * to load, and the tile would end up showing the Retry state at exactly the
 * widths a phone picks.
 *
 * Unsplash does not 403; `fit=max` only ever scales down. But a rung declaring
 * `w=1080` for an 800 px photo would be a `srcset` entry whose stated width is
 * not the width the file comes back at, so the browser's choice is made on a
 * wrong number. The same cap therefore applies to both sources.
 *
 * If an image is narrower than the smallest rung, its own width is the ladder:
 * every width up to 250 is served, and an image that small has nothing else to
 * offer.
 */
export const laddersUpTo = (
  nativeWidth: number,
  widths: readonly number[],
): number[] => {
  const available = widths.filter((width) => width <= nativeWidth);
  return available.length > 0 ? available : [nativeWidth];
};

/** The key a width takes in a pin's `images` map, e.g. `474x`. */
export const widthKey = (width: number): string => `${width}x`;

/**
 * The height a variant has at a given width, from the pin's native dimensions.
 *
 * Rounded, because a rendered image is a whole number of pixels, and the value
 * goes straight into the `<img>`'s `height` attribute — a fractional one there
 * would make the browser's own aspect-ratio reservation disagree with the box the
 * layout reserved.
 */
export const variantHeight = (
  width: number,
  nativeWidth: number,
  nativeHeight: number,
): number => Math.round((width * nativeHeight) / nativeWidth);
