/**
 * Regenerates `src/lib/fixtures/pins.ts` from the two public APIs.
 *
 * The fixture it writes is a committed, read-only module — that is the artefact,
 * and this script only records where it came from. Phase 1 builds every screen
 * against it with no database, no object storage and no API calls on the read
 * path (ARCHITECTURE Appendix C). M10 replaces the fixture with Postgres behind
 * the same service signatures.
 *
 *   pnpm fixtures:build
 *
 * **It needs the network and it rewrites the fixture.** Re-running it picks up
 * whatever the two sources return today, so every screenshot and every exact-
 * placement test moves. Run it when the fixture is genuinely wrong, not as part
 * of a build.
 *
 * Metadata only. No image file is ever downloaded, and nothing is re-hosted:
 * every Unsplash row carries a hotlink base on `images.unsplash.com` and the
 * photographer's profile and photo links with the UTM parameters their
 * guidelines ask for.
 *
 * **Where the Unsplash metadata comes from, and what is wrong with that.** This
 * script reads `unsplash.com/napi/search/photos`, the endpoint their own website
 * uses. It is undocumented, it takes no `Client-ID`, and it is not the API their
 * guidelines are written about — so "built within the API guidelines" is a claim
 * this script cannot make. It is here because a fixture needs ~170 real rows
 * before any screen exists, and registering an application is a step the project
 * had not taken yet.
 *
 * It also costs something measurable. `/napi/` returns a **quantized** dominant
 * colour: 92 distinct values across 209 rows, `#262626` alone on 40 of them.
 * That is what made `colorBucketFor`'s test ordering matter so much, and it is
 * the reason the colour filter's distribution is lumpier than it should be.
 *
 * **M10's ingest must use `api.unsplash.com` with a registered `Client-ID`**,
 * which is also where the per-photo download tracking their guidelines require
 * belongs. This file is a fixture generator, not that ingest.
 */
import { writeFile } from "node:fs/promises";

import { z } from "zod";

import { altTextFor, orientationFor } from "../src/lib/feed/pin.ts";
import type { PhotoRow } from "../src/lib/feed/pin.ts";
import { TOPICS } from "../src/lib/feed/topics.ts";
import type { Topic } from "../src/lib/feed/topics.ts";
import { COLOR_BUCKET_IDS, colorBucketFor } from "../src/lib/search/colors.ts";
import type { ColorBucket } from "../src/lib/search/colors.ts";

const OUT = new URL("../src/lib/fixtures/pins.ts", import.meta.url);

/** Roughly 200 pins, about 40 of them artworks (Appendix C rule 1). */
const UNSPLASH_PER_TOPIC = 18;
const ARTWORKS_PER_TOPIC = 4;

/** Both sources ask for restraint; the museum's docs say one request a second. */
const REQUEST_INTERVAL_MS = 1100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;
const fetchJson = async (url: string): Promise<unknown> => {
  const wait = lastRequestAt + REQUEST_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }
  return response.json();
};

/**
 * One list of items from a source, parsed element by element.
 *
 * The envelope is parsed strictly — if a source stops returning a `results` or
 * `data` array at all, this script should fail loudly rather than quietly write
 * an empty fixture. Individual items are parsed leniently: a public API returns
 * the odd record with a field missing, and one of those should cost that record,
 * not the whole run. Either way nothing is cast: a cast here would assert a
 * shape nothing checked, and the shape of a third-party response is exactly what
 * this script cannot assume (`AGENTS.md`).
 */
// The trailing comma on `<T,>` is required in a `.mts` file: `<T>` there reads
// as the start of JSX, which TypeScript reserves even in a module that has none.
const parseItems = <T,>(
  items: readonly unknown[],
  schema: z.ZodType<T>,
  label: string,
): T[] => {
  const kept: T[] = [];
  let rejected = 0;
  for (const item of items) {
    const parsed = schema.safeParse(item);
    if (parsed.success) kept.push(parsed.data);
    else rejected++;
  }
  if (rejected > 0) {
    process.stdout.write(`  ${label}: skipped ${rejected} unparseable\n`);
  }
  return kept;
};

// --- Unsplash ---------------------------------------------------------------

const unsplashPhotoSchema = z.object({
  id: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  color: z.string().nullish(),
  alt_description: z.string().nullish(),
  description: z.string().nullish(),
  urls: z.object({ raw: z.string().url() }),
  links: z.object({ html: z.string().url() }),
  user: z.object({ name: z.string().min(1), username: z.string().min(1) }),
});

const unsplashSearchSchema = z.object({ results: z.array(z.unknown()) });

type UnsplashPhoto = z.infer<typeof unsplashPhotoSchema>;

