import { z } from "zod";

import { MAX_PIN_ID_LENGTH } from "@/lib/feed/pin";

/**
 * What `POST /api/counts` accepts, and nothing else (M10b).
 *
 * **Its own module, imported by the route and by both callers**, so the browser
 * cannot send a body the server would reject: `record-view.tsx` and the download
 * menu build their payload against this schema rather than against a literal
 * that agrees with the route by eye.
 *
 * **It must not import the service**, which is why `COUNTERS` lives here and
 * `feed-service.ts` reads it from this file rather than the other way round: a
 * single edge pointing at the service would pull the Prisma client into the
 * browser bundle.
 *
 * **And the browser does not import this module for a value.** The endpoint's
 * path lives in `endpoint.ts` for that reason — the two client callers want the
 * string and the erased types, and nothing here that zod builds at module scope.
 */

/**
 * Which counter a request may increment, and the only two.
 *
 * These are the **Prisma field** names, which `bumpCounter` selects between.
 * They happen to equal the column names because neither carries an `@map` — a
 * review noted the earlier comment claimed the columns, which would quietly
 * stop being true the day one is renamed in the database alone.
 */
export const COUNTERS = ["views", "downloads"] as const;

export type Counter = (typeof COUNTERS)[number];

/**
 * How often an image has been looked at and saved **here** (Appendix D.1).
 *
 * In this module rather than beside the query that reads it, so the detail view
 * can name the type without importing the service — a `import type` is erased,
 * but a component reaching into `lib/server` is the edge that stops being
 * type-only the first time somebody needs a value from it.
 *
 * **Not on `Pin`, deliberately.** A tile has no business with either number, and
 * putting them on the shape every feed page carries would ship eighty integers
 * per page to render none of them — the argument Appendix A.1 makes about
 * `source` and `feedRank`.
 */
export type PinCounts = Record<Counter, number>;

/**
 * The id is bounded by `MAX_PIN_ID_LENGTH`, which `lib/feed/pin.ts` owns.
 *
 * Not for injection — the `WHERE id = $1` is parameterised — but because an
 * unbounded string is an unbounded allocation on the app's one endpoint anybody
 * may call. Read from the shared constant rather than written again here, so the
 * public-facing bound and the device store's cannot drift apart.
 */

/**
 * **`strict()`, which is unusual in this project and deliberate.** The feed's
 * schemas tolerate query parameters they do not know; this is a write, and an
 * unexpected key in the body means the caller is not this app — the one case
 * where being lenient about input is worse than being strict about it.
 */
export const countRequestSchema = z
  .object({
    pinId: z.string().min(1).max(MAX_PIN_ID_LENGTH),
    counter: z.enum(COUNTERS),
  })
  .strict();

export type CountRequest = z.infer<typeof countRequestSchema>;
