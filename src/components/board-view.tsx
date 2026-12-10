"use client";

import { ChevronLeft, GripVertical, Pencil, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { BoardCover } from "@/components/board-cover";
import { BoardFormDialog } from "@/components/board-form-dialog";
import { FeedError, FeedLoading } from "@/components/feed-status";
import { BOARD_WALL, Masonry } from "@/components/masonry";
import { RememberOpenedFrom } from "@/components/remember-opened-from";
import { DeadEnd } from "@/components/text-panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Board } from "@/lib/collections/board";
import { SignedOutPanel } from "@/components/signed-out-panel";
import { useBoardActions, useBoards } from "@/lib/collections/use-boards";
import { useReorder } from "@/lib/collections/use-reorder";
import { artworkCount } from "@/lib/format/counts";
import { usePinsByIds } from "@/lib/feed/use-pins-by-ids";
import { relativeTime } from "@/lib/format/relative-time";
import { computeFirstPaint } from "@/lib/masonry/first-paint";

/** How long the Undo offer stands before the wall closes the gap. */
const UNDO_LIFETIME_MS = 12_000;

/**
 * One board: its images, in the reader's order (`impeccable/ux-21` … `ux-26`).
 *
 * Two components, because the hooks below cannot run until there is a board to
 * run them for — and "no such board" is a real state, not an error: a link can
 * outlive the board it points at, and a second tab can delete it while this one
 * is open.
 */
export const BoardView = ({ boardId }: { boardId: string }) => {
  const { boards, isLoading, error, reload } = useBoards();

  /**
   * Three states, as on the grid: loading, signed out, and a board that is
   * genuinely not there.
   *
   * `null` while loading would flash a dead end at every reader on every load,
   * which is why this guard existed when the list came from `localStorage`.
   * `null` once loaded is M10a's new case — no account — and a *board link*
   * opened without one is `ux-17`'s invitation rather than "no such board",
   * because the board may well exist and simply not be visible yet.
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
   * **`&& boards === null`, and a retry, both added by a review.** Without the
   * guard a failed background refetch — every mutation on this page invalidates
   * `["boards"]`, with `retry: false` set globally — replaced a board the reader
   * was looking at and could still see in the cache. And without the button
   * there was no way out of this screen but a manual reload, which is worse here
   * than on the grid because the reader arrived by following a link.
   */
  if (error && boards === null) {
    return (
      <DeadEnd
        as="h1"
        title="Could not load this board"
        body="Something went wrong reaching the server. The board is safe — this is only the request that failed."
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
        title="Sign in to open this board"
        body="Boards are saved to your account. Sign in and this link will open the board it points at."
      />
    );
  }

  const board = boards.find((entry) => entry.id === boardId);
  if (board === undefined) return <MissingBoard />;

  return <BoardDetail board={board} />;
};

const MissingBoard = () => (
  <DeadEnd
    as="h1"
    title="No such board"
    body="This board is not on your account. A link to a board only opens for the account that owns it — and a board deleted in another tab is gone here too."
    href="/boards"
    linkText="Your boards"
  />
);

const BoardDetail = ({ board }: { board: Board }) => {
  const { reorderBoard, removeFromBoard, addToBoard, editBoard } =
    useBoardActions();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  /**
   * The one image removed but not yet forgotten (`ux-23`).
   *
   * **Its index is held, not just its id**, which is what makes the undo
   * restore a *position*. And it stays in the wall's layout while it waits, so
   * the panel offering Undo sits in the photograph's own slot rather than
   * appearing somewhere else and leaving the wall to reflow twice.
   *
   * One slot, deliberately: a second removal replaces the first, because two
   * pending undos in a masonry are two holes and no way to say which Undo
   * belongs to which. The pending removal is already written to storage, so
   * nothing is lost if the reader navigates away — they simply lose the offer.
   */
  const [removed, setRemoved] = useState<{ pinId: string; at: number } | null>(
    null,
  );

  /**
   * The offer does not stand for ever.
   *
   * **Found by review, and it was worst on a one-photo board**: removing the
   * last photograph left "Removed from this board · Undo" in the wall and
   * "Artwork removed" in the header indefinitely, where `EmptyBoard` belonged —
   * so the page never reached the state that tells the reader what to do next.
   * The plan called this a toast, and a toast's defining property is that it
   * goes away.
   *
   * Long enough to read the sentence and decide, and the removal itself is
   * already written through — so what expires is the offer, never the edit.
   */
  useEffect(() => {
    if (removed === null) return;
    const timer = window.setTimeout(() => setRemoved(null), UNDO_LIFETIME_MS);
    return () => window.clearTimeout(timer);
  }, [removed]);

  const reorder = useReorder({
    order: board.pinIds,
    label: board.name,
    onMove: (from, to) => reorderBoard(board.id, from, to),
  });

  /** The board's order, with a removed image still holding its place. */
  const displayIds = useMemo(() => {
    if (removed === null) return board.pinIds;
    /**
     * **Without the filter, a refused removal shows the photograph twice.**
     * The write is optimistic, so the id leaves `board.pinIds` at once and the
     * undo offer re-inserts it below; if the server then refuses, the rollback
     * puts it *back* into `board.pinIds` while the offer is still standing —
     * two tiles and two identical React keys, for the twelve seconds the offer
     * lives. A review found it.
     */
    const without = board.pinIds.filter((id) => id !== removed.pinId);
    const at = Math.min(removed.at, without.length);
    return [...without.slice(0, at), removed.pinId, ...without.slice(at)];
  }, [board.pinIds, removed]);

  const { query, resolve, pending } = usePinsByIds(displayIds);

  /** The board's images, in the board's order. */
  const pins = useMemo(() => resolve(displayIds), [resolve, displayIds]);

  const paint = useMemo(() => computeFirstPaint(pins), [pins]);

  const remove = (pinId: string) => {
    const at = board.pinIds.indexOf(pinId);
    if (at === -1) return;
    removeFromBoard(board.id, pinId);
    setRemoved({ pinId, at });
  };

  const undo = () => {
    if (removed === null) return;
    /**
     * **`addToBoard` with a position is the undo** — saving and restoring turned
     * out to be one operation, so there is no separate `restoreToBoard` any
     * more (`collections-service.ts` has the argument).
     *
     * The position is the index *this view* had, not one the server returned.
     * That is deliberate: `ux-23` promises the photograph goes back into its own
     * slot on the screen the reader is looking at, and the server clamps a
     * position the board no longer has — which is the case where the two could
     * disagree.
     */
    addToBoard(board.id, removed.pinId, removed.at);
    setRemoved(null);
  };

  const count = board.pinIds.length;

  return (
    <>
      <div className="pt-6">
        <Button asChild variant="link" className="h-auto px-0 text-sm">
          <Link href="/boards">
            <ChevronLeft />
            Your boards
          </Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl font-semibold">{board.name}</h1>
          {board.description === "" ? null : (
            <p className="mt-1 text-sm">{board.description}</p>
          )}
          <p className="mt-1 text-sm text-muted-foreground">
            {artworkCount(count)}
            {" · "}
            {/* `ux-23` replaces the timestamp with what just happened, which is
                also the only place the removal is stated in words for a reader
                whose attention is on the header rather than the slot. */}
            {removed === null ? (
              // Keyed on the stamp, so the clock is re-read exactly when the
              // answer changes — see `UpdatedAt`.
              <UpdatedAt key={board.updatedAt} at={board.updatedAt} />
            ) : (
              "Artwork removed"
            )}
            {" · "}
            {/* **The sender is told, not only the recipient.** `MissingBoard`
                explains it to whoever follows a copied link, which is too late
                for the person who sent it — a review pointed out that this URL
                looks shareable and is not. */}
            Saved to your account
          </p>
        </div>
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil />
          Edit board
        </Button>
      </div>

      {/* `displayIds` already accounts for a slot held open by an undo, so
          this is one condition rather than two that have to agree. */}
      {displayIds.length === 0 ? (
        <EmptyBoard />
      ) : (
        <>
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <GripVertical aria-hidden className="size-4" />
            Drag a photo by its handle to reorder. With the keyboard, focus the
            handle, press Space, then use the arrow keys.
          </p>

          {/* The reorder's running commentary. Polite and in its own region, so
              a screen reader hears "moved, 3 of 9" without the whole wall being
              re-announced on every arrow press. */}
          <p aria-live="polite" className="sr-only">
            {reorder.announcement}
          </p>

          {query.isError ? (
            <FeedError onRetry={() => void query.refetch()} />
          ) : pending ? (
            /**
             * **"Not arrived yet" is not the same as "nothing came back".**
             * The first version read `pins.length === 0` as loading, which is
             * also what a board full of ids the library no longer has looks
             * like — so such a board sat on "Loading more artworks…" for ever,
             * with no error and no explanation. A review found it;
             * `device-wall.tsx` already drew the distinction and this did not.
             */
            <FeedLoading />
          ) : pins.length === 0 ? (
            <MissingPhotos />
          ) : (
            <RememberOpenedFrom pins={pins}>
              <Masonry
                pins={pins}
                paint={paint}
                containerRef={null}
                // The board's own count, not the rendered one: a slot held open
                // for an undo is not a photograph, and announcing "6 of 6" for a
                // five-photo board disagreed with the live region, which counts
                // the store's list.
                setSize={count}
                label={`${board.name}, in the order you arranged`}
                wall={BOARD_WALL}
                actions={(pin) => (
                  <div className="tile-actions board-actions">
                    <button
                      type="button"
                      className="board-handle"
                      // The accessible name carries the photograph *and* the
                      // instruction, because a handle labelled only "Reorder" is
                      // a control with no stated effect.
                      aria-label={`Reorder “${pin.altText}”. Press Space, then use the arrow keys.`}
                      data-active={reorder.activeId === pin.id ? "" : undefined}
                      {...reorder.handleProps(pin.id)}
                    >
                      <GripVertical aria-hidden className="size-4" />
                    </button>
                    <button
                      type="button"
                      className="board-remove"
                      onClick={() => remove(pin.id)}
                    >
                      <X aria-hidden className="size-4" />
                      Remove
                    </button>
                  </div>
                )}
                placeholder={(pin) =>
                  removed?.pinId === pin.id ? (
                    <div className="board-removed">
                      <p className="text-sm text-muted-foreground">
                        Removed from this board
                      </p>
                      <Button variant="outline" size="sm" onClick={undo}>
                        Undo
                      </Button>
                    </div>
                  ) : null
                }
              />
            </RememberOpenedFrom>
          )}
        </>
      )}

      <BoardFormDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit board"
        submitLabel="Save changes"
        initial={{ name: board.name, description: board.description }}
        onSubmit={({ name, description }) =>
          editBoard(board.id, { name, description })
        }
        destructive={
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => {
              // The edit dialog closes first: two stacked modals would trap
              // focus in the one underneath when the alert closes.
              setEditing(false);
              setConfirmingDelete(true);
            }}
          >
            <Trash2 />
            Delete board
          </Button>
        }
      />

      <DeleteBoardDialog
        board={board}
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
      />
    </>
  );
};

