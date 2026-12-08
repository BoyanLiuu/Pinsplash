/**
 * What marks an id as this session's upload rather than the library's.
 *
 * **Its own module, with no `"use client"`, because the server asks the
 * question.** Both photo routes branch on this prefix before they look a row
 * up, and they are Server Components — so when this lived in `session.ts`
 * beside the store, Next turned it into a client reference and the route threw
 * at request time: *"Attempted to call isUploadId() from the server but
 * isUploadId is on the client"*. That is a 500 in a parallel slot, which M8
 * already recorded as the failure that replaces the entire application rather
 * than one panel.
 *
 * The store itself stays client-only, as it must — it holds object URLs. This
 * is just the vocabulary both sides need, which is the same reason
 * `lib/masonry/walls.ts` exists.
 */

export const UPLOAD_ID_PREFIX = "upload:";

export const isUploadId = (id: string) => id.startsWith(UPLOAD_ID_PREFIX);
