import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  addToBoard,
  createBoard,
  deleteBoard,
  editBoard,
  listBoards,
  listLikedIds,
  removeFromBoard,
  reorderBoard,
  toggleLiked,
} from "@/lib/server/collections-service";
import { db } from "@/lib/db/client";
import { dbTestsEnabled } from "@/lib/db/testing";

/**
 * Boards and likes against Postgres (M10a).
 *
 * **These exist because thirty-four Playwright specs were deleted.** M10a moves
 * boards and likes onto an account, so every spec that arranged one by seeding
 * `localStorage` stopped being able to — and the decision (Boyan, 8 and
 * 9 December) was to delete them rather than rewrite them against a signed-in
 * browser. The *arithmetic* those specs incidentally covered is already unit
 * tested in `lib/collections/boards.test.ts` against the device store; what was
 * never tested anywhere is the same arithmetic **in SQL**, where the position
 * column has a unique constraint the array never had.
 *
 * So this file tests the half that moved: ordering, the gap-closing shift, the
 * clamp, the no-op discipline, and — most of all — **that one account cannot see
 * or touch another's.** Every function takes `ownerId` first and puts it in the
 * `WHERE`; authorization is that filter, so a forgotten one is the bug with the
 * worst consequence in the project.
 *
 * Opt-in behind `PINSPLASH_DB_TESTS=1`, like the rest of `lib/db`: the session
 * pooler allows 15 connections for the whole shared Supabase project.
 */

/**
 * **A generous timeout, because every operation here is a real round trip.**
 *
 * Measured against the Supabase session pooler: a single `addToBoard` is about
 * 950 ms, so a test that arranges a board of four and then changes it is over
 * five seconds before it asserts anything — and vitest's default test timeout
 * is exactly five. The failures looked like deadlocks (five identical 5002 ms
 * timeouts, and a cleanup hook blocking behind them) and were nothing of the
 * kind; a probe script ran the same sequence end to end in 6.1 s.
 *
 * The round-trip count is worth knowing on its own: each mutation is now a
 * `FOR UPDATE` plus three or four statements inside one transaction. That is
 * correct — it is what makes concurrent writes safe — and it is also why these
 * tests are the slowest in the suite, which is the trade for them being the only
 * place the SQL arithmetic is exercised at all.
 */
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** Two accounts, so every read can be checked for leaking across them. */
const ALICE = "user_test_alice";
const BOB = "user_test_bob";

/** Real artwork ids, because `board_items.photo_id` is a foreign key. */
let pins: string[] = [];

const boardId = (suffix: string) => `board_test_${process.pid}_${suffix}`;

/**
 * **Everything here goes through the app's own pooled client**, not a second raw
 * `pg` connection.
 *
 * The first version used `withClient` for the setup and the position checks,
 * which opened its own connection beside Prisma's pool of three — and once the
 * service took a `FOR UPDATE` on the board row, those transactions held their
 * connections long enough that the extra one starved the rest: every test after
 * the first timed out at Prisma's 5 s transaction limit, and `clean()`'s DELETE
 * blocked for ten. The service itself was fine; a probe script ran the same
 * sequence through cleanly.
 *
 * One pool is also the honest shape for these tests: they are about what the
 * service does, and the service has exactly one way to reach the database.
 */