/**
 * "Updated 2 days ago", against a clock read when this mounted.
 *
 * **Its own component so a `key` can re-read the clock.** Reading it once for
 * the life of the page — what this did first — froze the header: an edit made
 * while the page was open was stamped *after* the reading and came out as the
 * future, which only `relativeTime`'s clamp turned back into something
 * sensible. A review caught it. Remounting on `at` is the React-shaped version
 * of "re-read when the answer changes"; a `useMemo` over `Date.now()` is the
 * same idea but impure, and React's lint rejects it outright.
 *
 * Still not a ticking clock: a tab left open on one board goes on saying "3
 * minutes ago". That is a real limit and a cheap one to live with — nothing
 * here is time-critical — and the alternative is an interval per board page.
 */
const UpdatedAt = ({ at }: { at: number }) => {
  const [now] = useState(() => Date.now());
  return <>Updated {relativeTime(at, now)}</>;
};

/**
 * A board whose photographs have all left the library.
 *
 * Reachable rather than theoretical: ids are stored on the device and the
 * library behind them is replaced wholesale at M10, so a board made today can
 * outlive every image in it. The header still says "5 photos", which is true —
 * the board does hold five ids — so this says what happened rather than
 * pretending the board is empty.
 */
const MissingPhotos = () => (
  <DeadEnd
    title="These artworks are not here"
    body="This board still holds them, but none are in the library any more. They may have been withdrawn by their source."
    href="/"
    linkText="Back to the feed"
  />
);

