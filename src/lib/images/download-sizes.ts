import type { ImageSet, ImageVariant } from "@/lib/feed/pin";
import { decimal } from "@/lib/format/counts";
import { rungs } from "@/lib/images/srcset";

/**
 * The sizes the download menu offers (`ux-8`).
 *
 * **Built from the pin's own `images`, never from a constant.** A row's ladder
 * is capped at its native width, because the museum's IIIF server answers `403`
 * rather than upscaling (`laddersUpTo` has the measurement) — so a 332 px scroll
 * has one rung and a large canvas has four, and a menu listing a fixed four
 * would offer two files that cannot be fetched. This is also the seam M12 needs:
 * once variants are published to R2 the ladder's *source* changes and this
 * function does not.
 *
 * **No "Original".** The prototype's menu ends with the full-size file, which
 * Unsplash's CDN would build on request. Nothing here can: the museum caps
 * public-domain delivery at 1686 px and our ladder stops at 843, so a row named
 * "Original" beside a 2441 px artwork would be a label for a file the app cannot
 * serve. The largest rung says what it is instead.
 */

/**
 * A name per rung, keyed on the ladder's own widths.
 *
 * Named rather than bare pixel counts because that is what the prototype shows
 * and what a reader choosing a download actually wants — "Small" answers "will
 * this fit in a slide" faster than "400". The real dimensions sit beside each
 * name in the menu, so the name never has to carry the precision.
 *
 * Keyed on width and not on *position*, which was the first shape and is wrong:
 * for a narrow image whose ladder is `[236]` alone, position would label its one
 * rung "Largest" — true, and useless beside a 236 px file.
 */
const NAME_FOR_WIDTH: readonly { upTo: number; name: string }[] = [
  { upTo: 250, name: "Small" },
  { upTo: 450, name: "Medium" },
  { upTo: 650, name: "Large" },
  // The last row cannot be missed by a finite width, which is why the lookup
  // below needs no fallback of its own — two of them meant two places to edit
  // the same name.
  { upTo: Number.POSITIVE_INFINITY, name: "Largest" },
];

export type DownloadSize = ImageVariant & { name: string };

export const downloadSizes = (images: ImageSet): DownloadSize[] =>
  rungs(images).map((rung) => ({
    ...rung,
    // Non-null because the table ends at `Infinity`; see the note there.
    name: NAME_FOR_WIDTH.find(({ upTo }) => rung.width <= upTo)!.name,
  }));

/**
 * `2,441 × 3,254` — a rung's real pixel size, for the row beside its name.
 *
 * Through `decimal` from `lib/format/counts.ts`, which owns the explicit `"en"`:
 * a server rendering under a different system locale must not produce a
 * thousands separator the client then re-renders differently. The `×` is the
 * multiplication sign, not a letter x.
 */
export const pixelSize = ({ width, height }: ImageVariant): string =>
  `${decimal(width)} × ${decimal(height)}`;
