import { COUNTS_ENDPOINT } from "@/lib/counts/endpoint";
import type { CountRequest } from "@/lib/counts/schema";

/**
 * Tell the server an image was looked at or downloaded (M10b).
 *
 * **`sendBeacon`, not `fetch`, and the two reasons are different.** A beacon
 * survives the page being navigated away from — which is exactly when a view is
 * recorded, since the reader may close the overlay in the same breath — and the
 * browser sends it when it likes rather than competing with the forty image
 * requests the feed has in flight. A `fetch` that loses its document is
 * cancelled, so a count would be missing precisely for the readers who moved on
 * quickest.
 *
 * **A `Blob` with an explicit type, because `sendBeacon` sets the Content-Type
 * from it.** Handed a bare string it sends `text/plain;charset=UTF-8`, and the
 * route's `request.json()` would still parse it today — but the shape would be
 * one framework upgrade away from a 400 nobody is watching, since a beacon's
 * response is unobservable by design.
 *
 * **It reports nothing and throws nothing.** `sendBeacon` returns false when the
 * browser declines to queue it (the payload is over the per-origin limit, or the
 * document is already gone) and there is no useful answer to that: the count is
 * approximate by construction, so a dropped one is the kind of inaccuracy the
 * feature already accepts. `fetch` with `keepalive` is the fallback for a
 * browser without `sendBeacon`, which is older than anything this app supports —
 * so there is no fallback, and the call is simply skipped.
 */
export const reportCount = (body: CountRequest): void => {
  if (typeof navigator === "undefined" || !navigator.sendBeacon) return;

  navigator.sendBeacon(
    COUNTS_ENDPOINT,
    new Blob([JSON.stringify(body)], { type: "application/json" }),
  );
};
