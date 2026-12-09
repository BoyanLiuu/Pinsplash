import type { Board } from "@/lib/collections/board";
import { MAX_BOARD_DESCRIPTION, MAX_BOARD_NAME } from "@/lib/collections/board";
import { db } from "@/lib/db/client";
import { Prisma } from "@/generated/prisma/client";

/**
 * Boards and likes, owned by an account (M10a).
 *
 * **The only way to read or write a reader's collections**, the same rule
 * `feed-service.ts` holds for the library — and the reason is sharper here:
 * every function takes an `ownerId` as its *first* argument and puts it in the
 * `WHERE`. Authorization is this filter. RLS is on in the `pinsplash` schema
 * with no policies, which blocks the anon key entirely but says nothing about
 * our own pooled connection, so the backstop is not the model. If a query in
 * this file forgets its owner, it returns somebody else's board.
 *
 * **The shapes match the device stores exactly** (`collections/boards.ts`), so
 * every screen M8a and M8b built keeps working: `Board` with `pinIds` in the
 * reader's order and `updatedAt` as epoch milliseconds. That identity is the
 * claim this milestone is really testing, and it is why the names here are the
 * store's names rather than the table's.
 */

/**
 * One board, with its images in the order its owner arranged.
 *
 * `position` is what the store's array index was (Appendix D.1), so the ordering
 * is `ORDER BY position` and nothing is sorted in JavaScript.
 */
const boardOf = (row: {
  id: string;
  name: string;
  description: string | null;
  updated_at: Date;
  pin_ids: string[] | null;
}): Board => ({
  id: row.id,
  name: row.name,
  // `""` and not null: the store's `Board` promises a string so the edit form
  // has one shape, and the column is nullable because a board need not have one.
  description: row.description ?? "",
  pinIds: row.pin_ids ?? [],
  updatedAt: row.updated_at.getTime(),
});

/**
 * Every board this account owns, most recently touched first (`ux-20`).
 *
 * **One query, not one per board.** The items arrive as an ordered array from a
 * correlated subquery, which is what the `(board_id, position)` unique index
 * makes cheap — the alternative is `boards.length + 1` round trips over a pooler
 * that allows fifteen connections for the whole project.
 */
export const listBoards = async (ownerId: string): Promise<Board[]> => {
  const rows = await db.$queryRaw<
    {
      id: string;
      name: string;
      description: string | null;
      updated_at: Date;
      pin_ids: string[] | null;
    }[]
  >(Prisma.sql`
    SELECT b."id", b."name", b."description", b."updated_at",
           ARRAY(
             SELECT i."photo_id"
               FROM pinsplash."board_items" i
              WHERE i."board_id" = b."id"
              ORDER BY i."position"
           ) AS "pin_ids"
      FROM pinsplash."boards" b
     WHERE b."owner_id" = ${ownerId}
     ORDER BY b."updated_at" DESC
  `);
  return rows.map(boardOf);
};

/** One board, or null when it is not this account's. */
export const getBoard = async (
  ownerId: string,
  boardId: string,
): Promise<Board | null> => {
  const boards = await db.$queryRaw<
    {
      id: string;
      name: string;
      description: string | null;
      updated_at: Date;
      pin_ids: string[] | null;
    }[]
  >(Prisma.sql`
    SELECT b."id", b."name", b."description", b."updated_at",
           ARRAY(
             SELECT i."photo_id"
               FROM pinsplash."board_items" i
              WHERE i."board_id" = b."id"
              ORDER BY i."position"
           ) AS "pin_ids"
      FROM pinsplash."boards" b
     WHERE b."owner_id" = ${ownerId} AND b."id" = ${boardId}
     LIMIT 1
  `);
  return boards.at(0) ? boardOf(boards[0]) : null;
};

/**
 * The text fields, trimmed and capped the way the store does it.
 *
 * Shared by create and edit so the two cannot disagree, and applied on the
 * *server* rather than trusted from the form: `MAX_BOARD_NAME` in the browser
 * is a courtesy to the reader, not a constraint on a caller.
 */
const cleanText = (value: string, cap: number) =>
  value.replace(/\s+/g, " ").trim().slice(0, cap);

