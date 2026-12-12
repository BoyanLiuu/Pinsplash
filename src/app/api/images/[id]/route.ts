import { deleteObject } from "@/lib/images/image-service";
import { empty, json, requireOwner } from "@/lib/server/require-owner";
import { deleteMyUpload } from "@/lib/server/uploads-service";

/**
 * `DELETE /api/images/[id]` — remove one of this account's own uploads (M11a).
 *
 * **By pin id, never by S3 key**, for two reasons. Mechanically, a key is
 * `images/<hash>/1080.webp` and has slashes, so it cannot be one dynamic
 * segment. More importantly it keeps the invariant the upload route establishes:
 * **the client never names an S3 key.** It sends an id it got from
 * `/api/images/mine`; the server reads the row, checks the owner, and derives
 * the key from `cdn_key`. A caller who invents a key reaches nothing.
 *
 * `mine` sits beside this route safely: Next resolves a static segment before a
 * dynamic one, and ids are source-prefixed (`aic:…`, `upload:…`) so none can be
 * the literal string `mine`.
 *
 * ### The authorization, per ARCC's standard
 *
 * **Rule 1** — the operation is gated (`requireOwner`) *and* the resource is,
 * because the caller names it.
 *
 * **Rule 2** — one side of the comparison must be beyond the caller's reach. The
 * id comes from the request; `owner_id` comes from the row; the identity comes
 * from **Clerk's verified session**. `ownerId` is never read from the body, so
 * the tautological shape the standard warns about — comparing two fields the
 * submitter set — cannot occur.
 *
 * And the comparison is a `WHERE` clause rather than a fetch-then-`if`
 * (`uploads-service.ts`): a filter cannot be reordered away from the operation
 * it protects, and a non-owner's delete matches zero rows.
 *
 * **404 for both "no such row" and "not yours"**, deliberately. Distinguishing
 * them would turn this into an oracle for whether an id exists on another
 * account — the same reasoning as M10a's note about `POST /api/boards`.
 *
 * ### Row first, then object
 *
 * The mirror of `complete`, which inserts last. If the object delete then fails,
 * what remains is an unreferenced object no read path can reach — rather than a
 * row pointing at nothing, which every feed query would serve as a broken tile.
 *
 * **It does not evict CloudFront.** With a year of `immutable` caching and no
 * invalidations, a deleted image may still be served from an edge until its TTL
 * expires. The UI says so (M11b); deletion is not a privacy mechanism.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const { id } = await params;

  /**
   * Only an upload can be deleted, and only by the account that made it.
   *
   * **The id is passed whole.** `photos.id` stores the prefixed form —
   * `aic:23004`, `upload:<hash>` — so stripping the prefix, as an earlier
   * version did, matched no row at all. The prefix check stays because it means
   * an artwork never reaches the database, and no later change to the owner
   * filter could make artworks deletable.
   */
  if (!id.startsWith("upload:")) {
    return json({ error: "only your own uploads can be deleted" }, 404);
  }

  const deleted = await deleteMyUpload(ownerId, id);
  if (deleted === null) {
    return json({ error: "only your own uploads can be deleted" }, 404);
  }

  /**
   * Best effort, after the row is already gone. A failure here leaves an
   * orphaned object rather than failing a deletion the reader has been told
   * succeeded — and S3's delete is idempotent, so a retry is harmless.
   */
  if (deleted.cdnKey !== null) {
    await deleteObject(deleted.cdnKey).catch(() => undefined);
  }

  return empty(204);
}
