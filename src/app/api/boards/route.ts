import { createBoardSchema } from "@/lib/collections/schema";
import {
  EmptyBoardNameError,
  createBoard,
  listBoards,
} from "@/lib/server/collections-service";
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from "@/lib/server/prisma-errors";
import { json, requireOwner } from "@/lib/server/require-owner";

/**
 * `GET /api/boards` — this account's boards (`ux-20`).
 * `POST /api/boards` — make one, optionally holding its first image (`ux-19`).
 *
 * Every answer is `private, no-store`: these are one reader's, and the feed's
 * `s-maxage` header would be a shared cache holding somebody's collection.
 */

export async function GET() {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  return json({ boards: await listBoards(ownerId) });
}

export async function POST(request: Request) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const parsed = createBoardSchema.safeParse(
    await request.json().catch(() => null),
  );
  // The message names the field, because a 400 here is a bug in our own client
  // — the browser builds this body from the same schema.
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  try {
    return json({ board: await createBoard(ownerId, parsed.data) }, 201);
  } catch (error) {
    // An empty name is the reader's mistake, not a server fault: `ux-19`'s
    // inline form can show it beside the field.
    if (error instanceof EmptyBoardNameError) {
      return json({ error: "a board needs a name" }, 400);
    }
    /*
     * **Three outcomes, not one.** This was a bare `catch` answering 409 to
     * everything, which a review caught: `ux-19` creates a board *and* saves an
     * image into it, so the common failure here is a missing artwork — reported
     * as a duplicate board id — and a dropped connection was reported as one
     * too.
     */
    if (isForeignKeyViolation(error)) {
      return json({ error: "that artwork is not in the library" }, 404);
    }
    if (isUniqueViolation(error)) {
      return json({ error: "that board already exists" }, 409);
    }
    // Anything else is the database refusing for a reason we do not know, and a
    // 500 is the only answer that shows up as a fault rather than as a result.
    throw error;
  }
}
