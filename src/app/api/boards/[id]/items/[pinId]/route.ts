import { removeFromBoard } from "@/lib/server/collections-service";
import { empty, json, requireOwner } from "@/lib/server/require-owner";

/**
 * Take one image off a board (`ux-23`).
 *
 * **It answers with the position the image held**, which is the whole reason
 * this is not a bare 204: `ux-23`'s undo puts the photograph back *where it
 * was*, in its own slot, with nothing else moving. The client holds that number
 * while the offer stands and hands it back to `POST …/items`.
 */

type Params = { params: Promise<{ id: string; pinId: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const { id, pinId } = await params;
  /*
   * **No `decodeURIComponent`.** Next has already decoded the segment, so
   * decoding again corrupts any id containing a literal `%` — and throws
   * `URIError` on a lone one, which would escape as a 500 with none of this
   * route's `private, no-store`. A review caught it; `endpoints.ts` is what
   * encodes on the way out.
   */
  const removed = await removeFromBoard(ownerId, id, pinId);
  // `null` covers both "not your board" and "not on it" — see the 404-not-403
  // note in the board route. Neither tells a caller which it was.
  if (!removed) return empty(404);

  return json({ board: removed.board, position: removed.position });
}
