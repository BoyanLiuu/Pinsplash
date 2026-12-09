"use client";

import { useQuery } from "@tanstack/react-query";

import { PhotoDetail } from "@/components/photo-detail";
import { DeadEnd } from "@/components/text-panel";
import {
  FEED_QUERY_OPTIONS,
  feedPageUrl,
  fetchFeedPage,
} from "@/lib/feed/fetch-page";
import { FIRST_PAGE_SIZE } from "@/lib/feed/page-limits";
import type { Pin } from "@/lib/feed/pin";
import { isTopic } from "@/lib/feed/topics";
import { useUploads } from "@/lib/uploads/session";

/**
 * The detail view for an image uploaded in this session (M8c).
 *
 * **The one place an upload needs a branch of its own**, and only because the
 * *server* genuinely has no row to answer with: `getPhotoView` reads the
 * library, and this image is in a variable in the browser. Everything else —
 * the wall, the window, the like control, the save popover, a board — works on
 * an upload unchanged, because an upload satisfies `Pin`.
 *
 * It is the shape `/boards/[id]` already established: the server contributes
 * the id and nothing else, and the page is rendered from what the browser knows.
 *
 * **It ships on every cold photo page, and that is measured rather than
 * assumed.** A Server Component's static import of a client component enters
 * the route's client manifest whichever branch renders, so `isUploadId` gates
 * the rendering and not the shipping — about 5.7 KB gzipped for a reader
 * opening a shared link, who cannot possibly have a session upload. A review
 * found it and `next/dynamic` was the obvious fix; it is not one, because
 * `ssr: false` is unavailable to a Server Component and without it the chunk
 * stays in the manifest. Measured both ways: 212,469 → 211,812 gzipped, which
 * is noise.
 *
 * Left as it is, deliberately. The alternatives are a separate `/upload/[id]`
 * route with its own interception, or a client switch whose only job is bundle
 * hygiene — real machinery for 5.7 KB in a prototype whose *whole purpose* is
 * to be replaced. When uploads become rows the server can answer for, this
 * component does not get smaller: it disappears.
 */
export const UploadDetail = ({ pinId }: { pinId: string }) => {
  const uploads = useUploads();

  // Not known yet: the browser has not been read. Saying "gone" here would
  // flash a dead end on every load of this URL.
  if (uploads === null) return null;

  const pin = uploads.find((upload) => upload.id === pinId);

  if (pin === undefined) {
    return (
      <DeadEnd
        as="h1"
        title="That upload is gone"
        body="Uploads are held in this browser for one session only — a reload forgets them, and this link was never anyone else's to open. Storing them for real comes next."
        href="/upload"
        linkText="Upload another"
      />
    );
  }

  return <UploadDetailFor pin={pin} />;
};

/**
 * One upload, once there is certainly one.
 *
 * **Two components, because the query cannot run before the pin exists.** With
 * them merged, `useQuery` needed `enabled: pin !== undefined` *and* a
 * `queryFn` written around `pin?.topic ?? "forest"` — an arbitrary fallback
 * topic that could never execute, sitting in live code looking like a default.
 * `board-view.tsx` reached the same split for the same reason and says so:
 * "the hooks below cannot run until there is a board to run them for".
 */
const UploadDetailFor = ({ pin }: { pin: Pin }) => {
  /**
   * Related images by the upload's own topic.
   *
   * **An approximation, and a declared one.** The server ranks related images
   * by shared tags *and then* by shared words in the title; an upload has no
   * row for that query to rank against, so this asks for one of its own tags
   * through the feed kind that already exists rather than inventing a sixth.
   *
   * **Its own cache key, emphatically not `feedKey`.** `useFeed` keys an
   * `useInfiniteQuery` on exactly that value, so sharing it put two
   * incompatible shapes under one entry: open a Forest upload after visiting
   * `/topic/forest` and the related wall was handed an `InfiniteData` object
   * instead of an array; the other order crashed the *topic page* for the rest
   * of the cache's lifetime. A review caught it, and it would have been a
   * brutal thing to debug from the symptom.
   */
  /**
   * The first of the upload's tags that names a feed tab, if any.
   *
   * Since a topic is a tag, an upload tagged `coast` has a topic feed to draw
   * related images from — and one tagged only "teal, flat" has none, which is a
   * real state rather than a gap. `null` means no related wall, which is
   * honester than filling it from an arbitrary tab.
   */
  const topic = pin.tags.find((tag) => isTopic(tag)) ?? null;

  const related = useQuery({
    queryKey: ["upload-related", topic],
    ...FEED_QUERY_OPTIONS,
    enabled: topic !== null,
    queryFn: async ({ signal }) => {
      if (topic === null) return [];
      const page = await fetchFeedPage(
        feedPageUrl({ kind: "topic", topic }, null, FIRST_PAGE_SIZE),
        signal,
      );
      return page.pins;
    },
  });

  // `[]` until the request lands, which renders the detail with its own image
  // and an empty related wall rather than nothing at all — the photograph is
  // the thing the reader came for.
  return <PhotoDetail pin={pin} related={related.data ?? []} />;
};
