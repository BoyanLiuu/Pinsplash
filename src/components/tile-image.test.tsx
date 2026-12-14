// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TileImage } from "@/components/tile-image";

/**
 * The `<picture>` element the artwork ladder is served through (M12).
 *
 * **Here rather than in a browser, and that is a limitation worth stating.**
 * `tests/e2e/picture-format.spec.ts` was to assert that Chromium downloads AVIF
 * and nothing else — the real proof. It cannot run yet: the browser suite drives
 * the committed fixture, every fixture row has `cdn_key: null`, and giving one a
 * key would resolve to a CloudFront host that does not exist, so every tile
 * would fetch nothing and show its Retry state. (An earlier version of this note
 * said the page would *throw*; `tryCdnBaseUrl()` now falls the row back to IIIF
 * instead, which means a fixture row with a key would quietly render from the
 * museum and the spec would pass while proving nothing — worse.) That assertion
 * lands at M12a against real published rows.
 *
 * What is testable now is the markup, which is most of what can silently be
 * wrong: a missing `sizes` on the `<source>`, a missing `type`, or a `<picture>`
 * appearing around a pin that has only one format. All three are invisible on
 * screen and change only which bytes are fetched — the same class of fault
 * `image-rungs.spec.ts` was written for after this milestone's `sizes` produced
 * three of them.
 */

afterEach(cleanup);

const props = {
  href: "/photo/aic:27992",
  alt: "A Sunday on La Grande Jatte",
  src: "https://cdn.test/images/abc/236.webp",
  srcSet:
    "https://cdn.test/images/abc/236.webp 236w, https://cdn.test/images/abc/474.webp 474w",
  width: 236,
  height: 158,
  eager: true,
  sizes: "(min-width: 640px) 25vw, 50vw",
};

describe("a pin with two formats", () => {
  const avifSrcSet =
    "https://cdn.test/images/abc/236.avif 236w, https://cdn.test/images/abc/474.avif 474w";

  it("offers AVIF above the WebP image", () => {
    const { container } = render(
      <TileImage {...props} avifSrcSet={avifSrcSet} />,
    );

    const source = container.querySelector("source");
    expect(source).not.toBeNull();
    expect(source!.getAttribute("type")).toBe("image/avif");
    expect(source!.getAttribute("srcset")).toBe(avifSrcSet);

    // The `<img>` stays the WebP fallback, and stays inside the `<picture>`.
    const image = screen.getByAltText(props.alt);
    expect(image.getAttribute("src")).toBe(props.src);
    expect(image.closest("picture")).not.toBeNull();
  });

  it("gives the source the same sizes as the image", () => {
    /**
     * **The bug this catches is a silent 4× over-fetch.** `<picture>` does not
     * inherit `sizes`: a `<source>` with `srcset` and no `sizes` falls back to
     * `100vw`, so every AVIF browser would pick the widest rung for a 236 px
     * column. The page looks identical — only the bytes differ, which is exactly
     * how the three `sizes` faults in `image-rungs.spec.ts` survived review.
     */
    const { container } = render(
      <TileImage {...props} avifSrcSet={avifSrcSet} />,
    );
    const source = container.querySelector("source");
    const image = screen.getByAltText(props.alt);

    expect(source!.getAttribute("sizes")).toBe(props.sizes);
    expect(source!.getAttribute("sizes")).toBe(image.getAttribute("sizes"));
  });

  it("keeps every attribute the tile depends on", () => {
    /**
     * The `<img>` is built once and rendered into either wrapper, so this is
     * really a test that the hoisting did not drop anything — `referrerPolicy`
     * most of all, without which the museum's CDN answers 403 and every tile
     * shows Retry.
     */
    render(<TileImage {...props} avifSrcSet={avifSrcSet} />);
    const image = screen.getByAltText(props.alt);

    expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(image.getAttribute("loading")).toBe("eager");
    expect(image.getAttribute("decoding")).toBe("async");
    expect(image.getAttribute("width")).toBe(String(props.width));
    expect(image.getAttribute("height")).toBe(String(props.height));
    expect(image).toHaveClass("tile-image");
  });
});

describe("a pin with one format", () => {
  it("renders no picture element at all", () => {
    /**
     * **Markup that says nothing is worse than no markup**, and this is also the
     * regression guard for every row `<picture>` must not change: an artwork the
     * publish script has not reached, and every upload. The no-AVIF path is
     * byte-for-byte what shipped at M4.
     */
    const { container } = render(<TileImage {...props} />);

    expect(container.querySelector("picture")).toBeNull();
    expect(container.querySelector("source")).toBeNull();
    expect(screen.getByAltText(props.alt).getAttribute("srcset")).toBe(
      props.srcSet,
    );
  });
});
