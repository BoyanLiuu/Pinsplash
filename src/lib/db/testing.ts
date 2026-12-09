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
 * Run a function inside a transaction that is **always rolled back**.
 *
 * Nothing these tests write is ever committed, which matters more than usual:
 * this is a schema in a shared project, and a leaked `feed_rank` would collide
 * with the next ingest's. Rollback rather than `DELETE` afterwards because a
 * failing assertion throws — and a cleanup that only runs on success is a
 * cleanup that is missing exactly when it is needed.
 */
export const withRollback = async <T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    return await run(client);
  } finally {
    // `ROLLBACK` even after an error, and `RESET ROLE` first in case a test
    // left the session as `anon` — a rollback issued as a role with no rights
    // to this schema is its own confusing failure.
    await client.query("RESET ROLE").catch(() => {});
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
};

/** A complete, valid row, so each test varies exactly one thing. */
export const validPhoto = (over: Record<string, unknown> = {}) => ({
  id: "unsplash:test-row",
  source: "unsplash",
  width: 2441,
  height: 3254,
  dominant_color: "#1f2933",
  alt_text: "a cobbled lane between painted walls",
  title: "Hosier Lane",
  creator_name: "Jay Wennington",
  creator_url: null,
  source_url: "https://unsplash.com/photos/test",
  unsplash_base_url: "https://images.unsplash.com/photo-test",
  aic_image_id: null,
  cdn_key: null,
  orientation: "portrait",
  color_bucket: "neutral",
  tags: ["cities", "street art"],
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
