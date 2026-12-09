import { z } from "zod";

import { MAX_BOARD_DESCRIPTION, MAX_BOARD_NAME } from "@/lib/collections/board";
import { MAX_PIN_ID_LENGTH } from "@/lib/feed/pin";

/**
 * What the boards and likes routes accept (M10a).
 *
 * **One module for both sides**, so the browser cannot send a body the server
 * would reject — the same arrangement `lib/counts/schema.ts` uses, and for the
 * same reason. The endpoint paths live in `endpoints.ts` so client code can
 * reach them without a value edge to zod.
 *
 * **`strict()` on every object**, because these are writes. The feed's schemas
 * tolerate query parameters they do not know; an unexpected key in a write's
 * body means the caller is not this app.
 *
 * The lengths are the store's own caps. They are enforced *again* in the
 * service, which trims and slices — a schema rejects a body that is obviously
 * not ours, and the service is what guarantees what lands in the column.
 */

const pinId = z.string().min(1).max(MAX_PIN_ID_LENGTH);

/** A board id the client minted. See `createBoardSchema` for why it may. */
const boardId = z.string().min(1).max(100);

/**
 * **The client supplies the board's id**, which is unusual enough to say why.
 *
 * `ux-19` creates a board from inside the save popover and shows the image on it
 * immediately. If the server minted the id, the optimistic update would have
 * nothing to key on and the popover would have to wait for a round trip before
 * it could draw the board it had just been asked to make. The device store
 * generated ids the same way, so this also keeps `createBoard`'s signature.
 *
 * **The claim that used to be here was false**, and a review named it: "a caller
 * can only collide with their own board". `boards_pkey` is `(id)` alone, not
 * `(owner_id, id)`, so a `POST` carrying somebody else's board id answers 409
 * where an unused one answers 201 — an existence oracle for another account's
 * board.
 *
 * It is left as it is, with the residual stated rather than hidden. The ids are
 * `crypto.randomUUID()`, so using the oracle means already knowing the id you
 * are asking about, and what it then confirms is that the id exists — not whose
 * it is, nor anything in it. Closing it properly means making the key
 * `(owner_id, id)`, which is a migration plus a change to `board_items`' own
 * foreign key; worth doing if board ids ever become guessable or shareable, and
 * not worth a migration for an unguessable one today.
 */
export const createBoardSchema = z
  .object({
    id: boardId,
    name: z
      .string()
      .min(1)
      .max(MAX_BOARD_NAME * 4),
    description: z
      .string()
      .max(MAX_BOARD_DESCRIPTION * 4)
      .optional(),
    /** Set when a board is created from the save popover (`ux-19`). */
    pinId: pinId.optional(),
  })
  .strict();

export type CreateBoardRequest = z.infer<typeof createBoardSchema>;

/**
 * An edit sends only what changed (`ux-24`).
 *
 * Both fields optional, and an empty `name` deliberately *keeps* the old one
 * rather than erroring — the store's behaviour, because an empty submit and a
 * cancel are the same gesture to a reader.
 */
export const editBoardSchema = z
  .object({
    name: z
      .string()
      .max(MAX_BOARD_NAME * 4)
      .optional(),
    description: z
      .string()
      .max(MAX_BOARD_DESCRIPTION * 4)
      .optional(),
  })
  .strict();

export type EditBoardRequest = z.infer<typeof editBoardSchema>;

/**
 * Put an image on a board, optionally at a position.
 *
 * `position` absent means the front, which is a save (`ux-18`); `position`
 * present is an undo putting it back where it left (`ux-23`). One operation,
 * two intents — see `addToBoard`.
 */
export const addItemSchema = z
  .object({
    pinId,
    position: z.number().int().nonnegative().optional(),
  })
  .strict();

export type AddItemRequest = z.infer<typeof addItemSchema>;

/** Move one image within a board (`ux-22`). */
export const reorderSchema = z
  .object({
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
  })
  .strict();

export type ReorderRequest = z.infer<typeof reorderSchema>;

/** Like or unlike one image (`ux-33`). */
export const toggleLikeSchema = z.object({ pinId }).strict();

export type ToggleLikeRequest = z.infer<typeof toggleLikeSchema>;
