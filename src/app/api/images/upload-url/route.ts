import { imageEnv } from "@/lib/images/env";
import { presignUpload } from "@/lib/images/image-service";
import { uploadUrlSchema } from "@/lib/images/schema";
import { json, requireOwner } from "@/lib/server/require-owner";
import { uploadsInLastHour } from "@/lib/server/uploads-service";

/**
 * `POST /api/images/upload-url` — a presigned POST for one upload (M11a).
 *
 * **Nothing is created here.** No row, no object. The answer is permission to
 * write one specific key, for five minutes, under a size the bucket itself will
 * enforce. If the reader closes the tab now, the bucket's lifecycle rule expires
 * the unwritten key's prefix within a day and nothing else happened.
 *
 * ### The order of the checks, which is the point
 *
 * Session, then rate limit, then body — cheapest refusal first, and the rate
 * limit **before** the presign so an abusive caller never receives a URL at all.
 * A limit applied after issuing one would be a limit on rows rather than on
 * uploads, and the bytes would already be in S3.
 */
export async function POST(request: Request) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const env = imageEnv();

  /**
   * **Ten an hour, counted from the rows themselves** (`uploads-service.ts`).
   * The only safety measure that exists, since there is no moderation — so it
   * is a server-side count, not a client-side one, and it is checked before
   * anything is signed.
   */
  /**
   * **A known limit, recorded rather than fixed** (review, 12 December): this
   * counts *committed rows*, so a caller who requests presigned POSTs and never
   * completes them is not counted — they can obtain unlimited URLs and park
   * unlimited 5 MB objects under `pending/`.
   *
   * Three reasons it is left:
   *
   * - **Bounded in practice.** Each park costs the caller a 5 MB upload, and
   *   the bucket's lifecycle rule expires the whole prefix daily, so the
   *   exposure is a day of S3 storage rather than a growing bill.
   * - **Counting issued URLs needs a second table**, which 8 December
   *   deliberately avoided for the rate limit — deriving it from the rows it
   *   limits is why there is nothing to keep in sync.
   * - **It is also a TOCTOU count** under concurrency; two requests can both
   *   read nine. Serialising uploads to close a one-request overshoot is not a
   *   trade worth making at ten an hour.
   *
   * Revisit if uploads ever have users. The alarms in `infrastructure/` would
   * show the storage growing long before it mattered.
   */
  const recent = await uploadsInLastHour(ownerId);
  if (recent >= 10) {
    return json(
      { error: "that is ten uploads in an hour. Try again later." },
      429,
    );
  }

  const parsed = uploadUrlSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  /**
   * The declared size, refused early as a courtesy. **Not a control** — see
   * `schema.ts`: the POST's `content-length-range` is what S3 enforces on the
   * body it actually receives, and `complete` checks the stored object again.
   */
  if (parsed.data.fileSize > env.maxUploadBytes) {
    return json(
      {
        error: `that file is larger than the ${Math.round(
          env.maxUploadBytes / 1024 / 1024,
        )} MB limit`,
      },
      413,
    );
  }

  /**
   * **No `uploadId` in the answer**, which a review was right to question. An
   * earlier version returned a random uuid described as "the row id this upload
   * will get" — it was not: the row id is the hash of the bytes, which the
   * server cannot know until `complete` has read them. So the optimistic tile
   * could never have been reconciled with it.
   *
   * M8c's session store already mints its own id for the optimistic tile
   * (`newUploadId()`), and `complete` answers with the real `pinId`. Those two
   * are what the client reconciles; a third id in the middle was noise.
   */
  return json(await presignUpload());
}
