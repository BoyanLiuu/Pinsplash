import { isStoredId } from "@/lib/feed/pin";

/**
 * **One board's shape, its limits and its guard — and nothing that stores one.**
 *
 * Split out of `boards.ts` at M10a, and the build is what forced it: that module
 * calls `createDeviceStore()` at module scope, which is client-only. So the
 * moment a *server* route needed `MAX_BOARD_NAME` — through
 * `collections/schema.ts`, to validate a request body — importing it threw
 * *"Attempted to call createDeviceStore() from the server"* during page-data
 * collection. Types erase, so `tsc` was perfectly happy; only `next build` saw
 * it.
 *
 * The rule the split encodes: **imports run from store-free to store, never
 * back** — and the first version of this file broke it, taking `isStoredId`
 * from the store and so putting a `"use client"` reference back in the server
 * graph. A review caught the stated invariant being false; the guard now lives
 * in `lib/feed/pin.ts` beside the bound it uses. `boards.ts` (the device's list), `collections/schema.ts` (the request
 * bodies) and `server/collections-service.ts` (the account's boards) all read
 * this file; it reads none of them.
 *
 * Singular file, plural file: `board.ts` is what a board *is*, `boards.ts` is
 * the device's list of them.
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
