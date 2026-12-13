import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { MissingPhoto } from "@/components/missing-photo";
import { UploadDetail } from "@/components/upload-detail";
import { PhotoDetail, PhotoDetailSkeleton } from "@/components/photo-detail";
import { getPhotoView } from "@/lib/server/photo-view";
import { isUploadId } from "@/lib/uploads/id";

/**
 * One image's page, loaded cold — by following a tile, or by opening a shared
 * link in a new tab.
 *
 * It exists from M2 because every tile links here. A route that 404s is not a
 * milestone gap the reader can be asked to overlook: it is a wall of two hundred
 * broken links, and `next/link` would have prefetched a 404 for every tile in
 * view.
 *
 * The intercepted `@modal/(.)photo/[id]` route sits beside this one, so a click
 * inside the feed draws the same `PhotoDetail` over the still-mounted wall
 * instead of navigating. This page is the cold-load answer — a shared link, a
 * new tab, or a reader with no JavaScript — and `deep-link.spec.ts` checks the
 * two really do show the same thing.
 *
 * The part that reads `params` sits inside `Suspense`, which `cacheComponents`
 * requires: the chrome is cacheable, the pin is not.
 */
export default function PhotoPage({ params }: PageProps<"/photo/[id]">) {
  return (
    <AppShell>
      <Suspense fallback={<PhotoDetailSkeleton />}>
        <PhotoForParams params={params} />
      </Suspense>
    </AppShell>
  );
}

const PhotoForParams = async ({
  params,
}: Pick<PageProps<"/photo/[id]">, "params">) => {
  const { id } = await params;
  const pinId = decodeURIComponent(id);

  /**
   * **Ask the database first, and only fall back to the browser.**
   *
   * At M8c this was `if (isUploadId(pinId)) return <UploadDetail …>` — the
   * prefix was reliable because an upload existed *only* in one tab, so the
   * server could never have a row for it.
   *
   * **M11a made that false and a review caught the consequence.** A persisted
   * upload's row id is `upload:<hash>`, so the prefix test sent every stored
   * upload to the session-only view: *"That upload is gone"* for anyone who
   * reloaded, and for every other reader. It also made `DeleteUpload`
   * unreachable, because that control lives in `PhotoDetail` — M11b's whole
   * feature, behind a branch that could never be taken.
   *
   * So the prefix no longer answers "is this in the database"; only the
   * database does. A row means the full detail view; no row plus an upload id
   * means it is this session's or nobody's, which is what `UploadDetail` is
   * for.
   */
  const photo = await getPhotoView(pinId);
  if (!photo && isUploadId(pinId)) return <UploadDetail pinId={pinId} />;
  // A shared link outlives the library it was shared from, so an unknown id is
  // an ordinary outcome rather than an error — and it is *rendered*, not thrown.
  // `notFound()` is unavailable to the overlay route (`missing-photo.tsx` has
  // the measurement), and a mechanism only half the callers can use is how the
  // overlay came to hand-copy this page's copy in the first place.
  if (!photo) return <MissingPhoto withFeedLink />;

  return (
    <PhotoDetail
      pin={photo.pin}
      related={photo.related}
      counts={photo.counts}
    />
  );
};
