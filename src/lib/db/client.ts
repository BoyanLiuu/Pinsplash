import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";

/*
 * The one Prisma client. ARCHITECTURE Appendix D.3.
 *
 * Four things here are not boilerplate:
 *
 * 1. THE URL COMES FROM A DRIVER ADAPTER, not from the schema. Prisma 7 rejects
 *    `url` in a `datasource` block as a hard validation error; the migrate URL
 *    lives in `prisma.config.ts` and the runtime URL here. They are different
 *    connections on purpose — `prisma migrate` cannot run over transaction-mode
 *    pooling, so it uses the session pooler while the app uses the transaction
 *    pooler in deployment.
 *
 * 2. THE POOL BUDGET IS PER PROCESS, AND THERE IS MORE THAN ONE PROCESS. Next
 *    runs several render workers, each opening its own pool, so the real ceiling
 *    is `workers x max` rather than `max`. It matters more here than it looks:
 *    the session pooler allows 15 connections for the WHOLE shared Supabase
 *    project, and cadence, paste and tiny-url draw on the same 15. This app's
 *    test suite runs six Playwright workers, which is why the database tests are
 *    opt-in rather than part of every run.
 *
 * 3. IT IS CACHED ACROSS HOT RELOADS. Without the global, `next dev` leaks a
 *    pool per edit and exhausts the pooler in a few minutes of work.
 *
 * 4. IT IS BUILT LAZILY, ON FIRST QUERY. Constructing it at module scope means
 *    merely IMPORTING this file throws when `DATABASE_URL` is unset — which
 *    would break every unit test that has no database and is not supposed to
 *    need one. Phase 1's whole suite is in that position: 289 tests against a
 *    committed fixture. A module that is imported must not demand configuration
 *    it may never use.
 */

/**
 * The pool size, or 3 for anything that is not a usable positive number.
 *
 * Exported so a test can call this function rather than a copy of it — importing
 * this module opens nothing, which is what the lazy construction below buys.
 *
 * `??` alone would not do: an empty or unparseable value is a STRING, so it
 * survives a nullish check and then coerces to 0 — a pool that can never hand
 * out a connection, which presents as every query hanging.
 *
 * The default is the workspace's, not a measurement of this app: cadence found
 * 6 per process exhausted the shared session pooler and 2 did not, and chose 3.
 * The same 15-connection budget is shared with it, so matching rather than
 * guessing separately is the conservative choice until something here needs
 * more.
 */
export const poolMax = (): number => {
  const parsed = Number(process.env.DATABASE_POOL_MAX);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 3;
};

const createClient = () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    // A clear failure at the first query beats `undefined` reaching the driver
    // and surfacing as an unrelated connection error.
    throw new Error(
      "DATABASE_URL is not set. It belongs in `.env`, NOT `.env.local` — the " +
        "Prisma CLI does not read `.env.local`, so splitting them yields a " +
        "working app and a failing migration.",
    );
  }

  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: poolMax() }),
  });
};

const globalForPrisma = globalThis as unknown as {
  pinsplashPrisma?: PrismaClient;
};

const getClient = (): PrismaClient => {
  // Cached in production too: a serverless invocation reuses the module, and a
  // fresh pool per request is what exhausts the pooler under any load.
  globalForPrisma.pinsplashPrisma ??= createClient();
  return globalForPrisma.pinsplashPrisma;
};

/**
 * The client, resolved on first property access.
 *
 * A Proxy rather than a function so every call site reads `db.photo` exactly as
 * it would with a real client — the laziness is invisible, which is what stops
 * someone "simplifying" it back into an eager construction. The real client is
 * passed as the receiver rather than the proxy, so any internal getter runs with
 * `this` already bound to the client instead of re-entering the trap.
 */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = getClient();
    return Reflect.get(client as object, property, client);
  },
}) as PrismaClient;
