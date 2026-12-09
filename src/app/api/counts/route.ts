import type { NextRequest } from "next/server";

import { countRequestSchema } from "@/lib/counts/schema";
import { bumpCounter } from "@/lib/server/feed-service";

/**
 * `POST /api/counts` — add one to an image's view or download count (M10b).
 *
 * **The app's only unauthenticated write, and the only one it should have.**
 * Browsing Pinsplash needs no account by design, and both counters are about
 * the *image* rather than the reader — "how many people looked at this" is not a
 * fact about anybody — so there is no credential to ask for and a gate would
 * lock out the audience the endpoint exists for. What that costs, and what bounds
 * it:
 *
 * 1. **The column is chosen in `bumpCounter` from two literal objects**, so no
 *    caller-supplied string reaches the query, and the id travels as a
 *    parameterised value.
 * 2. **An unknown id is a no-op**, not a 404. The `UPDATE` touches no row,
 *    creates nothing, and the response is identical either way — so this cannot
 *    be used to ask what the library holds, which a 404/204 split would have
 *    made it.
 * 3. **A declared `content-length` is required and capped before anything is
 *    read** (`MAX_BODY`), because a schema cannot bound an allocation that has
 *    already happened.
 * 4. **One increment is in flight per process at a time**, and the overflow is
 *    *dropped* rather than queued. The gate sits immediately before the write,
 *    which is the only place it can work — see its own note.
 *
 * **Why 4 exists, stated plainly, because the first version of this comment got
 * it backwards.** It claimed the pool cap in `lib/db/client.ts` meant this route
 * "cannot open connections the rest of the app could not already", and a review
 * inverted that: every other read path is cacheable at the edge, so under load
 * the feed does *not* reach Postgres — this route always does. A flood here is
 * therefore the one way to saturate a pool of 3 that belongs to a session pooler
 * allowing 15 connections for the whole Supabase project, shared with five other
 * apps. Connection exhaustion, not an inflated number, is the real available
 * attack, and the cap is what makes it bounded: one connection, held for one
 * `UPDATE` by primary key, and counts dropped beyond that.
 *
 * **Dropping is the right failure, and it is not free — be clear about what it
 * costs.** This is not only a flood behaviour: two readers whose increments
 * overlap inside one process lose one of them. That is acceptable because the
 * figures are approximate by construction — `robots.ts` disallows every crawler,
 * nothing reads the numbers back, and no ranking or limit depends on them — and
 * because the alternative trades a bounded pool for an unbounded queue of
 * pending promises. A write is an `UPDATE` by primary key, so the window in
 * which two can overlap is well under a millisecond on a feed with this much
 * traffic.
 *
 * If a counter ever starts driving an ordering, both halves of that stop being
 * true and a real limiter with a shared store becomes a prerequisite.
 *
 * No `GET`. Next answers 405 for a method this file does not export, which is
 * the correct answer for a counter readable only as part of the page it belongs
 * to.
 */

/** An increment is never cached, by anybody, in either direction. */
const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The largest body worth reading, in bytes.
 *
 * Comfortably above the only body this app sends — two short keys and an id
 * under 200 characters — and far below anything worth buffering from a caller
 * who is not it.
 */
const MAX_BODY = 1024;

/**
 * Whether an increment is already running in this process.
 *
 * **A boolean, not a counter with a limit of one**, and a review is why: an
 * `IN_FLIGHT_LIMIT = 1` reads as tunable concurrency and invites raising it,
 * which would falsify the argument above without touching anything else. The
 * pool is 3 and the other two belong to rendering; a counter write is an
 * `UPDATE` by primary key returning in well under a millisecond, so holding one
 * at a time costs nothing a reader can perceive and guarantees this route can
 * never be the reason a page fails to render.
 */
let writing = false;

/** Every answer here is empty and uncacheable; only the status differs. */
const empty = (status: number) =>
  new Response(null, { status, headers: NO_STORE });

export async function POST(request: NextRequest) {
  /**
   * **A declared length is required, and it is the bound that matters.**
   *
   * The length cap used to be applied *after* `request.text()`, which is after
   * the whole body is already in memory — the allocation it claimed to bound had
   * already happened. A review also caught `Number(null) === 0`, so a request
   * with no `content-length` at all sailed past the pre-check and a chunked body
   * of any size was buffered in full before the 413.
   *
   * So an absent or unparseable length is a `411`. That is safe for the only
   * caller this app has — `sendBeacon` with a `Blob` always sets the header, it
   * does not chunk — and it means nothing unbounded is ever read. The check
   * after the read stays as a belt against a lying header.
   */
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared)) return empty(411);
  if (declared > MAX_BODY) return empty(413);

  const raw = await request.text().catch(() => null);
  if (raw === null || raw.length > MAX_BODY) return empty(413);

  /**
   * A malformed body is a 400 with no detail.
   *
   * The feed route names the offending field, because a 400 there is a bug in
   * our own client and the message is how someone finds it. Here the caller is
   * either this app — which cannot send a bad body, since it builds one from the
   * same schema — or somebody probing, and a message describing the accepted
   * shape is a reply written for the second audience.
   */
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return empty(400);
  }

  const parsed = countRequestSchema.safeParse(body);
  if (!parsed.success) return empty(400);

  /**
   * **The gate is adjacent to what it guards, and a review is why.**
   *
   * A cleanup pass moved this check above `request.text()` to save a dropped
   * request the cost of parsing — and in doing so split the check from the
   * assignment with an `await`, which is check-then-act: every pending request
   * read `writing === false` before any of them set it. Measured on eight
   * concurrent posts with a 30 ms write, the peak was **eight** overlapping
   * increments against a pool of three — precisely the exhaustion this gate
   * exists to make impossible.
   *
   * JavaScript is single-threaded, so a check and an assignment with no `await`
   * between them cannot interleave. That is the whole mechanism, and it only
   * works here. The parsing a dropped request still pays for is the price of
   * the invariant actually holding.
   */
  if (writing) return empty(204);
  writing = true;
  try {
    const { pinId, counter } = parsed.data;
    await bumpCounter(pinId, counter);
  } catch {
    // The database refused. A `sendBeacon` caller cannot see this either way,
    // and letting it escape would answer with Next's 500 page — HTML, and
    // without `no-store`, breaking the one contract every answer here keeps.
    return empty(500);
  } finally {
    writing = false;
  }

  // The same 204 for an id that does not exist — see note 2 above.
  return empty(204);
}