beforeAll(async () => {
  if (!dbTestsEnabled) return;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM pinsplash.photos ORDER BY "feed_rank" LIMIT 5
  `;
  if (rows.length < 5) {
    throw new Error("the library is too small; run `pnpm db:ingest`");
  }
  pins = rows.map((row) => row.id);
});

/**
 * Remove everything these two accounts own.
 *
 * Not a rolled-back transaction: the service writes through the app's pooled
 * client, so its commits are outside anything this file could open — the same
 * constraint `api/counts/route.test.ts` met. Deleting by owner is exact, and
 * `board_items` goes by cascade.
 */
const clean = async () => {
  if (!dbTestsEnabled) return;
  for (const owner of [ALICE, BOB]) {
    await db.$executeRaw`DELETE FROM pinsplash.boards WHERE "owner_id" = ${owner}`;
    await db.$executeRaw`DELETE FROM pinsplash.likes WHERE "owner_id" = ${owner}`;
  }
};

beforeAll(clean);
afterAll(clean);

/** The ids on a board, in the order the service reports them. */
const orderOf = async (owner: string, id: string) =>
  (await listBoards(owner)).find((board) => board.id === id)?.pinIds ?? null;

describe.skipIf(!dbTestsEnabled)("a board's contents and their order", () => {
  it("saves newest first and never twice", async () => {
    const id = boardId("order");
    await createBoard(ALICE, { id, name: "Order" });

    await addToBoard(ALICE, id, pins[0]);
    await addToBoard(ALICE, id, pins[1]);
    await addToBoard(ALICE, id, pins[2]);
    expect(await orderOf(ALICE, id)).toEqual([pins[2], pins[1], pins[0]]);

    // Idempotent: a board that says "Saved" does not move the photograph.
    await addToBoard(ALICE, id, pins[1]);
    expect(await orderOf(ALICE, id)).toEqual([pins[2], pins[1], pins[0]]);

    await deleteBoard(ALICE, id);
  });

  it("closes the gap when an image is removed", async () => {
    const id = boardId("gap");
    await createBoard(ALICE, { id, name: "Gap" });
    for (const pin of pins.slice(0, 4)) await addToBoard(ALICE, id, pin);
    // Newest-first, so the board reads pins[3], pins[2], pins[1], pins[0].

    const removed = await removeFromBoard(ALICE, id, pins[2]);
    expect(removed?.position).toBe(1);
    expect(await orderOf(ALICE, id)).toEqual([pins[3], pins[1], pins[0]]);

    /**
     * **And the positions are still 0,1,2 with no hole**, which the order alone
     * does not prove: a gap left behind would read correctly here and then
     * collide the next time something was inserted at the missing index.
     */
    const rows = await db.$queryRaw<{ position: number }[]>`
      SELECT "position" FROM pinsplash.board_items
       WHERE "board_id" = ${id} ORDER BY "position"
    `;
    const positions = rows.map((row) => row.position);
    expect(positions).toEqual([0, 1, 2]);

    await deleteBoard(ALICE, id);
  });

  it("puts a removed image back where it left, via the same add", async () => {
    const id = boardId("undo");
    await createBoard(ALICE, { id, name: "Undo" });
    for (const pin of pins.slice(0, 3)) await addToBoard(ALICE, id, pin);

    const removed = await removeFromBoard(ALICE, id, pins[1]);
    expect(removed?.position).toBe(1);
    // The undo: the same `addToBoard`, told where it went from.
    await addToBoard(ALICE, id, pins[1], removed!.position);
    expect(await orderOf(ALICE, id)).toEqual([pins[2], pins[1], pins[0]]);

    await deleteBoard(ALICE, id);
  });

  it("clamps a restore past the end, and never duplicates", async () => {
    const id = boardId("clamp");
    await createBoard(ALICE, { id, name: "Clamp" });
    await addToBoard(ALICE, id, pins[0]);

    await addToBoard(ALICE, id, pins[1], 99);
    expect(await orderOf(ALICE, id)).toEqual([pins[0], pins[1]]);

    // Already present: left where it is rather than added again.
    await addToBoard(ALICE, id, pins[1], 0);
    expect(await orderOf(ALICE, id)).toEqual([pins[0], pins[1]]);

    await deleteBoard(ALICE, id);
  });

  it.each([
    { from: 0, to: 2, expected: [1, 2, 0, 3] },
    { from: 3, to: 1, expected: [0, 3, 1, 2] },
    { from: 2, to: 1, expected: [0, 2, 1, 3] },
  ])(
    "moves $from to $to and closes the gap behind it",
    async ({ from, to, expected }) => {
      /**
       * **The move the deferred unique exists for.** `board_items` has a unique
       * `(board_id, position)`; a reorder renumbers a block of rows inside one
       * transaction, so mid-statement two rows legitimately share a position. M9
       * declared the constraint `DEFERRABLE INITIALLY DEFERRED` for this, and if
       * that ever regresses these three cases are what fails.
       */
      const id = boardId(`move_${from}_${to}`);
      await createBoard(ALICE, { id, name: "Move" });
      // Saved newest-first, so reverse to make the board read pins[0..3].
      for (const pin of [...pins.slice(0, 4)].reverse()) {
        await addToBoard(ALICE, id, pin);
      }
      expect(await orderOf(ALICE, id)).toEqual(pins.slice(0, 4));

      await reorderBoard(ALICE, id, from, to);
      expect(await orderOf(ALICE, id)).toEqual(expected.map((at) => pins[at]));

      await deleteBoard(ALICE, id);
    },
  );

  it("writes nothing for a no-op or out-of-range move", async () => {
    const id = boardId("noop");
    await createBoard(ALICE, { id, name: "No-op" });
    for (const pin of pins.slice(0, 2)) await addToBoard(ALICE, id, pin);

    const before = (await listBoards(ALICE)).find((b) => b.id === id)!;
    for (const [from, to] of [
      [1, 1],
      [0, 9],
      [-1, 0],
      [0, 1.5],
    ]) {
      await reorderBoard(ALICE, id, from, to);
    }
    const after = (await listBoards(ALICE)).find((b) => b.id === id)!;

    expect(after.pinIds).toEqual(before.pinIds);
    // **And `updatedAt` did not move**, which is the part a reader would see:
    // the grid orders by it, so a no-op drag must not reshuffle their boards.
    expect(after.updatedAt).toBe(before.updatedAt);

    await deleteBoard(ALICE, id);
  });
});

describe.skipIf(!dbTestsEnabled)("concurrent writes to one board", () => {
  /**
   * **The positions must stay a dense `0..n-1` under concurrency**, and a review
   * found two ways they did not. Both are invisible to the deferred unique and
   * both are permanent:
   *
   *  - two removals reading the same stale position each closed the wrong gap
   *    and left a **hole**, after which `reorderBoard`'s range check never
   *    passes again and reordering that board silently does nothing for ever;
   *  - two saves computing the same target position aborted one transaction at
   *    COMMIT, surfacing to the reader as "that artwork is not in the library"
   *    with the save dropped.
   *
   * The fix is a `FOR UPDATE` on the board row as the first statement of every
   * mutating transaction, so these assert the *consequence* — a dense,
   * complete, duplicate-free order — rather than the lock.
   */
  const positionsOf = async (id: string) => {
    const rows = await db.$queryRaw<{ position: number }[]>`
      SELECT "position" FROM pinsplash.board_items
       WHERE "board_id" = ${id} ORDER BY "position"
    `;
    return rows.map((row) => row.position);
  };

  it("leaves no gap when several images are removed at once", async () => {
    const id = boardId("race_remove");
    await createBoard(ALICE, { id, name: "Race" });
    for (const pin of pins.slice(0, 5)) await addToBoard(ALICE, id, pin);

    // Three at once, from the middle outwards — the shape that leaves a hole
    // when each shift works from a position read before the others landed.
    await Promise.all([
      removeFromBoard(ALICE, id, pins[1]),
      removeFromBoard(ALICE, id, pins[2]),
      removeFromBoard(ALICE, id, pins[3]),
    ]);

    expect(await positionsOf(id)).toEqual([0, 1]);
    expect((await orderOf(ALICE, id))?.length).toBe(2);

    await deleteBoard(ALICE, id);
  });

  it("keeps every image when several are saved at once", async () => {
    const id = boardId("race_add");
    await createBoard(ALICE, { id, name: "Race" });

    // All five at once: each computes a target position from the same count.
    const results = await Promise.all(
      pins.slice(0, 5).map((pin) => addToBoard(ALICE, id, pin)),
    );

    // None was dropped and none threw — a rejected transaction here is what the
    // reader saw as a false "not in the library".
    expect(results.every((board) => board !== null)).toBe(true);
    expect(await positionsOf(id)).toEqual([0, 1, 2, 3, 4]);
    expect(new Set(await orderOf(ALICE, id)).size).toBe(5);

    await deleteBoard(ALICE, id);
  });

  it("stays reorderable after concurrent removals", async () => {
    /**
     * The second half of the first bug, and the part a reader would actually
     * report: a hole in `0..n-1` makes `from < count` false for the last slot
     * for ever, so dragging that photograph does nothing and nothing says why.
     */
    const id = boardId("race_then_move");
    await createBoard(ALICE, { id, name: "Race" });
    for (const pin of pins.slice(0, 4)) await addToBoard(ALICE, id, pin);

    await Promise.all([
      removeFromBoard(ALICE, id, pins[1]),
      removeFromBoard(ALICE, id, pins[2]),
    ]);

    const before = await orderOf(ALICE, id);
    expect(before?.length).toBe(2);
    await reorderBoard(ALICE, id, 0, 1);
    expect(await orderOf(ALICE, id)).toEqual([before![1], before![0]]);

    await deleteBoard(ALICE, id);
  });
});

describe.skipIf(!dbTestsEnabled)("one account cannot reach another's", () => {
  it("does not list, read, edit, delete or add to a board it does not own", async () => {
    const id = boardId("alices");
    await createBoard(ALICE, { id, name: "Alice's" });
    await addToBoard(ALICE, id, pins[0]);

    // Bob sees nothing of it.
    expect(await listBoards(BOB)).toEqual([]);

    // And every write he could aim at it is a no-op that reports as one.
    expect(await editBoard(BOB, id, { name: "Bob's now" })).toBeNull();
    expect(await addToBoard(BOB, id, pins[1])).toBeNull();
    expect(await removeFromBoard(BOB, id, pins[0])).toBeNull();
    expect(await addToBoard(BOB, id, pins[2], 0)).toBeNull();
    expect(await reorderBoard(BOB, id, 0, 1)).toBeNull();
    await deleteBoard(BOB, id);

    // Alice's board is exactly as she left it.
    const [alices] = await listBoards(ALICE);
    expect(alices.name).toBe("Alice's");
    expect(alices.pinIds).toEqual([pins[0]]);

    await deleteBoard(ALICE, id);
  });

  it("keeps likes apart", async () => {
    await toggleLiked(ALICE, pins[0]);
    await toggleLiked(BOB, pins[1]);

    expect(await listLikedIds(ALICE)).toEqual([pins[0]]);
    expect(await listLikedIds(BOB)).toEqual([pins[1]]);

    await toggleLiked(ALICE, pins[0]);
    await toggleLiked(BOB, pins[1]);
  });
});

describe.skipIf(!dbTestsEnabled)("the text fields", () => {
  it("trims, collapses and caps, on the server", async () => {
    // The browser's `maxLength` is a courtesy to the reader; a caller is not
    // bound by it, so the cap is applied here.
    const id = boardId("text");
    const board = await createBoard(ALICE, {
      id,
      name: `  Sea   and    sky  ${"x".repeat(80)}`,
      description: "  spaced   out  ",
    });

    expect(board.name.length).toBe(60);
    expect(board.name.startsWith("Sea and sky ")).toBe(true);
    expect(board.description).toBe("spaced out");

    await deleteBoard(ALICE, id);
  });

  it("refuses a name that is only whitespace", async () => {
    await expect(
      createBoard(ALICE, { id: boardId("blank"), name: "   " }),
    ).rejects.toThrow(/name/i);
  });

  it("keeps the old name when an edit sends an empty one", async () => {
    const id = boardId("keep");
    await createBoard(ALICE, { id, name: "Keep me" });

    const edited = await editBoard(ALICE, id, { name: "  " });
    expect(edited?.name).toBe("Keep me");

    await deleteBoard(ALICE, id);
  });
});

describe.skipIf(!dbTestsEnabled)("liking", () => {
  it("toggles, reports the state, and orders newest first", async () => {
    expect(await toggleLiked(ALICE, pins[0])).toEqual({ liked: true });
    expect(await toggleLiked(ALICE, pins[1])).toEqual({ liked: true });
    expect(await listLikedIds(ALICE)).toEqual([pins[1], pins[0]]);

    expect(await toggleLiked(ALICE, pins[0])).toEqual({ liked: false });
    expect(await listLikedIds(ALICE)).toEqual([pins[1]]);

    await toggleLiked(ALICE, pins[1]);
  });

  it("refuses an id the library does not hold", async () => {
    /**
     * **`photo_id` is a foreign key, and this is what that buys.** Without it a
     * like is a free row keyed on any string a caller sends — an endpoint a
     * reader can call, writing unbounded rows nothing can join. The route turns
     * this violation into a 404.
     */
    await expect(
      toggleLiked(ALICE, "aic:not-a-real-artwork"),
    ).rejects.toThrow();
    expect(await listLikedIds(ALICE)).toEqual([]);
  });
});
