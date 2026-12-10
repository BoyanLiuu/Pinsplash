"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { BoardCover } from "@/components/board-cover";
import { BoardFormDialog } from "@/components/board-form-dialog";
import { FeedError } from "@/components/feed-status";
import { SignedOutPanel } from "@/components/signed-out-panel";
import { DeadEnd } from "@/components/text-panel";
import { Button } from "@/components/ui/button";
import type { Board } from "@/lib/collections/board";
import type { Pin } from "@/lib/feed/pin";
import { useBoardActions, useBoards } from "@/lib/collections/use-boards";
import { useBoardCovers } from "@/lib/collections/use-board-covers";
import {
  boardCount,
  artworkCount,
  savedArtworkCount,
} from "@/lib/format/counts";
import { BOARD_CARD_MAX, BOARD_CARD_MIN } from "@/lib/images/sizes";

/**
 * Every board on this device (`impeccable/ux-20`).
 *
 * **It fetches the covers for all boards in one request set, not one per
 * board.** Six boards showing four images each is twenty-four ids, and the
 * union of them deduplicates — the same photograph in three boards is fetched
 * once. `usePinsByIds` then chunks that union at fifty per URL, so a device with
 * forty boards makes four requests rather than forty.
 */
export const BoardsView = () => {
  const { boards, isLoading, error, reload } = useBoards();
  const { createBoard } = useBoardActions();

  const [creating, setCreating] = useState(false);

  /**
   * The covers, through the hook the save popover also uses.
   *
   * One request set for every board on screen, keyed on the *set* of ids rather
   * than their order — see `use-board-covers.ts` for both reasons.
   */
  const { coverFor, isError, refetch } = useBoardCovers(boards ?? []);

  /**
   * Three states where there used to be two, and they must not be confused.
   *
   * `null` **while loading** is "not known yet" — rendering the empty state
   * would show "No boards yet" to a reader who has six, which was already the
   * reason for this guard when the list came from `localStorage`.
   *
   * `null` **once loaded** is new at M10a: there is no account. That is
   * `ux-17`'s invitation, not an empty grid and not an error — on a library
   * anyone may browse, having no account is the common case.
   */
  /**
   * **A failed request is not "signed out", which it used to be rendered as.**
   *
   * `boards === null` covers both — the query returning `null` for a refused
   * session, and it having no data because the request *failed*. Rendering the
   * invitation for the second tells a reader to sign in when they already have,
   * and the real problem is an outage. `ux-15` is the state for that, with a
   * retry; `/boards`'s grid already uses `FeedError` for its covers.
   *
   * **`&& boards === null`, which a review added.** Without it a failed
   * *background* refetch replaced a correct grid with an error page: every
   * mutation invalidates `["boards"]`, `retry: false` is set globally, and the
   * boards the reader is looking at are still in the cache and still right. An
   * error only earns the whole screen when there is nothing else to show.
   */
  if (error && boards === null) {
    return (
      <DeadEnd
        as="h1"
        title="Could not load your boards"
        body="Something went wrong reaching the server. Your boards are safe — this is only the request that failed."
      >
        <Button variant="outline" onClick={() => reload()}>
          Try again
        </Button>
      </DeadEnd>
    );
  }

  if (boards === null) {
    return isLoading ? null : (
      <SignedOutPanel
        title="Sign in to make boards"
        body="Boards are saved to your account, so the collections you arrange are there on every device you use."
      />
    );
  }

  const saved = boards.reduce((total, board) => total + board.pinIds.length, 0);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4 py-6">
        <div>
          <h1 className="text-2xl font-semibold">Your boards</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {boardCount(boards.length)}
            {" · "}
            {savedArtworkCount(saved)}
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus />
          New board
        </Button>
      </div>

      {/* The covers failing is not the page failing: the names, counts and links
          are all local, so the grid still works. The error row sits above it
          with its own Retry rather than replacing everything. */}
      {isError ? (
        <div className="pb-4">
          <FeedError onRetry={() => void refetch()} />
        </div>
      ) : null}

      {boards.length === 0 ? (
        /* **No link and no second button** (Boyan, 8 December 2026). The rail
           holds Home and the header already has New board, so both were
           controls that earned nothing — a dead end with two ways out of it is
           not more helpful than one with none. */
        <DeadEnd
          title="No boards yet"
          body="A board is a group of artworks you arrange yourself. Save an artwork from the feed to make your first one, or use New board above."
        />
      ) : (
        <ul className="board-grid" style={BOARD_GRID_VARS}>
          {boards.map((board) => (
            <li key={board.id}>
              <BoardCard board={board} pins={coverFor(board)} />
            </li>
          ))}
          {/* The second affordance `ux-20` shows: a dashed slot in the grid
              itself, where the reader's eye already is after reading the last
              board. A `<li>` so the list's count stays truthful is wrong — it
              is not a board — so it is outside the list semantics. */}
          <li role="presentation">
            <button
              type="button"
              className="board-new"
              onClick={() => setCreating(true)}
            >
              <Plus aria-hidden />
              New board
            </button>
          </li>
        </ul>
      )}

      <BoardFormDialog
        open={creating}
        onOpenChange={setCreating}
        title="New board"
        submitLabel="Create board"
        initial={EMPTY_BOARD}
        // `createBoard` directly: the wrapper this had destructured the two
        // fields and handed them straight back.
        onSubmit={createBoard}
      />
    </>
  );
};

/**
 * The grid's two bounds, handed to CSS.
 *
 * **One source for numbers two files have to agree on.** `BOARD_COVER_SIZES`
 * promises a cell width derived from `BOARD_CARD_MAX`, and the stylesheet used
 * to repeat both numbers in its `minmax()` — so a change to the grid would have
 * left the `sizes` promise quietly wrong, which is the one image bug that never
 * shows on screen. `masonry.tsx` hands its layout to CSS the same way.
 */
const BOARD_GRID_VARS = {
  "--board-card-min": `${BOARD_CARD_MIN}px`,
  "--board-card-max": `${BOARD_CARD_MAX}px`,
} as React.CSSProperties;

/**
 * Hoisted, because it is a non-primitive prop
 * (`rerender-memo-with-default-value`).
 *
 * The first version of this comment justified it by an effect in
 * `BoardFormDialog` keyed on these values — that effect is gone, replaced by
 * letting the fields mount with the dialog's content. The hoist is still free
 * and still right; the reason it gave was not, which a review caught.
 */
const EMPTY_BOARD = { name: "", description: "" };

const BoardCard = ({ board, pins }: { board: Board; pins: readonly Pin[] }) => (
  <Link href={`/boards/${board.id}`} className="board-card">
    <BoardCover pins={pins} />
    <span className="mt-3 block font-medium">{board.name}</span>
    <span className="mt-0.5 block text-sm text-muted-foreground">
      {artworkCount(board.pinIds.length)}
    </span>
  </Link>
);
