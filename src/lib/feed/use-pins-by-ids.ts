"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import {
  RETRY_BASE_DELAY_MS,
  feedKey,
  feedPageUrl,
  fetchFeedPage,
  shouldRetryFeed,
} from "@/lib/feed/fetch-page";
import { MAX_PAGE_SIZE } from "@/lib/feed/page-limits";
import type { Pin } from "@/lib/feed/pin";

/**
 * The pins a device-local list names, fetched by id and read back in any order.
 *
 * **One client for every screen that reads a device list.** M8a wrote this
 * inside `device-wall.tsx`; M8b needed the same thing for board covers and for a
 * board's own wall, and a review had already found three faults in the
 * hand-rolled version it replaced — so the fourth caller got the extraction
 * rather than a fourth copy.
 *
 * What it carries, each of which was a measured bug:
 *
 * - **Chunked ids, run in parallel.** Asking for `size: ids.length` is a 400
 *   above `MAX_PAGE_SIZE`, and carrying all N ids per request crosses Node's
 *   16 KB header cap at about 528 ids — a 431, which is a 4xx, which the retry
 *   policy correctly treats as permanent. Fifty ids per URL keeps every request
 *   near 1.6 KB whatever N is.
 * - **No cursor**, because a chunk asks for exactly as many pins as it names, so
 *   the service can never have more to give.
 * - **Through `fetchFeedPage`**, which validates every pin's `width`, `height`
 *   and `images` — the values the layout divides by.
 * - **Keyed on the sorted *set*, not the caller's order.** A board reordered or
 *   a liked list re-sorted is not a different set of photographs, so keying on
 *   the sequence would refetch every pin on every arrow press. Two callers
 *   worked this out separately and a third did not, which is why it moved in
 *   here: the rule now lives in code rather than in three comments.
 * - **`resolve` puts them back in the caller's order** and drops the ids the
 *   library no longer has, which is the rule every wall in this app follows for
 *   a missing id. It was the same seven lines in two files.
 */
export const usePinsByIds = (ids: readonly string[] | null) => {
  /** The request's own list: deduplicated and sorted, so it is a set. */
  const wanted = useMemo(
    () => (ids === null ? null : [...new Set(ids)].sort()),
    [ids],
  );

  // A primitive, because a key built from an array is a new identity on every
  // render and this one makes requests (`rerender-dependencies`).
  const key = wanted === null ? null : wanted.join(",");

  const query = useQuery({
    queryKey: feedKey({ kind: "ids", ids: wanted ?? [] }),
    enabled: key !== null && key !== "",
    staleTime: Infinity,
    retry: shouldRetryFeed,
    retryDelay: (attempt) => RETRY_BASE_DELAY_MS * 2 ** attempt,
    queryFn: async ({ signal }) => {
      const list = (key ?? "").split(",");
      const chunks: string[][] = [];
      for (let at = 0; at < list.length; at += MAX_PAGE_SIZE) {
        chunks.push(list.slice(at, at + MAX_PAGE_SIZE));
      }

      const pages = await Promise.all(
        chunks.map((chunk) =>
          fetchFeedPage(
            feedPageUrl({ kind: "ids", ids: chunk }, null, chunk.length),
            signal,
          ),
        ),
      );

      return pages.flatMap((page) => page.pins);
    },
  });

  const byId = useMemo(() => {
    const map = new Map<string, Pin>();
    for (const pin of query.data ?? []) map.set(pin.id, pin);
    return map;
  }, [query.data]);

  const resolve = useCallback(
    (order: readonly string[]): Pin[] =>
      order
        .map((id) => byId.get(id))
        .filter((pin): pin is Pin => pin !== undefined),
    [byId],
  );

  return { query, resolve };
};
