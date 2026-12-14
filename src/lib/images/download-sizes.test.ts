import { describe, expect, it } from "vitest";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { decimal } from "@/lib/format/counts";
import { resolveImages } from "@/lib/images/resolve-images";
import { downloadSizes, pixelSize } from "@/lib/images/download-sizes";

/**
 * What the download menu offers (`ux-8`, M10b).
 *
 * The menu is the only place in the app that shows a reader a *list of files*,
 * so the two ways it can lie are both about honesty rather than layout: it can
 * offer a width the source will refuse, and it can state a size the file is not.
 */

describe("the sizes offered for a download", () => {
  it("offers exactly the rungs that exist, and nothing wider", () => {
    /**
     * **What this catches: a menu built from the width constant.** The museum's
     * IIIF server answers `403` rather than upscaling, so a narrow artwork's
     * ladder is short — and a menu listing a fixed four would offer two files
     * that cannot be fetched. The reader would pick one and the download would
     * fail for no reason they can act on.
     */
    for (const row of FIXTURE_PINS) {
      const images = resolveImages(row).images;
      const sizes = downloadSizes(images);

      /**
       * **One entry per *name*, which is at most one per rung.** This asserted
       * exact equality until M12, and passed only because every fixture row has
       * `cdn_key: null` and so takes the IIIF branch, whose four widths land in
       * four different bands. A published row at 744 px has rungs
       * `[236, 474, 736, 744]` — four rungs, three names — and the dedupe is the
       * correct behaviour there, so the equality was about to become a test that
       * fails on right code.
       */
      expect(sizes.length, row.id).toBeLessThanOrEqual(
        Object.keys(images).length,
      );
      expect(new Set(sizes.map((size) => size.name)).size, row.id).toBe(
        sizes.length,
      );
      for (const size of sizes) {
        expect(size.width, row.id).toBeLessThanOrEqual(row.width);
        // Every offered row is one of the pin's own variants, by URL — not a
        // width recomputed into a URL that looks right.
        expect(Object.values(images), row.id).toContainEqual({
          width: size.width,
          height: size.height,
          url: size.url,
        });
      }
    }
  });

  it("lists them narrowest first, as the prototype's menu reads", () => {
    for (const row of FIXTURE_PINS) {
      const widths = downloadSizes(resolveImages(row).images).map(
        (size) => size.width,
      );
      expect(widths, row.id).toEqual([...widths].sort((a, b) => a - b));
    }
  });

  it("names a narrow image's only rung for its size, not its position", () => {
    /**
     * **The bug this is here for.** Naming by position — first is "Small", last
     * is "Largest" — labels the single 236 px rung of the fixture's 332 px
     * scroll as "Largest", which is true of the ladder and useless beside the
     * file. Names come from the width instead.
     */
    const narrowest = FIXTURE_PINS.reduce((smallest, row) =>
      row.width < smallest.width ? row : smallest,
    );
    const sizes = downloadSizes(resolveImages(narrowest).images);
    expect(sizes.at(-1)!.name, `${narrowest.id} at ${narrowest.width}px`).toBe(
      "Small",
    );
  });

  it("gives a large artwork four named rungs ending in Largest", () => {
    const widest = FIXTURE_PINS.reduce((largest, row) =>
      row.width > largest.width ? row : largest,
    );
    const sizes = downloadSizes(resolveImages(widest).images);
    expect(sizes.map((size) => size.name)).toEqual([
      "Small",
      "Medium",
      "Large",
      "Largest",
    ]);
  });

  it("states a rung's size with separators and a multiplication sign", () => {
    /**
     * **Against literals, because the first version restated the
     * implementation.** It asserted `pixelSize(size)` equalled a template built
     * from `size.width` and `size.height` with the same locale call — the
     * function's own body, copied into the expectation, which can only fail if
     * the two are edited apart. A review named it.
     *
     * What the assertion is actually about: thousands separators (so a 2,441 px
     * file does not read as 2441), the multiplication sign rather than a letter
     * x, and the width first.
     */
    expect(pixelSize({ width: 2441, height: 3254, url: "" })).toBe(
      "2,441 × 3,254",
    );
    expect(pixelSize({ width: 236, height: 314, url: "" })).toBe("236 × 314");
  });

  it("states each rung's own size, not the artwork's", () => {
    // The mistake this catches: a menu row reading the native dimensions beside
    // an 843 px download, which a reader cannot detect until the file is open.
    const images = resolveImages(FIXTURE_PINS[0]).images;
    for (const size of downloadSizes(images)) {
      expect(pixelSize(size)).toContain(decimal(size.width));
      expect(size.width).toBeLessThanOrEqual(FIXTURE_PINS[0].width);
    }
  });
});

describe("the names cover both ladders, not just the one they were fitted to", () => {
  /**
   * **The regression this holds.** The boundaries were 250/450/650, fitted to
   * the museum's widths. Our own ladder (236, 474, 736, 1080) came out as
   * *Small, Large, Largest, Largest* — two identical labels and no Medium, on
   * every published artwork. Nothing throws; the menu simply reads wrong, which
   * is why only a test naming both rows catches it.
   */
  const named = (widths: readonly number[]) =>
    downloadSizes(
      Object.fromEntries(
        widths.map((width) => [
          `${width}x`,
          { width, height: Math.round(width * 0.67), url: `/${width}` },
        ]),
      ),
    ).map((size) => size.name);

  it("names the museum's four widths distinctly", () => {
    expect(named([236, 400, 600, 843])).toEqual([
      "Small",
      "Medium",
      "Large",
      "Largest",
    ]);
  });

  it("names our own four widths distinctly", () => {
    expect(named([236, 474, 736, 1080])).toEqual([
      "Small",
      "Medium",
      "Large",
      "Largest",
    ]);
  });
});

describe("no two entries offer the reader the same choice", () => {
  /**
   * **`laddersFor`'s appended native rung can share a band with the rung below
   * it**, which a third review pass found: a 744 px artwork has rungs
   * `[236, 474, 736, 744]`, both of the last two "Large". Nothing throws — the
   * menu simply lists the same name twice, eight pixels apart.
   */
  const names = (widths: readonly number[]) =>
    downloadSizes(
      Object.fromEntries(
        widths.map((width) => [
          `${width}x`,
          { width, height: Math.round(width * 0.67), url: `/${width}` },
        ]),
      ),
    ).map((size) => size.name);

  it.each([
    ["a 240 px artwork", [236, 240]],
    ["a 480 px artwork", [236, 474, 480]],
    ["a 744 px artwork", [236, 474, 736, 744]],
  ])("lists each name once for %s", (_label, widths) => {
    const listed = names(widths);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("keeps the wider rung of a pair", () => {
    /**
     * The two are a choice in name only, so the better file wins — a reader
     * picking "Large" wants 744, not 736.
     */
    const sizes = downloadSizes(
      Object.fromEntries(
        [236, 474, 736, 744].map((width) => [
          `${width}x`,
          { width, height: width, url: `/${width}` },
        ]),
      ),
    );
    expect(sizes.find((size) => size.name === "Large")?.width).toBe(744);
  });

  it("still lists every distinct size for a full ladder", () => {
    // The dedupe must not swallow a rung that genuinely has its own name.
    expect(names([236, 474, 736, 1080])).toHaveLength(4);
    expect(names([236, 400, 600, 843])).toHaveLength(4);
  });
});
