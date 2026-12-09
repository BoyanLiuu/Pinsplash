/**
 * Gathering artworks from the Art Institute of Chicago, for both things that do
 * it.
 *
 * **Extracted on 9 December 2026 when M10 arrived.** `build-fixtures.mts` writes
 * a committed ~230-row module for phase 1's tests; `ingest-aic.ts` writes 300
 * per topic into Postgres. They differ in *where the rows go* and in nothing
 * else — same queries, same licence check, same colour and alt-text rules, same
 * tag ordering, same hash for `feed_rank`. Two copies of this would be two sets
 * of rules for one library, and the fixture is supposed to be a small sample of
 * exactly what the database holds.
 *
 * **Throttling.** The museum's docs ask for about one request a second and a
 * `AIC-User-Agent` header identifying the client. Both are honoured here, and a
 * 429 or 5xx backs off and retries rather than failing the run.
 */
import { z } from "zod";

import { orientationFor } from "../../src/lib/feed/pin.ts";
import type { PhotoRow } from "../../src/lib/feed/pin.ts";
import { TOPICS } from "../../src/lib/feed/topics.ts";
import type { Topic } from "../../src/lib/feed/topics.ts";
import {
  COLOR_BUCKET_IDS,
  colorBucketFor,
} from "../../src/lib/search/colors.ts";
import type { ColorBucket } from "../../src/lib/search/colors.ts";
import { normaliseTags } from "../../src/lib/uploads/tags.ts";

/** The museum's docs ask for roughly one request a second. */
const REQUEST_INTERVAL_MS = 1100;

/** Identifies this client, as their documentation asks. */
const USER_AGENT = "pinsplash ingest (github.com/BoyanLiuu/Pinsplash)";

const AIC_SEARCH = "https://api.artic.edu/api/v1/artworks/search";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;

/**
 * One request, spaced and retried.
 *
 * **Retries on 429 and 5xx, never on a 4xx that is our fault.** A rate limit or
 * a bad gateway is the server asking us to wait; a 400 is a query we wrote
 * wrongly, and retrying it only asks again more slowly. The backoff doubles so a
 * genuinely throttled run slows down instead of hammering through — which
 * matters more for the 300-per-topic ingest than for the fixture.
 */
const fetchJson = async (
  url: string,
  init?: RequestInit,
  attempt = 1,
): Promise<unknown> => {
  const wait = lastRequestAt + REQUEST_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      "AIC-User-Agent": USER_AGENT,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (response.ok) return response.json();

  const retryable = response.status === 429 || response.status >= 500;
  if (retryable && attempt <= 4) {
    const backoff = REQUEST_INTERVAL_MS * 2 ** attempt;
    process.stdout.write(
      `  ${response.status} from the museum; waiting ${backoff}ms (attempt ${attempt})\n`,
    );
    await sleep(backoff);
    return fetchJson(url, init, attempt + 1);
  }

  throw new Error(`${response.status} ${response.statusText} for ${url}`);
};

/**
 * One list of items from the API, parsed element by element.
 *
 * The envelope is parsed strictly — if the API stops returning `data`, the run
 * fails loudly — while a single item that does not fit is skipped with a note.
 * One unusable record in a hundred is normal; a changed envelope is not.
 */
const parseItems = <T>(
  items: readonly unknown[],
  schema: z.ZodType<T>,
  label: string,
): T[] => {
  const parsed: T[] = [];
  let skipped = 0;
  for (const item of items) {
    const result = schema.safeParse(item);
    if (result.success) parsed.push(result.data);
    else skipped++;
  }
  if (skipped > 0) {
    process.stdout.write(`  ${label}: skipped ${skipped} unparseable\n`);
  }
  return parsed;
};

// --- the museum -------------------------------------------------------------

const artworkSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().nullish(),
  artist_title: z.string().nullish(),
  artist_id: z.number().int().positive().nullish(),
  image_id: z.string().nullish(),
  is_public_domain: z.boolean(),
  thumbnail: z
    .object({
      width: z.number().int().positive().nullish(),
      height: z.number().int().positive().nullish(),
      alt_text: z.string().nullish(),
      lqip: z.string().nullish(),
    })
    .nullish(),
  color: z
    .object({
      h: z.number(),
      s: z.number(),
      l: z.number(),
      // What share of the image that colour actually covers. Load-bearing — see
      // `dominantColourOf`.
      percentage: z.number().nullish(),
    })
    .nullish(),
  subject_titles: z.array(z.string()).nullish(),
  style_titles: z.array(z.string()).nullish(),
  classification_titles: z.array(z.string()).nullish(),
  // The museum label: when it was made, what it is made of, how big it is.
  date_display: z.string().nullish(),
  medium_display: z.string().nullish(),
  dimensions: z.string().nullish(),
});

