import { z } from "zod";

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_QUERY_LENGTH,
} from "./page-limits";

import { ORIENTATIONS } from "./pin";
import { TOPIC_SLUGS } from "./topics";
import { COLOR_BUCKET_IDS } from "@/lib/search/colors";

/**
 * Both ends of `/api/feed`, parsed rather than cast.
 *
 * The request side turns a query string — which anyone can type — into a
 * `FeedQuery` the service can trust. The response side is what the browser parses
 * before it believes a page it fetched. A cast at either boundary asserts a shape
 * that nothing verified (`CLAUDE.md`), and the feed is the one place in this app
 * where untrusted input meets the database.
 */

export const FEED_KINDS = [
  "home",
  "topic",
  "search",
  "related",
  "ids",
] as const;

export type FeedKind = (typeof FEED_KINDS)[number];

// The page sizes live in `page-limits.ts`, which imports nothing. They were
// here, and a single `const` imported from this module dragged the whole Zod
// library into the client bundle — 32 KB gzipped, 71% of it never executed.
// Re-exported so existing importers keep working and there is one name for each.
export {
  DEFAULT_PAGE_SIZE,
  FIRST_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_QUERY_LENGTH,
} from "./page-limits";

// No `as [string, ...string[]]` on any of these. That cast compiles, and it
// widens the inferred type to `string` — so `FeedQuery["topic"]` becomes a
// string, the discriminated union stops narrowing anything, and the service can
// be handed a topic that is not one of the nine with no type error at all.
const orientationSchema = z.enum(ORIENTATIONS);
const colorSchema = z.enum(COLOR_BUCKET_IDS);
const topicSchema = z.enum(TOPIC_SLUGS);

/**
 * The query, as a discriminated union on `kind`, so a `topic` feed cannot carry a
 * search term and a `search` cannot carry a topic. The service then has no
 * "which fields apply here" question to get wrong.
 */
const feedQuerySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("home") }),
  z.object({ kind: z.literal("topic"), topic: topicSchema }),
  z.object({
    kind: z.literal("search"),
    q: z.string().trim().min(1).max(MAX_QUERY_LENGTH),
    orientation: orientationSchema.optional(),
    color: colorSchema.optional(),
  }),
  z.object({ kind: z.literal("related"), relatedTo: z.string().min(1) }),
  /**
   * An explicit list of ids, in the order asked for.
   *
   * **For the device-local lists.** `/likes`, `/history` and a board page know
   * *which* images they want but only in the browser, because the list is in
   * local storage — the server cannot know it and must not guess. The first
   * version of those pages handed the whole library across the client boundary
   * instead, and it measured: `likes.html` came to 273 KB against 147 KB for the
   * home page, which actually paints forty tiles. So the browser asks for the
   * pins it needs by id.
   *
   * No cursor and no ranking: the caller's order *is* the order, and a
   * device list is already capped by its own store.
   */
  z.object({ kind: z.literal("ids"), ids: z.array(z.string().min(1)).min(1) }),
]);

export type FeedQuery = z.infer<typeof feedQuerySchema>;

const requestSchema = z.object({
  kind: z.enum(FEED_KINDS).default("home"),
  topic: z.string().optional(),
  ids: z.string().optional(),
  q: z.string().optional(),
  orientation: z.string().optional(),
  color: z.string().optional(),
  relatedTo: z.string().optional(),
  cursor: z.string().min(1).optional(),
  size: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE),
});

export type ParsedFeedRequest = {
  query: FeedQuery;
  cursor: string | null;
  size: number;
};

export type FeedRequestResult =
  { ok: true; request: ParsedFeedRequest } | { ok: false; message: string };

/** Zod's issues as one line that names each bad field. */
const describe = (error: z.ZodError): string =>
  error.issues
    .map((issue) => `${issue.path.join(".") || "query"}: ${issue.message}`)
    .join("; ");

/** Which parameters each kind of feed is allowed to carry, beyond `cursor` and `size`. */
const ALLOWED_PARAMS: Record<FeedKind, readonly string[]> = {
  home: [],
  topic: ["topic"],
  search: ["q", "orientation", "color"],
  related: ["relatedTo"],
  ids: ["ids"],
};

/**
 * Every filter any kind accepts, derived rather than listed again: a second list
 * would let a new filter be added to one kind and silently go unchecked as a
 * stray parameter on the other three.
 */
const FILTER_PARAMS = [...new Set(Object.values(ALLOWED_PARAMS).flat())];

