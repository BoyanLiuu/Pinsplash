import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db/client";
import { orientationFor } from "@/lib/feed/pin";
import { colorBucketFor } from "@/lib/search/colors";

/**
 * The `photos` rows that belong to a reader (M11a).
 *
 * **Every function takes `ownerId` first**, the same shape
 * `collections-service.ts` uses, and for the same reason: the authorization is
 * the `owner_id` filter, so a query written without one is the bug. Putting it
 * in the first position means a call that omits it does not typecheck.
 *
 * ### The authorization this file is responsible for
 *
 * ARCC's authorization standard, Rule 2: **at least one side of the comparison
 * must come from a source the caller cannot influence.** Here the pin id comes
 * from the request and `owner_id` comes from the row — and the identity comes
 * from Clerk's verified session, never from the body. The tautological shape the
 * standard warns about is:
 *
 * ```ts
 * const row = await findById(idFromBody);
 * if (row.ownerId !== ownerIdFromBody) deny();   // both sides caller-supplied
 * ```
 *
 * which is why `ownerId` is never read from a request body anywhere in this
 * file's callers, and why the delete below filters on it in the `WHERE` rather
 * than fetching first and comparing in JavaScript. A filter cannot be forgotten
 * between the read and the write.
 */

/**
 * How many uploads this account has made in the last hour.
 *
 * **No second table**, which is the point: the rate limit is derived from the
 * rows it limits, so there is nothing to keep in sync and nothing to clean up.
 * It is also the only safety measure that exists, since there is no moderation
 * (8 December), so it is counted on the server before a presigned URL is issued
 * rather than after an upload has already landed.
 */
export const uploadsInLastHour = async (ownerId: string): Promise<number> =>
  db.photo.count({
    where: {
      ownerId,
      source: "upload",
      ingestedAt: { gt: new Date(Date.now() - 60 * 60 * 1000) },
    },
  });

/** The ids of this account's own uploads, for deciding what to draw. */
export const listMyUploadIds = async (ownerId: string): Promise<string[]> => {
  const rows = await db.photo.findMany({
    where: { ownerId, source: "upload" },
    select: { id: true },
    orderBy: { ingestedAt: "desc" },
  });
  /**
   * **The ids are returned as stored**, because `photos.id` already holds the
   * prefixed form — `aic:23004` for an artwork, `upload:<hash>` for an upload
   * (`scripts/lib/aic.ts` writes `aic:${artwork.id}`). An earlier version
   * stored the bare hash and re-added the prefix here, so the id this returned
   * matched nothing in the feed and the Delete control could never appear.
   */
  return rows.map((row: { id: string }) => row.id);
};

export type NewUpload = {
  id: string;
  width: number;
  height: number;
  dominantColor: string;
  altText: string;
  /** Optional; the column is nullable and an empty title stays empty. */
  title: string | null;
  tags: string[];
  cdnKey: string;
};

/**
 * **Uploads take negative `feed_rank`s, descending, and that is how they reach
 * the front of the feed.**
 *
 * This was not in the plan and it is the one genuinely new design decision in
 * M11a, so here is the whole of it.
 *
 * `feed_rank` is `UNIQUE` and orders every feed — `feed_service.ts` sorts
 * `p."feed_rank" ASC` for the home and topic plans. The ingest derives a rank
 * from a hash of the row id modulo a million, stepping on collision, so **the
 * artwork space is entirely non-negative**. Negative numbers are therefore both
 * free and, by construction, ahead of every artwork.
 *
 * That makes M8c's session rule — *"the editorial feed: yes, an upload is part
 * of this library"*, newest first — true of the persisted row as well, in the
 * column that already does the ordering. No second sort key, no `UNION`, no
 * special case in five query plans.
 *
 * **`MIN(feed_rank) - 1` rather than a counter**, computed inside the insert so
 * there is no read-then-write window. `LEAST(0, …)` handles the first upload,
 * when every rank in the table is positive. Two uploads racing for the same rank
 * is possible in principle and a `UNIQUE` violation rather than a silent
 * mis-order — and at ten uploads an hour per account it is not a race worth
 * serialising for, so the caller retries.
 */

/**
 * Insert the row for a verified upload.
 *
 * **Called last, after every object exists.** M12's discipline for artworks is
 * that `cdn_key` stays null until the ladder is complete, because the resolver
 * can fall back to the museum's IIIF server. An upload has no fallback, so a row
 * pointing at a missing object would have to be hidden — and hiding it means a
 * visibility predicate on every read path, which 8 December ruled out. Inserting
 * last means **a row that exists is a row that can be served**.
 */
