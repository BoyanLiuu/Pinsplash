// **Vitest does not read `.env`** — Next does, and the Prisma CLI does, which
// is what makes this easy to miss. Without it `pg` falls back to its own
// defaults and the failure is `ECONNREFUSED 127.0.0.1:5432`: a message about a
// local Postgres nobody installed, for a missing variable.
import "dotenv/config";
import pg from "pg";

/**
 * The plumbing the three database tests share. **Test-only — no app code
 * imports this**, which is why it holds a raw `pg` client rather than Prisma.
 *
 * **Raw SQL on purpose.** What these tests check is the *database*: a `CHECK`
 * the DSL cannot express, a GIN index Prisma does not model, a trigger it
 * cannot see, and row-level security. Asking the client about them would be
 * asking the wrong component — and one of them (`SET ROLE anon`) has no Prisma
 * equivalent at all.
 */

/**
 * Whether to run at all.
 *
 * **Opt-in, and the shared pooler is the reason.** The session pooler allows 15
 * connections for the WHOLE Supabase project and cadence, paste and tiny-url
 * draw on the same 15; this app's suite is thirty Vitest files and six
 * Playwright workers. A suite that connected by default would be a decision
 * about the other apps. It also keeps `pnpm test` green on a clone with no
 * `.env`, which is most clones.
 */
export const dbTestsEnabled = process.env.PINSPLASH_DB_TESTS === "1";

/**
 * Open a connection, run, and close it whatever happens.
 *
 * **Extracted so `lib/db/testing.ts` stays the one place the suite's connection
 * handling lives** — which matters because this module is also where the
 * shared-pooler constraint is written down. `withRollback` sits on it, and so
 * does the counts route's test, which cannot use a transaction at all: that
 * handler commits through the app's own pooled client, outside anything a test
 * opens, so its fixture row has to be committed too and deleted afterwards.
 */
export const withClient = async <T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};

/**
 * Run a function inside a transaction that is **always rolled back**.
 *
 * Nothing these tests write is ever committed, which matters more than usual:
 * this is a schema in a shared project, and a leaked `feed_rank` would collide
 * with the next ingest's. Rollback rather than `DELETE` afterwards because a
 * failing assertion throws — and a cleanup that only runs on success is a
 * cleanup that is missing exactly when it is needed.
 */
export const withRollback = <T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> =>
  withClient(async (client) => {
    try {
      await client.query("BEGIN");
      return await run(client);
    } finally {
      // `ROLLBACK` even after an error, and `RESET ROLE` first in case a test
      // left the session as `anon` — a rollback issued as a role with no rights
      // to this schema is its own confusing failure.
      await client.query("RESET ROLE").catch(() => {});
      await client.query("ROLLBACK").catch(() => {});
    }
  });

/** A complete, valid row, so each test varies exactly one thing. */
export const validPhoto = (over: Record<string, unknown> = {}) => ({
  id: "aic:test-row",
  source: "aic",
  width: 2441,
  height: 3254,
  dominant_color: "#1f2933",
  alt_text: "a river bank crowded with figures in summer light",
  title: "A Sunday on La Grande Jatte",
  creator_name: "Georges Seurat",
  creator_url: null,
  source_url: "https://www.artic.edu/artworks/test",
  aic_image_id: "2d484387-2509-5e8e-2c43-22f9981972eb",
  cdn_key: null,
  orientation: "portrait",
  color_bucket: "neutral",
  tags: ["landscapes", "impressionism"],
  feed_rank: -1,
  owner_id: null,
  ...over,
});

/** Insert one row, returning nothing — the point is whether it is allowed. */
export const insertPhoto = async (
  client: pg.Client,
  row: Record<string, unknown>,
) => {
  const keys = Object.keys(row);
  const columns = keys.map((k) => `"${k}"`).join(", ");
  const params = keys.map((_, i) => `$${i + 1}`).join(", ");
  await client.query(
    `INSERT INTO pinsplash.photos (${columns}) VALUES (${params})`,
    keys.map((k) => row[k]),
  );
};
