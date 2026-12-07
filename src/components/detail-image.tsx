import {
  IMAGE_REQUEST_ATTRS,
  MAX_DETAIL_HEIGHT,
  detailSizes,
} from "@/lib/images/sizes";
import { imageAttrs } from "@/lib/images/srcset";
import type { Pin } from "@/lib/feed/pin";

/**
 * The detail view's image: the whole picture, at the size it is shown.
 *
 * **No fade, and no client component.** A tile fades itself in after `decode()`
 * so that one slow image cannot hold back thirty-nine others (§6.3) — there is
 * nothing here to hold back, and a reader who clicked an image wants it as soon
 * as a byte of it can be drawn rather than at the end of a transition. So this
 * is plain server-rendered markup: the `<img>` is in the HTML, the browser
 * starts it while parsing, and no script is involved at all.
 *
 * **`fetchPriority="high"`**, unlike every other image in the app. The feed's
 * are `auto` because ten competing `high` images only fight each other
 * (`sizes.ts`); here there is exactly one image and it is the entire reason the
 * reader opened this view, so it should go first.
 *
 * The box is reserved from the stored dimensions and tinted with the dominant
 * colour, so the panel does not reflow when the image lands and the placeholder
 * is the image's own average colour rather than grey. `object-contain`: the
 * detail always shows the whole image, whatever its shape (§6.1).
 *
 * **Capped at `MAX_DETAIL_HEIGHT`** — which comes from `sizes.ts`, because
 * `detailSizes` there derives a promised width from the same number, and two
 * copies would make that promise quietly wrong. **The cap is what makes the view
 * usable.**
 * Without it the box is `width: 100%` at the image's own ratio, so the portrait
 * images in this library — 2,441 × 3,254 is a real row — came out taller than
 * the panel and pushed the credit below the fold: the reader saw a picture with
 * no attribution until they scrolled, which is exactly what Appendix A.1 item 9
 * forbids. `w-fit` with a capped height is what reverses the dependency: the
 * height is the binding constraint and the width follows from the ratio, so the
 * whole image fits and stays the right shape.
 */

export const DetailImage = ({ pin }: { pin: Pin }) => {
  const attrs = imageAttrs(pin.images);

  return (
    <div
      className="mx-auto w-fit max-w-full overflow-hidden rounded-lg"
      style={{
        aspectRatio: `${pin.width} / ${pin.height}`,
        maxHeight: MAX_DETAIL_HEIGHT,
        backgroundColor: pin.dominantColor,
      }}
    >
      {/* `<img>`, not `next/image`: routing every image through Vercel's
          optimiser would re-host what Unsplash requires us to hotlink and spend
          our quota on work their CDN already does (README). Same reason, same
          disable, as `tile-image.tsx`. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        {...attrs}
        {...IMAGE_REQUEST_ATTRS}
        fetchPriority="high"
        sizes={detailSizes(pin)}
        alt={pin.altText}
        className="size-full object-contain"
      />
    </div>
  );
};
