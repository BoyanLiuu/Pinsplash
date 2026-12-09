import { editBoardSchema } from "@/lib/collections/schema";
import {
  deleteBoard,
  editBoard,
  getBoard,
} from "@/lib/server/collections-service";
import { empty, json, requireOwner } from "@/lib/server/require-owner";

/**
 * One board: read it (`ux-21`), rename it (`ux-24`), delete it (`ux-25`).
 *
 * **A board that is not this account's answers 404, not 403.** A 403 would
 * confirm the board exists, which is a thing a reader's board id should not tell
 * a stranger — and the service returns `null` for both cases, so the route
 * cannot accidentally tell them apart.
 */

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const { id } = await params;
  const board = await getBoard(ownerId, id);
  return board ? json({ board }) : empty(404);
}

export async function PATCH(request: Request, { params }: Params) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const parsed = editBoardSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  const { id } = await params;
  const board = await editBoard(ownerId, id, parsed.data);
  return board ? json({ board }) : empty(404);
}

export async function DELETE(_request: Request, { params }: Params) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const { id } = await params;
  /*
   * `deleteBoard` is a `deleteMany` scoped by owner, so deleting a board that
   * is not yours changes nothing and answers the same 204 as deleting one that
   * is. That is deliberate — see the 404-not-403 note above — and it means the
   * client's optimistic removal never has to be rolled back for a board the
   * reader could see in the first place.
   */
  await deleteBoard(ownerId, id);
  return empty(204);
}
