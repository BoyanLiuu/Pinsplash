import {
  PENDING_PREFIX,
  UploadRejected,
  deleteObject,
  publishPendingUpload,
  verifyPendingUpload,
} from "@/lib/images/image-service";
import { NotAWebpError } from "@/lib/images/probe";
import { completeUploadSchema } from "@/lib/images/schema";
import { json, requireOwner } from "@/lib/server/require-owner";
import { tryInsertUpload } from "@/lib/server/uploads-service";

/**
 * `POST /api/images/complete` — verify what landed, publish it, insert the row
 * (M11a).
 *
 * **The order is the design, and it is deliberately the reverse of deletion.**
 *
 * 1. `HeadObject` — the object's **real** size, not the declared one.
 * 2. Parse its header — the **real** format and dimensions. Nothing decodes it;
 *    `probe.ts` explains why that is a security position and not only a
 *    dependency one.
 * 3. Copy to `images/<sha256>/1080.webp`, delete the pending object.
 * 4. **Only then insert the row.**
 *
 * A row that exists is therefore a row that can be served, so no read path
 * needs a visibility predicate — which 8 December ruled out, and which would
 * otherwise have to appear in all five feed plans.
 *
 * **Every rejection removes the object.** A refused upload that stayed in
 * `pending/` would be cleaned up by the bucket's lifecycle rule within a day
 * anyway, but leaving it there means an hour in which bytes a caller was told
 * were rejected are still stored — so the cleanup is explicit.
 *
 * ### What this route trusts, and what it does not
 *
 * Trusted: `altText`, `tags` and `dominantColor` from the body. The first two
 * are the reader's own words and the third is cosmetic.
 *
 * Not trusted: the size, the format, the dimensions, the key's prefix, or who
 * the caller is. The identity is Clerk's; the rest is read from the object.
 */
export async function POST(request: Request) {
  const { ownerId, deny } = await requireOwner();
  if (deny) return deny;

  const parsed = completeUploadSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "bad body" }, 400);
  }

  const { objectKey, altText, title, dominantColor, tags } = parsed.data;

  /**
   * **The prefix is checked here, before anything can act on this key.**
   *
   * A review found a real hole: the rejection path below calls
   * `deleteObject(objectKey)`, and `verifyPendingUpload` signalled a bad prefix
   * by *throwing* — so the catch then deleted whatever key the caller had sent.
   * The application's IAM policy grants `DeleteObject` on `images/*` by design,
   * and published keys are visible in every public CDN URL. **Any signed-in
   * reader could have deleted any artwork's variant** by posting its key here.
   *
   * ARCC's Rule 1 names the shape: gate the operation, *then* the resource. The
   * operation was gated; the error path acted on a caller-named resource that
   * had never been checked. Validating before the `try` means the cleanup can
   * only ever target a key under `pending/`.
   */
  if (!objectKey.startsWith(PENDING_PREFIX)) {
    return json({ error: "that is not a pending upload" }, 400);
  }

  try {
    const verified = await verifyPendingUpload(objectKey);
    const cdnKey = await publishPendingUpload(objectKey, verified);

    /**
     * **The id is the content hash**, prefixed like every other row id
     * (`aic:23004`, `upload:<hash>`). Content-addressed means re-uploading the
     * same bytes is the same row rather than a duplicate — which the insert's
     * `ON CONFLICT ("id") DO NOTHING` turns into a reported fact rather than an
     * error.
     */
    const id = `upload:${verified.sha256.slice(0, 32)}`;

    try {
      const { inserted } = await tryInsertUpload(ownerId, {
        id,
        width: verified.width,
        height: verified.height,
        dominantColor,
        altText,
        title: title && title.length > 0 ? title : null,
        tags,
        cdnKey,
      });

      return json(
        { pinId: id, alreadyExisted: !inserted },
        inserted ? 201 : 200,
      );
    } catch (error) {
      /**
       * **The published object is removed if the row could not be written.**
       *
       * A review found this leaking: a failed insert left the object in
       * `images/`, which — unlike `pending/` — has **no expiry lifecycle rule**,
       * so it would be paid for for ever with nothing referencing it. The
       * pending object is already gone by now, so this is the only cleanup
       * left to do.
       *
       * Best effort, and the original error still propagates: a failed cleanup
       * must not mask why the upload failed.
       */
      await deleteObject(cdnKey).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    /**
     * A refused upload is a 400 naming the reason, and its bytes go. Both of
     * these are the caller's fault and neither is a server fault, so neither
     * should surface as a 500 with a stack.
     *
     * `objectKey` is safe to delete here because its prefix was checked before
     * the `try` — see above for the hole that existed when it was not.
     */
    if (error instanceof NotAWebpError || error instanceof UploadRejected) {
      await deleteObject(objectKey).catch(() => undefined);
      return json({ error: error.message }, 400);
    }
    throw error;
  }
}
