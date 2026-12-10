"use client";

import { useAuth } from "@clerk/nextjs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import type { Board } from "@/lib/collections/board";
import {
  BOARDS_ENDPOINT,
  boardEndpoint,
  boardItemEndpoint,
  boardItemsEndpoint,
} from "@/lib/collections/endpoints";
import {
  SIGNED_OUT,
  readCollection,
  writeCollection,
} from "@/lib/collections/request";

/**
 * Boards, on the account rather than the device (M10a).
 *
 * **It keeps `boards.ts`'s vocabulary exactly** — `createBoard`,
 * `addToBoard`, `removeFromBoard`, `reorderBoard`, the same arguments in the
 * same order minus the owner, which the server knows. That is the whole claim
 * of this milestone: the screens M8b built keep working, and the ones M8a built
 * before them, with their backing swapped underneath.
 *
 * **Why hooks and not the store's plain functions.** A device store could be
 * written to synchronously from anywhere; a server cannot. Every operation is
 * now a request with three outcomes — in flight, landed, failed — and the
 * component needs the first and third as much as the second. `ux-33` is exactly
 * that: the heart fills immediately and un-fills if the write is refused, which
 * was deferred at M8a because nothing could fail.
 *
 * **One query key, `["boards"]`, holding the whole list.** Every mutation
 * updates it optimistically and rolls it back on failure, and the server's
 * answer replaces it on success — so the order a reader sees is always one the
 * server has agreed to, and a board's `updatedAt` never has to be guessed on
 * the client.
 */

const BOARDS_KEY = ["boards"] as const;

/**
 * How long a reorder waits for the next step before it is sent.
 *
 * Long enough to cover held arrow keys and a dragged pointer — both of which
 * fire far faster than this — and short enough that a reader who drops and
 * immediately closes the tab has their move recorded. Measured against nothing:
 * it is an input-collapsing window, not a guess about a machine's speed.
 */
const COMMIT_AFTER_MS = 400;

/**
 * **A collection is fetched once and then invalidated deliberately**, never
 * polled or refetched on mount.
 *
 * The default `staleTime` of 0 is what made this necessary rather than tidy:
 * the save popover and the board covers both read it, and a stale query refetches
 * on every mount. `use-liked.ts` carries the measurement — the same default cost
 * the feed's own store overrides for the same reason.
 *
 * Correctness does not depend on the window: every mutation here invalidates
 * this key in `onSettled`, so the list is refreshed exactly when it changes.
 */
const COLLECTION_QUERY = {
  staleTime: 5 * 60_000,
  refetchOnMount: false,
  refetchOnWindowFocus: false,
} as const;