/**
 * Parse `/api/feed`'s query string.
 *
 * Two stages on purpose. The flat shape is read first, because a URL has no
 * notion of a discriminated union, and only then is it narrowed to the union the
 * service takes — so a `?kind=topic` with no `topic`, or a `?kind=search` with an
 * empty `q`, fails here rather than reaching a query.
 *
 * An unknown `orientation` or `color` is also rejected rather than ignored: a
 * filter the server silently drops shows the reader results that do not match
 * what the UI says is applied.
 *
 * Returns its own result type rather than Zod's. The two stages parse different
 * shapes, so their `safeParse` results have different types and neither is the
 * type of this function's success case — handing one of them back would make the
 * caller's error branch depend on which stage failed.
 */
export const parseFeedRequest = (
  params: URLSearchParams,
): FeedRequestResult => {
  const flat = requestSchema.safeParse(Object.fromEntries(params));
  if (!flat.success) return { ok: false, message: describe(flat.error) };

  const { kind, topic, ids, q, orientation, color, relatedTo, cursor, size } =
    flat.data;

  // A parameter that does not belong to this kind is an error, not something to
  // drop. `?kind=home&orientation=portrait` answering the whole unfiltered feed
  // with a 200 is the exact failure this function's own doc comment forbids: the
  // reader sees a filter applied in the UI and results that ignore it.
  const allowed = ALLOWED_PARAMS[kind];
  const stray = FILTER_PARAMS.filter(
    (name) => params.has(name) && !allowed.includes(name),
  );
  if (stray.length > 0) {
    return {
      ok: false,
      message: `${stray.join(", ")}: not valid with kind=${kind}`,
    };
  }

  const query = feedQuerySchema.safeParse({
    kind,
    ...(kind === "topic" ? { topic } : {}),
    ...(kind === "search" ? { q, orientation, color } : {}),
    ...(kind === "related" ? { relatedTo } : {}),
    // Comma-separated on the wire, because a list of forty ids is what this
    // kind is for and forty repeated parameters is a worse URL. Split here, so
    // the service only ever sees the array.
    ...(kind === "ids"
      ? { ids: (ids ?? "").split(",").filter((id) => id.length > 0) }
      : {}),
  });
  if (!query.success) return { ok: false, message: describe(query.error) };

  return {
    ok: true,
    request: { query: query.data, cursor: cursor ?? null, size },
  };
};

const imageVariantSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  url: z.string().url(),
});

const imageSetSchema = z
  .record(z.string(), imageVariantSchema)
  .refine((set) => Object.keys(set).length > 0, {
    message: "a pin needs at least one image variant",
  });

export const pinSchema = z.object({
  id: z.string().min(1),
  title: z.string().nullable(),
  // Non-empty, because a tile is a link and its image is its label. An empty
  // `alt` on a feed image is a tile a screen reader cannot announce.
  altText: z.string().min(1),
  dominantColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  orientation: orientationSchema,
  /**
   * **Tags, not a single topic** (8 December 2026). Validated as non-empty
   * strings rather than against the nine slugs: a tag may be anything an
   * uploader typed, and only *some* tags are topic slugs. The tab's own slug is
   * still `topicSchema`, because a tab is one of nine.
   */
  tags: z.array(z.string().min(1)).readonly(),
  images: imageSetSchema,
  avifImages: imageSetSchema.optional(),
  /**
   * The museum label's three facts, nullable because an anonymous fragment may
   * carry none of them and an upload carries none until M11a.
   *
   * Free strings on purpose: `dateDisplay` is "1884–86" as often as "1888", and
   * `physicalDimensions` is the museum's own two-unit string. Parsing either
   * would throw away what it says.
   */
  dateDisplay: z.string().nullable(),
  medium: z.string().nullable(),
  physicalDimensions: z.string().nullable(),
  attribution: z.object({
    label: z.string().min(1),
    creator: z.string().nullable(),
    creatorUrl: z.string().url().nullable(),
    url: z.string().url(),
    // **No `download` capability** (9 December 2026): it was three states for
    // Unsplash's notify-on-download obligation, and a public-domain library owes
    // nobody a notification. See `Attribution` in `pin.ts`.
  }),
});

export const feedPageResponseSchema = z.object({
  pagination: z.object({
    size: z.number().int().nonnegative(),
    nextCursor: z.string().nullable(),
  }),
  pins: z.array(pinSchema),
});

export type FeedPageResponse = z.infer<typeof feedPageResponseSchema>;
