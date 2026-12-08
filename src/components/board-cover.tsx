"use client";

import { useState } from "react";

import { COVER_SLOTS } from "@/lib/collections/boards";
import type { Pin } from "@/lib/feed/pin";
import { BOARD_COVER_SIZES, IMAGE_REQUEST_ATTRS } from "@/lib/images/sizes";
import { imageAttrs } from "@/lib/images/srcset";

/**
 * A board's four-up cover (`impeccable/ux-20`, `ux-26`).
 *
 * **Four fixed slots, filled from the front.** A board with two images shows two
 * photographs and two empty frames rather than two stretched ones, so every card
 * in the grid is the same shape and an empty board still looks like a board —
 * which is what `ux-26` draws for a board with nothing in it.
 *
 * Plain `<img>`, not `tile-image.tsx`: that component owns the fade over a
 * dominant colour and the retry button, both of which belong to a wall of
 * photographs the reader is looking *at*. A cover is a label.
 */
export const BoardCover = ({
  pins,
  sizes = BOARD_COVER_SIZES,
}: {
  pins: readonly Pin[];
  /**
   * How wide one cell will be drawn.
   *
   * A prop because the same cover appears at two very different sizes — a card
   * in the grid and a 32 px thumbnail in the save popover — and `sizes` is a
   * promise about the *rendered* width. One constant for both would over-promise
   * the popover's by nearly five times, which is the waste
   * `OVERLAY_TILE_SIZES` exists to document.
   */
  sizes?: string;
}) => (
  <div className="board-cover" aria-hidden>
    {Array.from({ length: COVER_SLOTS }, (_, slot) => (
      <CoverCell key={slot} pin={pins[slot]} sizes={sizes} />
    ))}
  </div>
);

/**
 * One frame of the cover, holding its own failure.
 *
 * **A failed cover image becomes an empty frame, never a broken-image icon.**
 * Caught by looking at the page: one artwork's thumbnail failed to load and the
 * cell drew the browser's torn-paper glyph, which is the one thing in that grid
 * that looks like the *app* is broken rather than one CDN request.
 * `tile-image.tsx` makes the same argument at length for the wall, where the
 * answer is the dominant colour and a Retry button; a cover is a label, so the
 * answer here is simply the frame the slot would have had anyway.
 *
 * The colour stays as the background while the image loads, which is free and
 * makes a slow thumbnail a coloured square rather than a grey one.
 */
const CoverCell = ({ pin, sizes }: { pin: Pin | undefined; sizes: string }) => {
  const [failed, setFailed] = useState(false);
  const show = pin !== undefined && !failed;

  return (
    <div
      className="board-cover-cell"
      style={show ? { backgroundColor: pin.dominantColor } : undefined}
    >
      {show ? (
        /* A plain `<img>` for the same reason `tile-image.tsx` gives: this
           project deliberately does not route images through Vercel's
           optimiser, because both CDNs already serve the widths we ask for. */
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          {...imageAttrs(pin.images)}
          // **`IMAGE_REQUEST_ATTRS`, not a hand-written `referrerPolicy`.** The
          // museum's CDN answers a foreign `Referer` with a 403, so the one
          // value that works lives in one place; a cover written with
          // `no-referrer-when-downgrade` would show photographs and empty
          // frames for every artwork.
          {...IMAGE_REQUEST_ATTRS}
          sizes={sizes}
          // The cover is decoration beside the board's name, which is the
          // accessible label — so `alt=""` and `aria-hidden` on the frame,
          // rather than four more names for a screen reader to read out before
          // it reaches the one that matters.
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : null}
    </div>
  );
};
