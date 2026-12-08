import { createDeviceStore, isStoredId } from "@/lib/device/store";

/**
 * Boards: named collections of images, in an order the reader owns
 * (`impeccable/ux-18` … `ux-26`).
 *
 * **The only module that writes a board.** Every screen in M8b reads the same
 * list, and the operations below are the whole vocabulary — a component that
 * built a new board array itself would be a second owner of the shape, and the
 * shape has an invariant worth protecting: `pinIds` is an *order*, so an
 * operation that returns the right membership in the wrong sequence is wrong.
 *
 * Built on `lib/device/store.ts` like M8a's two lists, and this is the caller
 * `identify` was added for: boards are objects, so `new Set(boards)` would
 * de-duplicate by reference and silently keep two boards with one id.
 */

export type Board = {
  id: string;
  name: string;
  /** Optional, and `""` rather than absent so the edit form has one shape. */
  description: string;
  /** The reader's order, newest-first on save and rearrangeable. */
  pinIds: string[];
  /** Epoch ms, for "Updated 2 days ago" (`ux-21`). */
  updatedAt: number;
};

/**
 * How many images a board's cover shows.
 *
 * Here rather than beside the component that draws it, because the *fetching*
 * side needs it too — `use-board-covers.ts` asks for exactly this many ids per
 * board — and a hook under `src/lib` must not import a component.
 */
export const COVER_SLOTS = 4;

/** The longest name and description the forms will store (`ux-24` shows 160). */
export const MAX_BOARD_NAME = 60;
export const MAX_BOARD_DESCRIPTION = 160;

/**
 * One stored board, validated field by field.
 *
 * The value is the reader's to edit and may have been written by an older
 * version, so a board missing its `pinIds` is dropped rather than repaired into
 * something that renders as a board with no images — `store.ts` makes the same
 * argument for ids.
 */
export const isBoard = (value: unknown): value is Board => {
  if (typeof value !== "object" || value === null) return false;
  const board = value as Partial<Board>;
  return (
    typeof board.id === "string" &&
    board.id.length > 0 &&
    typeof board.name === "string" &&
    board.name.length > 0 &&
    typeof board.description === "string" &&
    Array.isArray(board.pinIds) &&
    board.pinIds.every(isStoredId) &&
    typeof board.updatedAt === "number" &&
    Number.isFinite(board.updatedAt)
  );
};

const store = createDeviceStore<Board>({
  key: "pinsplash.boards.v1",
  isEntry: isBoard,
  identify: (board) => board.id,
  // No cap, for the same reason likes have none: a board the reader made is not
  // the app's to discard.
});

/** The store itself, for a component that subscribes to it. */
export const boardsStore = store;

/**
 * A board's id.
 *
 * `crypto.randomUUID` is available in every browser this app supports and in
 * Node 19+, so the tests get the real thing rather than a stub. It is only ever
 * called in a browser or a test — a board cannot be created on the server,
 * because the list is not there.
 */
const newId = () => crypto.randomUUID();

/** Trim, collapse runs of whitespace, and cap. Applied to both text fields. */
const clean = (text: string, max: number) =>
  text.trim().replace(/\s+/g, " ").slice(0, max);

/**
 * Create a board, optionally with its first image.
 *
 * Returns the new board, because `save-to-board.tsx` creates and saves in one
 * action (`ux-19`) and would otherwise have to search the list for what it just
 * made.
 *
 * Newest board first, which is what `/boards` shows: a board just created is
 * the one the reader is about to use.
 */
export const createBoard = ({
  name,
  description = "",
  pinId,
  now = Date.now(),
}: {
  name: string;
  description?: string;
  /** Saved into the new board immediately, for "Create and save". */
  pinId?: string;
  now?: number;
}): Board => {
  const board: Board = {
    id: newId(),
    name: clean(name, MAX_BOARD_NAME),
    description: clean(description, MAX_BOARD_DESCRIPTION),
    pinIds: pinId === undefined ? [] : [pinId],
    updatedAt: now,
  };
  store.write([board, ...store.snapshot()]);
  return board;
};

/**
 * Replace one board with the result of `change`, and stamp it as updated.
 *
 * **Every write goes through here**, which is what keeps `updatedAt` honest:
 * the alternative is six operations each remembering to set it, and the one
 * that forgets is invisible until a board claims it was updated last year.
 * Writes nothing at all if the board is gone — a second tab may have deleted it
 * between the render and the click.
 *
 * **A `change` that returns its own argument is not a change**, and that
 * convention is load-bearing rather than tidy: saving an image that is already
 * saved is deliberately a no-op (see `addToBoard`), and stamping it anyway made
 * the board claim it had just been updated by a press that did nothing. A test
 * caught it. Every operation below returns the board itself when nothing
 * differs, and this is the one place that has to notice.
 */
