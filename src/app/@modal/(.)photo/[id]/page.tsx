import { Suspense } from "react";

import { MissingPhoto } from "@/components/missing-photo";
import { PhotoDetail } from "@/components/photo-detail";
import { PhotoOverlay } from "@/components/photo-overlay";
import { UploadDetail } from "@/components/upload-detail";
import { displayTitleFor } from "@/lib/feed/pin";
import { getPhotoView } from "@/lib/server/photo-view";
import { isUploadId } from "@/lib/uploads/id";

/**
 * The overlay route: a tile clicked *inside the app* draws the detail over the
 * feed instead of navigating away from it.
 *
 * `(.)photo/[id]` intercepts the same-level `/photo/[id]` link, and the `@modal`
 * slot in `app/layout.tsx` renders this beside `children` — so the feed stays
 * mounted underneath with its scroll position, its loaded pages and its window
 * intact. A cold load of the same URL is not intercepted and gets
 * `app/photo/[id]/page.tsx` instead, which renders the same `PhotoDetail` as a
 * full page. One component, two routes, and `deep-link.spec.ts` checks the pair
 * really do agree.
 *
 * **No `Suspense` fallback inside the overlay**, unlike the cold-load page. A
 * fallback here would have to render its own `Dialog` — a second dialog
 * instance that swaps for the real one when the data lands, remounting the
 * panel and moving focus mid-open. Rendering nothing means the panel appears
 * once, complete, and the feed stays fully interactive until it does — Escape
 * and Back still do what they did, because there is no half-built overlay to
 * trap them. The cold-load page keeps its skeleton, because there the reader is
 * staring at an empty screen rather than at the feed.
 *
 * The boundary itself is not optional: `cacheComponents` fails the build on a
 * `params` read with no `Suspense` above it rather than silently making the
 * route per-request.
 *
 * The cost is no feedback between the click and the panel. Locally that is
 * milliseconds; on a slow connection it is a visible pause, and the fix would be
 * prefetching this route — which M4 declined on purpose, because 200 tiles in
 * view would prefetch 200 payloads. If the pause ever matters, that is the
 * decision to revisit.
 */
export default function PhotoModal({ params }: PageProps<"/photo/[id]">) {
  return (
    <Suspense fallback={null}>
      <OverlayForParams params={params} />
    </Suspense>
  );
}

const OverlayForParams = async ({
  params,
}: Pick<PageProps<"/photo/[id]">, "params">) => {
  const { id } = await params;
  const pinId = decodeURIComponent(id);

  // An upload is answered in the browser (M8c) — see the cold page for why.
  // The title cannot be known here, so the dialog takes a generic name and
  // `UploadDetail` renders the heading inside it.
  if (isUploadId(pinId)) {
    return (
      <PhotoOverlay pinId={pinId} title="Your upload">
        <UploadDetail pinId={pinId} />
      </PhotoOverlay>
    );
  }

  const photo = await getPhotoView(pinId);

  // Rendered, never thrown — see `missing-photo.tsx`. The reader keeps the feed
  // behind this panel, and closing it returns them to it.
  if (!photo) {
    return (
      <PhotoOverlay pinId={pinId} title="That image is not here">
        <MissingPhoto />
      </PhotoOverlay>
    );
  }

  return (
    <PhotoOverlay pinId={photo.pin.id} title={displayTitleFor(photo.pin)}>
      <PhotoDetail pin={photo.pin} related={photo.related} />
    </PhotoOverlay>
  );
};
