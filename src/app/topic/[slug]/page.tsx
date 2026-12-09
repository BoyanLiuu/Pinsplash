import { cacheLife } from "next/cache";
import { notFound } from "next/navigation";

import { AppShell } from "@/components/app-shell";
import { FeedWall } from "@/components/feed-wall";
import { TopicTabs } from "@/components/topic-tabs";
import { FIRST_PAGE_SIZE } from "@/lib/feed/schema";
import { TOPIC_SLUGS, isTopic, topicLabel } from "@/lib/feed/topics";
import { getFeedPage } from "@/lib/server/feed-service";

/**
 * One topic's feed — the same wall, the same four layouts, a filtered feed.
 *
 * **Nine pages, pre-built.** `generateStaticParams` names every slug, so each
 * topic is rendered at build time and served from the cache like the home feed,
 * with the same `hours` profile (§6.4). A topic is a filter on one indexed
 * column (`topics.ts`), so there is nothing per-request about it.
 *
 * Reading `params` inside a `'use cache'` component is legal precisely because
 * the params are enumerated: the cache key includes the slug, and
 * `cacheComponents` is satisfied by the static generation rather than by a
 * `Suspense` boundary. That is the difference from `/search`, whose query cannot
 * be enumerated and therefore has to stream.
 */

export const generateStaticParams = async () =>
  TOPIC_SLUGS.map((slug) => ({ slug }));

/**
 * Anything that is not one of the nine is a 404.
 *
 * Not a redirect to the home feed, and not an empty feed under the slug's own
 * name: `/topic/forrest` is a typo or a dead link, and answering it with an
 * empty wall says the topic exists and has no photographs in it. `dynamicParams`
 * stays at its default so a slug outside the list is still *rendered* on demand
 * — it just renders the 404 below rather than being refused by the router,
 * which keeps the reason in one place.
 */
export default async function TopicPage({
  params,
}: PageProps<"/topic/[slug]">) {
  "use cache";
  cacheLife("hours");
  /**
   * **Nothing inside this boundary may read the request** beyond `params`, and
   * that includes `AppShell` — so per-reader chrome cannot go in the header on
   * this route. `src/app/page.tsx` carries the full note, including what moving
   * the boundary down around the feed would cost.
   */

  const { slug } = await params;
  if (!isTopic(slug)) notFound();

  // `topicLabel` rather than `topicBySlug(slug)!` — the helper exists for
  // headings and the tab list, had no callers until now, and encapsulates the
  // non-null assertion that `isTopic` above has already earned.
  const label = topicLabel(slug);
  const query = { kind: "topic", topic: slug } as const;
  const firstPage = await getFeedPage(query, null, FIRST_PAGE_SIZE);

  // **No `current` for the rail.** The URL is `/topic/<slug>`, so marking Home
  // as the current page would put `aria-current="page"` on two links at once —
  // the rail's Home and this topic's own tab — and the rail's would be the wrong
  // one. The tab row is what says where the reader is.
  return (
    <AppShell>
      <TopicTabs current={slug} />
      {/* `sr-only`, as on the home feed. The tab row above already shows which
          topic is current, and a visible heading would say it twice — but the
          page still needs one, because a screen-reader reader arriving from a
          shared link should hear what this feed is before its 40 tiles. */}
      <h1 className="sr-only">{label}</h1>
      <FeedWall
        query={query}
        firstPage={firstPage}
        label={`${label} photographs and artworks`}
      />
    </AppShell>
  );
}
