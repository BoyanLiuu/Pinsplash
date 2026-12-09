import { describe, expect, it } from "vitest";

import { dbTestsEnabled, withRollback } from "./testing";

/**
 * Row-level security, and what a leaked anon key can read (M9, Appendix D.3).
 *
 * **"Enabled with no policies" is exactly the state that looks like nothing was
 * done**, which is the whole argument for testing it. There is no policy to
 * read, no error if it is missing, and the app behaves identically either way —
 * the Prisma role owns these tables and bypasses RLS. The only way to tell is to
 * ask as somebody else.
 *
 * It asks as `anon`, Supabase's unauthenticated role, by `SET ROLE` rather than
 * by connecting with the anon API key. Two reasons: the key would have to live
 * in `.env` for a test, which is a credential stored for no other purpose, and
 * `SET ROLE` tests the *database's* answer rather than the API gateway's — the
 * gateway is a second layer that could hide a missing first one.
 */

describe.skipIf(!dbTestsEnabled)("row-level security", () => {
  it("lets the anon role read nothing from any table", async () => {
    /**
     * **Measured 9 December 2026: it fails at schema `USAGE`, before RLS is
     * ever consulted** — `42501 permission denied for schema pinsplash`. That
     * is a *stronger* barrier than the one the architecture promises, and the
     * assertion is written to accept either answer on purpose: "cannot read
     * rows" is the property worth holding. Pinning the error code would turn a
     * future grant of `USAGE` — which is a legitimate thing to do if the schema
     * ever needs a policy — into a failure about the wrong thing, while a
     * policy accidentally exposing every row would still pass.
     */
    const tables = ["photos", "tags", "boards", "board_items", "likes"];

    /**
     * **One connection and a savepoint per table.** The first version opened a
     * transaction per table, which is five round trips to a remote pooler and
     * timed out at five seconds — and it spent five of the fifteen connections
     * the whole shared project has. The savepoint is what makes one connection
     * safe: a refused read aborts the transaction, so without it the second
     * table onwards would answer `25P02` and the test would be asserting on the
     * abort rather than on the permission.
     */
    await withRollback(async (client) => {
      await client.query("SET LOCAL ROLE anon");

      for (const table of tables) {
        await client.query("SAVEPOINT before_read");

        let rowsRead: number | "refused";
        try {
          const { rows } = await client.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pinsplash.${table}`,
          );
          rowsRead = rows[0].n;
        } catch {
          rowsRead = "refused";
          await client.query("ROLLBACK TO SAVEPOINT before_read");
        }

        // Either answer is a pass: refused outright, or allowed and empty.
        expect(
          rowsRead === "refused" || rowsRead === 0,
          `anon reading ${table} got ${rowsRead}`,
        ).toBe(true);
      }
    });
  });

  it("has RLS on and zero policies on every table", async () => {
    /**
     * What this catches: a later migration adding a policy. RLS with no policy
     * denies everything; RLS with a careless `USING (true)` policy allows
     * everything, and the app would not notice either way because it never runs
     * as a role RLS applies to. So the count of policies is the thing to watch,
     * and zero is the intended number for as long as nothing but the owner
     * reads these tables.
     */
    await withRollback(async (client) => {
      const { rows: enabled } = await client.query<{
        relname: string;
        relrowsecurity: boolean;
      }>(
        `SELECT c.relname, c.relrowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'pinsplash' AND c.relkind = 'r'
            AND c.relname <> '_prisma_migrations'
          ORDER BY c.relname`,
      );

      expect(enabled.map((r) => r.relname)).toEqual([
        "board_items",
        "boards",
        "likes",
        "photos",
        "tags",
      ]);
      for (const row of enabled) {
        expect(row.relrowsecurity, `RLS on ${row.relname}`).toBe(true);
      }

      const { rows: policies } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'pinsplash'`,
      );
      expect(policies[0].n).toBe(0);
    });
  });
});
