import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";

import { MAX_PIN_ID_LENGTH } from "@/lib/feed/pin";
import {
  dbTestsEnabled,
  insertPhoto,
  validPhoto,
  withClient,
} from "@/lib/db/testing";

import { POST } from "./route";

/**
 * `POST /api/counts`, the app's one unauthenticated write.
 *
 * The split is the same as `/api/feed`'s: everything that is **rejected** is
 * answered by the schema before a connection is opened, so those tests run on
 * every clone — and they are the ones worth having, because what this endpoint
 * must not do is far more interesting than what it does. The increment itself
 * needs a database and is opt-in behind `PINSPLASH_DB_TESTS=1`.
 */

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost:3031/api/counts", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("a body this endpoint will not accept", () => {
  it.each([
    { why: "nothing at all", body: {} },
    { why: "no counter", body: { pinId: "aic:129884" } },
    { why: "no id", body: { counter: "views" } },
    { why: "an empty id", body: { pinId: "", counter: "views" } },
    {
      why: "a counter that is not one of the two",
      body: { pinId: "aic:129884", counter: "likes" },
    },
    { why: "an empty counter", body: { pinId: "aic:129884", counter: "" } },
    { why: "an id that is not a string", body: { pinId: 7, counter: "views" } },
    {
      why: "an id over the length cap",
      body: { pinId: "a".repeat(MAX_PIN_ID_LENGTH + 1), counter: "views" },
    },
    { why: "a body that is not JSON", body: "not json at all" },
    { why: "an array", body: [] },
    { why: "null", body: null },
  ])("answers 400 to $why", async ({ body }) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rejects an extra key rather than ignoring it", async () => {
    /**
     * What this catches: `strict()` quietly dropped from the schema. The feed's
     * schemas tolerate parameters they do not know, and copying that habit onto
     * a write is how a caller's `{ pinId, counter, times: 500 }` becomes
     * something a future handler reads. Rejecting now means no later version of
     * this route can start honouring a field by accident.
     */
    const response = await post({
      pinId: "aic:129884",
      counter: "views",
      times: 500,
    });
    expect(response.status).toBe(400);
  });

  it("answers 413 to a body too large to be worth reading", async () => {
    /**
     * **A different status on purpose.** `request.json()` buffers the whole
     * body before any schema sees it, so the id's length cap cannot bound the
     * allocation — a review named that. The bound is a byte limit applied to the
     * text first, and 413 says which of the two rejections happened, which is
     * the difference between "your body is wrong" and "your body is enormous".
     */
    const response = await post({
      pinId: "aic:129884",
      counter: "views",
      padding: "x".repeat(4096),
    });
    expect(response.status).toBe(413);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("says nothing about the accepted shape in its 400", async () => {
    // The caller is either this app — which builds its body from the same
    // schema and cannot send a bad one — or somebody probing. A message
    // describing what would have worked is a reply written for the second.
    const response = await post({});
    expect(await response.text()).toBe("");
  });
});

let tempRows = 0;

