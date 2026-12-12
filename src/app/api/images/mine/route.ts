import { json, requireOwner } from "@/lib/server/require-owner";
import { listMyUploadIds } from "@/lib/server/uploads-service";

/**
 * `GET /api/images/mine` — the pin ids this account uploaded (M11a).
 *
 * **This is what makes the Delete control possible at all.** Without it nothing
 * in the app could tell a reader which of 2 582 tiles was theirs: after a reload
 * the session store is empty, and the upload is one row in the feed like any
 * other.
 *
 * **Why the feed payload cannot answer instead.** `/api/feed` is
 * `public, s-maxage=3600` — edge-cached and byte-identical for every visitor —
 * so an `ownerId` column there would publish Clerk user ids to anyone who
 * curls it. `Pin` has no owner field today and must not gain one. So ownership
 * is a separate, per-reader request, exactly as boards and likes are.
 *
 * **Ids only.** No urls, no owner ids, nothing a client could not already
 * derive. The answer is a set to test membership against, and anything more
 * would be a second place for a pin's data to drift.
 *
 * **It decides what to draw, never what is allowed.** `DELETE` re-reads
 * `owner_id` from the row and does not care what this endpoint said — the same
 * split `account-menu.tsx` has with `requireOwner()`. A caller who forges this
 * answer gets a button that then fails.
 */
export async function GET() {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  return json({ pinIds: await listMyUploadIds(ownerId) });
}