/** `null` when there is no account, which `ux-17` renders as an invitation. */
export const useBoards = () => {
  /**
   * **Not asked at all until Clerk says there is a session**, so a signed-out
   * reader's feed makes no request and logs no `401`.
   *
   * **This was a cookie hint, and `useAuth()` is strictly better.**
   * `session-hint.ts` read for the presence of `__client_uat`, could not verify
   * it, and was wrong twice in one day: it read `__clerk_db_jwt` at first, which
   * exists for *anonymous* visitors on a development instance, and a stale
   * non-zero value then made the header claim a session that had ended. The
   * provider is global now, so this is Clerk's own answer.
   *
   * `isSignedIn` is `undefined` until `isLoaded`, so the query stays disabled
   * through the first render — which is also what keeps a prerendered page from
   * depending on a reader's session. The server still gates every answer;
   * `requireOwner()` is the authorization, not this.
   */
  const { isSignedIn } = useAuth();
  const enabled = isSignedIn === true;

  const query = useQuery({
    ...COLLECTION_QUERY,
    enabled,
    queryKey: BOARDS_KEY,
    queryFn: async ({ signal }) => {
      const body = await readCollection<{ boards: Board[] }>(
        BOARDS_ENDPOINT,
        signal,
      );
      return body === SIGNED_OUT ? null : body.boards;
    },
  });

  /**
   * Every pin on any board, as one `Set`.
   *
   * **For the Save control's own label**, which says "Saved" once an artwork is
   * on a board (Boyan, 9 December: *"after we save to board, there is no news to
   * indicate we successfully saved"*).
   *
   * **It is built once per *hook instance*, not once per list** — an earlier
   * version of this comment claimed the latter, and a review corrected it. Every
   * tile calls `useBoards()`, so on a wall of forty this `Set` is built forty
   * times. What it buys is still real and is the reason the likes list has one
   * too: each `isSaved` call is then O(1) instead of scanning every board's
   * `pinIds`, and `isSaved` is called far more often than the boards change.
   * Hoisting the `Set` into the query's `select` would build it once, and is
   * worth doing if a wall ever profiles badly here; it does not today.
   */
  const savedPins = useMemo(() => {
    const boards = query.data;
    if (!boards) return null;
    return new Set(boards.flatMap((board) => board.pinIds));
  }, [query.data]);

  return {
    /** The reader's boards, or `null` when signed out. */
    boards: query.data ?? null,
    /**
     * Whether this artwork is on *any* board.
     *
     * `false` rather than `null` when unknown, for the reason `useLiked`'s
     * `isLiked` gives: the server has no cookie and the hydrating client may, so
     * an "unknown" that renders differently is a mismatch on every tile.
     */
    isSaved: (pinId: string) => savedPins?.has(pinId) ?? false,
    /**
     * True only before the first answer; a refetch is not a loading state.
     *
     * **`enabled &&` is load-bearing**: a *disabled* query reports `isPending`
     * for ever, so without it a signed-out reader saw a blank `/boards` and
     * `ux-17`'s panel never rendered. A review caught it; `use-liked.ts` carries
     * the same note.
     */
    isLoading: enabled && query.isPending,
    /** Set when the request failed — not when there is simply no account. */
    error: query.error,
    /** Ask again, for the retry on `ux-15`'s panel. */
    reload: () => query.refetch(),
  };
};

/**
 * Every write, each one optimistic.
 *
 * The three callbacks are the same shape every time, so the comment lives here
 * once: `onMutate` writes the expected result into the cache and returns the
 * previous list, `onError` puts that list back, and `onSettled` asks the server
 * for the truth. The *rollback* is the part `ux-33` is about; the invalidation
 * is what stops an optimistic guess becoming the cache's permanent idea of the
 * order.
 */
