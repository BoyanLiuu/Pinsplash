import { Tile } from "@/components/tile";
import type { Pin } from "@/lib/feed/pin";
import { EAGER_TILES, preloadFirstTiles } from "@/lib/images/preload";
import {
  computeFirstPaint,
  masonryVars,
  tileVars,
} from "@/lib/masonry/first-paint";

/**
 * The wall.
 *
 * **No `"use client"`, and no hydration.** Every position is computed here, on
 * the server, for all four column counts at once, and the media queries in
 * `globals.css` choose which set applies. So the first paint is the final paint:
 * there is no measuring step, no skeleton, and no moment where the tiles are
 * somewhere other than where they belong (N1, ARCHITECTURE §6.1 option C).
 *
 * This replaces M2's client component, which read the column count from
 * `matchMedia` and laid out in the browser. That was scaffolding — it put the
 * wall on screen before the server could — and what it did is exactly what
 * option C exists to not do. `columnsForMatches` survives in `breakpoints.ts`
 * for M5, which appends pages in the browser, and M6, which mounts only the
 * visible window; both need the active column count, and this does not.
 *
 * The component never measures a tile and never reads an element's size, and now
 * it could not: nothing here runs in a browser at all.
 */
export const Masonry = ({ pins }: { pins: readonly Pin[] }) => {
  const paint = computeFirstPaint(pins);
  // Asked for during render, which is what lets React hoist them into the head
  // of the same streamed response.
  preloadFirstTiles(pins);

  return (
    <div className="masonry-frame">
      <div className="masonry" style={masonryVars(paint)}>
        {/* Paired by position, not by a lookup: every layout places the pins
            with `pins.map`, so `placements[i]` belongs to `pins[i]` in all
            four. */}
        {pins.map((pin, index) => (
          <Tile
            key={pin.id}
            pin={pin}
            vars={tileVars(paint, index)}
            eager={index < EAGER_TILES}
          />
        ))}
      </div>
    </div>
  );
};
