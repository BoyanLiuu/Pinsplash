import { AppShell } from "@/components/app-shell";
import { BoardsView } from "@/components/boards-view";

/**
 * Every board belonging to the signed-in reader (`impeccable/ux-20`).
 *
 * **Prerendered and pin-free**, which survived boards moving onto an account in
 * M10a: the page still reads nothing from the request, because *which* boards
 * exist is answered by `/api/boards` in the browser and nothing about this shell
 * depends on who is asking. The heading lives in the view rather than here —
 * "6 boards · 28 saved artworks" — for the same reason.
 *
 */
export default function BoardsPage() {
  return (
    <AppShell current="/boards">
      <BoardsView />
    </AppShell>
  );
}