export const insertUpload = async (
  ownerId: string,
  upload: NewUpload,
): Promise<{ inserted: boolean }> => {
  /**
   * Raw SQL rather than `prisma.photo.create`, because the rank is computed
   * from the table in the same statement. The builder cannot express a
   * subquery in a value position, and splitting it into a read and a write
   * reintroduces the window this avoids.
   *
   * `source_url` is the image's own page on this site: an upload has no
   * external source, and the column is `NOT NULL` because every artwork does.
   * `orientation` and `color_bucket` come from `pin.ts` and `colors.ts`, the
   * same functions the ingest uses, so an upload is filtered and bucketed by
   * exactly the rules an artwork is.
   */
  /**
   * **`ON CONFLICT ("id") DO NOTHING`, and the affected count is the answer.**
   *
   * A review pointed out the alternative was broken: the route caught a unique
   * violation with `isUniqueViolation` (P2002), and Prisma maps **raw-SQL**
   * failures to a different code — so the branch handling "these exact bytes
   * are already uploaded" was dead and a re-upload returned 500.
   *
   * Rather than verify which code raw SQL produces and depend on that mapping,
   * the conflict is handled in SQL. `$executeRaw` returns the number of rows
   * affected, so **0 means the row was already there**, which for a
   * content-addressed id means the same image — success, from the reader's
   * point of view. No error code is consulted at all.
   *
   * A `feed_rank` collision is a *different* unique index and is not absorbed
   * here: it still throws, and `tryInsertUpload` retries it.
   */
  /**
   * **The photo row and the tag counts are written together**, because the
   * schema says they are: *"Both are written by the same path, so they cannot
   * drift."* A review caught this inserting `photos.tags` and never touching
   * `Tag` — so an upload's tags would never reach `/api/tags`, whose rule is
   * `uses >= 2`, and the comment would have become false the first time anyone
   * uploaded.
   *
   * In one transaction so a failure leaves neither, and the increment runs only
   * when the photo was actually inserted — a re-upload of identical bytes must
   * not inflate the counts a second time.
   */
  return db.$transaction(async (tx) => {
    const affected = await tx.$executeRaw(Prisma.sql`
    INSERT INTO pinsplash."photos" (
      "id", "source", "owner_id", "width", "height", "dominant_color",
      "alt_text", "title", "source_url", "orientation", "color_bucket",
      "tags", "cdn_key", "feed_rank"
    )
    VALUES (
      ${upload.id}, 'upload', ${ownerId}, ${upload.width}, ${upload.height},
      ${upload.dominantColor}, ${upload.altText}, ${upload.title},
      ${`/photo/${upload.id}`},
      ${orientationFor(upload.width, upload.height)},
      ${colorBucketFor(upload.dominantColor)},
      ${upload.tags}::text[], ${upload.cdnKey},
      (SELECT LEAST(0, COALESCE(MIN("feed_rank"), 0)) - 1 FROM pinsplash."photos")
    )
    ON CONFLICT ("id") DO NOTHING`);

    if (affected > 0 && upload.tags.length > 0) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO pinsplash."tags" ("name", "uses")
        SELECT t, 1 FROM unnest(${upload.tags}::text[]) AS t
        ON CONFLICT ("name") DO UPDATE SET "uses" = pinsplash."tags"."uses" + 1`);
    }

    return { inserted: affected > 0 };
  });
};

/**
 * `insertUpload` with a bounded retry for a `feed_rank` race.
 *
 * Two uploads completing in the same instant can compute the same
 * `MIN(feed_rank) - 1` and collide on that unique index. At ten uploads an hour
 * per account this is vanishingly unlikely, and serialising every upload to
 * prevent it would be a lock held across an S3 round trip — so it is retried
 * instead, which is the cheap correct answer for a rare write conflict.
 *
 * **Three attempts, then the error propagates.** A retry that never gives up
 * turns a persistent constraint problem into a hung request; three is enough
 * for a collision between two writers and not enough to hide a real fault.
 */
export const tryInsertUpload = async (
  ownerId: string,
  upload: NewUpload,
): Promise<{ inserted: boolean }> => {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await insertUpload(ownerId, upload);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
};

/**
 * Delete one of this account's uploads, answering with the key to clean up.
 *
 * **The owner is in the `WHERE`, not in an `if` afterwards.** A fetch-then-check
 * leaves a window in which the check and the delete disagree, and more
 * importantly it is a comparison someone can later move, reorder or drop while
 * the query keeps working. As a filter it cannot be separated from the operation
 * it protects: a non-owner's delete matches zero rows and reports that.
 *
 * **It returns the `cdn_key` so the caller can delete the object second.** The
 * row goes first on purpose — the mirror of insertion being last. If the object
 * delete then fails, what is left is an unreferenced object that no read path
 * can reach, rather than a row pointing at nothing.
 */
export const deleteMyUpload = async (
  ownerId: string,
  /** The stored, prefixed id — `upload:<hash>`, exactly as the feed reports it. */
  photoId: string,
): Promise<{ cdnKey: string | null } | null> => {
  const rows = await db.$queryRaw<{ cdn_key: string | null }[]>(Prisma.sql`
    DELETE FROM pinsplash."photos"
     WHERE "id" = ${photoId}
       AND "owner_id" = ${ownerId}
       AND "source" = 'upload'
     RETURNING "cdn_key"`);

  const row = rows[0];
  return row === undefined ? null : { cdnKey: row.cdn_key };
};