describe.skipIf(!dbTestsEnabled)("a view or a download", () => {
  /**
   * Sweep up anything an interrupted run left behind.
   *
   * These rows are only ever this file's — the id prefix says so — and a
   * leftover one holds a `feed_rank` that the next run then collides with. The
   * `finally` in `withTempPhoto` handles the ordinary path; this handles the
   * process being killed, which is what a timed-out suite does.
   */
  beforeAll(async () => {
    await withClient(async (client) => {
      await client.query(
        `DELETE FROM pinsplash.photos WHERE "id" LIKE 'aic:test-counts-%'`,
      );
    });
  });

  /**
   * **A row of its own, created and deleted, rather than a real artwork.**
   *
   * `lib/db`'s tests do their work inside a transaction they roll back, and
   * that is not available here: the handler writes through the app's pooled
   * client, in its own committed transaction, so a count it adds is *outside*
   * any transaction this file opens. Incrementing a real artwork and
   * decrementing it afterwards would leave the library wrong whenever an
   * assertion failed in between — and a leaked view on a real row is
   * indistinguishable from a reader's.
   *
   * So each case inserts its own photograph, commits it so the handler can see
   * it, and deletes it in `finally`. The `feed_rank` is far above the hash's
   * range (`hash % 1_000_000`) so it cannot collide with the library's, and the
   * id is unique per run so two concurrent runs cannot collide either. The
   * connection comes from `withClient`, so this file does not keep its own copy
   * of the suite's connection handling.
   */
  const withTempPhoto = async (
    run: (
      id: string,
      countsOf: (
        wanted: string,
      ) => Promise<{ views: number; downloads: number } | null>,
    ) => Promise<void>,
  ) => {
    /**
     * A row of its own, with a rank that cannot collide.
     *
     * `Date.now() % 1000` was unique only *modulo one second* while the id was
     * not, so the two `it.each` cases could land on the same `@unique
     * feed_rank` — a review caught it. The counter below is per-module and the
     * base is far above the ingest's `hash % 1_000_000`.
     */
    tempRows += 1;
    const id = `aic:test-counts-${process.pid}-${Date.now()}-${tempRows}`;
    /**
     * **A random rank, not a counter, because a crashed run leaves rows
     * behind.** `900_000_000 + tempRows` was unique within a run and collided
     * with the *previous* one: a test killed before its `finally` leaves its
     * row, and the next run's first case asks for the same rank. The sweep in
     * `beforeAll` handles the rows that are already there; this stops new ones
     * colliding with anything that escapes it.
     */
    const row = validPhoto({
      id,
      feed_rank: 900_000_000 + Math.floor(Math.random() * 1_000_000),
    });

    await withClient(async (client) => {
      const countsOf = async (wanted: string) => {
        const { rows } = await client.query<{
          views: number;
          downloads: number;
        }>(
          `SELECT "views", "downloads" FROM pinsplash.photos WHERE "id" = $1`,
          [wanted],
        );
        return rows.at(0) ?? null;
      };

      try {
        await insertPhoto(client, row);
        await run(id, countsOf);
      } finally {
        await client
          .query(`DELETE FROM pinsplash.photos WHERE "id" = $1`, [id])
          .catch(() => {});
      }
    });
  };

  it.each(["views", "downloads"] as const)(
    "adds exactly one to %s",
    async (counter) =>
      withTempPhoto(async (pinId, countsOf) => {
        expect(await countsOf(pinId)).toEqual({ views: 0, downloads: 0 });

        const response = await post({ pinId, counter });
        expect(response.status).toBe(204);
        expect(response.headers.get("Cache-Control")).toBe("no-store");

        // Exactly one, and only in the column asked for: a statement writing
        // both would make the detail view's two figures the same number for
        // ever, which looks plausible and is never right.
        const other = counter === "views" ? "downloads" : "views";
        expect(await countsOf(pinId)).toEqual({ [counter]: 1, [other]: 0 });
      }),
  );

  it("answers 204 for an id the library does not hold, and creates nothing", async () => {
    /**
     * Two properties in one test because they are one decision. A 404 would
     * turn this endpoint into a way to ask what the library contains, and an
     * `INSERT` would let a caller put rows in `photos` — the two things an
     * unauthenticated write must not be able to do.
     *
     * **Asserted about the id under test**, which an earlier version was not: it
     * borrowed a temporary row for its connection and then checked *that* row's
     * counters after posting a different, nonexistent id. Asking for the absent
     * id directly — and getting no row — is the "creates nothing" claim stated
     * about the thing the request named.
     */
    const pinId = "aic:definitely-not-a-real-id";
    const response = await post({ pinId, counter: "views" });
    expect(response.status).toBe(204);

    const found = await withClient(async (client) => {
      const { rows } = await client.query(
        `SELECT 1 FROM pinsplash.photos WHERE "id" = $1`,
        [pinId],
      );
      return rows.length;
    });
    expect(found, "the endpoint inserted a row").toBe(0);
  });

  it("never has two increments in flight at once", async () =>
    withTempPhoto(async (pinId, countsOf) => {
      /**
       * **The invariant a cleanup pass silently removed.** Moving the `writing`
       * check above `await request.text()` split it from its assignment, so
       * every pending request read `false` before any of them wrote `true`:
       * measured at eight overlapping increments against a pool of three, which
       * is exactly the exhaustion the gate exists to prevent.
       *
       * What it asserts is the *consequence*, which is the part a reader can
       * check: with eight concurrent posts and a gate of one, the surplus is
       * dropped rather than written, so the stored count is far below eight. An
       * exact number is not available — how many land depends on how the posts
       * interleave — so the assertion is the band the gate guarantees: at least
       * one got through, and not all of them did.
       */
      const posts = Array.from({ length: 8 }, () =>
        post({ pinId, counter: "views" }),
      );
      const answers = await Promise.all(posts);
      for (const answer of answers) expect(answer.status).toBe(204);

      const after = await countsOf(pinId);
      expect(after!.views).toBeGreaterThan(0);
      expect(
        after!.views,
        "every concurrent increment was written, so the gate is not holding",
      ).toBeLessThan(posts.length);
    }));

  it("answers 204 for an upload id, which has no row until M11a", async () => {
    const response = await post({
      pinId: "upload:abc123",
      counter: "downloads",
    });
    expect(response.status).toBe(204);
  });
});
