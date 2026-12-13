import { Suspense } from "react";

import { MissingPhoto } from "@/components/missing-photo";
import { PhotoCount } from "@/components/photo-nav";
import { PhotoDetail, PhotoDetailSkeleton } from "@/components/photo-detail";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
  /**
   * **A skeleton, not `null`** (8 December 2026). Rendering nothing was right
   * while the dialog belonged to this page: a fallback would have had to draw
   * its own `Dialog`, and swapping one for another mid-open remounts the panel
   * and moves focus. Now the dialog lives in the layout and stays put, so the
   * fallback is just content — and `null` had become the second half of the
   * prev/next glitch, emptying the panel between photographs.
   */
  /**
   * **The fallback carries a name too.** `DialogTitle` moved into the page with
   * the photograph's title, which left the dialog unnamed for as long as the
   * skeleton was on screen — announced as bare "dialog" at exactly the moment a
   * screen-reader reader is told one has opened. A review caught it. The real
   * title replaces this one when the content resolves.
   */
  return (
    <Suspense
      fallback={
        <>
          <OverlayName title="Loading the artwork" />
          <PhotoDetailSkeleton />
        </>
      }
    >
      <OverlayForParams params={params} />
    </Suspense>
  );
}

const OverlayForParams = async ({
  params,
}: Pick<PageProps<"/photo/[id]">, "params">) => {
  const { id } = await params;
  const pinId = decodeURIComponent(id);

  /**
   * **The database decides, not the prefix** — the same correction the cold
   * page carries, and for the same reason: since M11a an upload's row id is
   * `upload:<hash>`, so branching on the prefix sent every *persisted* upload
   * to the session-only view and hid M11b's Delete control behind a branch that
   * could never be taken.
   */
  const photo = await getPhotoView(pinId);

  if (!photo && isUploadId(pinId)) {
    return (
      <>
        <OverlayName title="Your upload" />
        <UploadDetail pinId={pinId} />
      </>
    );
  }

  // Rendered, never thrown — see `missing-photo.tsx`. The reader keeps the feed
  // behind this panel, and closing it returns them to it.
  if (!photo) {
    return (
      <>
        <OverlayName title="That image is not here" />
        <MissingPhoto />
      </>
    );
  }

  return (
    <>
      <OverlayName title={displayTitleFor(photo.pin)} />
      {/* The counter is the overlay's, so the overlay is what passes it — see
          `PhotoDetail`'s `count` prop for the bundle this saves the cold page. */}
      <PhotoDetail
        pin={photo.pin}
        related={photo.related}
        counts={photo.counts}
        count={<PhotoCount pinId={photo.pin.id} />}
      />
    </>
  );
};

/**
 * The dialog's accessible name and description.
 *
 * **In the page, not the layout**, because only the page knows which
 * photograph this is — and a dialog with no name announces as just "dialog".
 * Radix requires both inside the content, which `children` is, so rendering
 * them here satisfies it while the `Dialog` itself lives a level up.
 */
const OverlayName = ({ title }: { title: string }) => (
  <>
    <DialogTitle className="sr-only">{title}</DialogTitle>
    <DialogDescription className="sr-only">
      The full artwork, its credit, and related works.
    </DialogDescription>
  </>
);

/**
 * Instant-navigation validation is off for this segment, because it cannot pass.
 *
 * **Next is right and there is nothing to fix.** The dev overlay reports this
 * page "dropped from rendering", and the prerendered HTML for the route confirms
 * it — 1,783 bytes with no `role="dialog"`, no `.photo-nav` and no skeleton in
 * it. The cause is where the dialog lives: `@modal/(.)photo/layout.tsx` wraps
 * these children in `DialogContent`, shadcn wraps *that* in
 * `DialogPrimitive.Portal`, and **a React portal renders nothing on the
 * server** — so this segment can never appear in that layout's server output.
 * The dialog has to live in a layout, or stepping prev/next remounts it (three
 * placements were measured; the journal has the frame counts).
 *
 * The alternative is rendering the dialog inline instead of portalling it, which
 * moves the overlay's DOM against a sticky header and three placements' worth of
 * hard-won geometry — a real risk taken for a dev-time badge (Boyan, 9 December
 * 2026).
 *
 * What is given up is the *check*, so the property it checks is measured by hand
 * and written down instead: stepping holds one dialog node for the whole visit,
 * 0 blank frames and no opacity dip across three steps.
 * `photo-navigation.spec.ts` asserts the node's identity and that exactly one
 * dialog exists — if that spec fails, this is the paragraph to come back to.
 */
export const instant = false;
