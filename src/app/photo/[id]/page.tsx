import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { MissingPhoto } from "@/components/missing-photo";
import { UploadDetail } from "@/components/upload-detail";
import { DETAIL_GRID, PhotoDetail } from "@/components/photo-detail";
import { Skeleton } from "@/components/ui/skeleton";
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
      <Suspense fallback={<PhotoDetailFallback />}>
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
   * An upload is answered in the browser, not here (M8c).
   *
   * The server has no row for it — it is a variable in one tab — so asking
   * `getPhotoView` would always miss and render "not here" for an image the
   * reader can see in the feed behind this page. The branch is on the id
   * prefix, which is the only thing the server has.
   */
  if (isUploadId(pinId)) return <UploadDetail pinId={pinId} />;

  const photo = await getPhotoView(pinId);
  // A shared link outlives the library it was shared from, so an unknown id is
  // an ordinary outcome rather than an error — and it is *rendered*, not thrown.
  // `notFound()` is unavailable to the overlay route (`missing-photo.tsx` has
  // the measurement), and a mechanism only half the callers can use is how the
  // overlay came to hand-copy this page's copy in the first place.
  if (!photo) return <MissingPhoto withFeedLink />;

  return <PhotoDetail pin={photo.pin} related={photo.related} />;
};

/**
 * The two-column layout with the image's space reserved.
 *
 * Matches `PhotoDetail`'s own grid, so nothing moves when the pin arrives — the
 * first version of this still described the single-column `max-w-3xl` layout
 * from M2 and shifted the whole page sideways on resolve.
 */
const PhotoDetailFallback = () => (
  <div className={DETAIL_GRID}>
    <Skeleton className="aspect-[3/2] w-full rounded-lg" />
    <div>
      <Skeleton className="h-6 w-3/4" />
      <Skeleton className="mt-6 h-4 w-1/2" />
      <Skeleton className="mt-3 h-4 w-2/3" />
    </div>
  </div>
);
