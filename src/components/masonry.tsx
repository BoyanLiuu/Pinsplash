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
 * **No state, no fetching, no measuring.** Every position is computed from the
 * pins it is handed, for all four column counts at once, and the media queries
 * in `globals.css` choose which set applies. So the first paint is the final
 * paint: no measuring step, no skeleton, and no moment where the tiles are
 * somewhere other than where they belong (N1, ARCHITECTURE §6.1 option C).
 *
 * It has no `"use client"` of its own, but **M5 made it client code anyway**, by
 * importing it from `feed-wall.tsx`: a module imported across a client boundary
 * is compiled into the client bundle, so this file, `tile.tsx`, the layout
 * functions and `preload.ts` all ship to the browser. What is still true, and is
 * what the comment above is about, is that it does not *behave* differently
 * there — same inputs, same placements, which is why hydration changes nothing.
 * M6 needs it in the browser regardless, to mount a window of a feed.
 *
 * This replaces M2's client component, which read the column count from
 * `matchMedia` and laid out in the browser. That was scaffolding — it put the
 * wall on screen before the server could — and what it did is exactly what
 * option C exists to not do. `columnsForMatches` survives in `breakpoints.ts`
 * for M5, which appends pages in the browser, and M6, which mounts only the
 * visible window; both need the active column count, and this does not.
 *
 * It never measures a tile and never reads an element's size — the only inputs
 * are the pins and the column counts, which is what makes the server's answer
 * and the browser's identical.
 *
 * The four layouts are recomputed over the whole feed on every appended page,
 * rather than continued from four saved `columnState`s. That is deliberate:
 * `computeLayout` is append-only and deterministic, so recomputing gives
 * byte-identical placements for everything already on screen, and it keeps the
 * appended tiles correct at all four column counts instead of only the active
 * one. 40 pins across four counts measured at 8 µs; 2,000 is still under a
 * millisecond.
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
