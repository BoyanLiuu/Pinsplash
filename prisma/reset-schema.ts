import "dotenv/config";
import pg from "pg";

/*
 * Drop and recreate ONLY the `pinsplash` schema.
 *
 * This replaces `prisma migrate reset`, which has no safe use here: the Supabase
 * project is SHARED with the workspace's other apps and reset drops every table
 * it can see. This is scoped to the one schema pinsplash owns.
 *
 * It names every table before dropping anything, so the blast radius is on
 * screen rather than implied, and it refuses outright if the connection is
 * pointed somewhere whose name it does not own — a `.env` with a typo in the
 * schema cannot take another app's tables with it.
 *
 * Modelled on `tiny-url/prisma/reset-schema.ts`, which is modelled on cadence's.
 */

const SCHEMA = "pinsplash";

const main = async () => {
  /*
   * `DIRECT_URL` only, with no fall back to `DATABASE_URL`. The guard below
   * needs `?schema=`, and `.env.example` is explicit that the parameter must
   * stay OFF the runtime URL — so a fallback here could only ever fail the
   * guard, while its error message quietly advised breaking the app.
   */
  const url = process.env.DIRECT_URL?.trim();
  if (!url) {
    throw new Error("DIRECT_URL must be set. See .env.example.");
  }

  /*
   * The URL must name this schema, and the parameter is PARSED rather than
   * searched for. `DIRECT_URL` carries `?schema=pinsplash`, and without this
   * check a URL copied from another app — which is how `.env.example` says to
   * make one — would drop that app's schema instead, because the name above is
   * a constant and the connection is not.
   *
   * A substring test is not enough: `?schema=pinsplash_staging` contains
   * `schema=pinsplash`, so it would pass and then take the real `pinsplash` down
   * with `CASCADE` — the one outcome this guard exists to prevent, reached by
   * the URL most likely to be mistyped.
   */
  const named = new URL(url).searchParams.get("schema");
  if (named !== SCHEMA) {
    throw new Error(
      `refusing to run: DIRECT_URL names schema ${named ?? "(none)"}, not ` +
        `${SCHEMA}. This project shares its Supabase project with cadence, ` +
        `paste, tiny-url, hacker_news_clone and livepoll, and this script ` +
        `drops a schema by name.`,
    );
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    const { rows: existing } = await client.query<{ nspname: string }>(
      `SELECT nspname FROM pg_namespace WHERE nspname = $1`,
      [SCHEMA],
    );

    if (existing.length === 0) {
      console.log(`schema "${SCHEMA}" does not exist; nothing to reset`);
      return;
    }

    const { rows: tables } = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
      [SCHEMA],
    );

    console.log(`dropping schema "${SCHEMA}" with ${tables.length} tables:`);
    for (const { tablename } of tables) console.log(`  - ${tablename}`);

    await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    console.log(`dropped. run \`pnpm db:migrate\` to rebuild.`);
  } finally {
    await client.end();
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
