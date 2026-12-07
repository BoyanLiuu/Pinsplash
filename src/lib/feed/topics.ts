/**
 * The nine topics, from the prototype's feed tabs (`TOPICS` in
 * `impeccable/index.html`), plus the search keywords each source is queried with.
 *
 * A topic is not a tag. Every image gets exactly one, assigned at ingest, because
 * the ingest fetches each source topic by topic (ARCHITECTURE §4) — an image
 * found under two topics keeps the first. That is what makes a topic tab a plain
 * filter on one indexed column rather than a join.
 *
 * The keywords differ per source on purpose. "fog forest" finds photographs;
 * a museum catalogue answers better to the names of things it holds.
 */

export const TOPICS = [
  {
    slug: "forest",
    label: "Fog & forest",
    unsplashQuery: "fog forest",
    museumQuery: "forest trees landscape",
  },
  {
    slug: "coast",
    label: "Coast & water",
    unsplashQuery: "coast sea waves",
    museumQuery: "seascape coast harbor",
  },
  {
    slug: "mountains",
    label: "Mountains",
    unsplashQuery: "mountains peaks",
    museumQuery: "mountain landscape",
  },
  {
    slug: "cities",
    label: "Cities",
    unsplashQuery: "city street architecture",
    museumQuery: "city street view",
  },
  {
    slug: "interiors",
    label: "Interiors",
    unsplashQuery: "interior room design",
    museumQuery: "interior room",
  },
  {
    slug: "still",
    label: "Still life",
    unsplashQuery: "still life objects",
    museumQuery: "still life",
  },
  {
    slug: "animals",
    label: "Animals",
    unsplashQuery: "wild animals",
    museumQuery: "animals birds",
  },
  {
    slug: "night",
    label: "Night",
    unsplashQuery: "night sky stars",
    museumQuery: "night moon",
  },
  {
    slug: "people",
    label: "People",
    unsplashQuery: "portrait people",
    museumQuery: "portrait figure",
  },
] as const;

export type Topic = (typeof TOPICS)[number]["slug"];

/**
 * A non-empty tuple, not a `Topic[]`.
 *
 * `z.enum()` infers its literal union from the tuple's element type, and a plain
 * `Topic[]` widens it to `string` — which silently undoes the narrowing the
 * `FeedQuery` union exists for, with no error anywhere.
 */
export const TOPIC_SLUGS = TOPICS.map((topic) => topic.slug) as [
  Topic,
  ...Topic[],
];

const BY_SLUG = new Map(TOPICS.map((topic) => [topic.slug, topic]));

export const isTopic = (value: unknown): value is Topic =>
  typeof value === "string" && BY_SLUG.has(value as Topic);

/** The topic's row, or `undefined` for a slug that is not one of the nine. */
export const topicBySlug = (slug: string) => BY_SLUG.get(slug as Topic);

/** The human label for a topic, for headings and the tab list. */
export const topicLabel = (slug: Topic): string => BY_SLUG.get(slug)!.label;
