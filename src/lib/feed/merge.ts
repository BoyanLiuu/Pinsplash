import type { Pin } from "@/lib/feed/pin";

/**
 * Flatten the store's pages into one ordered list of pins, by ID
 * (ARCHITECTURE §6.5).
 *
 * **A duplicate tile is impossible in theory and checked anyway.** The cursor is
 * a keyset position in a total order, so a page cannot repeat a row that an
 * earlier page already returned — unless the order shifted, or a cursor was
 * built wrong, or two pages were merged twice. The check is one `Set` lookup per
 * pin and it turns "theory was wrong" into a silently-correct feed rather than
 * two identical tiles and a React key collision.
 *
 * Order is **first appearance**, so a repeat keeps the position the reader has
 * already seen it in rather than jumping to the end of the wall.
 */
export const mergePins = (pages: readonly { pins: Pin[] }[]): Pin[] => {
  const seen = new Set<string>();
  const merged: Pin[] = [];
  for (const page of pages) {
    for (const pin of page.pins) {
      if (seen.has(pin.id)) continue;
      seen.add(pin.id);
      merged.push(pin);
    }
  }
  return merged;
};
