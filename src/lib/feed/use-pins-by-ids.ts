"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import {
  FEED_QUERY_OPTIONS,
  feedKey,
  feedPageUrl,
  fetchFeedPage,
} from "@/lib/feed/fetch-page";
import { MAX_PAGE_SIZE } from "@/lib/feed/page-limits";
import type { Pin } from "@/lib/feed/pin";
import { useUploads } from "@/lib/uploads/session";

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
  /**
   * This session's uploads, which the server cannot resolve (M8c).
   *
   * **Because an id list can hold one.** An upload is a `Pin`, so it can be
   * liked, put on a board and recorded as viewed — and then every one of those
   * pages asked `/api/feed?kind=ids` for it and got nothing back. A review
   * found the result: a filled heart in the feed and "Nothing liked yet" on
   * `/likes`; a board saying "1 photo" with an empty wall.
   *
   * Resolved here rather than in each of those four screens, because this hook
   * is already the one place that turns ids into pins. When the service
   * arrives, uploads come back from the server like everything else and this
   * falls away.
   */
  const uploads = useUploads();

  /**
   * The request's own list: deduplicated, sorted, and minus anything this
   * session already holds locally.
   *
   * **Filtered by what the session store has, not by the id's prefix.** It used
   * to drop every `upload:` id, which was right when an upload existed only in
   * a tab. Since M11a an upload is a row like any other, so the prefix filter
   * silently excluded persisted uploads from every id lookup — a liked or
   * boarded upload would stop resolving after a reload and simply vanish from
   * `/likes` and from its board. A review caught it as pre-existing code that
   * this milestone made live.
   *
   * Asking the store is the question that was always meant: *do I already have
   * this one locally?* A session pin needs no request; a persisted row does.
   */
  const localIds = useMemo(
    () => new Set((uploads ?? []).map((pin) => pin.id)),
    [uploads],
  );

  const wanted = useMemo(
    () =>
      ids === null
        ? null
        : [...new Set(ids)].filter((id) => !localIds.has(id)).sort(),
    [ids, localIds],
  );

  // A primitive, because a key built from an array is a new identity on every
  // render and this one makes requests (`rerender-dependencies`).
  const key = wanted === null ? null : wanted.join(",");

  const query = useQuery({
    queryKey: feedKey({ kind: "ids", ids: wanted ?? [] }),
    enabled: key !== null && key !== "",
    ...FEED_QUERY_OPTIONS,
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
    // Session uploads last, so they win for their own ids — nothing else can
    // claim them, but the intent is explicit rather than incidental.
    for (const upload of uploads ?? []) map.set(upload.id, upload);
    return map;
  }, [query.data, uploads]);

  const resolve = useCallback(
    (order: readonly string[]): Pin[] =>
      order
        .map((id) => byId.get(id))
        .filter((pin): pin is Pin => pin !== undefined),
    [byId],
  );

  /**
   * Is there still something to wait for?
   *
   * **Not `query.data === undefined`**, which is what callers asked before and
   * which is wrong in two directions now: a list of nothing but uploads never
   * makes a request, so `data` stays undefined for ever and the page sits on
   * "Loading"; and a list with no ids at all is not loading either.
   */
  const pending =
    wanted !== null && wanted.length > 0 && query.data === undefined;

  return { query, resolve, pending };
};