/**
 * Prove the board is this account's **and** take it for the rest of the
 * transaction.
 *
 * **`FOR UPDATE`, and a review is why.** Ownership used to be checked with a
 * `findFirst` *outside* the transaction, which is two faults in one: the gap
 * between check and write, and no serialization between two mutations of the
 * same board. Both were real and neither could be caught by the deferred
 * unique:
 *
 *  - two concurrent removals each read a stale `position`, each shift from it,
 *    and the board is left with a **permanent hole** in `0..n-1` — after which
 *    `reorderBoard` silently no-ops for ever, because its range check never
 *    passes again;
 *  - two concurrent saves both compute the same target position, the second
 *    aborts at COMMIT, and the reader is told their artwork is not in the
 *    library while the save is dropped.
 *
 * Locking the *board* row is the right granularity: it serialises everything
 * that renumbers that board's positions, and two readers' different boards
 * never wait on each other. The lock is released by COMMIT or ROLLBACK, so
 * there is nothing to unwind.
 *
 * It must be called as the first statement inside `$transaction`, and it
 * returns false when the board is not this account's — which every caller turns
 * into the same `null` the old check did.
 */
const lockOwnedBoard = async (
  tx: Pick<typeof db, "$queryRaw">,
  ownerId: string,
  boardId: string,
): Promise<boolean> => {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id" FROM pinsplash."boards"
     WHERE "id" = ${boardId} AND "owner_id" = ${ownerId}
     FOR UPDATE
  `);
  return rows.length > 0;
};

export class EmptyBoardNameError extends Error {
  constructor() {
    super("a board needs a name");
    this.name = "EmptyBoardNameError";
  }
}

/**
 * Make a board, optionally holding its first image (`ux-19`).
 *
 * **One transaction, because a board created from the save popover is two
 * writes.** `ux-19` promises the image is in the board the moment it is made,
 * and a board that exists without the image the reader was saving is the
 * failure they would notice.
 */
export const createBoard = async (
  ownerId: string,
  input: { id: string; name: string; description?: string; pinId?: string },
): Promise<Board> => {
  const name = cleanText(input.name, MAX_BOARD_NAME);
  // Checked after cleaning, because "   " is an empty name — the store's own
  // rule, and the one `boards-grid.spec.ts` covered before it was deleted.
  if (name.length === 0) throw new EmptyBoardNameError();
  const description = cleanText(input.description ?? "", MAX_BOARD_DESCRIPTION);

  await db.$transaction(async (tx) => {
    await tx.board.create({
      data: {
        id: input.id,
        ownerId,
        name,
        description: description.length > 0 ? description : null,
      },
    });
    if (input.pinId) {
      await tx.boardItem.create({
        data: { boardId: input.id, photoId: input.pinId, position: 0 },
      });
    }
  });

  const board = await getBoard(ownerId, input.id);
  if (!board) throw new Error(`board ${input.id} vanished after creation`);
  return board;
};

/**
 * Rename or re-describe (`ux-24`).
 *
 * An empty name **keeps the old one**, which is the store's behaviour rather
 * than an error: the edit form's cancel path and an empty submit are the same
 * gesture to a reader, and `updatedAt` is only stamped when something changed.
 */
export const editBoard = async (
  ownerId: string,
  boardId: string,
  input: { name?: string; description?: string },
): Promise<Board | null> => {
  const name =
    input.name === undefined
      ? undefined
      : cleanText(input.name, MAX_BOARD_NAME);
  const description =
    input.description === undefined
      ? undefined
      : cleanText(input.description, MAX_BOARD_DESCRIPTION);

  const data: { name?: string; description?: string | null } = {};
  if (name !== undefined && name.length > 0) data.name = name;
  if (description !== undefined) {
    data.description = description.length > 0 ? description : null;
  }
  // Nothing to change is not an error and must not stamp `updatedAt`: the grid
  // orders by it, so a no-op edit would reshuffle the reader's boards.
  if (Object.keys(data).length === 0) return getBoard(ownerId, boardId);

  // `updateMany`, so a board that is not this account's is a no-op rather than
  // a `P2025` the route would have to translate — the same reason
  // `bumpCounter` uses it.
  await db.board.updateMany({ where: { id: boardId, ownerId }, data });
  return getBoard(ownerId, boardId);
};

/** Delete a board and, by cascade, its items (`ux-25`). */
export const deleteBoard = async (
  ownerId: string,
  boardId: string,
): Promise<void> => {
  await db.board.deleteMany({ where: { id: boardId, ownerId } });
};

/**
 * Put an image on a board at a position, defaulting to the front (`ux-18`).
 *
 * **One function, where there were two.** `addToBoard` saved newest-first and
 * `restoreToBoard` put an undone removal back where it left — and once both were
 * written it was clear they are the same operation: shift everything from the
 * target position up by one, insert there, stamp the board. Saving *is*
 * restoring at position 0. The two intents live at the call sites, where they
 * belong; the mechanism lives here once.
 *
 * **Idempotent, and that is the store's rule too**: a photograph already on the
 * board does not move and the board is not stamped, so pressing a board that
 * says "Saved" changes nothing, and an undo pressed twice does not duplicate.
 *
 * **The position is clamped, not trusted.** The board may have changed while an
 * undo offer stood — the device store's own test covered "clamps a position the
 * board no longer has" — so past-the-end lands at the end.
 */
export const addToBoard = async (
  ownerId: string,
  boardId: string,
  pinId: string,
  position = 0,
): Promise<Board | null> => {
  const changed = await db.$transaction(async (tx) => {
    if (!(await lockOwnedBoard(tx, ownerId, boardId))) return false;

    // Read *after* the lock, so no concurrent mutation can move the ground
    // between this count and the shift below.
    const present = await tx.boardItem.findUnique({
      where: { boardId_photoId: { boardId, photoId: pinId } },
      select: { photoId: true },
    });
    if (present) return true;

    const count = await tx.boardItem.count({ where: { boardId } });
    const at = Math.min(Math.max(0, Math.trunc(position)), count);

    /**
     * **The shift moves a block of rows up by one**, which a non-deferrable
     * unique `(board_id, position)` would reject part-way through the
     * statement. M9's migration declared it `DEFERRABLE INITIALLY DEFERRED` for
     * exactly this (Appendix D.1) — *initially deferred*, so it already holds
     * until COMMIT and there is nothing to switch on. A first draft called
     * `SET CONSTRAINTS ALL DEFERRED` as well, which was redundant and actively
     * worse: `ALL` defers the foreign keys too, so an invalid `photo_id` would
     * surface at COMMIT instead of at the statement that caused it.
     */
    await tx.$executeRaw(Prisma.sql`
      UPDATE pinsplash."board_items"
         SET "position" = "position" + 1
       WHERE "board_id" = ${boardId} AND "position" >= ${at}
    `);
    await tx.boardItem.create({
      data: { boardId, photoId: pinId, position: at },
    });
    await tx.board.update({
      where: { id: boardId },
      data: { updatedAt: new Date() },
    });
    return true;
  });

  return changed ? getBoard(ownerId, boardId) : null;
};

/**
 * Take an image off a board, closing the gap behind it (`ux-23`).
 *
 * Returns the position it held, which is what the undo offer needs: `ux-23`
 * puts the photograph back **where it was**, not at the front, and that position
 * is what the client hands to `addToBoard` to undo.
 */
export const removeFromBoard = async (
  ownerId: string,
  boardId: string,
  pinId: string,
): Promise<{ board: Board; position: number } | null> => {
  const position = await db.$transaction(async (tx) => {
    if (!(await lockOwnedBoard(tx, ownerId, boardId))) return null;

    /**
     * **Read inside the lock.** The first version read this position *outside*
     * the transaction and shifted from the stale value, so two concurrent
     * removals each closed the wrong gap and left a permanent hole in
     * `0..n-1` — which the deferred unique cannot see, and after which
     * `reorderBoard` no-ops for ever because its range check never passes.
     */
    const item = await tx.boardItem.findUnique({
      where: { boardId_photoId: { boardId, photoId: pinId } },
      select: { position: true },
    });
    if (!item) return null;

    await tx.boardItem.delete({
      where: { boardId_photoId: { boardId, photoId: pinId } },
    });
    // The gap-closing shift relies on the deferred unique; see `addToBoard`.
    await tx.$executeRaw(Prisma.sql`
      UPDATE pinsplash."board_items"
         SET "position" = "position" - 1
       WHERE "board_id" = ${boardId} AND "position" > ${item.position}
    `);
    await tx.board.update({
      where: { id: boardId },
      data: { updatedAt: new Date() },
    });
    return item.position;
  });

  if (position === null) return null;
  const board = await getBoard(ownerId, boardId);
  if (!board) return null;
  return { board, position };
};

/**
 * Move one image from `from` to `to`, closing the gap behind it (`ux-22`).
 *
 * **The arithmetic is the device store's, moved into SQL**, and its unit tests
 * in `collections/boards.test.ts` are still the specification: a no-op or an
 * out-of-range move writes nothing and does not stamp the board.
 */
export const reorderBoard = async (
  ownerId: string,
  boardId: string,
  from: number,
  to: number,
): Promise<Board | null> => {
  const owned = await db.$transaction(async (tx) => {
    if (!(await lockOwnedBoard(tx, ownerId, boardId))) return false;

    // Counted inside the lock, so the range check below cannot be made wrong
    // by a save or a removal landing between it and the writes.
    const count = await tx.boardItem.count({ where: { boardId } });
    const valid =
      Number.isInteger(from) &&
      Number.isInteger(to) &&
      from >= 0 &&
      to >= 0 &&
      from < count &&
      to < count &&
      from !== to;
    // A no-op is not an error — a drag that ends where it started is a thing
    // readers do constantly — and it must not stamp `updatedAt`.
    if (!valid) return true;

    /**
     * The moving row is named by its **photo**, not by its position.
     *
     * An earlier draft parked it at `position = -1`, shifted the block, then
     * landed it — three statements and a magic number, needed only because the
     * row was still being identified by the position the shift was about to
     * change. Reading the id first says the same thing without the sentinel,
     * and the deferred unique is what lets the two statements overlap
     * mid-transaction.
     */
    const moving = await tx.boardItem.findFirst({
      where: { boardId, position: from },
      select: { photoId: true },
    });
    if (!moving) return true;

    // Only the rows between `from` and `to` move, which is what the device
    // store's splice did too.
    await tx.$executeRaw(
      from < to
        ? Prisma.sql`
            UPDATE pinsplash."board_items"
               SET "position" = "position" - 1
             WHERE "board_id" = ${boardId}
               AND "position" > ${from} AND "position" <= ${to}
          `
        : Prisma.sql`
            UPDATE pinsplash."board_items"
               SET "position" = "position" + 1
             WHERE "board_id" = ${boardId}
               AND "position" >= ${to} AND "position" < ${from}
          `,
    );
    await tx.boardItem.update({
      where: { boardId_photoId: { boardId, photoId: moving.photoId } },
      data: { position: to },
    });
    await tx.board.update({
      where: { id: boardId },
      data: { updatedAt: new Date() },
    });
    return true;
  });

  return owned ? getBoard(ownerId, boardId) : null;
};

/**
 * The images this account has liked, newest first (`ux-27`).
 *
 * Ids rather than pins: `/likes` hands them to `kind=ids`, which is the feed
 * built for a device list and now for an account's (§6.4). That keeps one
 * paging implementation rather than a second one here.
 */
export const listLikedIds = async (ownerId: string): Promise<string[]> => {
  const rows = await db.like.findMany({
    where: { ownerId },
    orderBy: { createdAt: "desc" },
    select: { photoId: true },
  });
  return rows.map((row) => row.photoId);
};

/**
 * Like or unlike, returning the state afterwards (`ux-33`).
 *
 * **It reports the outcome rather than the whole list.** The heart fills
 * optimistically and rolls back on failure, so what the client needs back is
 * whether this image is liked now — not a list it would have to diff.
 */
export const toggleLiked = async (
  ownerId: string,
  pinId: string,
): Promise<{ liked: boolean }> => {
  const existing = await db.like.findUnique({
    where: { ownerId_photoId: { ownerId, photoId: pinId } },
    select: { photoId: true },
  });

  if (existing) {
    await db.like.delete({
      where: { ownerId_photoId: { ownerId, photoId: pinId } },
    });
    return { liked: false };
  }

  /**
   * **`photo_id` is a foreign key, so an id the library does not hold is
   * rejected** rather than stored. That matters for an endpoint a reader can
   * call: without it, a like is a free row keyed on any string somebody sends.
   * The route turns the violation into a 404.
   */
  await db.like.create({ data: { ownerId, photoId: pinId } });
  return { liked: true };
};