export const useBoardActions = () => {
  const client = useQueryClient();

  /** The reorder gesture in progress, if any. See `reorderBoard`. */
  const pendingMove = useRef<{
    boardId: string;
    pinId: string;
    from: number;
    timer: number;
  } | null>(null);

  /**
   * A mutation whose optimistic step edits the cached list in place.
   *
   * Named `use…` because it calls `useMutation`, which `rules-of-hooks`
   * requires and which is honest: it is a hook, used an unconditional six times
   * below in a fixed order.
   */
  const useOptimisticWrite = <Input>(
    run: (input: Input) => Promise<unknown>,
    expect: (boards: Board[], input: Input) => Board[],
  ) => {
    const mutation = useMutation({
      mutationFn: run,
      onMutate: async (input: Input) => {
        await client.cancelQueries({ queryKey: BOARDS_KEY });
        const previous = client.getQueryData<Board[] | null>(BOARDS_KEY);
        if (previous) {
          client.setQueryData<Board[]>(BOARDS_KEY, expect(previous, input));
        }
      },
      onError: () => {
        /**
         * **Refetch rather than restore a snapshot.**
         *
         * This used to put `context.previous` back, which a review showed is
         * wrong when writes overlap: the snapshot predates any *other* write
         * still in flight, so restoring it briefly erases that one too. The
         * invalidate in `onSettled` already reconciles with the server, and
         * asking again is the only answer that is right whatever else is
         * happening.
         *
         * The cost is that a refused board write reverts a fraction of a second
         * later than a snapshot would. `ux-33`'s instant rollback is about the
         * *heart*, which is a single boolean on one id — `use-liked.ts` keeps a
         * precise rollback for exactly that reason.
         */
        void client.invalidateQueries({ queryKey: BOARDS_KEY });
      },
      onSettled: () => client.invalidateQueries({ queryKey: BOARDS_KEY }),
    });

    /**
     * The same write with **no optimistic step**, for the reorder's commit.
     *
     * A second `useMutation` rather than a flag, because `mutateAsync` on the
     * one above runs its `onMutate` — so `expect` would be applied on top of a
     * cache that already holds the result, and the photograph would travel
     * twice as far as the reader dragged it. Found while writing the comment
     * that claimed otherwise.
     *
     * It keeps the invalidate, which is what reconciles the previews with
     * whatever the server actually did.
     */
    const sendOnly = useMutation({
      mutationFn: run,
      onSettled: () => client.invalidateQueries({ queryKey: BOARDS_KEY }),
    });

    return {
      ...mutation,
      /**
       * Apply the optimistic step **without sending anything**.
       *
       * Only the reorder uses it: its gesture fires on every arrow press and
       * every pointer step, so the cache moves each time and one request
       * carries the net move at the end (`reorderBoard` has the reasoning).
       * Nothing else needs it — a save or a rename is one gesture, one write.
       */
      preview: (input: Input) => {
        /*
         * **Cancelled, like `onMutate` does.** Without this an invalidate that
         * lands inside the reorder's commit window refetches over the previewed
         * cache, the photograph snaps back, and the commit then reads the move
         * as a no-op and sends nothing. A review found it.
         */
        void client.cancelQueries({ queryKey: BOARDS_KEY });
        const previous = client.getQueryData<Board[] | null>(BOARDS_KEY);
        if (previous) {
          client.setQueryData<Board[]>(BOARDS_KEY, expect(previous, input));
        }
      },
      /** Send the write, skipping the optimistic step the previews already did. */
      commit: (input: Input) => sendOnly.mutate(input),
      /** The commit path's failure; `error` above belongs to the optimistic one. */
      sendError: sendOnly.error,
    };
  };

  /**
   * Most writes touch a board, which moves it to the front of the grid.
   *
   * **`updatedAt` is deliberately not guessed.** An earlier version stamped
   * `Date.now()` here, which the purity rule rightly refused — an optimistic
   * updater runs during a render the linter can see — and which was the wrong
   * behaviour anyway: the server sets the real time, `onSettled` fetches it,
   * and a guessed one would show "Updated just now" and then jump. Reordering
   * the list is the part a reader sees immediately; the timestamp catches up.
   */
  const touch = (boards: Board[], boardId: string, next?: Partial<Board>) => {
    const found = boards.find((board) => board.id === boardId);
    if (!found) return boards;
    return [
      { ...found, ...next },
      ...boards.filter((board) => board.id !== boardId),
    ];
  };

  /**
   * **The id is minted here, not asked of the caller.**
   *
   * It keeps `boards.ts`'s signature — `createBoard({ name, pinId })` — so the
   * two call sites did not change, and it is what makes `ux-19`'s optimistic
   * step possible at all: the popover draws the board holding the artwork
   * immediately, which needs something to key on before any round trip. The
   * server accepts a client id for exactly this reason; `collections/schema.ts`
   * records the trade.
   */
  const create = useOptimisticWrite<{
    id: string;
    name: string;
    createdAt: number;
    description?: string;
    pinId?: string;
  }>(
    (input) => {
      // The timestamp is for the optimistic row only; the server sets its own.
      const { createdAt, ...body } = input;
      void createdAt;
      return writeCollection(BOARDS_ENDPOINT, "POST", body);
    },
    (boards, input) => [
      {
        id: input.id,
        name: input.name,
        description: input.description ?? "",
        pinIds: input.pinId ? [input.pinId] : [],
        /*
         * The caller's timestamp, taken in its event handler. `touch` explains
         * why the *updaters* never read a clock; a create is the one case with a
         * real time to show, and `0` rendered as "56 years ago".
         */
        updatedAt: input.createdAt,
      },
      ...boards,
    ],
  );

  const edit = useOptimisticWrite<{
    boardId: string;
    name?: string;
    description?: string;
  }>(
    ({ boardId, ...body }) =>
      writeCollection(boardEndpoint(boardId), "PATCH", body),
    (boards, { boardId, name, description }) =>
      touch(boards, boardId, {
        // An empty name keeps the old one, which is the server's rule too — so
        // the optimistic guess must not blank it either.
        ...(name && name.trim().length > 0 ? { name } : {}),
        ...(description === undefined ? {} : { description }),
      }),
  );

  const remove = useOptimisticWrite<{ boardId: string }>(
    ({ boardId }) => writeCollection(boardEndpoint(boardId), "DELETE"),
    (boards, { boardId }) => boards.filter((board) => board.id !== boardId),
  );

  const addItem = useOptimisticWrite<{
    boardId: string;
    pinId: string;
    position?: number;
  }>(
    ({ boardId, pinId, position }) =>
      writeCollection(boardItemsEndpoint(boardId), "POST", { pinId, position }),
    (boards, { boardId, pinId, position }) => {
      const found = boards.find((board) => board.id === boardId);
      // Already there: the server is idempotent and so is the guess, so
      // pressing a board that says "Saved" changes nothing on screen either.
      if (!found || found.pinIds.includes(pinId)) return boards;
      const at = Math.min(Math.max(0, position ?? 0), found.pinIds.length);
      const pinIds = [...found.pinIds];
      pinIds.splice(at, 0, pinId);
      return touch(boards, boardId, { pinIds });
    },
  );

  const removeItem = useOptimisticWrite<{ boardId: string; pinId: string }>(
    ({ boardId, pinId }) =>
      writeCollection<{ board: Board; position: number }>(
        boardItemEndpoint(boardId, pinId),
        "DELETE",
      ),
    (boards, { boardId, pinId }) => {
      const found = boards.find((board) => board.id === boardId);
      if (!found) return boards;
      return touch(boards, boardId, {
        pinIds: found.pinIds.filter((id) => id !== pinId),
      });
    },
  );

  const move = useOptimisticWrite<{
    boardId: string;
    from: number;
    to: number;
  }>(
    ({ boardId, from, to }) =>
      writeCollection(boardItemsEndpoint(boardId), "PATCH", { from, to }),
    (boards, { boardId, from, to }) => {
      const found = boards.find((board) => board.id === boardId);
      if (!found) return boards;
      const pinIds = [...found.pinIds];
      if (from < 0 || to < 0 || from >= pinIds.length || to >= pinIds.length) {
        return boards;
      }
      const [moved] = pinIds.splice(from, 1);
      pinIds.splice(to, 0, moved);
      return touch(boards, boardId, { pinIds });
    },
  );

  /**
   * Send a pending reorder as the net move it ended up being.
   *
   * Shared by the timer and by the pre-emption when a second photograph starts
   * moving, so there is one definition of "what did this gesture amount to".
   *
   * Declared *after* the mutations so it can close over `move` directly: an
   * earlier version put it first and reached the commit through a ref, which
   * React's lint rightly refused — assigning a ref during render is not
   * allowed, and the ordering was the only reason for it.
   */
  const flush = (pending: { boardId: string; pinId: string; from: number }) => {
    const latest = client.getQueryData<Board[] | null>(BOARDS_KEY);
    const at = latest
      ?.find((board) => board.id === pending.boardId)
      ?.pinIds.indexOf(pending.pinId);
    // Ended where it started: nothing to tell the server, and `ux-22`'s Escape
    // cancel lands here too.
    if (at === undefined || at === -1 || at === pending.from) return;
    move.commit({ boardId: pending.boardId, from: pending.from, to: at });
  };

  /**
   * **A gesture the reader walked away from is still sent.**
   *
   * The commit waits up to `COMMIT_AFTER_MS` for the next step, so closing the
   * board — or the tab — inside that window would otherwise drop a move the
   * reader had finished making. The cleanup flushes it; `pagehide` covers the
   * tab, which React's unmount does not run for.
   */
  /**
   * **The latest `flush`, through a ref, so the effect below never re-runs.**
   *
   * `flush` is a new closure every render. Depending on it made the effect
   * re-subscribe every render — and its *cleanup* fire every render, which
   * flushed the pending move immediately and defeated the whole commit window.
   * The linter caught it as a dependency warning; the consequence was worse than
   * the warning sounded.
   */
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });

  useEffect(() => {
    const send = () => {
      const pending = pendingMove.current;
      if (!pending) return;
      window.clearTimeout(pending.timer);
      pendingMove.current = null;
      flushRef.current(pending);
    };
    window.addEventListener("pagehide", send);
    return () => {
      window.removeEventListener("pagehide", send);
      send();
    };
  }, []);

  /*
   * Returned as plain closures, not `useCallback`s. The mutation objects they
   * close over are new on every render, so a `useCallback` keyed on them
   * memoised nothing — it only looked like it did.
   */
  return {
    /** Returns the id it minted, which `ux-19`'s popover needs at once. */
    createBoard: (input: {
      name: string;
      description?: string;
      pinId?: string;
    }) => {
      const id = crypto.randomUUID();
      // Stamped here, in an event handler, where reading the clock is allowed —
      // the optimistic updater runs during render and used `0`, which `ux-21`'s
      // "Updated …" line rendered as "56 years ago" until the server answered.
      create.mutate({ id, createdAt: Date.now(), ...input });
      return id;
    },
    editBoard: (
      boardId: string,
      input: { name?: string; description?: string },
    ) => edit.mutate({ boardId, ...input }),
    deleteBoard: (boardId: string) => remove.mutate({ boardId }),
    addToBoard: (boardId: string, pinId: string, position?: number) =>
      addItem.mutate({ boardId, pinId, position }),
    /**
     * **Fire and forget, like every other write here.**
     *
     * It was `mutateAsync` returning the server's position, for `ux-23`'s undo
     * — and a review found two faults: the one call site discards the answer
     * (it uses its own index, which is the position *on screen* and the one the
     * undo is about), and calling it as a floating promise turned any failure
     * into an unhandled rejection. The server clamps a position the board no
     * longer has, which is the case the two could disagree on.
     */
    removeFromBoard: (boardId: string, pinId: string) =>
      removeItem.mutate({ boardId, pinId }),
    /**
     * **Commit on drop, not on every step.**
     *
     * `useReorder` calls this on each arrow press and on each pointer step,
     * which was free against `localStorage` and is a request per step against a
     * server. So each call moves the *cache* at once — the reader sees the
     * photograph move with their key or their cursor, which is the whole point
     * of the gesture — and the request is collapsed to one carrying the net
     * move.
     *
     * **The net is tracked by the moving photograph, not by indices.** Summing
     * the steps would need every intermediate order to be right; following the
     * id means the commit is simply "where did this one start, where is it
     * now", which is also what the server's `(from, to)` means.
     *
     * **A trailing timer, which this project is otherwise sceptical of.** The
     * e2e specs deliberately hold responses rather than waiting fixed times,
     * because a bet on the machine is a flaky test. This is a different thing:
     * it is collapsing *human input*, where a short idle window is the standard
     * tool and the failure mode is benign — a slow gesture sends two requests
     * instead of one, and the second is still a correct net move from wherever
     * the first left it.
     */
    reorderBoard: (boardId: string, from: number, to: number) => {
      const boards = client.getQueryData<Board[] | null>(BOARDS_KEY);
      const pinId = boards?.find((board) => board.id === boardId)?.pinIds[from];

      // Move the cache now, so the tile follows the gesture.
      move.preview({ boardId, from, to });
      if (!pinId) return;

      const pending = pendingMove.current;
      const continuing =
        pending !== null &&
        pending.boardId === boardId &&
        pending.pinId === pinId;
      if (!continuing) {
        /*
         * **A different photograph started moving: send the last one now.**
         * This used to `clearTimeout` and drop it, which a review showed loses
         * the move entirely — and worse, the next commit's indices were then
         * computed against a cache holding the *unsent* first move, so the
         * server moved the wrong row.
         */
        if (pending) {
          window.clearTimeout(pending.timer);
          flush(pending);
        }
        pendingMove.current = { boardId, pinId, from, timer: 0 };
      }
      const current = pendingMove.current;
      if (!current) return;

      window.clearTimeout(current.timer);
      current.timer = window.setTimeout(() => {
        pendingMove.current = null;
        flush(current);
      }, COMMIT_AFTER_MS);
    },
    /** True while any write is in flight, for a control that should not stack. */
    isWriting:
      create.isPending ||
      edit.isPending ||
      remove.isPending ||
      addItem.isPending ||
      removeItem.isPending ||
      move.isPending,
    /** The last write's failure, for a panel that reports it. */
    /**
     * The last write's failure, for a panel that reports it.
     *
     * `move.sendError`, not `move.error`: the reorder never calls `move.mutate`
     * — it previews and then commits through a second mutation — so the first
     * one's error is permanently undefined. A review found it dead.
     */
    writeError:
      create.error ??
      edit.error ??
      remove.error ??
      addItem.error ??
      removeItem.error ??
      move.sendError,
  };
};
