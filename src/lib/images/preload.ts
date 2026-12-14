import ReactDOM from "react-dom";

import type { Pin } from "@/lib/feed/pin";

import { IMAGE_REQUEST_ATTRS, TILE_SIZES } from "./sizes";
import { imageAttrs } from "./srcset";

/**
 * Preloads for the first tiles, so the first screen's images start before the
 * browser has reached their `<img>` tags (ARCHITECTURE §6.3).
 *
 * The HTML is around 48 KB and the `<img>` tags are near the end of it. A
 * preload in the head starts those requests while the parser is still in the
 * body — which on a slow connection is the difference between the first screen
 * arriving with the page and arriving after it.
 *
 * **Each preload must carry the same `imagesrcset` and `imagesizes` as its
 * `<img>`, or the browser picks a different variant for each and downloads the
 * image twice** — a preload that makes things worse, and the exact failure
 * `tests/e2e/preload-no-double.spec.ts` exists to catch. That is why both come
 * from the same two modules the tile uses, and why neither is spelled out here.
 */

/**
 * Ten, as Pinterest does.
 *
 * A phone shows about 10 of the first page's tiles and a wide monitor about 20,
 * so ten is the whole first screen on a phone and half of it on a desktop.
 * Preloads compete with the stylesheet and the fonts, so this is deliberately
 * not "the first screen at the widest breakpoint": the images below are eager
 * anyway and only a few hundred milliseconds behind.
 */
export const EAGER_TILES = 10;

/**
 * Ask for the first tiles' images from inside the render.
 *
 * `ReactDOM.preload` rather than rendering `<link>` elements: React hoists these
 * into the `<head>` of the streamed response whatever component asks for them,
 * and dedupes by href — so the wall can declare what it needs without the root
 * layout having to know which pins are on the page.
 */
export const preloadFirstTiles = (pins: readonly Pin[]): void => {
  for (const pin of pins.slice(0, EAGER_TILES)) {
    /**
     * **A `<picture>` pin is preloaded as AVIF, and only as AVIF** (M12).
     *
     * The tile offers two formats, so the preload has to name the one the
     * browser will actually choose — and it cannot know which that is. `type`
     * is how it does not have to: a browser that reads AVIF honours this preload
     * and then picks the same rung from the `<source>`, and a browser that does
     * not **ignores the preload entirely** and loads the WebP from the `<img>`
     * when the parser reaches it.
     *
     * **Dropping `type` is the bug, and it is silent.** Without it a browser
     * with no AVIF support still fetches the preload — it has no way to tell
     * what the bytes are — and then fetches the WebP from the `<img>` as well:
     * every one of the first ten tiles downloaded twice, in the name of making
     * them faster. The plan calls this the easiest half of the milestone to
     * miss, and `preload-no-double.spec.ts` only catches it in a browser that
     * lacks AVIF, which Chromium does not.
     *
     * The cost is that a non-AVIF browser loses the preload for these ten tiles.
     * That is the right way round: it keeps one download for everyone, and AVIF
     * is in every browser this app targets except old Safari, which is also the
     * browser least likely to be on the slow connection the preload is for.
     */
    const avif = pin.avifImages;
    const { src, srcSet } = imageAttrs(avif ?? pin.images);

    ReactDOM.preload(src, {
      as: "image",
      imageSrcSet: srcSet,
      imageSizes: TILE_SIZES,
      ...(avif ? { type: "image/avif" } : {}),
      ...IMAGE_REQUEST_ATTRS,
    });
  }
};
