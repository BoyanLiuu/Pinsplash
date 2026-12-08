import { AppShell } from "@/components/app-shell";
import { BoardsView } from "@/components/boards-view";

/**
 * Every board on this device (`impeccable/ux-20`).
 *
 * Static and pin-free for the same reasons as `/likes`: the page reads nothing
 * from the request, and *which* boards exist is known only in the browser. The
 * heading lives in the view rather than here, because it carries the counts —
 * "6 boards · 28 saved photos" — which are also only knowable client-side.
 */
export default function BoardsPage() {
  return (
    <AppShell current="/boards">
      <BoardsView />
    </AppShell>
  );
}
