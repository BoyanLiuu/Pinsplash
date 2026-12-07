/**
 * The colour filter's buckets, and the rule that puts an image in one.
 *
 * The prototype's swatch row (`ux-10-search-results.png`) is these eleven, in
 * this order, after the "any colour" control that clears the filter.
 *
 * A bucket is computed once, at ingest, from the image's dominant colour, and
 * stored — which is what makes the colour filter an indexed column lookup rather
 * than arithmetic over every row (ARCHITECTURE Appendix A.1 item 15). The
 * classifier therefore has to be stable: changing it means re-running an ingest,
 * not just a deploy.
 */

/**
 * The eleven buckets and their chips, **taken from the prototype** (`COLOURS` in
 * `impeccable/index.html`) rather than approximated. An earlier version of this
 * file had eyeballed near-misses of each one, and two of them classified into
 * the wrong bucket — a chip showing a colour its own filter would not match.
 *
 * `swatch` is null for black-and-white, and that is the prototype's own answer:
 * its entry carries no colour, because black-and-white is a *treatment*, not a
 * hue, and no single hex represents it. M7 renders that one chip as a split of
 * the two. Every bucket that does have a chip must classify into itself —
 * `colors.test.ts` enforces exactly that, over whichever buckets have one.
 */
export const COLOR_BUCKETS = [
  { id: "black_and_white", label: "Black and white", swatch: null },
  { id: "black", label: "Black", swatch: "#1d1d1d" },
  { id: "white", label: "White", swatch: "#f7f7f7" },
  { id: "yellow", label: "Yellow", swatch: "#e2b52a" },
  { id: "orange", label: "Orange", swatch: "#d9772c" },
  { id: "red", label: "Red", swatch: "#bd3a2c" },
  { id: "purple", label: "Purple", swatch: "#7a4fa6" },
  { id: "magenta", label: "Magenta", swatch: "#c0428d" },
  { id: "green", label: "Green", swatch: "#4d8a3b" },
  { id: "teal", label: "Teal", swatch: "#278784" },
  { id: "blue", label: "Blue", swatch: "#2e61b4" },
] as const;

export type ColorBucket = (typeof COLOR_BUCKETS)[number]["id"];

/**
 * A non-empty tuple, not a `ColorBucket[]` — see `TOPIC_SLUGS` for why: a plain
 * array widens `z.enum()`'s inferred type to `string`.
 */
export const COLOR_BUCKET_IDS = COLOR_BUCKETS.map((bucket) => bucket.id) as [
  ColorBucket,
  ...ColorBucket[],
];

const BUCKET_IDS = new Set<string>(COLOR_BUCKET_IDS);

export const isColorBucket = (value: unknown): value is ColorBucket =>
  typeof value === "string" && BUCKET_IDS.has(value);

const BY_ID = new Map(COLOR_BUCKETS.map((bucket) => [bucket.id, bucket]));

/** One bucket's row, for its swatch. */
export const colorBucket = (id: ColorBucket | null) =>
  id === null ? undefined : BY_ID.get(id);

/**
 * The human name for a bucket, and for "no bucket".
 *
 * **One owner, because three places render it:** the swatch's `title` and
 * `aria-label`, the bar's current-colour text, and the empty search's sentence.
 * `ORIENTATION_LABEL` was hoisted into `pin.ts` during M7 for exactly this
 * reason — "two copies of this map is how the bar ends up saying 'Square' while
 * the sentence says 'squarish'" — and the colour half was left unshared, which
 * is the half the empty sentence actually names.
 */
export const colorLabel = (id: ColorBucket | null): string =>
  colorBucket(id)?.label ?? "Any colour";

/** `#rrggbb` → `{ h: 0…360, s: 0…1, l: 0…1 }`. */
const hexToHsl = (hex: string) => {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const delta = max - min;

  if (delta === 0) return { h: 0, s: 0, l };

  const s = delta / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;

  return { h: (((h * 60) % 360) + 360) % 360, s, l };
};

/**
 * Hue ranges for the eight chromatic buckets, in the order they are tested.
 * `upTo` is the exclusive upper bound in degrees; red wraps, so it is both the
 * first range and the fall-through at the end.
 */
const HUE_RANGES = [
  { upTo: 20, bucket: "red" },
  // 40, not 45. The designed yellow chip is a 45.3° amber, which sat *on* the
  // 45° boundary — one rounding away from being filed as orange, and the first
  // attempt at this was to bend the chip 5° to suit the boundary instead. The
  // boundary was the thing that was wrong: an amber reads as yellow. Measured
  // cost over the library: 8 rows move from orange to yellow, every bucket stays
  // populated, and the largest is unchanged.
  { upTo: 40, bucket: "orange" },
  { upTo: 70, bucket: "yellow" },
  { upTo: 160, bucket: "green" },
  { upTo: 200, bucket: "teal" },
  { upTo: 260, bucket: "blue" },
  { upTo: 300, bucket: "purple" },
  { upTo: 340, bucket: "magenta" },
] as const satisfies readonly { upTo: number; bucket: ColorBucket }[];

/** Below this saturation an image has no colour to speak of. */
const ACHROMATIC_SATURATION = 0.1;

/** Where the colourless range splits into white, grey and black. */
const LIGHT_GREY = 0.8;
const DARK_GREY = 0.2;

/**
 * The bucket for a dominant colour.
 *
 * **Saturation decides first**, and that ordering was chosen against the real
 * library rather than guessed. The first version asked about lightness first —
 * `l ≥ 0.88` white, `l ≤ 0.12` black, then `s < 0.1` grey — and on the 209-row
 * fixture it put **80 rows (38%) into "Black and white"**, including 14 dark
 * teals and 7 dark reds, while "Green" held 3 rows and "Red" held 2. The swatch
 * labelled black-and-white returned mostly colour photographs, and the hue
 * swatches returned almost nothing. Reordering the same three tests moves it to
 * 30 grey, 34 teal, 20 yellow, 11 red — measured, not estimated.
 *
 * The rule now reads as one question and then another: *does this image have a
 * colour at all?* If not, it is white, grey or black depending on how light it
 * is. If it does, the hue says which. "Dark" and "colourless" are different
 * things, and the first version conflated them — a very dark teal is a teal
 * image, not a grey one.
 *
 * Dominant colours from Unsplash are heavily quantized (92 distinct values
 * across 209 rows, with `#262626` on 40 of them), which is what made the
 * mis-ordering so visible: a large share of the library sits exactly on the
 * achromatic axis. See `scripts/build-fixtures.mts`.
 */
export const colorBucketFor = (hex: string): ColorBucket => {
  const { h, s, l } = hexToHsl(hex);

  if (s < ACHROMATIC_SATURATION) {
    if (l >= LIGHT_GREY) return "white";
    if (l <= DARK_GREY) return "black";
    return "black_and_white";
  }

  for (const range of HUE_RANGES) {
    if (h < range.upTo) return range.bucket;
  }
  return "red";
};
