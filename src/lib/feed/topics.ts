/**
 * The nine topics, from the prototype's feed tabs (`TOPICS` in
 * `impeccable/index.html`), plus the search keywords each source is queried with.
 *
 * **A topic is a tag, as of 8 December 2026.** It used to be its own column with
 * exactly one value per image; now a topic slug is simply a tag that happens to
 * have a tab, a label and ingest queries. The nine are still what the ingest
 * fetches by, so today every row carries exactly one of them — but nothing in
 * the model says it must, and an upload tagged `coast` appears under Coast
 * (`upload-placement.ts`). A topic tab is a containment test on `tags`.
 *
 * The slugs are also the whole suggestion list in the field's dropdown
 * (`search-suggest.tsx`), because they are the only tags the library has.
 *
 * **A slug and a label, and nothing about where the images came from.** Each
 * topic used to carry its two ingest search terms, which only
 * `scripts/build-fixtures.mts` ever read — and once the field's dropdown
 * started listing topics, those strings were in the client bundle of every page
 * in the app. They live with the script that uses them now
 * (`TOPIC_QUERIES` there), keyed by slug so a tenth topic is a type error in the
 * ingest rather than a topic it silently never fetches.
 */

export const TOPICS = [
  {
    slug: "forest",
    label: "Fog & forest",
  },
  {
    slug: "coast",
    label: "Coast & water",
  },
  {
    slug: "mountains",
    label: "Mountains",
  },
  {
    slug: "cities",
    label: "Cities",
  },
  {
    slug: "interiors",
    label: "Interiors",
  },
  {
    slug: "still",
    label: "Still life",
  },
  {
    slug: "animals",
    label: "Animals",
  },
  {
    slug: "night",
    label: "Night",
  },
  {
    slug: "people",
    label: "People",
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
