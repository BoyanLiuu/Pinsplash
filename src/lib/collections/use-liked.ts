"use client";

import { useAuth } from "@clerk/nextjs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { LIKES_ENDPOINT } from "@/lib/collections/endpoints";
import {
  SIGNED_OUT,
  readCollection,
  writeCollection,
} from "@/lib/collections/request";

/**
 * Likes, on the account rather than the device (M10a) — and `ux-33`'s rollback.
 *
 * **This is the screen the optimistic/rollback pattern was drawn for.** M8a
 * deferred it with a reason: against `localStorage` a like could not fail, so a
 * rollback would have been code for a state nothing could reach. It can fail
 * now — no account, no network, an artwork that left the library — so the heart
 * fills the instant it is pressed and un-fills if the server refuses.
 *
 * **One key, `["likes"]`, holding the id list.** A `Set` is derived for the
 * membership test every tile does: forty tiles asking `includes` of an array is
 * the scan `lib/device/store.ts` added `has` to avoid, and the reason survives
 * the move to a server.
 */

const LIKES_KEY = ["likes"] as const;

/**
 * **A collection is fetched once and then invalidated deliberately**, never
 * polled or refetched on mount.
 *
 * The default `staleTime` of 0 is what made this necessary rather than tidy:
 * `LikeButton` renders on every tile, the masonry wall mounts and unmounts
 * tiles continuously as the reader scrolls, and each mount of a stale query
 * refetches — so scrolling the feed produced a request storm that never let the
 * page reach `networkidle`. `hydration-no-shift.spec.ts` timed out on it.
 *
 * Correctness does not depend on the window: every mutation here invalidates
 * this key in `onSettled`, so the list is refreshed exactly when it changes.
 */
const COLLECTION_QUERY = {
  staleTime: 5 * 60_000,
  refetchOnMount: false,
  refetchOnWindowFocus: false,
} as const;

export const useLiked = () => {
  const client = useQueryClient();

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
    queryKey: LIKES_KEY,
    queryFn: async ({ signal }) => {
      const body = await readCollection<{ pinIds: string[] }>(
        LIKES_ENDPOINT,
        signal,
      );
      return body === SIGNED_OUT ? null : body.pinIds;
    },
  });

  const toggle = useMutation({
    mutationFn: (pinId: string) =>
      writeCollection<{ liked: boolean }>(LIKES_ENDPOINT, "POST", { pinId }),

    onMutate: async (pinId: string) => {
      await client.cancelQueries({ queryKey: LIKES_KEY });
      const previous = client.getQueryData<string[] | null>(LIKES_KEY);

      /**
       * **Newest first, because `/likes` is in that order** (`ux-27`) — and the
       * server orders by `created_at DESC`, so an optimistic like must go to the
       * front or the wall would reshuffle when the real answer landed.
       */
      if (previous) {
        client.setQueryData<string[]>(
          LIKES_KEY,
          previous.includes(pinId)
            ? previous.filter((id) => id !== pinId)
            : [pinId, ...previous],
        );
      }
      return { previous };
    },

    onError: (_error, _pinId, context) => {
      /**
       * **The rollback `ux-33` is named for.** Without it a heart stays filled
       * on an artwork the server never recorded, and the reader finds out on
       * their next visit to `/likes` — which is the worst possible moment and
       * the least explicable.
       */
      if (context?.previous !== undefined) {
        client.setQueryData(LIKES_KEY, context.previous);
      }
    },

    onSettled: () => client.invalidateQueries({ queryKey: LIKES_KEY }),
  });

  /**
   * Membership, as a `Set` built once per list rather than per tile.
   *
   * `null` while signed out *and* while the first request is in flight, which
   * is deliberate: an unfilled heart is the honest answer to "we do not know
   * yet", and the alternative — assuming not-liked — would flash every liked
   * heart off and on for a returning reader.
   */
  const likedIds = query.data ?? null;
  /**
   * **Memoised on the list, because this hook runs on every tile.** Forty
   * mounted `LikeButton`s each calling `useLiked` would otherwise build forty
   * `Set`s of the reader's whole liked list on every render of the wall — which
   * is the scan `has` was added to `lib/device/store.ts` to avoid, reintroduced
   * one level up.
   */
  const liked = useMemo(
    () => (likedIds === null ? null : new Set(likedIds)),
    [likedIds],
  );

  return {
    /** The ids, newest first, or `null` when signed out. */
    likedIds,
    /**
     * **`false`, not `null`, when there is no account** — and that is a change
     * of mind worth recording.
     *
     * The first version returned `null` for "no session" and `LikeButton`
     * rendered nothing for it, which emptied the tile's whole hover layer for
     * every anonymous reader: `ux-1` shows a heart and a Save on every tile, and
     * both now need an account. A control that vanishes is a worse answer than
     * one that invites.
     *
     * So an unknown reader's heart is simply unfilled, and pressing it opens the
     * gate (`signedOut` below). `null` is still returned while the *first*
     * request for a signed-in reader is in flight, where rendering "not liked"
     * would flash every filled heart off and on.
     */
    /**
     * **Never `null`, and that is a hydration fix as much as a product one.**
     *
     * It used to return `null` for "not known yet" and `LikeButton` rendered
     * nothing for it — which a review showed is a hydration mismatch on every
     * tile: the server has no cookie, so it renders a heart, and the hydrating
     * client with a session returns `null` and renders none. `useState` does not
     * help, because its initialiser runs during hydration too.
     *
     * So an unknown reader's heart is unfilled, on the server and on the client,
     * and it *fills* when the list arrives. The earlier worry was the reverse —
     * filled hearts flashing off — which this ordering cannot produce.
     */
    isLiked: (pinId: string) => liked?.has(pinId) ?? false,
    /** True when there is no session to act with, so a press needs the gate. */
    signedOut: !enabled,
    toggleLiked: (pinId: string) => toggle.mutate(pinId),
    /**
     * **`enabled &&`, because a disabled query is `isPending` for ever.**
     * Verified against query-core: without this a signed-out reader's `/likes`
     * reported "still loading" permanently and `ux-17`'s panel — the whole point
     * of knowing they are signed out — was unreachable behind a blank page.
     */
    isLoading: enabled && query.isPending,
    /**
     * **The failed *read*, and deliberately not the failed write.**
     *
     * This was `toggle.error ?? query.error`, with a comment about "a refused
     * write, for the control that should say so" — and no control said so:
     * `like-button.tsx` does not read `error` at all. The only consumer is
     * `likes-view.tsx`, which renders a full-page dead end, so one heart press
     * failing anywhere in the app replaced the reader's entire likes wall with
     * an error screen — and a mutation's `error` persists until it is reset, so
     * it never cleared.
     *
     * A failed press already answers itself: the optimistic fill rolls back
     * under the reader's cursor. What `likes-view.tsx` needs to know is whether
     * *this list* could be fetched, which is `query.error` alone.
     */
    error: query.error,
    /** Re-fetch the list, for the error state's retry. */
    reload: () => query.refetch(),
  };
};
