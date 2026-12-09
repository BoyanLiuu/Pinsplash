import type { ColorBucket } from "@/lib/search/colors";

/** Which library an image came from. Only `resolve-images.ts` may branch on it. */
export type Source = "unsplash" | "aic";

export const ORIENTATIONS = ["landscape", "portrait", "squarish"] as const;

export type Orientation = (typeof ORIENTATIONS)[number];

const ORIENTATION_SET = new Set<string>(ORIENTATIONS);

/**
 * The human name for each orientation — "Square", not "squarish".
 *
 * Here rather than in the filter bar because the empty state names the same
 * filters in its own sentence, and two copies of this map is how the bar ends up
 * saying "Square" while the sentence says "squarish".
 */
export const ORIENTATION_LABEL: Record<Orientation, string> = {
  landscape: "Landscape",
  portrait: "Portrait",
  squarish: "Square",
};

/**
 * A guard, alongside `isTopic` and `isColorBucket`, so the three values a search
 * URL carries are narrowed the same way. `schema.ts` uses `z.enum(ORIENTATIONS)`
 * for the API boundary; this is for the page's own URL, which must not pull Zod
 * into the browser (M5).
 */
export const isOrientation = (value: unknown): value is Orientation =>
  typeof value === "string" && ORIENTATION_SET.has(value);

/** One width of one pin's image, at a URL the browser can choose from. */
export type ImageVariant = { width: number; height: number; url: string };

/** A pin's ladder, keyed `236x`, `474x`, … — see `images/widths.ts`. */
export type ImageSet = Record<string, ImageVariant>;

export type Attribution = {
  /** Who to credit: `Unsplash`, or the museum. */
  label: string;
  /** The photographer or the artist, when the source names one. */
  creator: string | null;
  /**
   * The creator's own page, where the source has one — Unsplash gives every
   * photographer a profile. The museum's API does not return an artist page, so
   * this is null for every artwork and the artist is rendered as plain text.
   * Deliberately NOT falling back to `url`: a link labelled with a person's name
   * that opens a painting is a worse answer than no link.
   */
  creatorUrl: string | null;
  /** The image's page on the source's site. */
  url: string;
  /**
   * Whether this image may be downloaded, and what we owe the source if it is.
   *
   * **Three states, because a URL plus `null` was only two.** This was
   * `downloadTriggerUrl: string | null`, and `null` meant two different things —
   * "nobody to notify" (an upload, a public-domain artwork) and "someone we must
   * notify and cannot yet" (an Unsplash photograph before M10 collects the
   * endpoint). The component was left to tell them apart, and the way it did
   * that was to read the `unsplash:` prefix off the id: provenance inferred
   * above the service layer, which is the one thing the note below this type
   * forbids. A review caught it.
   *
   * Unsplash's terms require a call to `links.download_location` on *every*
   * download of one of their photographs, so `trigger` is an obligation rather
   * than a feature. `unavailable` is every Unsplash row in the fixture today —
   * the ingest never collected the endpoint, so those photographs cannot be
   * downloaded from here, which is the compliant failure rather than the
   * convenient one. **M10 populates it before deploy** and this field flips to
   * `trigger` with no change above the service.
   */
  download:
    | { kind: "direct" }
    | { kind: "trigger"; url: string }
    | { kind: "unavailable" };
};

/**
 * One image in the library, as everything above the service layer sees it.
 *
 * Deliberately **no `source` field**. A tile must not be able to tell where its
 * image came from except through its attribution (ARCHITECTURE Appendix A.1
 * item 1), and `resolve-images.ts` is meant to be the only source-aware module
 * (Appendix C). Handing every component a `source` to branch on is how that rule
 * gets broken by accident.
 *
 * `width`, `height` and `dominantColor` are never null, because the layout
 * reserves a tile's box from them before any byte of the image arrives (N1).
 */
