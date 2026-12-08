"use client";

import { useCallback, useMemo } from "react";

import { COVER_SLOTS, type Board } from "@/lib/collections/boards";
import type { Pin } from "@/lib/feed/pin";
import { usePinsByIds } from "@/lib/feed/use-pins-by-ids";

/**
 * The first few images of every board, for their covers.
 *
 * **One request set for all the boards on screen, not one per board.** Both
 * callers show a cover per board — the grid on `/boards` and each row of the
 * save popover — so this asks for the union of their first four ids. At fifty
 * ids per URL (`usePinsByIds`), a device with forty boards makes four requests
 * rather than forty, and the same photograph in three boards is fetched once.
 *
 * Everything else — deduplicating, keying on the set rather than the order, and
 * putting the pins back in each board's own order — belongs to
 * `usePinsByIds` now. This hook is the slicing and nothing more.
 */
export const useBoardCovers = (boards: readonly Board[] | null) => {
  const ids = useMemo(
    () =>
      boards === null
        ? null
        : boards.flatMap((board) => board.pinIds.slice(0, COVER_SLOTS)),
    [boards],
  );

  const { query, resolve } = usePinsByIds(ids);

  const coverFor = useCallback(
    (board: Board): Pin[] => resolve(board.pinIds.slice(0, COVER_SLOTS)),
    [resolve],
  );

  return { coverFor, isError: query.isError, refetch: query.refetch };
};