/**
 * Unsplash caps a page at 30 results and roughly half of them are unusable here
 * — Unsplash+ photos on `plus.unsplash.com`, and the occasional one with no
 * dominant colour or no description at all. So pages are read until there are
 * enough, rather than one page being assumed to be enough.
 */
const unsplashPhotos = async (
  query: string,
  pages: number,
): Promise<UnsplashPhoto[]> => {
  const results: UnsplashPhoto[] = [];
  for (let page = 1; page <= pages; page++) {
    const url = new URL("https://unsplash.com/napi/search/photos");
    url.searchParams.set("query", query);
    url.searchParams.set("per_page", "30");
    url.searchParams.set("page", String(page));
    const body = unsplashSearchSchema.parse(await fetchJson(url.toString()));
    if (body.results.length === 0) break;
    results.push(
      ...parseItems(body.results, unsplashPhotoSchema, `unsplash "${query}"`),
    );
  }
  return results;
};

const unsplashRow = (photo: UnsplashPhoto, topic: Topic): PhotoRow | null => {
  // Hotlinking is only allowed from `images.unsplash.com`, and `plus.unsplash.com`
  // is the paid Unsplash+ library, which this project has no licence for. A photo
  // served from anywhere else is skipped rather than rewritten.
  const base = new URL(photo.urls.raw);
  if (base.hostname !== "images.unsplash.com") return null;
  if (!photo.color) return null;
  if (!photo.width || !photo.height) return null;

  const altText = photo.alt_description?.trim() || null;
  const title = photo.description?.trim() || null;
  if (!altText && !title) return null;

  return {
    id: `unsplash:${photo.id}`,
    source: "unsplash",
    width: photo.width,
    height: photo.height,
    dominantColor: photo.color.toLowerCase(),
    altText,
    title,
    creatorName: photo.user.name,
    // The UTM parameters Unsplash's API guidelines require on every credit link.
    creatorUrl: `https://unsplash.com/@${photo.user.username}?utm_source=pinsplash&utm_medium=referral`,
    sourceUrl: `${photo.links.html}?utm_source=pinsplash&utm_medium=referral`,
    // No query string: `resolve-images.ts` adds `w`, `auto`, `fit` and `q` itself,
    // and a base that already carried them would end up with two of each.
    unsplashBaseUrl: `${base.origin}${base.pathname}`,
    aicImageId: null,
    cdnKey: null,
    orientation: orientationFor(photo.width, photo.height),
    colorBucket: colorBucketFor(photo.color),
    tags: [topic],
    feedRank: 0,
  };
};

// --- Art Institute of Chicago ----------------------------------------------

const aicArtworkSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().nullish(),
  artist_title: z.string().nullish(),
  image_id: z.string().nullish(),
  is_public_domain: z.boolean(),
  thumbnail: z
    .object({
      width: z.number().int().positive().nullish(),
      height: z.number().int().positive().nullish(),
      alt_text: z.string().nullish(),
    })
    .nullish(),
  color: z.object({ h: z.number(), s: z.number(), l: z.number() }).nullish(),
});

const aicSearchSchema = z.object({ data: z.array(z.unknown()) });

type AicArtwork = z.infer<typeof aicArtworkSchema>;

const AIC_FIELDS =
  "id,title,artist_title,image_id,thumbnail,color,is_public_domain";