const update = (
  boardId: string,
  change: (board: Board) => Board,
  now = Date.now(),
): Board[] => {
  const current = store.snapshot();
  const existing = current.find((board) => board.id === boardId);
  if (!existing) return current;

  const changed = change(existing);
  if (changed === existing) return current;

  return store.write(
    current.map((board) =>
      board.id === boardId ? { ...changed, updatedAt: now } : board,
    ),
  );
};

/** Rename and re-describe, which is one form and so one operation (`ux-24`). */
export const editBoard = (
  boardId: string,
  { name, description }: { name: string; description: string },
  now?: number,
): Board[] =>
  update(
    boardId,
    (board) => {
      const trimmed = clean(name, MAX_BOARD_NAME);
      // An empty name is not a board, so the old one stands. The form blocks
      // this; the store does not rely on the form.
      const next = {
        ...board,
        name: trimmed.length > 0 ? trimmed : board.name,
        description: clean(description, MAX_BOARD_DESCRIPTION),
      };
      // "Save changes" pressed with nothing changed is not an update.
      return next.name === board.name && next.description === board.description
        ? board
        : next;
    },
    now,
  );

export const deleteBoard = (boardId: string): Board[] =>
  store.write(store.snapshot().filter((board) => board.id !== boardId));

/**
 * Save an image to a board, or do nothing if it is already there.
 *
 * Newest first, matching likes and recently-viewed: what was just saved is at
 * the top of the board the reader opens next. **Already-saved is a no-op rather
 * than a move**, because `ux-18` shows a board the image is in as "Saved" with
 * no further action — re-saving is not a thing the reader can ask for, and
 * moving it would silently rearrange a board they had ordered by hand.
 */
export const addToBoard = (
  boardId: string,
  pinId: string,
  now?: number,
): Board[] =>
  update(
    boardId,
    (board) =>
      board.pinIds.includes(pinId)
        ? board
        : { ...board, pinIds: [pinId, ...board.pinIds] },
    now,
  );

export const removeFromBoard = (
  boardId: string,
  pinId: string,
  now?: number,
): Board[] =>
  update(
    boardId,
    (board) =>
      board.pinIds.includes(pinId)
        ? { ...board, pinIds: board.pinIds.filter((id) => id !== pinId) }
        : board,
    now,
  );

/**
 * Put a removed image back where it was (`ux-23`).
 *
 * **Position, not membership**, which is the whole point of the undo: an undo
 * that appended would hand back a board the reader has to re-order, so the
 * thing they undid is not the thing they get. The caller remembers the index;
 * the store puts it back there, clamped, and never twice.
 */
export const restoreToBoard = (
  boardId: string,
  pinId: string,
  at: number,
  now?: number,
): Board[] =>
  update(
    boardId,
    (board) => {
      if (board.pinIds.includes(pinId)) return board;
      const pinIds = [...board.pinIds];
      pinIds.splice(Math.min(Math.max(0, at), pinIds.length), 0, pinId);
      return { ...board, pinIds };
    },
    now,
  );

/**
 * Move the image at `from` to `to`, closing the gap behind it (`ux-22`).
 *
 * Indices rather than ids, because both the keyboard path and the pointer path
 * think in positions — "move this one left" and "the pointer is over the fourth
 * tile". Out-of-range or equal indices write nothing, so a drag that ends where
 * it started does not stamp `updatedAt`.
 */
export const reorderBoard = (
  boardId: string,
  from: number,
  to: number,
  now?: number,
): Board[] =>
  update(
    boardId,
    (board) => {
      // The guard lives inside the change, so "not a change" is expressed the
      // one way every other operation expresses it. It used to snapshot and
      // look the board up itself in order to range-check first, which meant two
      // lookups and a second copy of the "board is gone" rule.
      const last = board.pinIds.length - 1;
      if (from < 0 || from > last || to < 0 || to > last || from === to) {
        return board;
      }
      const pinIds = [...board.pinIds];
      const [moved] = pinIds.splice(from, 1);
      pinIds.splice(to, 0, moved);
      return { ...board, pinIds };
    },
    now,
  );