const searchEnvelopeSchema = z.object({ data: z.array(z.unknown()) });

export type Artwork = z.infer<typeof artworkSchema>;

const FIELDS = [
  "id",
  "title",
  "artist_title",
  "artist_id",
  "image_id",
  "is_public_domain",
  "thumbnail",
  "color",
  "subject_titles",
  "style_titles",
  "classification_titles",
  "date_display",
  "medium_display",
  "dimensions",
];

/**
 * The works that carry one of a topic's subject terms.
 *
 * **A bool filter, not a free-text `q`.** Measured 9 December 2026: `q=landscape`
 * with the public-domain filter reports the *filter's* total — 62,317 — for every
 * query, because the match ORs the words and almost everything in the collection
 * contains one of them. It ranks sensibly but it cannot tell you a work is
 * actually a landscape. A `terms` filter on `subject_titles` can, and it is what
 * the topic counts were measured with.
 *
 * Posted rather than sent as a query string: the same JSON passed as `?query=`
 * is silently ignored, which is how the first version of this came to return the
 * same 133,418 rows for all nine topics.
 */
export const artworksBySubject = async (
  subjects: readonly string[],
  limit: number,
  page = 1,
): Promise<Artwork[]> => {
  const body = {
    limit,
    page,
    fields: FIELDS,
    query: {
      bool: {
        filter: [
          // Only works the museum itself marks public domain. Anything else is
          // copyrighted and out of scope (ARCHITECTURE Appendix A).
          { term: { is_public_domain: true } },
          // A catalogue record with no digitised image cannot be a tile.
          { exists: { field: "image_id" } },
          { terms: { "subject_titles.keyword": [...subjects] } },
        ],
      },
    },
  };
  const envelope = searchEnvelopeSchema.parse(
    await fetchJson(AIC_SEARCH, { method: "POST", body: JSON.stringify(body) }),
  );
  return parseItems(
    envelope.data,
    artworkSchema,
    `subjects ${subjects[0]} p${page}`,
  );
};

/**
 * Works matching words, for the passes that hunt a *shape* or a *colour* rather
 * than a subject — "hanging scroll", "violet flower". Relevance is exactly what
 * those want, and subject membership is not.
 */
export const artworksByWords = async (
  query: string,
  limit: number,
): Promise<Artwork[]> => {
  const url = new URL(AIC_SEARCH);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("fields", FIELDS.join(","));
  url.searchParams.set("query[term][is_public_domain]", "true");
  const envelope = searchEnvelopeSchema.parse(await fetchJson(url.toString()));
  return parseItems(envelope.data, artworkSchema, `words "${query}"`);
};

/**
 * The colour to paint under the tile while the image loads.
 *
 * **`color` is not a dominant colour for a painting, and taking it on trust was
 * wrong.** The museum ships it with a `percentage` saying how much of the image
 * it covers, and measured over twelve portraits only *one* was above 10%: three
 * were 0.00%, one of them `h353` — a red — from a **three-pixel** cluster, on
 * Cassatt's pale blue "The Child's Bath". Used anyway, that colour is the
 * placeholder a reader sees before the image arrives *and* the row's membership
 * of a search swatch, so the Yellow filter filled with paintings that are not
 * yellow: 28.4% of the library, which is what made `colors.test.ts`'s ceiling
 * look like it needed raising. The ceiling was not the problem.
 *
 * So `color` is used only when it covers enough of the image to be the thing a
 * reader would call its colour, and otherwise the `lqip` — a ~10-pixel GIF of
 * the actual image — is averaged instead. A review caught this.
 */
export const MIN_COLOUR_COVERAGE = 0.1;

const dominantColourOf = (artwork: Artwork): string | null => {
  const { color, thumbnail } = artwork;
  const covers = (color?.percentage ?? 0) >= MIN_COLOUR_COVERAGE;
  if (color && covers) return hslToHex(color.h, color.s, color.l);

  // The image's own average, or the accent colour if there is no placeholder to
  // average — a wrong-ish colour still beats refusing a row the layout can
  // otherwise place.
  return (
    averageOfLqip(thumbnail?.lqip) ??
    (color ? hslToHex(color.h, color.s, color.l) : null)
  );
};

