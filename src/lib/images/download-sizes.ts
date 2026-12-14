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
 * function does not — which is what happened at M12, when the source became our
 * own S3 bucket and CloudFront (not R2, which an earlier plan named).
 *
 * **No "Original".** The prototype's menu ends with the full-size file, which a
 * build-on-request CDN would make. Nothing here can: the museum caps public
 * delivery per image, and our ladder stops at 1080 because that is the widest
 * column the layout asks for — so a row named "Original" beside a 9310 px
 * artwork would be a label for a file the app cannot serve. The largest rung
 * says what it is instead.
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
 *
 * **The boundaries were retuned at M12, because they had been fitted to one
 * ladder.** 250/450/650 named the museum's widths (236, 400, 600, 843) cleanly
 * and our own (236, 474, 736, 1080) as *Small, Large, Largest, Largest* — two
 * identical labels, no Medium, on every published artwork. A review caught it.
 * 250/500/800 names both:
 *
 * ```
 * IIIF    236 Small   400 Medium   600 Large   843 Largest
 * our CDN 236 Small   474 Medium   736 Large  1080 Largest
 * ```
 *
 * `download-sizes.test.ts` holds both rows, because the failure is a menu that
 * still works and reads wrong — nothing throws when two entries share a name.
 */
const NAME_FOR_WIDTH: readonly { upTo: number; name: string }[] = [
  { upTo: 250, name: "Small" },
  { upTo: 500, name: "Medium" },
  { upTo: 800, name: "Large" },
  // The last row cannot be missed by a finite width, which is why the lookup
  // below needs no fallback of its own — two of them meant two places to edit
  // the same name.
  { upTo: Number.POSITIVE_INFINITY, name: "Largest" },
];

export type DownloadSize = ImageVariant & { name: string };

/**
 * The menu's rungs, named, with at most one entry per name.
 *
 * **Two rungs can share a band, and a third review pass found it.** `laddersFor`
 * appends an artwork's own width when no ladder rung reaches it, and that rung
 * can land in the same band as the one below: a 744 px artwork has rungs
 * `[236, 474, 736, 744]`, so 736 and 744 are both "Large". A 240 px artwork is
 * "Small" twice, a 480 px one "Medium" twice. The menu still works — nothing
 * throws — it just offers the reader the same choice twice, eight pixels apart.
 *
 * **The larger of a pair wins**, because the two are a choice in name only: 736
 * against 744 is a 2 % difference in bytes and no difference in use, and a
 * reader picking "Large" wants the better file. This is a dedupe rather than a
 * fifth name because the bands describe *sizes a reader recognises*, and no
 * reader distinguishes two files that close.
 */
export const downloadSizes = (images: ImageSet): DownloadSize[] => {
  const byName = new Map<string, DownloadSize>();
  for (const rung of rungs(images)) {
    // Non-null because the table ends at `Infinity`; see the note there.
    const name = NAME_FOR_WIDTH.find(({ upTo }) => rung.width <= upTo)!.name;
    // `rungs` is ascending, so a later entry is always the wider one.
    byName.set(name, { ...rung, name });
  }
  return [...byName.values()];
};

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
