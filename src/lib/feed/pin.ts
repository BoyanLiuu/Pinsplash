import type { ColorBucket } from "@/lib/search/colors";

/**
 * The longest a pin id can be, wherever one is read from outside the app.
 *
 * Ids are `source:id` — `aic:23004`, `upload:k3f9…` — so 200 is far above
 * anything real and far below a pasted document. **One owner, because it is one
 * decision about the id's shape**: the device store validates stored ids against
 * it (`isStoredId`) and `POST /api/counts` bounds its body with it, and those two
 * disagreeing about what a pin id is would put the public-facing copy out of step
 * with the private one.
 */
export const MAX_PIN_ID_LENGTH = 200;

/**
 * A pin id as stored: a non-empty string, short enough not to be someone else's
 * data. The bound is `MAX_PIN_ID_LENGTH`, which `lib/feed/pin.ts` owns and the
 * counts endpoint reads too.
 */
export const isStoredId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_PIN_ID_LENGTH;

/**
 * Which library an image came from. Only `resolve-images.ts` may branch on it.
 *
 * **`unsplash` is gone and `upload` is named** (9 December 2026). The migration
 * replaced `photos_source_shape` with the same two values, so a union that
 * listed a retired source and omitted the one the schema permits meant an upload
 * row arriving at `rowOf`'s cast was silently mistyped.
 */
export type Source = "aic" | "upload";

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
  /** Who to credit — the museum, or the reader for an upload. */
  label: string;
  /** The photographer or the artist, when the source names one. */
  creator: string | null;
  /**
   * The creator's own page, where the source has one. The museum gives an
   * `artist_id`, so this is `artic.edu/artists/<id>` for a work with a named
   * artist and null otherwise — an anonymous Roman bust has no page, and the
   * artist is then rendered as plain text. Deliberately NOT falling back to
   * `url`: a link labelled with a person's name that opens a painting is a
   * worse answer than no link.
   */
  creatorUrl: string | null;
  /** The image's page on the source's site. */
  url: string;
  /**
   * **There is no download capability field, and that is the artwork pivot
   * paying out** (9 December 2026). It was a three-state
   * `direct | trigger | unavailable`, because Unsplash's terms require pinging
   * their endpoint on every download of their photographs and the fixture had
   * no endpoint to ping — so most of the library could not be downloaded at
   * all, and the component had to be told which rows those were.
   *
   * Every row is public domain or the reader's own upload now. Nobody is owed a
   * notification, so the field, the service function that computed it and the
   * disabled state in the button are all gone rather than hard-coded to
   * `direct`. A state with one value is not a state.
   */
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
   * AVIF file. Until M12 publishes variants to R2, an artwork's URLs point at
   * the museum's IIIF server, which serves JPEG only (ARCHITECTURE §6.4).
   */
  avifImages?: ImageSet;
  /** The museum label's facts, for the detail view. See `PhotoRow`. */
  dateDisplay: string | null;
  medium: string | null;
  physicalDimensions: string | null;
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
  /** The IIIF identifier, for an ingested artwork. Null for an upload. */
  aicImageId: string | null;
  /** Null until the publish script has uploaded every variant (M12). */
  cdnKey: string | null;
  orientation: Orientation;
  colorBucket: ColorBucket;
  /** Every tag, including the topic slugs the row was ingested under. */
  tags: readonly string[];
  /**
   * The three facts a museum label carries, all nullable.
   *
   * **These replaced the EXIF columns** (9 December 2026). Camera, lens,
   * exposure, aperture and ISO were written for photographs; a painting has
   * none of them, and a reader looking at one wants to know when it was made,
   * what it is made of and how big it is. Boyan asked for exactly these
   * alongside the artist, which `creatorName` already holds.
   *
   * Strings rather than numbers because the museum's are display strings and
   * mean more than a parse would keep: `dateDisplay` is "1888" but also "1880s"
   * and "c. 1500/10", and `physicalDimensions` is "94.3 × 53.6 cm (37 1/8 ×
   * 21 1/8 in.)" — two unit systems, sometimes with a frame measured
   * separately. An upload's reader types them by hand (M11a), which is the
   * other reason not to pretend they are structured.
   */
  dateDisplay: string | null;
  medium: string | null;
  physicalDimensions: string | null;
  /** Unique. The fixed order of the All and topic feeds. */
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
