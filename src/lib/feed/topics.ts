/**
 * The nine topics the feed tabs offer.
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
 * topic used to carry its ingest search terms, which only the ingest script ever
 * read — and once the field's dropdown started listing topics, those strings were
 * in the client bundle of every page in the app. They live with the script that
 * uses them now (`TOPIC_SUBJECTS` there), keyed by slug so a tenth topic is a
 * type error in the ingest rather than a topic it silently never fetches.
 *
 * **These nine replaced the stock-photo nine on 9 December 2026**, when the
 * library became museum artwork alone (Boyan). The old set — Fog & forest,
 * Coast & water, Mountains, Cities, Interiors, Still life, Animals, Night,
 * People — was built for photographs of weather and places, and most of it has
 * no counterpart in a collection of paintings, prints and objects.
 *
 * **Chosen on measured counts, not taste.** Each candidate was counted against
 * the museum's own subject vocabulary, filtered to works that are public domain
 * *and* have an image — the only ones we may show. Of the nine originally
 * proposed, eight held up and **Still life failed with 63 works**, which is a
 * tab that could never be scrolled; it was dropped. Two the data proposed
 * instead are among the largest coherent subjects in the collection:
 * Religion & myth (1,411) and Vessels & objects (1,935).
 *
 * The counts, measured 9 December 2026: Figures 2,656 · Portraits 2,162 ·
 * Vessels & objects 1,935 · Religion & myth 1,411 · Landscapes 1,206 ·
 * Animals 887 · Flowers 738 · Interiors 508 · Cities 457 · Water 345.
 * **Figures was dropped despite being the largest** — a portrait is a figure, so
 * it and Portraits returned near-identical walls, and two tabs that answer the
 * same question are worse than one.
 *
 * One axis on purpose: every tab asks "what is in the picture". Movement
 * (Impressionism, Ukiyo-e), medium (painting, print) and material are tags
 * instead — searchable, and better as chips than as tabs, because a single work
 * is usually all three at once.
 */

export const TOPICS = [
  {
    slug: "portraits",
    label: "Portraits",
  },
  {
    slug: "landscapes",
    label: "Landscapes",
  },
  {
    slug: "animals",
    label: "Animals",
  },
  {
    slug: "flowers",
    label: "Flowers",
  },
  {
    slug: "interiors",
    label: "Interiors",
  },
  {
    slug: "cities",
    label: "Cities",
  },
  {
    slug: "water",
    label: "Water",
  },
  {
    slug: "religion",
    label: "Religion & myth",
  },
  {
    slug: "vessels",
    label: "Vessels & objects",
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
