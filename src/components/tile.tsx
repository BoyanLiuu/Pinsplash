import Link from "next/link";

import type { StyleWithVars } from "@/lib/css-vars";
import type { Pin } from "@/lib/feed/pin";
import { photoHref } from "@/lib/feed/photo-href";

/**
 * One tile in the wall: a link to the image's own page, positioned and sized
 * entirely by CSS variables.
 *
 * It carries its position at all four column counts (`--c2`/`--y2` … `--c5`/`--y5`)
 * and lets the stylesheet pick — so this markup is identical for every device,
 * which is what lets the edge cache one copy of the page (ARCHITECTURE §6.4).
 *
 * The tile's box is final before any image byte arrives — that is N1, and it is
 * why the dominant colour is the background rather than a grey skeleton. The
 * reader sees the wall's final shape and its colours immediately, and each image
 * then fades in over its own colour (M4).
 *
 * No `source`, no `colorBucket`: a tile is given a `Pin`, which deliberately has
 * no field saying where its image came from (ARCHITECTURE Appendix A.1 item 1).
 */
export const Tile = ({
  pin,
  vars,
}: {
  pin: Pin;
  /** This tile's position at all four column counts — see `first-paint.ts`. */
  vars: StyleWithVars;
}) => {
  const style: StyleWithVars = { ...vars, backgroundColor: pin.dominantColor };

  return (
    <Link
      href={photoHref(pin.id)}
      // Off on purpose. `next/link` prefetches every link that enters the
      // viewport, which here is a route payload per tile — hundreds of requests
      // down a long wall, for pages most readers never open. It costs the
      // warming that a hover would otherwise do; M13 measures detail navigation
      // and can add `router.prefetch` on hover if it reads slowly.
      prefetch={false}
      style={style}
      // The focus ring and the rounding live in `globals.css`, on the
      // `.masonry-tile` rule that already positions and sizes this element.
      // As utility classes they were 100 identical characters per tile, and
      // App Router serialises every tile twice — 8 KB of a 62 KB page.
      className="masonry-tile"
    >
      {/* The link's accessible name until M4, where the `<img>`'s `alt` becomes
          the name and this span goes away. A link whose only content is a
          coloured box is announced as "link" and nothing else. */}
      <span className="sr-only">{pin.altText}</span>
    </Link>
  );
};
