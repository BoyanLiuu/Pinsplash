import { z } from "zod";

import { MAX_UPLOAD_EDGE } from "@/lib/images/probe";

/**
 * The bodies the image routes accept (M11a).
 *
 * **Zod, like `collections/schema.ts`**, so a malformed body is a 400 with a
 * message rather than a crash in a handler — and so the handler's types come
 * from the same place as its validation.
 *
 * **Note what is absent: no key, no bucket, no owner, no width, no height.**
 * Every one of those is established by the server — the key is generated, the
 * bucket is configuration, the owner is Clerk's session, and the dimensions are
 * read from the uploaded object's header. A field here is a field a caller
 * controls, so the list is deliberately short.
 */

/** A `#rrggbb` triple, which is what `dominantColor`'s column holds. */
const hexColor = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, "dominantColor must be #rrggbb");

export const uploadUrlSchema = z.object({
  /**
   * The declared size, used only to refuse an obviously-too-large file before
   * issuing a presigned POST — a courtesy to the client, not a control. **The
   * real enforcement is the POST's `content-length-range`**, which S3 applies
   * to the body it actually receives, and `HeadObject` at completion. A client
   * that lies here gains nothing.
   */
  fileSize: z.number().int().positive(),
});

export const completeUploadSchema = z.object({
  /**
   * The pending key, which the server issued moments ago. Validated for shape
   * here and checked against the `pending/` prefix in the service, so a caller
   * cannot point completion at an object under `images/`.
   */
  objectKey: z.string().min(1).max(200),

  /** `ux-28`'s alt text. Required, because `alt_text` is `NOT NULL`. */
  altText: z.string().trim().min(1, "alt text is required").max(500),

  /**
   * The optional title, which **was silently dropped** until a review found it:
   * the form collects it, the optimistic tile shows it, and nothing sent it —
   * so it vanished the moment the real row replaced the session one. The column
   * is nullable, so an empty one stays empty rather than being filled with the
   * alt text.
   */
  title: z.string().trim().max(100).optional(),

  /**
   * **Taken from the client, and the only such value.** The dominant colour
   * needs pixels, and the browser already has the decoded image on a canvas for
   * M8c's preview. It is cosmetic — a wrong one is an ugly placeholder, never
   * broken geometry — which is the whole reason it may be trusted where width
   * and height may not.
   */
  dominantColor: hexColor,

  /**
   * Topic slugs, which is how an upload reaches a tab (8 December's model).
   *
   * **Lowercased, collapsed and de-duplicated**, which a review found missing.
   * Topic queries are `tags @> ARRAY['water']` against slugs that are lower
   * case by construction, so an upload tagged `Water` or `" water"` would be
   * stored verbatim and reach no tab at all — a silent failure of the one
   * feature tags exist for.
   */
  tags: z
    .array(z.string().max(40))
    .max(10)
    .default([])
    .transform((values) => [
      ...new Set(
        values
          .map((value) => value.trim().toLowerCase().replace(/\s+/g, " "))
          .filter((value) => value.length > 0),
      ),
    ]),
});

/** Exported so a test can assert the edge cap is the probe's, not a copy. */
export const MAX_EDGE = MAX_UPLOAD_EDGE;
