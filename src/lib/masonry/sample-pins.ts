import type { LayoutPin } from "./compute-layout";

/**
 * Deterministic pin shapes for the layout tests. **Test-only** — nothing in the
 * app imports this.
 *
 * Varied, repeating shapes: portraits, landscapes, squares, and the fixture's
 * two real extremes, so any test using it exercises the clamp rather than
 * exercising it by luck. `aic:23004` is a 332 × 2250 hanging scroll and
 * `aic:75317` a 40688 × 3096 panorama; both are in `fixtures/pins.ts` on
 * purpose, and both are clamped.
 *
 * One generator shared by every test that needs "some pins", because three of
 * them had grown their own and only one covered the extremes.
 * `compute-layout.test.ts` keeps its own five hand-worked pins — those are
 * chosen so the expected arithmetic is exact — and `monotonic-y.test.ts` keeps
 * its seeded generator, which is property-test input rather than a sample.
 */
const SHAPES = [
  [100, 100],
  [100, 150],
  [300, 100],
  [100, 200],
  [200, 150],
  [100, 133],
  [332, 2250], // clamped tall
  [40688, 3096], // clamped wide
] as const;

export const samplePins = (count: number): LayoutPin[] =>
  Array.from({ length: count }, (_, index) => {
    const [width, height] = SHAPES[index % SHAPES.length];
    return { id: `p${index}`, width, height };
  });