const aicArtworks = async (
  query: string,
  limit: number,
): Promise<AicArtwork[]> => {
  const url = new URL("https://api.artic.edu/api/v1/artworks/search");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("fields", AIC_FIELDS);
  // Only works the museum itself marks public domain. Anything else is
  // copyrighted and out of scope (ARCHITECTURE Appendix A).
  url.searchParams.set("query[term][is_public_domain]", "true");
  const body = aicSearchSchema.parse(await fetchJson(url.toString()));
  return parseItems(body.data, aicArtworkSchema, `aic "${query}"`);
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

const aicRow = (artwork: AicArtwork, topic: Topic): PhotoRow | null => {
  if (!artwork.is_public_domain) return null;
  if (!artwork.image_id || !artwork.color) return null;

  const width = artwork.thumbnail?.width ?? 0;
  const height = artwork.thumbnail?.height ?? 0;
  if (!width || !height) return null;

  const altText = artwork.thumbnail?.alt_text?.trim() || null;
  const title = artwork.title?.trim() || null;
  if (!altText && !title) return null;

  const dominantColor = hslToHex(
    artwork.color.h,
    artwork.color.s,
    artwork.color.l,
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
    creatorUrl: null,
    sourceUrl: `https://www.artic.edu/artworks/${artwork.id}`,
    unsplashBaseUrl: null,
    aicImageId: artwork.image_id,
    cdnKey: null,
    orientation: orientationFor(width, height),
    colorBucket: colorBucketFor(dominantColor),
    tags: [topic],
    feedRank: 0,
  };
};

// --- feed_rank --------------------------------------------------------------

/**
 * A unique integer per pin, derived from its id.
 *
 * The Editorial and topic feeds are ordered by it, so it has to mix the two
 * sources — ordering by anything the sources supply would group all the
 * photographs before all the paintings. Hashing the id gives a fixed, arbitrary
 * interleaving that is the same on every machine, which is what the keyset cursor
 * needs (Appendix D.1).
 */
const assignFeedRanks = (rows: PhotoRow[]): PhotoRow[] => {
  const taken = new Set<number>();
  const ranked = rows.map((row) => {
    let hash = 0x811c9dc5;
    for (let index = 0; index < row.id.length; index++) {
      hash ^= row.id.charCodeAt(index);
      hash +=
        (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
      hash >>>= 0;
    }
    // Collisions are vanishingly unlikely at 200 rows and catastrophic for a
    // keyset cursor if they happen, so step until the rank is free rather than
    // hoping.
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
 * either clamps or places badly, and a fixture of ordinary photographs never
 * exercises the clamp at all.
 *
 * The museum holds real examples, so they are searched for by name and then
 * picked by measured aspect ratio rather than invented.
 */
const EXTREME_SEARCHES: {
  label: string;
  topic: Topic;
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
    topic: "still",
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
    topic: "mountains",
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
    topic: "still",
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
 * Colour buckets the topic searches are unlikely to fill.
 *
 * A bucket is computed from an image's dominant colour, never searched for, so a
 * library gathered by topic reflects what photographers point cameras at —
 * forests, coasts and cities are green, blue, grey and brown. Purple and magenta
 * can end up with no rows at all, and an empty bucket is a swatch in the search
 * UI that can only ever return nothing: a control that looks broken rather than
 * a filter with no matches.
 *
 * So the buckets that come up empty get their own pass. The queries name things
 * that are actually those colours; the bucket is still *computed* from whatever
 * dominant colour the source reports, and a row whose colour lands elsewhere is
 * discarded rather than relabelled.
 */
const COLOR_TOPUP_SEARCHES: {
  bucket: ColorBucket;
  topic: Topic;
  queries: string[];
}[] = [
  {
    bucket: "purple",
    topic: "night",
    queries: [
      "purple neon light",
      "lavender field",
      "violet flower",
      "purple sky dusk",
      "ultraviolet light room",
    ],
  },
  {
    bucket: "magenta",
    topic: "still",
    queries: [
      "magenta flower",
      "pink neon sign",
      "fuchsia petals",
      "pink blossom",
      "magenta light portrait",
    ],
  },
];

/** How many rows a top-up pass aims for. More than one, so the bucket's feed is not a single tile. */
const TOPUP_PER_BUCKET = 4;

/**
 * Add up to `limit` new rows to the library, and say how many were added.
 *
 * All three gathering passes want the same three rules — stop at the limit, skip
 * anything the row builder rejects, and never replace a row already held, which
 * is what makes a photo found under two topics keep the first (ARCHITECTURE §4).
 * `accept` is the one part that differs: the colour pass also discards a row
 * whose computed bucket is not the one it is filling.
 */
const keepUpTo = <T,>(
  library: Map<string, PhotoRow>,
  items: readonly T[],
  limit: number,
  toRow: (item: T) => PhotoRow | null,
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
 * What to search each source for, per topic.
 *
 * **It lives here because this is the only thing that reads it.** It was a pair
 * of fields on `TOPICS`, in `src/lib/feed/topics.ts` — which the browser now
 * imports for the search field's dropdown, so every page was shipping ingest
 * configuration no browser can act on.
 *
 * The keywords differ per source on purpose: "fog forest" finds photographs; a
 * museum catalogue answers better to the names of things it holds.
 *
 * `Record<Topic, …>` rather than a lookup with a fallback, so adding a tenth
 * topic fails to compile here instead of quietly ingesting nothing for it.
 */
const TOPIC_QUERIES: Record<Topic, { unsplash: string; museum: string }> = {
  forest: { unsplash: "fog forest", museum: "forest trees landscape" },
  coast: { unsplash: "coast sea waves", museum: "seascape coast harbor" },
  mountains: { unsplash: "mountains peaks", museum: "mountain landscape" },
  cities: { unsplash: "city street architecture", museum: "city street view" },
  interiors: { unsplash: "interior room design", museum: "interior room" },
  still: { unsplash: "still life objects", museum: "still life" },
  animals: { unsplash: "wild animals", museum: "animals birds" },
  night: { unsplash: "night sky stars", museum: "night moon" },
  people: { unsplash: "portrait people", museum: "portrait figure" },
};

const main = async () => {
  const rows = new Map<string, PhotoRow>();

  for (const topic of TOPICS) {
    const photos = await unsplashPhotos(TOPIC_QUERIES[topic.slug].unsplash, 2);
    const kept = keepUpTo(rows, photos, UNSPLASH_PER_TOPIC, (photo) =>
      unsplashRow(photo, topic.slug),
    );
    process.stdout.write(`unsplash ${topic.slug}: ${kept}\n`);
  }

  for (const topic of TOPICS) {
    const artworks = await aicArtworks(
      TOPIC_QUERIES[topic.slug].museum,
      ARTWORKS_PER_TOPIC * 6,
    );
    const kept = keepUpTo(rows, artworks, ARTWORKS_PER_TOPIC, (artwork) =>
      aicRow(artwork, topic.slug),
    );
    process.stdout.write(`aic ${topic.slug}: ${kept}\n`);
  }

  for (const extreme of EXTREME_SEARCHES) {
    const candidates: PhotoRow[] = [];
    for (const query of extreme.queries) {
      const artworks = await aicArtworks(query, 60);
      for (const artwork of artworks) {
        const row = aicRow(artwork, extreme.topic);
        if (row && !rows.has(row.id)) candidates.push(row);
      }
    }

    // An extreme that is not extreme is the failure this pass exists to prevent:
    // the fixture looks like it covers the clamp, `clamp.test.ts` passes, and the
    // clamp has never run. Better to stop with the shortfall named than to write
    // a fixture whose coverage is a fiction.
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

  for (const topup of COLOR_TOPUP_SEARCHES) {
    // Rows the topic passes already happened to put in this bucket count towards
    // the target, so a bucket the library filled on its own costs no requests.
    let held = [...rows.values()].filter(
      (row) => row.colorBucket === topup.bucket,
    ).length;
    for (const query of topup.queries) {
      if (held >= TOPUP_PER_BUCKET) break;
      const photos = await unsplashPhotos(query, 1);
      held += keepUpTo(
        rows,
        photos,
        TOPUP_PER_BUCKET - held,
        (photo) => unsplashRow(photo, topup.topic),
        // The bucket is computed, so most results from a "purple" query are not
        // in the purple bucket. Only the ones that land there are kept.
        (row) => row.colorBucket === topup.bucket,
      );
    }
    process.stdout.write(`topup ${topup.bucket}: ${held}\n`);
  }

  const ranked = assignFeedRanks([...rows.values()]);

  // One row keeps a null `altText`, so the title fallback in `altTextFor` is
  // exercised by phase 1 rather than first meeting real data at M10. The pin with
  // the lowest rank that has a title is used, so the choice is deterministic.
  const fallbackTarget = ranked.find((row) => row.title !== null);
  if (!fallbackTarget) throw new Error("no row has a title to fall back to");
  fallbackTarget.altText = null;

  const artworks = ranked.filter((row) => row.source === "aic").length;
  const missingAlt = ranked.filter((row) => !altTextFor(row)).length;
  if (missingAlt > 0) throw new Error(`${missingAlt} rows have no alt text`);

  // Every swatch the search UI offers has to be able to return something, so an
  // empty bucket stops the run rather than being written and discovered later as
  // a dead control. Nothing is written in that case: a fixture with a bucket
  // nobody can use is not a fixture worth committing.
  const perBucket = COLOR_BUCKET_IDS.map((bucket) => ({
    bucket,
    count: ranked.filter((row) => row.colorBucket === bucket).length,
  }));
  process.stdout.write(
    `\ncolours: ${perBucket
      .map(({ bucket, count }) => `${bucket} ${count}`)
      .join(", ")}\n`,
  );
  const empty = perBucket.filter(({ count }) => count === 0);
  if (empty.length > 0) {
    throw new Error(
      `empty colour buckets: ${empty.map((entry) => entry.bucket).join(", ")}. ` +
        `Add queries for them to COLOR_TOPUP_SEARCHES — an empty bucket is a ` +
        `swatch that can only ever return nothing.`,
    );
  }

  const header = `// GENERATED by scripts/build-fixtures.mts on ${new Date()
    .toISOString()
    .slice(0, 10)}. Do not edit by hand.
//
// ${ranked.length} pins, ${artworks} of them artworks, from Unsplash's public
// search and the Art Institute of Chicago's public API. Metadata only — no image
// file was copied, which is what Unsplash's API guidelines require.
//
// This is phase 1's whole library: every screen from M2 to M8 is built against
// it, with no database. M10 replaces the service's body with Postgres queries
// and this module stops being read (ARCHITECTURE Appendix C).
import type { PhotoRow } from "@/lib/feed/pin";

export const FIXTURE_PINS: readonly PhotoRow[] = ${JSON.stringify(
    ranked,
    null,
    2,
  )};
`;

  await writeFile(OUT, header, "utf8");
  process.stdout.write(
    `\nwrote ${ranked.length} pins (${artworks} artworks) to ${OUT.pathname}\n`,
  );
};

await main();
