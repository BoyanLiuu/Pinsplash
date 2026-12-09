import { describe, expect, it } from "vitest";

import type { PhotoRow } from "@/lib/feed/pin";

import { resolveImages } from "./resolve-images";
import { AIC_IIIF_WIDTHS } from "./widths";

const artworkRow: PhotoRow = {
  id: "aic:27992",
  source: "aic",
  width: 9310,
  height: 6237,
  dominantColor: "#8a9a6b",
  altText: null,
  title: "A Sunday on La Grande Jatte",
  creatorName: "Georges Seurat",
  creatorUrl: "https://www.artic.edu/artists/35809",
  sourceUrl: "https://www.artic.edu/artworks/27992",
  aicImageId: "2d484387-2509-5e8e-2c43-22f9981972eb",
  cdnKey: null,
  orientation: "landscape",
  colorBucket: "green",
  tags: ["landscapes"],
  dateDisplay: "1884–86",
  medium: "Oil on canvas",
  physicalDimensions: "207.5 × 308.1 cm (81 3/4 × 121 1/4 in.)",
  feedRank: 1,
};

describe("resolveImages for an artwork", () => {
  const { images } = resolveImages(artworkRow);

  it("yields only widths the museum's IIIF server will serve", () => {
    // What this catches: reusing the Unsplash ladder for artworks. 474, 736 and
    // 1080 are all answered with 403 by their server (measured — see
    // `AIC_IIIF_WIDTHS`), so every artwork tile would retry twice and then show
    // a Retry button the reader cannot do anything about.
    expect(Object.keys(images)).toEqual(AIC_IIIF_WIDTHS.map((w) => `${w}x`));
    for (const width of [474, 736, 1080]) {
      expect(images).not.toHaveProperty(`${width}x`);
    }
  });

  it("never asks for a width the image does not have", () => {
    // MEASURED, and the reason this cap exists: `aic:23004` is 332 px wide and
    // their server answers 200 at 236 and at 332 but **403 at 400, 600 and
    // 843** — it refuses to upscale. Without the cap that row carries three
    // variants every browser fails to fetch, and it is the fixture's tall
    // scroll, so it is also the tile the clamp tests are built around.
    const { images } = resolveImages({
      ...artworkRow,
      id: "aic:23004",
      width: 332,
      height: 2250,
    });
    expect(Object.keys(images)).toEqual(["236x"]);
  });

  it("falls back to the image's own width when even the first rung is too big", () => {
    // Every width up to 250 is served, so an image narrower than the smallest
    // rung can still be asked for at its own size. Returning an empty set here
    // would be a tile that can never be filled.
    const { images } = resolveImages({
      ...artworkRow,
      width: 180,
      height: 240,
    });
    expect(Object.keys(images)).toEqual(["180x"]);
    expect(images["180x"].url).toContain("/full/180,/");
  });

  it("builds a IIIF full-image URL at the requested width", () => {
    expect(images["843x"].url).toBe(
      `https://www.artic.edu/iiif/2/${artworkRow.aicImageId}/full/843,/0/default.jpg`,
    );
  });
});

describe("every variant's height", () => {
  // What this catches: a variant whose height disagrees with the box the layout
  // reserved from the pin's native dimensions. The browser would then reserve a
  // different height from its own intrinsic ratio and the tile would resize as
  // the image arrived — a layout shift N1 counts, and one that only appears on a
  // slow connection.
  //
  // Literal heights, not `Math.round(width * row.height / row.width)` again:
  // recomputing `variantHeight`'s body as the expected value compares the
  // function against itself and would agree with it however wrong it is.
  it("is the artwork's ratio at each IIIF rung", () => {
    // 9310x6237, which is not a round ratio — so these also pin the rounding.
    const { images } = resolveImages(artworkRow);
    expect(images["236x"].height).toBe(158);
    expect(images["400x"].height).toBe(268);
    expect(images["600x"].height).toBe(402);
    expect(images["843x"].height).toBe(565);
  });

  it("never rounds a tall pin's smallest rung to zero", () => {
    // The fixture's tall scroll is 332x2250. Nothing in the ladder is narrow
    // enough to round its height down to 0, and a zero-height variant would be
    // an `<img height="0">` the browser gives no box at all.
    const { images } = resolveImages({
      ...artworkRow,
      width: 332,
      height: 2250,
    });
    for (const variant of Object.values(images)) {
      expect(variant.height, `${variant.width}x`).toBeGreaterThan(0);
    }
  });
});

describe("a row that cannot produce an image", () => {
  // What this catches: a row the layout would place, reserve space for, and never
  // be able to fill. Returning an empty map would show a coloured hole; throwing
  // names the bad row.
  it("throws for an artwork with no IIIF id", () => {
    expect(() => resolveImages({ ...artworkRow, aicImageId: null })).toThrow(
      /aic:27992/,
    );
  });
});