/**
 * Works whose *dominant colour* falls in a hue range.
 *
 * **This is the question the colour top-up actually has**, and the first version
 * asked a different one. It searched words — "violet iris flower", "magenta
 * peony" — and kept 0 rows for both buckets, because the dominant colour of a
 * painting of a violet iris is the brown it was painted against. The museum
 * stores `color` as HSL, so the hue can be filtered directly: measured
 * 9 December 2026, 11 public-domain works sit in purple's 265–295° and 69 in
 * magenta's 305–335°.
 *
 * The computed bucket still decides what is kept: a row the hue filter returned
 * but our own boundaries place elsewhere is discarded rather than relabelled.
 */
export const artworksByHue = async (
  hueFrom: number,
  hueTo: number,
  limit: number,
): Promise<Artwork[]> => {
  const body = {
    limit,
    fields: FIELDS,
    query: {
      bool: {
        filter: [
          { term: { is_public_domain: true } },
          { exists: { field: "image_id" } },
          { range: { "color.h": { gte: hueFrom, lt: hueTo } } },
          // **Coverage, not saturation**, and the swap is the whole fix. Asking
          // for `s >= 15` returned 1 work in the purple range, because this
          // collection's purples are muted lavenders and aubergines; asking for
          // a colour that actually covers a tenth of the image returns 277. It
          // also matches what `dominantColourOf` will do with the row: below
          // that coverage it ignores `color` entirely and averages the
          // placeholder instead, so a row fetched on a 0.3% accent would not
          // land in the bucket it was fetched for.
          { range: { "color.percentage": { gte: MIN_COLOUR_COVERAGE } } },
          // **And a saturation floor, which is not the one that was here
          // before.** `s >= 15` *alone* returned 1 purple work, because it was
          // matching accent colours covering a fraction of a percent. Paired
          // with coverage it means something different: a colour that both
          // dominates the image and has enough hue for our own boundaries to
          // call it purple rather than grey (`ACHROMATIC_SATURATION` is 10%).
          // Without it the candidate pool is 277 muted lavenders that all
          // compute to black-and-white and are discarded locally.
          { range: { "color.s": { gte: 12 } } },
        ],
      },
    },
  };
  const envelope = searchEnvelopeSchema.parse(
    await fetchJson(AIC_SEARCH, { method: "POST", body: JSON.stringify(body) }),
  );
  return parseItems(envelope.data, artworkSchema, `hue ${hueFrom}-${hueTo}`);
};

