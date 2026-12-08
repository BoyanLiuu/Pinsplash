import { LikeButton } from "@/components/like-button";

/**
 * The actions a tile offers on hover and on focus (`impeccable/ux-1`, `.tu`).
 *
 * **A sibling of the stretched link, never a child of it.** The whole tile is
 * one click target, so a control inside the anchor would navigate instead of
 * acting — `tile-image.tsx` records that exact failure for the Retry button
 * ("the click bubbles to the anchor and navigates instead of retrying"). The
 * button sits above the link on the z-axis and takes its own clicks.
 *
 * **Revealed, not created, on hover.** The control is always in the DOM and
 * always focusable, so Tab reaches it with no pointer involved and
 * `:focus-within` on the tile makes it visible when it does — a control that
 * only exists on hover is a control a keyboard cannot use. On a touch screen
 * there is no hover at all, so it stays visible below the pointer media query
 * (`globals.css`).
 *
 * This component is only *placement*; `LikeButton` owns the behaviour, because
 * the detail view needs the same behaviour and none of this placement. The
 * wrapper stays a wrapper rather than collapsing into the button: `ux-1` puts a
 * Save control beside the heart, which M8b adds here.
 */
export const TileActions = ({ pinId, alt }: { pinId: string; alt: string }) => (
  <div className="tile-actions">
    <LikeButton pinId={pinId} alt={alt} />
  </div>
);
