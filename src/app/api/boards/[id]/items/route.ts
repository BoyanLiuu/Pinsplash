import { addItemSchema, reorderSchema } from "@/lib/collections/schema";
import { addToBoard, reorderBoard } from "@/lib/server/collections-service";
import { isForeignKeyViolation } from "@/lib/server/prisma-errors";
import { empty, json, requireOwner } from "@/lib/server/require-owner";

/**
 * A board's images.
 *
 * `POST` puts one on the board — at the front for a save (`ux-18`), or at a
 * named position for an undo (`ux-23`). One operation with two intents; see
 * `addToBoard`.
 *
 * `PATCH` moves one (`ux-22`). **Commit-on-drop, not per-step:** the keyboard
 * reorder fires on every arrow press and the pointer one on every drag step,
 * which was free against `localStorage` and would be a request per step here.
 * The client sends the final `from` and `to` once the gesture ends.
 */

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const parsed = addItemSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  const { id } = await params;
  const { pinId, position } = parsed.data;

  try {
    const board = await addToBoard(ownerId, id, pinId, position);
    return board ? json({ board }) : empty(404);
  } catch (error) {
    /*
     * `board_items.photo_id` is a foreign key, so an id the library does not
     * hold is refused by the database rather than stored. 404 names the thing
     * that is missing — the artwork, not the board — and is the honest answer
     * for a stale tile in a tab left open across an ingest.
     *
     * **Matched by code, not caught bare.** A review found this reporting a
     * unique violation and a dropped connection as a missing artwork too, so an
     * outage read as a data problem.
     */
    if (isForeignKeyViolation(error)) {
      return json({ error: "that artwork is not in the library" }, 404);
    }
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Params) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const parsed = reorderSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  const { id } = await params;
  const { from, to } = parsed.data;
  /*
   * A no-op or out-of-range move is not an error: `reorderBoard` writes nothing
   * and returns the board unchanged. A drag that ends where it started is a
   * thing readers do constantly, and answering 400 to it would make the client
   * roll back a move that never happened.
   */
  const board = await reorderBoard(ownerId, id, from, to);
  return board ? json({ board }) : empty(404);
}
