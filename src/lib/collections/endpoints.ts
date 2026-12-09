/**
 * Where the collections routes live.
 *
 * **Its own module, so the browser bundle has no value edge to zod** — the same
 * split `lib/counts/endpoint.ts` exists for, after a review caught M10b making
 * the first one. The client needs these strings and the erased request types;
 * it must not need the module that builds schemas at import time.
 */
export const BOARDS_ENDPOINT = "/api/boards";
export const LIKES_ENDPOINT = "/api/likes";

/** One board. */
export const boardEndpoint = (boardId: string) =>
  `${BOARDS_ENDPOINT}/${encodeURIComponent(boardId)}`;

/** A board's images: `POST` to add, `PATCH` to reorder. */
export const boardItemsEndpoint = (boardId: string) =>
  `${boardEndpoint(boardId)}/items`;

/** One image on a board, for `DELETE`. */
export const boardItemEndpoint = (boardId: string, pinId: string) =>
  `${boardItemsEndpoint(boardId)}/${encodeURIComponent(pinId)}`;
