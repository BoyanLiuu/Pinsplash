import { AppShell } from "@/components/app-shell";
import { UploadView } from "@/components/upload-view";

/**
 * Add an artwork to the feed (M8c).
 *
 * **No prototype screen to match.** `PRODUCT.md` lists uploading as out of
 * scope, so this is the one surface in the project designed rather than built
 * from a comp — in the idiom the others established: one text column, a real
 * tile for the preview, and a box whose shape is final before anything decodes.
 *
 * Prerendered, and ships nothing per-request: the file never leaves the browser.
 *
 * **Still not gated** (M11a gates it): until an upload reaches the database an
 * account protects no data.
 */
export default function UploadPage() {
  return (
    <AppShell>
      <UploadView />
    </AppShell>
  );
}
