import { Suspense } from "react";

import { PhotoOverlay } from "@/components/photo-overlay";

/**
 * The dialog itself — above `[id]`, and inside the intercepted route.
 *
 * **Because stepping prev/next read as the modal closing and reopening** (Boyan,
 * 8 December 2026), which is what it was: the `Dialog` was owned by the page, so
 * every change of `[id]` unmounted one and mounted another. Measured frame by
 * frame, 17 of ~70 frames in a step had no panel on screen at all and the stale
 * panels piled up in the DOM, three deep.
 *
 * **It is this position and not the two either side of it**, both of which were
 * built and measured:
 *
 * - `(.)photo/[id]/layout.tsx` — *below* the dynamic segment, so it is recreated
 *   with it. The dialog node still swapped on every step. This is the attempt
 *   that looked right in the source, passed everything, and did nothing.
 * - `@modal/layout.tsx` — the whole slot. It works, but it wraps `default.tsx`
 *   too, so the dialog is in the layout tree of every page in the app and had to
 *   ask the *pathname* whether it should render anything. That put the `/photo/`
 *   URL shape in a client component and Radix's dialog in every route's graph.
 *
 * Here, the segment above `[id]` is constant for the whole visit, so one dialog
 * instance spans it and only the contents swap — and the route is only ever
 * rendered when a photograph is genuinely intercepted, so there is nothing to
 * guard against.
 */
export default function PhotoOverlayLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  /**
   * The boundary `cacheComponents` requires, and it is not avoidable here.
   *
   * `PhotoOverlay` asks the router which photograph is on screen, and under
   * `cacheComponents` **`useSelectedLayoutSegment` counts as URL data exactly as
   * `usePathname` does** — the build refuses either in a client component with no
   * `Suspense` ancestor. A review predicted the segment hook would make this
   * boundary unnecessary; the build says otherwise, and the error names the hook.
   *
   * It costs nothing: a prerendered shell has no overlay, and in the browser the
   * segment is there on the first render, so `null` is never seen. What matters
   * is that the boundary is in the layout, so it and the dialog inside it are
   * created once for the visit rather than once per `[id]`.
   */
  return (
    <Suspense fallback={null}>
      <PhotoOverlay>{children}</PhotoOverlay>
    </Suspense>
  );
}
