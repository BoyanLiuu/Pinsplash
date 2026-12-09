import { Prisma } from "@/generated/prisma/client";

/**
 * The three Prisma error codes the collections routes answer differently, named
 * rather than caught together (M10a).
 *
 * **A review found every route doing `catch {}` and mapping whatever came out
 * to one status.** The consequences were all wrong in the same direction —
 * telling a reader something false about their own action:
 *
 *  - a double-clicked heart hit the likes primary key and was reported as
 *    *"that artwork is not in the library"*;
 *  - `ux-19`'s create-and-save reported a missing artwork as a *duplicate board
 *    id*;
 *  - and a dropped connection became a cheerful 404 either way, so an outage
 *    looked like a data problem.
 *
 * So each route now matches the code it actually expects and lets everything
 * else become a 500. A 500 is the honest answer for "the database refused and
 * we do not know why": it is the only one that shows up as an error rather than
 * as a confusing success.
 */

const codeOf = (error: unknown): string | null =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;

/**
 * **P2002 — unique constraint.** A row that is already there: the same
 * photograph liked twice by one reader, or the same board id created twice.
 */
export const isUniqueViolation = (error: unknown) => codeOf(error) === "P2002";

/**
 * **P2003 — foreign key constraint.** `board_items.photo_id` and
 * `likes.photo_id` both reference `photos`, so this is an artwork id the
 * library does not hold — a stale tile in a tab left open across an ingest.
 * It is also what stops a like being a free row keyed on any string a caller
 * sends.
 */
export const isForeignKeyViolation = (error: unknown) =>
  codeOf(error) === "P2003";

/**
 * **P2025 — a required record was not found.** Raised by `update` and `delete`
 * on a row that is gone. The collections service uses `updateMany`/`deleteMany`
 * where absence is an ordinary outcome, so this one appearing means a genuine
 * race inside a transaction rather than a caller's mistake.
 */
export const isMissingRecord = (error: unknown) => codeOf(error) === "P2025";
