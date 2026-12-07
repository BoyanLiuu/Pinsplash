import { describe, expect, it } from "vitest";

import { mergePins } from "./merge";
import type { Pin } from "./pin";

/**
 * Flattening pages into one feed.
 *
 * The bug this guards is the one the reader notices immediately and the
 * developer cannot reproduce: the same photograph twice, a few rows apart, on a
 * feed that paged while the order shifted. It also produces duplicate React
 * keys, so the second copy's state — its reveal, its retry count — is shared
 * with the first.
 */

const pin = (id: string): Pin => ({ id }) as Pin;
const page = (...ids: string[]) => ({ pins: ids.map(pin) });

describe("mergePins", () => {
  it("keeps every pin once, in the order pages arrived", () => {
    expect(
      mergePins([page("a", "b"), page("c", "d")]).map((p) => p.id),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("drops a repeat and keeps the position the reader already saw", () => {
    // What this catches: a page that overlaps the previous one — which a keyset
    // cursor makes impossible *in theory*, and which the check exists for in
    // case the theory is ever wrong. "b" stays second, where it has been on
    // screen, rather than moving to the end of the wall.
    expect(
      mergePins([page("a", "b", "c"), page("b", "c", "d")]).map((p) => p.id),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("drops a repeat within one page too", () => {
    expect(mergePins([page("a", "a", "b")]).map((p) => p.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("is empty for no pages and for empty pages", () => {
    // The end of a feed is a page with no pins, which has to flatten to the
    // pins already held rather than to nothing.
    expect(mergePins([])).toEqual([]);
    expect(mergePins([page(), page()])).toEqual([]);
    expect(mergePins([page("a"), page()]).map((p) => p.id)).toEqual(["a"]);
  });
});
