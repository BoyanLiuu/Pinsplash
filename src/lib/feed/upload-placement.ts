import type { Pin } from "@/lib/feed/pin";
import type { FeedQuery } from "@/lib/feed/schema";

/**
 * Which feeds a session upload belongs at the front of (M8c).
 *
 * **In the feed layer, not in the wall.** It began life inside
 * `feed-wall.tsx`, which is the virtualisation component — and "which pins
 * belong to this feed" is the query layer's question, the same instinct as
 * §6.5's rule that Masonry never fetches. The move matters for a second reason
 * a review named: this is the only pure, product-shaped rule M8c added, it has
 * a regression behind it already, and inside a React component no unit test
 * could reach it.
 *
 * The rule:
 *
 * - **The editorial feed: yes.** It is the whole library in one order, and an
 *   upload is part of that library as far as this browser is concerned.
 * - **A topic feed: only if the upload is tagged with that topic's slug.** The
 *   first version ignored the query entirely, so an Ocean upload topped
 *   `/topic/architecture`. Since 8 December a topic *is* a tag, so this is a
 *   containment check and an upload reaches a tab by being tagged rather than by
 *   filling in a picker.
 * - **Search: never.** Matching a query is ranking, and ranking is the
 *   service's job — the plan defers it rather than re-implementing `rankFeed`
 *   in the browser to fake it. The concrete symptom was the heading: the result
 *   count comes from the server, which has never heard of this image, so a
 *   merged upload read as "40 photos" above 41 tiles.
 * - **`related` and `ids`: never.** Both are answers to a question about
 *   specific images, and an upload is not among them — `ids` resolves session
 *   uploads through `usePinsByIds` instead, which is where that belongs.
 */
export const belongsInFeed = (query: FeedQuery, upload: Pin): boolean => {
  switch (query.kind) {
    case "home":
      return true;
    case "topic":
      return upload.tags.includes(query.topic);
    default:
      return false;
  }
};