/** The museum returns a dominant colour as HSL with `s` and `l` as percentages. */
const hslToHex = (h: number, s: number, l: number): string => {
  const saturation = s / 100;
  const lightness = l / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const match = lightness - chroma / 2;

  const sector = Math.floor(h / 60) % 6;
  const rgb = [
    [chroma, secondary, 0],
    [secondary, chroma, 0],
    [0, chroma, secondary],
    [0, secondary, chroma],
    [secondary, 0, chroma],
    [chroma, 0, secondary],
  ][sector];

  const channel = (value: number) =>
    Math.round((value + match) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
};

/**
 * The average of the thumbnail's own placeholder, for the rows the museum gives
 * no `color` for.
 *
 * **Measured: 1 row in 43 has no `color`**, and `dominant_color` is `NOT NULL`
 * because the layout paints it under every tile before the image arrives. A grey
 * default would be a visible lie on a gold-leaf screen; the `lqip` is a ~10-pixel
 * GIF of the actual image, so its colour table averages to something true.
 *
 * **The table's length is read, not assumed.** It starts at byte 13, three bytes
 * an entry, and byte 10 is the logical screen descriptor's packed field: bit 7
 * says whether there is a global colour table at all and bits 0-2 hold `N`, for
 * `2^(N+1)` entries. An earlier version read a fixed 48 bytes — right only for
 * `N = 3` — so a thumbnail with a smaller palette had LZW-compressed image
 * bytes averaged in as though they were colours. That is not a near miss: this
 * is the path 11 of 12 measured works take, and the hex it returns also decides
 * the row's colour bucket.
 */
const averageOfLqip = (lqip: string | null | undefined): string | null => {
  if (!lqip?.startsWith("data:image/gif;base64,")) return null;
  const bytes = Buffer.from(lqip.slice(lqip.indexOf(",") + 1), "base64");
  if (bytes.length < 13) return null;

  const packed = bytes[10];
  // No global colour table means there is nothing here to average; the colours
  // would be in a local table after an image descriptor, which no `lqip` the
  // museum serves has used.
  if ((packed & 0b1000_0000) === 0) return null;
  const tableEntries = 2 ** ((packed & 0b111) + 1);
  const tableEnd = Math.min(bytes.length, 13 + tableEntries * 3);

  let red = 0;
  let green = 0;
  let blue = 0;
  let entries = 0;
  for (let at = 13; at + 2 < tableEnd; at += 3) {
    red += bytes[at];
    green += bytes[at + 1];
    blue += bytes[at + 2];
    entries++;
  }
  if (entries === 0) return null;
  const channel = (total: number) =>
    Math.round(total / entries)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(red)}${channel(green)}${channel(blue)}`;
};

/**
 * A description worth announcing, or nothing.
 *
 * **Measured: 26 of 43 descriptions are the generic form** — "A work made of oil
 * on panel", which is the museum's placeholder for an undescribed work. It is
 * *worse* than the title for someone who cannot see the image: the title at
 * least names the subject. So the generic form is rejected and `altTextFor`
 * falls back to the title, which is what that fallback is for.
 */
const GENERIC_ALT = /^a work made of/i;

const describedAlt = (artwork: Artwork): string | null => {
  const text = artwork.thumbnail?.alt_text?.trim();
  if (!text || GENERIC_ALT.test(text)) return null;
  return text;
};

/**
 * Which of our nine topics a work belongs to, from its own subjects.
 *
 * **Derived, not assigned.** The pass that found a work knows which topic it
 * searched for, but the work may carry two or three of our subjects — a seascape
 * is Water *and* Landscapes. Deriving every match here is what ARCHITECTURE
 * Appendix D.1 means by "an image can belong to two topics", and it is cheaper
 * and more honest than searching the same work under nine queries.
 *
 * Returns an empty array for a work in none of them, which is a real case for
 * the shape and colour passes: those hunt a 1:12 scroll or a magenta plate, and
 * such a work belongs in All and in no tab rather than being filed under a
 * subject it does not have.
 */
export const topicsFor = (artwork: Artwork): Topic[] => {
  const subjects = new Set(
    (artwork.subject_titles ?? []).map((s) => s.toLowerCase()),
  );
  return TOPICS.filter(({ slug }) =>
    TOPIC_SUBJECTS[slug].some((term) => subjects.has(term.toLowerCase())),
  ).map(({ slug }) => slug);
};

export const artworkRow = (
  artwork: Artwork,
  topics: Topic[],
): PhotoRow | null => {
  // The licence is checked per row, not trusted from the query: two of the first
  // forty-five rows a filtered search returned were not public domain.
  if (!artwork.is_public_domain) return null;
  if (!artwork.image_id) return null;

  const width = artwork.thumbnail?.width ?? 0;
  const height = artwork.thumbnail?.height ?? 0;
  if (!width || !height) return null;

  const dominantColor = dominantColourOf(artwork);
  if (!dominantColor) return null;

  const title = artwork.title?.trim() || null;
  const altText = describedAlt(artwork);
  if (!altText && !title) return null;

  /**
   * The slug first, then the work's own subjects and style.
   *
   * **Order decides what survives the cap of ten** (Boyan, 9 December 2026).
   * `term_titles` is the union of subject, style, classification and material —
   * verified — so taking it whole fills the cap with "oil paint (paint)" and
   * "organic material", and those become chips on the detail page that link to a
   * search nobody wants. Subject and style are the picture and the period, which
   * is what a reader clicking a chip is asking about.
   */
  /**
   * The slug, then the **movement**, then the subjects.
   *
   * **Style comes before subject because of the cap, and a review measured the
   * cost of having it last.** 153 of 236 rows filled all ten tags, and
   * `style_titles` sat behind a subject list that is often fifteen terms long —
   * so the movement was truncated off exactly the rows that are richest:
   * `ukiyo-e` survived on **0** rows and `impressionism` on 12. That is the
   * opposite of what `topics.ts` says this design is for, which is that
   * movements are the interesting tags precisely because they are not tabs.
   *
   * Subjects still fill most of the space, which is right — they describe the
   * picture. Style is one or two terms and goes first because it is the one a
   * reader would click.
   */
  const described = [
    ...topics,
    ...(artwork.style_titles ?? []),
    ...(artwork.subject_titles ?? []),
  ];

  /**
   * **What the object is, when nobody recorded what the picture shows.**
   * Measured: 5 rows in 236 have no subject, no style and no topic — catalogued
   * works whose only terms are a classification, like the etching "The
   * Swineherd" (`["etching", "print", "prints and drawing"]`). Zero tags means
   * no chips on the detail page, nothing for search to match beyond the title,
   * and nothing for the typeahead, so classification is the floor.
   *
   * A *fallback* and not part of the normal set on purpose: taking
   * classification for every row is what fills the cap of ten with "oil paint
   * (paint)" and turns the chips into a materials list.
   */
  const tags = normaliseTags(
    (described.length > 0
      ? described
      : [...topics, ...(artwork.classification_titles ?? [])]
    ).join(", "),
  );

  return {
    id: `aic:${artwork.id}`,
    source: "aic",
    width,
    height,
    dominantColor,
    altText,
    title,
    creatorName: artwork.artist_title?.trim() || null,
    creatorUrl: artwork.artist_id
      ? `https://www.artic.edu/artists/${artwork.artist_id}`
      : null,
    sourceUrl: `https://www.artic.edu/artworks/${artwork.id}`,
    aicImageId: artwork.image_id,
    cdnKey: null,
    orientation: orientationFor(width, height),
    colorBucket: colorBucketFor(dominantColor),
    tags,
    // Trimmed, and empty becomes null: a `<dd>` containing "" is a row of the
    // facts list with a label and nothing beside it.
    dateDisplay: artwork.date_display?.trim() || null,
    medium: artwork.medium_display?.trim() || null,
    physicalDimensions: artwork.dimensions?.trim() || null,
    feedRank: 0,
  };
};