/**
 * A board with nothing in it (`ux-26`).
 *
 * It shows the same four-up frame the grid does, empty, because that is what
 * this board will look like once there is something in it — an empty state that
 * previews the filled one, rather than an icon.
 */
const EmptyBoard = () => (
  <div className="py-10 text-center">
    <div className="mx-auto w-56">
      <BoardCover pins={[]} />
    </div>
    <h2 className="mt-6 text-lg font-semibold">Nothing saved here yet</h2>
    <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
      Save artworks from the feed or from a search and they will appear here, in
      whatever order you arrange them. The first four become this board’s cover.
    </p>
    <Button asChild className="mt-4">
      <Link href="/">Browse the feed</Link>
    </Button>
  </div>
);

const DeleteBoardDialog = ({
  board,
  open,
  onOpenChange,
}: {
  board: Board;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const { deleteBoard } = useBoardActions();
  const count = board.pinIds.length;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{board.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {/* What is lost and what is not, in that order: the order of the
                photographs is the part that cannot be rebuilt, and the
                photographs themselves are the part people fear for. */}
            The board, its description and the order of its{" "}
            {artworkCount(count)} are removed for good. The artworks themselves
            stay in the library and in any other board.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep board</AlertDialogCancel>
          {/* A link, not a button with a side effect: deleting the board the
              page is about leaves nothing to render, so the navigation is part
              of the action rather than something after it. */}
          <AlertDialogAction asChild>
            <Link href="/boards" onClick={() => deleteBoard(board.id)}>
              Delete board
            </Link>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