export type Pin = {
  id: string;
  /** The artwork's title, or a photograph's description. Null when neither exists. */
  title: string | null;
  /** Never empty: the source's alt text, or the title where a source has none (N9). */
  altText: string;
  /** `#rrggbb`. What the tile shows at its final size before the image loads. */
  dominantColor: string;
  /** Native pixel dimensions, which fix the tile's aspect ratio. */
  width: number;
  height: number;
  orientation: Orientation;
  /**
   * Every tag this image carries, including the topic slugs it was found under.
   *
   * **A topic is a tag** (8 December 2026). The nine in `topics.ts` stay in code
   * as labels and seed queries — a curated view over the tag space — so a topic
   * tab is a containment check rather than an equality. An image may honestly
   * belong to two topics, and an upload lands under a tab by being tagged
   * rather than by filling in a picker.
   *
   * Lowercased and trimmed; capped at ten per image for an upload.
   */
  tags: readonly string[];
  /** WebP or source-chosen format. Always present, always at least one rung. */
  images: ImageSet;
  /**
   * AVIF, present only on pins our own CDN holds — the only ones with a separate
   * AVIF file. An Unsplash pin's URLs let Unsplash's CDN choose the format
   * instead (ARCHITECTURE §6.4).
   */
  avifImages?: ImageSet;
  attribution: Attribution;
};

/**
 * One row of the library, as the fixture holds it in phase 1 and as Postgres
 * holds it from M9 (ARCHITECTURE Appendix D.1). The two are deliberately the
 * same type, so the row-to-`Pin` mapping is the same code before and after the
 * swap.
 *
 * `altText` is nullable here while the database column is `NOT NULL`. That is
 * not a divergence — a non-null column read into a nullable field is always a
 * string — and it is what lets the fixture carry an image whose source gave no
 * alt text (Appendix C rule 1), so the title fallback is exercised in phase 1
 * rather than first meeting real data at M10.
 */
export type PhotoRow = {
  id: string;
  source: Source;
  width: number;
  height: number;
  dominantColor: string;
  altText: string | null;
  title: string | null;
  creatorName: string | null;
  creatorUrl: string | null;
  sourceUrl: string;
  /** `unsplash` rows only: the hotlink base, with no query string. */
  unsplashBaseUrl: string | null;
  /** `aic` rows only: the IIIF identifier. */
  aicImageId: string | null;
  /** `aic` rows only, and null until the publish script has uploaded every variant. */
  cdnKey: string | null;
  orientation: Orientation;
  colorBucket: ColorBucket;
  /** Every tag, including the topic slugs the row was ingested under. */
  tags: readonly string[];
  /** Unsplash rows only, and null until M10 collects it. See `Attribution`. */
  downloadTriggerUrl?: string | null;
  /** Unique. The fixed order of the Editorial and topic feeds. */
  feedRank: number;
};

/**
 * The orientation of an image, from its native dimensions.
 *
 * Computed once at ingest and stored, so the filter is an indexed column rather
 * than arithmetic over every row.
 */
export const orientationFor = (width: number, height: number): Orientation => {
  const ratio = width / height;
  if (ratio >= 1.1) return "landscape";
  if (ratio <= 0.9) return "portrait";
  return "squarish";
};

/**
 * What a tile's `alt` says.
 *
 * N9: the source's alt text, falling back to the title when a source has none.
 * One helper so the ingest scripts and the read path cannot disagree about it.
 */
export const altTextFor = (row: Pick<PhotoRow, "altText" | "title">): string =>
  row.altText?.trim() || row.title?.trim() || "";

/**
 * What a heading calls this pin.
 *
 * `title` where the source gave one, and the alt text where it did not — a
 * photograph on Unsplash often has a description and no title. The two fall
 * back to each other in opposite directions: `altTextFor` prefers the alt text,
 * a heading prefers the title. Never an empty heading, because `altTextFor`
 * already guarantees `altText` is non-empty on a `Pin`.
 */
export const displayTitleFor = (pin: Pick<Pin, "title" | "altText">): string =>
  pin.title ?? pin.altText;