// --- feed_rank --------------------------------------------------------------

/**
 * A unique integer per pin, derived from its id.
 *
 * The All and topic feeds are ordered by it, so it has to mix the subjects —
 * ordering by anything the museum supplies would group all the landscapes before
 * all the portraits, and the wall would read as nine blocks. Hashing the id gives
 * a fixed, arbitrary interleaving that is the same on every machine, which is
 * what the keyset cursor needs (Appendix D.1).
 *
 * **Non-negative, always.** Negative ranks are reserved for uploads, which take
 * `MIN(feed_rank) - 1` so the newest sits first in All (Boyan, 9 December 2026).
 * A library row straying negative would collide with that.
 *
 * **`existing` is what makes a re-ingest safe**, and without it the second run
 * fails. `feed_rank` is `UNIQUE`, the hash is taken modulo a million, and at
 * 2,582 rows a collision inside one run is not unlikely but *expected* — the
 * birthday bound puts it near certain, which is why the stepping below exists.
 * A fresh run starting with an empty `taken` set then hands a stepped-aside rank
 * to a row while the row that holds it is still in the table, and the ingest's
 * single transaction rolls the whole library back on the unique violation.
 *
 * So a row the database already knows **keeps the rank it has**, and new rows
 * step past every rank in use. Nothing existing moves, which is also what keeps
 * outstanding keyset cursors valid across an ingest.
 */
