import { toggleLikeSchema } from "@/lib/collections/schema";
import { listLikedIds, toggleLiked } from "@/lib/server/collections-service";
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from "@/lib/server/prisma-errors";
import { json, requireOwner } from "@/lib/server/require-owner";

/**
 * `GET /api/likes` — the ids this account has liked, newest first (`ux-27`).
 * `POST /api/likes` — like or unlike one, reporting the state afterwards.
 *
 * **Ids, not pins.** `/likes` hands them to `/api/feed?kind=ids`, which is the
 * feed built for exactly this shape (§6.4) — so there is one paging
 * implementation rather than a second one here. That endpoint already answers
 * `private, no-store` for the same reason this one does.
 *
 * **The toggle reports `{ liked }` rather than the whole list.** `ux-33` fills
 * the heart immediately and un-fills it on failure, so what the client needs
 * back is the state of *this* image — not a list it would have to diff.
 */

export async function GET() {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  return json({ pinIds: await listLikedIds(ownerId) });
}

export async function POST(request: Request) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const parsed = toggleLikeSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  try {
    return json(await toggleLiked(ownerId, parsed.data.pinId));
  } catch (error) {
    // `likes.photo_id` is a foreign key; an id the library does not hold is
    // refused rather than stored. See the same note in the board items route.
    if (isForeignKeyViolation(error)) {
      return json({ error: "that artwork is not in the library" }, 404);
    }
    /*
     * **A double-clicked heart, which the bare `catch` used to call a missing
     * artwork.** `toggleLiked` reads then writes, so two presses in flight at
     * once both see no row and both insert; the loser hits the
     * `(owner_id, photo_id)` primary key. The row exists either way, so the
     * honest answer is the state: liked. A review found the reader being told
     * their artwork was not in the library for pressing twice.
     */
    if (isUniqueViolation(error)) return json({ liked: true });
    throw error;
  }
}
