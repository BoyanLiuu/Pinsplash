import { AppShell } from "@/components/app-shell";
import { LikesView } from "@/components/likes-view";

/**
 * The artworks the signed-in reader has liked (`impeccable/ux-27`).
 *
 * **Prerendered, with no `'use cache'` and no `Suspense`** — and for the
 * opposite of the usual reason. This page reads nothing from the request, so
 * there is nothing per-request to wrap; *which* artworks it shows comes from
 * `/api/likes` in the browser, which the server cannot know here and must not
 * try to guess.
 *
 * It ships **no pins at all**: the browser gets the ids, then asks
 * `/api/feed?kind=ids` for exactly those. The first version handed the whole
 * library across the client boundary and this page came to 273 KB raw against
 * the home page's 147 KB — for a page that renders nothing on the server.
 *
 */
export default function LikesPage() {
  return (
    <AppShell current="/likes">
      <h1 className="py-6 text-2xl font-semibold">Likes</h1>
      <LikesView />
    </AppShell>
  );
}
