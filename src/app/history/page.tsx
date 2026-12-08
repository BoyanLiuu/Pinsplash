import { AppShell } from "@/components/app-shell";
import { HistoryView } from "@/components/history-view";
/**
 * Recently viewed (`impeccable/ux-28`).
 *
 * Static, like `/likes`: nothing here is read from the request, and *which*
 * images to show is decided in the browser from local storage. The Clear button
 * is a write, so the view below it is a client component; the page itself is
 * not.
 */
export default function HistoryPage() {
  return (
    <AppShell current="/history">
      <h1 className="py-6 text-2xl font-semibold">Recently viewed</h1>
      <HistoryView />
    </AppShell>
  );
}
