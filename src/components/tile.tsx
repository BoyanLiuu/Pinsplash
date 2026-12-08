import { TileActions } from "@/components/tile-actions";
import { TileImage } from "@/components/tile-image";
import type { StyleWithVars } from "@/lib/css-vars";
import type { Pin } from "@/lib/feed/pin";
import { photoHref } from "@/lib/feed/photo-href";
import { imageAttrs } from "@/lib/images/srcset";

/**
 * One tile in the wall: positioned and sized entirely by CSS variables, holding
 * a link to the image's own page.
 *
 * It carries its position at all four column counts (`--c2`/`--y2` … `--c5`/`--y5`)
 * and lets the stylesheet pick — so this markup is identical for every device,
 * which is what lets the edge cache one copy of the page (ARCHITECTURE §6.4).
 *
 * The tile's box is final before any image byte arrives — that is N1, and it is
 * why the dominant colour is the background rather than a grey skeleton. The
 * reader sees the wall's final shape and its colours immediately, and each image
 * fades in over its own colour as it decodes (`tile-image.tsx`).
 *
 * The image is shown with `object-fit: contain`, so a clamped tile — a hanging
 * scroll, a panorama — shows the whole image with its own colour in the bars
 * rather than a crop of the middle. For every unclamped tile the image's ratio
 * is the box's ratio, so `contain` and `cover` are the same thing.
 *
 * **The tile is a `<div>`, not the link.** The link lives inside it, beside the
 * Retry button that a failed image offers, because a `<button>` nested in an
 * `<a>` is invalid HTML *and* does not work: the click bubbles to the anchor and
 * navigates instead of retrying. They are siblings, and the link is stretched
 * across the box so the whole tile is still one click target.
 *
 * No `source`, no `colorBucket`: a tile is given a `Pin`, which deliberately has
 * no field saying where its image came from (ARCHITECTURE Appendix A.1 item 1).
 */
export const Tile = ({
  pin,
  vars,
  eager,
  position,
  setSize,
  sizes,
}: {
  pin: Pin;
  /** This tile's position at all four column counts — see `first-paint.ts`. */
  vars: StyleWithVars;
  /** One of the first tiles: on screen on load, and preloaded in the head. */
  eager: boolean;
  /** How wide this tile renders, in CSS — the page's wall and the overlay's differ. */
  sizes: string;
  /** `aria-posinset`: this tile's place in the feed, counting from one. */
  position: number;
  /** `aria-setsize`: the feed's total, or `-1` while pages are still arriving. */
  setSize: number;
}) => {
  const style: StyleWithVars = { ...vars, backgroundColor: pin.dominantColor };

  return (
    <div
      // `role="listitem"` with its position, because the wall is a list of
      // absolutely positioned boxes and M6 keeps only about forty of them in the
      // DOM — so these two attributes are the only thing telling a screen reader
      // that this is tile 912 of a feed, rather than one of forty things
      // (ARCHITECTURE §6.2).
      role="listitem"
      // The focus tracker reads this to know which pin holds focus, by ID
      // rather than by index — a page arriving ahead of it would shift every
      // index after it (ARCHITECTURE §6.2).
      data-pin-id={pin.id}
      aria-posinset={position}
      aria-setsize={setSize}
      className="masonry-tile"
      style={style}
    >
      <TileImage
        href={photoHref(pin.id)}
        // The image's `alt` is the link's accessible name. `altText` is never
        // empty — `altTextFor` falls back to the title (N9) — so no tile is
        // announced as just "link".
        alt={pin.altText}
        {...imageAttrs(pin.images)}
        eager={eager}
        sizes={sizes}
      />
      {/* After the link in the DOM and above it on the z-axis, so the tile stays
          one click target and this still takes its own clicks. */}
      <TileActions pinId={pin.id} alt={pin.altText} />
    </div>
  );
};