export const assignFeedRanks = (
  rows: PhotoRow[],
  /** `id → feed_rank` for every row already stored. Empty for the fixture. */
  existing: ReadonlyMap<string, number> = new Map(),
): PhotoRow[] => {
  const taken = new Set<number>(existing.values());
  const ranked = rows.map((row) => {
    const held = existing.get(row.id);
    if (held !== undefined) return { ...row, feedRank: held };

    let hash = 0x811c9dc5;
    for (let index = 0; index < row.id.length; index++) {
      hash ^= row.id.charCodeAt(index);
      hash +=
        (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
      hash >>>= 0;
    }
    // Collisions are catastrophic for a keyset cursor, so step until the rank is
    // free rather than hoping.
    let rank = hash % 1_000_000;
    while (taken.has(rank)) rank = (rank + 1) % 1_000_000;
    taken.add(rank);
    return { ...row, feedRank: rank };
  });
  return ranked.sort((a, b) => a.feedRank - b.feedRank);
};

// --- the shapes the layout has to survive -----------------------------------

/**
 * Appendix C rule 1 asks the fixture to include a 1:12 scroll, a 5:1 panorama, a
 * square and one image with no alt text, because each one is a shape the layout
 * either clamps or places badly, and a fixture of ordinary rectangles never
 * exercises the clamp at all.
 *
 * The museum holds real examples, so they are searched for by name and then
 * picked by measured aspect ratio rather than invented. **No topic is forced on
 * them**: `topicsFor` decides, and a hanging scroll in none of our nine subjects
 * simply appears in All.
 */
const EXTREME_SEARCHES: {
  label: string;
  /** Tried in order; the best row across all of them wins. */
  queries: string[];
  /** Larger is more extreme. */
  measure: (row: PhotoRow) => number;
  /** What `measure` has to reach, or the search has not found an extreme at all. */
  minimum: number;
  /** Why that number is the threshold. Printed when the search misses it. */
  requirement: string;
}[] = [
  {
    label: "tall scroll",
    // Pillar prints (hashira-e) and hanging scrolls are the museum's tallest
    // public-domain formats by a wide margin.
    queries: [
      "pillar print hashira-e",
      "hanging scroll",
      "kakemono scroll",
      "scroll calligraphy",
    ],
    measure: (row) => row.height / row.width,
    // The tile clamp's tall end is 2.2 column widths. A row has to be past it to
    // exercise the clamp at all, and comfortably past it for the clamped tile to
    // look like a deliberate crop rather than a rounding error.
    minimum: 4,
    requirement: "height/width ≥ 4 (the clamp's tall end is 2.2)",
  },
  {
    label: "wide panorama",
    queries: [
      "handscroll landscape",
      "panorama scroll",
      "frieze procession relief",
    ],
    measure: (row) => row.width / row.height,
    // The clamp's wide end is 0.42 column widths of height, i.e. 1/0.42 ≈ 2.38
    // of width. 3 is past it with room to spare.
    minimum: 3,
    requirement: "width/height ≥ 3 (the clamp's wide end is 1/0.42 ≈ 2.38)",
  },
  {
    label: "square",
    queries: ["square plate", "square tile ornament", "square album leaf"],
    // Closest to square, so `measure` is 0 for an exact square and negative for
    // anything else.
    measure: (row) => -Math.abs(row.width / row.height - 1),
    // Exactly square. Both dimensions are integers, so an equal pair is exactly
    // 0 here — no tolerance needed, and "nearly square" is not the shape the
    // layout needs a case for.
    minimum: 0,
    requirement: "width === height exactly",
  },
];

/**
 * Colour buckets the subject passes are unlikely to fill.
 *
 * A bucket is computed from an image's dominant colour, never searched for, so a
 * library gathered by subject reflects what the collection is made of — and a
 * museum's public domain is oil, ink and paper. Measured on the first
 * artwork-only run: yellow 67, orange 46, black-and-white 55, **purple 0 and
 * magenta 0**. An empty bucket is a swatch in the search UI that can only ever
 * return nothing: a control that looks broken rather than a filter with no
 * matches.
 *
 * So those two buckets are asked for by hue, inside our own boundaries
 * (`HUE_RANGES` in `lib/search/colors.ts`: purple is 260–300°, magenta
 * 300–340°). The range is kept a few degrees inside each edge so that
 * converting the museum's HSL to hex and back cannot round a row across the
 * boundary into a bucket it was not fetched for.
 */
const COLOR_TOPUP_HUES: {
  bucket: ColorBucket;
  hueFrom: number;
  hueTo: number;
}[] = [
  // **Measured 9 December 2026: the museum's entire public-domain collection
  // holds ONE work whose dominant colour is purple** (a furnishing-fabric
  // panel) and nine that are magenta, mostly textiles. So this pass cannot
  // reach `TOPUP_PER_BUCKET` for purple and is not supposed to — `keepUpTo`
  // takes what exists, and the guard at the end of the run asks only that no
  // swatch is empty. A filter offering purple and returning one artwork is
  // honest; one returning nothing is a broken control.
  //
  // **Inside the boundaries, with margin, which these did not have.** Purple
  // started at 255 — five degrees *below* its own 260 lower bound, so the pass
  // spent requests on blues that `accept` then threw away — and magenta sat
  // exactly on 300 and 340, where converting the museum's HSL to hex and back
  // can round a row out of the bucket it was fetched for and leave the swatch
  // empty after all.
  { bucket: "purple", hueFrom: 264, hueTo: 296 },
  { bucket: "magenta", hueFrom: 304, hueTo: 336 },
];

/** How many rows a top-up aims for. More than one, so the bucket's feed is not a single tile. */
export const TOPUP_PER_BUCKET = 4;

/**
 * Add up to `limit` new rows to the library, and say how many were added.
 *
 * Every gathering pass wants the same three rules — stop at the limit, skip
 * anything the row builder rejects, and never replace a row already held.
 * `accept` is the one part that differs: the colour pass also discards a row
 * whose computed bucket is not the one it is filling.
 */
export const keepUpTo = (
  library: Map<string, PhotoRow>,
  items: readonly Artwork[],
  limit: number,
  toRow: (item: Artwork) => PhotoRow | null,
  accept: (row: PhotoRow) => boolean = () => true,
): number => {
  let kept = 0;
  for (const item of items) {
    if (kept >= limit) break;
    const row = toRow(item);
    if (!row || library.has(row.id) || !accept(row)) continue;
    library.set(row.id, row);
    kept++;
  }
  return kept;
};

/**
 * The museum's own subject terms for each of our nine topics.
 *
 * **It lives here because this is the only thing that reads it.** `topics.ts`
 * holds a slug and a label and nothing about where images come from — the
 * browser imports that file for the search field's dropdown, and ingest
 * configuration has no business in a client bundle.
 *
 * **Grouped, because the vocabulary has twins and noise.** "portrait" (1,615
 * works) and "portraits" (1,559) are separate terms; "Collected by Hugh Edwards"
 * (1,259) sits in the subject list as though it were a subject. Counts measured
 * 9 December 2026 against public-domain works with an image: Portraits 2,162 ·
 * Vessels 1,935 · Religion 1,411 · Landscapes 1,206 · Animals 887 · Flowers 738 ·
 * Interiors 508 · Cities 457 · Water 345.
 *
 * `Record<Topic, …>` rather than a lookup with a fallback, so adding a tenth
 * topic fails to compile here instead of quietly ingesting nothing for it.
 */
const TOPIC_SUBJECTS: Record<Topic, string[]> = {
  portraits: [
    "portrait",
    "portraits",
    "portraits: male subject",
    "portraits: female subject",
    "busts",
    "profile",
  ],
  landscapes: ["landscapes", "landscape", "trees", "foliage", "sky"],
  animals: ["animals", "animal", "birds", "horses", "dogs"],
  flowers: ["flowers", "flower", "floral", "plants"],
  interiors: ["interiors", "interior", "rooms", "furniture"],
  cities: [
    "cities",
    "cityscapes",
    "city",
    "architecture",
    "Chicago",
    "streets",
  ],
  water: ["water", "seascapes", "rivers", "boats", "ships"],
  religion: [
    "religion",
    "religious",
    "gods (deities)",
    "goddesses",
    "religious figures",
    "Christian subjects",
    "Christianity",
    "religious scenes",
  ],
  vessels: ["vessels", "containers", "decorative arts"],
};

// --- the whole library, gathered ---------------------------------------------

/**
 * Every pass, in order, returning ranked rows.
 *
 * **One function so the fixture and the database cannot drift.** `perTopic` is
 * the only difference between them: 25 for the committed fixture, 300 for
 * Postgres. Everything else — the subject queries, the per-row licence check,
 * the extreme shapes the layout clamp needs, the colour top-ups that keep every
 * swatch answerable, the hash that orders the feed — is the same, because the
 * fixture is meant to be a small sample of exactly what the database holds.
 *
 * It throws rather than returning a short library: an empty topic is a tab that
 * answers nothing, and an empty colour bucket is a swatch that can only ever
 * return nothing. Both are worth stopping a run for.
 */
export const gatherLibrary = async (
  perTopic: number,
  /**
   * `id → feed_rank` for rows the destination already holds, so a re-ingest
   * leaves their order alone and cannot assign a rank that is in use. The
   * fixture builder passes nothing; `ingest-aic.ts` reads the table first.
   */
  existingRanks: ReadonlyMap<string, number> = new Map(),
): Promise<PhotoRow[]> => {
  const rows = new Map<string, PhotoRow>();

  for (const topic of TOPICS) {
    // Asked for more than we keep: the licence check, a missing image and a
    // missing colour all reject rows, and a work already held under another
    // subject is skipped rather than replaced.
    const wanted = perTopic * 3;
    let kept = 0;
    // Pages of 100, which is the API's maximum, so 300 per topic is three
    // requests rather than thirty.
    for (
      let page = 1;
      kept < perTopic && page <= Math.ceil(wanted / 100);
      page++
    ) {
      const artworks = await artworksBySubject(
        TOPIC_SUBJECTS[topic.slug],
        Math.min(100, wanted),
        page,
      );
      if (artworks.length === 0) break;
      kept += keepUpTo(rows, artworks, perTopic - kept, (artwork) =>
        artworkRow(artwork, topicsFor(artwork)),
      );
    }
    process.stdout.write(`${topic.slug.padEnd(11)} ${kept}\n`);
  }

  for (const extreme of EXTREME_SEARCHES) {
    const candidates: PhotoRow[] = [];
    for (const query of extreme.queries) {
      const artworks = await artworksByWords(query, 60);
      for (const artwork of artworks) {
        const row = artworkRow(artwork, topicsFor(artwork));
        // A row already held still counts: excluding it let this pass abort the
        // whole run demanding a shape the library had already picked up.
        if (row) candidates.push(row);
      }
    }

    // An extreme that is not extreme is the failure this pass exists to prevent:
    // the library looks like it covers the clamp, `clamp.test.ts` passes, and the
    // clamp has never run.
    const best = candidates.reduce<PhotoRow | null>(
      (winner, row) =>
        winner === null || extreme.measure(row) > extreme.measure(winner)
          ? row
          : winner,
      null,
    );
    if (!best || extreme.measure(best) < extreme.minimum) {
      const found = best
        ? `best was ${best.id} at ${best.width}x${best.height}`
        : "nothing matched at all";
      throw new Error(
        `extreme "${extreme.label}" needs ${extreme.requirement}; ${found}. ` +
          `Widen its queries in EXTREME_SEARCHES.`,
      );
    }
    rows.set(best.id, best);
    process.stdout.write(
      `extreme ${extreme.label}: ${best.id} ${best.width}x${best.height} ` +
        `(${extreme.measure(best).toFixed(2)})\n`,
    );
  }

  for (const topup of COLOR_TOPUP_HUES) {
    // Rows the subject passes already put in this bucket count towards the
    // target, so a bucket the library filled on its own costs no requests.
    let held = [...rows.values()].filter(
      (row) => row.colorBucket === topup.bucket,
    ).length;
    if (held < TOPUP_PER_BUCKET) {
      const artworks = await artworksByHue(topup.hueFrom, topup.hueTo, 40);
      held += keepUpTo(
        rows,
        artworks,
        TOPUP_PER_BUCKET - held,
        (artwork) => artworkRow(artwork, topicsFor(artwork)),
        // The bucket is still *computed* from the hex, never taken from the
        // query: a row the hue filter returned but our own boundaries place
        // elsewhere is discarded rather than relabelled.
        (row) => row.colorBucket === topup.bucket,
      );
    }
    process.stdout.write(`topup ${topup.bucket}: ${held}\n`);
  }

  const ranked = assignFeedRanks([...rows.values()], existingRanks);

  const perTopicCounts = TOPICS.map(({ slug }) => ({
    slug,
    count: ranked.filter((row) => row.tags.includes(slug)).length,
  }));
  process.stdout.write(
    `\ntopics: ${perTopicCounts.map(({ slug, count }) => `${slug} ${count}`).join(", ")}\n`,
  );
  const emptyTopics = perTopicCounts.filter(({ count }) => count === 0);
  if (emptyTopics.length > 0) {
    throw new Error(
      `empty topics: ${emptyTopics.map((t) => t.slug).join(", ")}. ` +
        `Widen their terms in TOPIC_SUBJECTS.`,
    );
  }

  const perBucket = COLOR_BUCKET_IDS.map((bucket) => ({
    bucket,
    count: ranked.filter((row) => row.colorBucket === bucket).length,
  }));
  process.stdout.write(
    `colours: ${perBucket.map(({ bucket, count }) => `${bucket} ${count}`).join(", ")}\n`,
  );
  const empty = perBucket.filter(({ count }) => count === 0);
  if (empty.length > 0) {
    throw new Error(
      `empty colour buckets: ${empty.map((entry) => entry.bucket).join(", ")}. ` +
        `Add a hue range for them to COLOR_TOPUP_HUES — an empty bucket is a ` +
        `swatch that can only ever return nothing.`,
    );
  }

  return ranked;
};
