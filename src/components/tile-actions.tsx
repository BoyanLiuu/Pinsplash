import { DownloadButton } from "@/components/download-button";
import { LikeButton } from "@/components/like-button";
import { SaveToBoard } from "@/components/save-to-board";
import type { Pin } from "@/lib/feed/pin";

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
 * This component is only *placement*; `LikeButton` and `SaveToBoard` own the
 * behaviour, because the detail view needs both and none of this placement.
 * M8b filled the second slot `ux-1` always showed beside the heart — which is
 * why the wrapper stayed a wrapper rather than collapsing into the button.
 */
export const TileActions = ({ pin }: { pin: Pin }) => (
  <div className="tile-actions">
    {/* Download joined the pair on 8 December (Boyan): `ux-1`'s hover layer in
        the prototype carries it too. */}
    <DownloadButton pin={pin} className="tile-download" />
    {/* `SaveToBoard` takes the whole pin because its popover shows the
        photograph being filed; `LikeButton` needs only an id and a name, and
        is left that way. */}
    <SaveToBoard pin={pin} className="tile-save" />
    <LikeButton pinId={pin.id} alt={pin.altText} />
  </div>
);
