import { AppShell } from "@/components/app-shell";
import { LikesView } from "@/components/likes-view";
/**
 * The images this device has liked (`impeccable/ux-27`).
 *
 * **Fully static, with no `'use cache'` and no `Suspense`** — and for the
 * opposite of the usual reason. This page reads nothing from the request, so
 * there is nothing per-request to wrap; *which* images it shows is decided in
 * the browser from local storage, which the server cannot know and must not try
 * to guess.
 *
 * It ships **no pins at all**: the browser reads the ids from local storage and
 * asks `/api/feed?kind=ids` for exactly those. The first version handed the
 * whole library across the client boundary and this page came to 273 KB raw
 * against the home page's 147 KB — for a page that renders nothing on the
 * server.
 */
export default function LikesPage() {
  return (
    <AppShell current="/likes">
      <h1 className="py-6 text-2xl font-semibold">Likes</h1>
      <LikesView />
    </AppShell>
  );
}
