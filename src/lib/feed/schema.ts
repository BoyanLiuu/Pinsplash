import { z } from "zod";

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

export const FEED_KINDS = ["home", "topic", "search", "related"] as const;

export type FeedKind = (typeof FEED_KINDS)[number];

/** The largest page the server will ever return, whatever `size` asks for. */
export const MAX_PAGE_SIZE = 50;

/** What a request with no `size` gets. Two to three screens at 3 or 4 columns. */
export const DEFAULT_PAGE_SIZE = 32;

/**
 * The first page a server-rendered feed asks for, bigger than a later one.
 *
 * It has to fill the viewport at five columns and leave enough below the fold
 * that M5's sentinel is not already visible on load, which is what would make
 * the feed fetch page 2 before the reader has scrolled at all (§6.4). Shared by
 * the home feed, the search results and the e2e specs that count tiles, so a
 * change here cannot leave one of the three expecting the old number.
 */
export const FIRST_PAGE_SIZE = 40;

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
    q: z.string().trim().min(1).max(200),
    orientation: orientationSchema.optional(),
    color: colorSchema.optional(),
  }),
  z.object({ kind: z.literal("related"), relatedTo: z.string().min(1) }),
]);

export type FeedQuery = z.infer<typeof feedQuerySchema>;

const requestSchema = z.object({
  kind: z.enum(FEED_KINDS).default("home"),
  topic: z.string().optional(),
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

  const { kind, topic, q, orientation, color, relatedTo, cursor, size } =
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
  topic: topicSchema,
  images: imageSetSchema,
  avifImages: imageSetSchema.optional(),
  attribution: z.object({
    label: z.string().min(1),
    creator: z.string().nullable(),
    creatorUrl: z.string().url().nullable(),
    url: z.string().url(),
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
