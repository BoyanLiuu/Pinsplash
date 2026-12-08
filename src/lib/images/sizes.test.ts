import { describe, expect, it } from "vitest";

import {
  columnWidth,
  columnsForViewport,
  containerChrome,
} from "@/lib/masonry/breakpoints";

import {
  BOARD_COVER_SIZES,
  BOARD_ROW_COVER_SIZES,
  OVERLAY_TILE_SIZES,
  SAVE_THUMB_SIZES,
  TILE_SIZES,
  detailSizes,
} from "./sizes";

/**
 * `sizes` against the width a tile really gets.
 *
 * Nothing on screen can show that `sizes` is wrong. The images are all there and
 * all sharp; the only symptom is bytes, and only if you look at the network
 * panel and know what to compare against. So this test evaluates the attribute
 * the way a browser would and checks the answer against `columnWidth`, which is
 * the function the layout and the CSS both use.
 */

/** Evaluate a `sizes` list at a viewport width, as a browser does. */
const resolve = (sizes: string, viewportWidth: number): number => {
  for (const entry of sizes.split(", ")) {
    const condition = entry.match(/^\(min-width: (\d+)px\) (.+)$/);
    const expression = condition ? condition[2] : entry;
    if (condition && viewportWidth < Number(condition[1])) continue;
    // `calc((100vw - Npx) / D)` — the only shape this module emits, and the
    // parser is narrow on purpose: a `sizes` string in some other shape should
    // fail loudly here rather than be silently approximated.
    const parts = expression.match(/^calc\(\(100vw - (\d+)px\) \/ ([\d.]+)\)$/);
    if (!parts) throw new Error(`cannot evaluate ${expression}`);
    return (viewportWidth - Number(parts[1])) / Number(parts[2]);
  }
  throw new Error(`no entry matched ${viewportWidth}px`);
};

/**
 * The real rendered column width at a viewport width.
 *
 * From `breakpoints.ts`, not from a copy of its tables. This file used to
 * hardcode the rail width and the whole padding scale, which meant the one test
 * guarding `sizes` would have kept passing against the old numbers after either
 * changed — the exact drift it exists to catch.
 */
const realColumnWidth = (viewportWidth: number): number =>
  columnWidth(
    viewportWidth - containerChrome(viewportWidth),
    columnsForViewport(viewportWidth),
  );

describe("TILE_SIZES", () => {
  // Every boundary of both breakpoint tables, either side, plus a few widths in
  // between. The boundaries are where an off-by-one in the comparison shows.
  const widths = [
    320, 375, 639, 640, 641, 800, 1023, 1024, 1025, 1200, 1399, 1400, 1401,
    1600, 1799, 1800, 1801, 2000, 2199, 2200, 2201, 2560, 3840,
  ];

  it.each(widths)("promises the real column width at %ipx", (width) => {
    // Within a pixel: the divisor is rounded to two decimals, and `100vw`
    // includes a scrollbar the container does not have. Both are deliberate and
    // both err towards a slightly larger variant.
    expect(
      Math.abs(resolve(TILE_SIZES, width) - realColumnWidth(width)),
      `${width}px: promised ${resolve(TILE_SIZES, width)}, real ${realColumnWidth(width)}`,
    ).toBeLessThan(1);
  });

  it("picks the 474px variant for a 2x phone, not the 1080px one", () => {
    // The concrete waste this attribute exists to prevent. At 375 px the column
    // is about 170 px, so a 2x screen needs ~340 real pixels: the 474 rung. A
    // `sizes` of `100vw` — the value a `sizes`-less `srcset` falls back to —
    // would ask for 750 and fetch 1080.
    const promised = resolve(TILE_SIZES, 375);
    const needed = promised * 2;
    const ladder = [236, 474, 736, 1080];
    const chosen = ladder.find((rung) => rung >= needed) ?? 1080;
    expect(chosen).toBe(474);

    const naive = 375 * 2;
    expect(ladder.find((rung) => rung >= naive)).toBe(1080);
  });

  it("lists its conditions widest first", () => {
    // What this catches: an ascending list. `sizes` takes the first matching
    // condition, so `(min-width: 640px)` first would answer for every screen
    // above 640 — including a 2560 px monitor, which would then be told a tile
    // is 1200 px wide.
    const minWidths = [...TILE_SIZES.matchAll(/\(min-width: (\d+)px\)/g)].map(
      ([, width]) => Number(width),
    );
    expect(minWidths).toEqual([...minWidths].sort((a, b) => b - a));
    // And the last entry is the unconditional default.
    expect(TILE_SIZES.split(", ").at(-1)).not.toContain("min-width");
  });
});

describe("every sizes list this app emits", () => {
  const lists = {
    TILE_SIZES,
    OVERLAY_TILE_SIZES,
    BOARD_COVER_SIZES,
    BOARD_ROW_COVER_SIZES,
    SAVE_THUMB_SIZES,
    "detailSizes(landscape)": detailSizes({ width: 3000, height: 2000 }),
    "detailSizes(portrait)": detailSizes({ width: 2441, height: 3254 }),
  };

  it("never uses a CSS custom property", () => {
    /**
     * **The one syntax error in `sizes` that fails silently and expensively.**
     * `sizes` is read by the resource-selection algorithm *before* any CSS is
     * applied, so a `var()` makes the whole source-size entry invalid — and with
     * no valid entry the browser falls back to `100vw` and picks the top rung.
     *
     * Measured when M8 did exactly this: every related thumbnail in the overlay
     * fetched the 1,080 px file, **7.85 MiB per opening against 0.68 MiB
     * correct** — 11× worse, and worse than the bug the change was fixing. The
     * expression looked perfectly reasonable and the page looked perfectly fine.
     *
     * `min()`, `calc()`, `rem`, `vw` and `vh` are all legal here; only `var()`
     * is not.
     */
    for (const [name, value] of Object.entries(lists)) {
      expect(
        value,
        `${name} uses var(), which sizes cannot resolve`,
      ).not.toContain("var(");
    }
  });

  it("is a non-empty list of comma-separated source sizes", () => {
    // Cheap shape check, so a template that silently produced `""` or `NaN`
    // cannot pass the test above by containing nothing at all.
    for (const [name, value] of Object.entries(lists)) {
      expect(value, name).toMatch(/\S/);
      expect(value, `${name} contains NaN`).not.toContain("NaN");
      expect(value, `${name} contains undefined`).not.toContain("undefined");
    }
  });
});
