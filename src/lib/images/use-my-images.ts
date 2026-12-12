"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { SIGNED_OUT, readCollection } from "@/lib/collections/request";

/**
 * Which pins on screen are this reader's own uploads (M11a).
 *
 * **This is what the Delete control is drawn from.** Nothing else in the app can
 * tell: after a reload M8c's session store is empty, and an upload is one row in
 * the feed like any other. The feed payload cannot answer either —
 * `/api/feed` is `public, s-maxage=3600`, edge-cached and identical for every
 * visitor, so an owner column there would publish Clerk user ids to anyone who
 * curls it.
 *
 * **It decides what to draw, never what is allowed.** `DELETE` re-reads
 * `owner_id` from the row and ignores whatever this answered. The same split
 * `account-menu.tsx` has with `requireOwner()` — and the reason a forged answer
 * here buys a button that then fails rather than an unauthorised delete.
 *
 * Built in the shape of `use-boards.ts`, deliberately: `useAuth()`-gated so a
 * signed-out reader asks for nothing, `SIGNED_OUT` treated as an answer rather
 * than an error, the same staleness settings, and a `Set` memoised on the list
 * so the forty tiles that call `isMine` do an O(1) lookup each.
 */
const MY_IMAGES_KEY = ["my-images"] as const;

export const useMyImages = () => {
  /**
   * Clerk's own answer, not the cookie hint `session-hint.ts` used to supply —
   * the provider has been global since M10c, so there is nothing left to guess.
   * `isSignedIn` is `undefined` until loaded, which keeps the query disabled
   * through the first render and keeps a prerendered page independent of any
   * reader's session.
   */
  const { isSignedIn } = useAuth();
  const enabled = isSignedIn === true;

  const query = useQuery({
    enabled,
    queryKey: MY_IMAGES_KEY,
    staleTime: 5 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const body = await readCollection<{ pinIds: string[] }>(
        "/api/images/mine",
        signal,
      );
      return body === SIGNED_OUT ? null : body.pinIds;
    },
  });

  const mine = useMemo(
    () => (query.data ? new Set(query.data) : null),
    [query.data],
  );

  return {
    /**
     * **`false` for unknown, never `null`.** The same hydration lesson
     * `use-liked.ts` records: a third state meant the server drew one thing and
     * the hydrating client drew another. Here it also means the Delete control
     * is *absent* until ownership is known, rather than flickering in — which
     * is what M11b's plan asks for.
     */
    isMine: (pinId: string) => mine?.has(pinId) ?? false,
    isLoading: enabled && query.isPending,
    reload: () => query.refetch(),
  };
};
