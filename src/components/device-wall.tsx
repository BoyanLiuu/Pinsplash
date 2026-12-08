"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import { FeedError, FeedLoading } from "@/components/feed-status";
import { Masonry } from "@/components/masonry";
import { TextPanel } from "@/components/text-panel";
import { Button } from "@/components/ui/button";
import type { DeviceStore } from "@/lib/device/store";
import {
  RETRY_BASE_DELAY_MS,
  feedKey,
  feedPageUrl,
  fetchFeedPage,
  shouldRetryFeed,
} from "@/lib/feed/fetch-page";
import { MAX_PAGE_SIZE } from "@/lib/feed/page-limits";
import { computeFirstPaint } from "@/lib/masonry/first-paint";

/**
 * A wall of whichever pins a device-local list names (`ux-27`, `ux-28`).
 *
 * **One component for likes and for history**, because the pages differ only in
 * their store and their copy. What they share is the awkward part: the list
 * lives in local storage, so the *server* cannot know which images to render —
 * and the order is the list's, not the feed's.
 *
 * **It asks for the pins by id rather than being handed the library.** The first
 * version took the whole library as a prop so the client could pick from it, and
 * it measured badly: `likes.html` came to 273 KB raw against 147 KB for the home
 * page, which actually paints forty tiles. Now the page ships no pins at all and
 * the browser fetches the few it needs (`kind=ids`) — 26 KB — which is also the
 * shape M10 keeps.
 */

/** Only the read side; nothing here writes. */
type IdStore = Pick<
  DeviceStore<string>,
  "subscribe" | "snapshot" | "serverSnapshot"
>;

export const DeviceWall = ({
  store,
  label,
  empty,
  action,
}: {
  store: IdStore;
  /** The list's accessible name. */
  label: string;
  /** What to say when there is nothing yet. */
  empty: { title: string; body: string };
  /** An optional control above the wall, e.g. Clear. */
  action?: React.ReactNode;
}) => {
  const live = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.serverSnapshot,
  );

  /**
   * The ids as of arrival.
   *
   * A `useState` initialiser, which runs once on the first *client* render —
   * before any effect, and so before anything can have written to the store. A
   * ref assigned during render is what React's lint rejects, and an effect would
   * already be a frame late.
   */
  const [arrived] = useState<string[] | null>(() =>
    typeof window === "undefined" ? null : store.snapshot(),
  );

  /**
   * **Membership follows the store; the order is the one the reader arrived
   * with.**
   *
   * The order is frozen because *opening a photograph writes to these very
   * stores* — recently-viewed by definition, and likes through the related wall
   * inside the overlay. A wall that re-sorted itself live would reflow under the
   * overlay the reader is looking at, and closing it would then scroll-jump to
   * wherever their tile had moved.
   *
   * An earlier version made this a `live | on-arrival` prop and used `live` on
   * `/likes`. A review pointed out the two modes differed only in whether a
   * *newly added* pin appeared without a navigation — membership already
   * followed the store in both — so `live` bought nothing but the reflow its own
   * comment warned about. One rule, no prop.
   *
   * **Stable order, not a frozen list**, which is the second thing a review
   * caught: intersecting with `arrived` alone follows membership *downward*
   * only, so anything added while the page is open would be dropped until a
   * reload. Arrivals go on the end instead, where they move nothing the reader
   * is looking at.
   *
   * Honestly: I could not reach the bug. The only flow that adds an id while
   * one of these pages is open is clicking through the overlay's related wall,
   * and that second navigation remounts this component, which recomputes
   * `arrived`. A test for it passed against the frozen version too, so it was
   * deleted rather than kept as decoration. The fix stays because it costs a
   * line and the frozen form is wrong on its own terms — measured separately:
   * opening a tile *from* `/history` does move the store's head while the wall's
   * order holds, which is the behaviour this whole paragraph exists for.
   */
  const ids =
    live === null
      ? null
      : [
          ...(arrived ?? live).filter((id) => live.includes(id)),
          ...live.filter((id) => !(arrived ?? live).includes(id)),
        ];

  /**
   * The ids as one string, which the query is keyed on.
   *
   * A primitive, because a key built from an array is a new identity every
   * render and this one makes a request (`rerender-dependencies`).
   */
  const key = ids === null ? null : ids.join(",");

  /**
   * Through TanStack Query and `fetchFeedPage`, not a hand-rolled `fetch`.
   *
   * The first version did roll its own, and a review found three faults that the
   * shared path already had right:
   *
   * 1. **It asked for `size: ids.length`.** `schema.ts` caps `size` at
   *    `MAX_PAGE_SIZE` and *rejects* anything larger rather than clamping, and
   *    likes are deliberately uncapped — so the 51st like turned this page into
   *    a 400 and a blank wall under a heading. Reproduced exactly: 50 likes gave
   *    50 tiles, 51 gave none, silently. It now pages through the cursor like
   *    every other feed.
   * 2. **It cast the response** rather than checking it. `readPage` inside
   *    `fetchFeedPage` validates every pin's `width`, `height`, `images` and
   *    attribution precisely because those are what `computeFirstPaint` and
   *    `Masonry` divide by — "a blank wall, a long way from the cause".
   * 3. **A failed request was permanent.** The `catch` swallowed it, so the page
   *    rendered nothing forever with no error and no retry — while the feed's
   *    own policy (two retries, 300 ms doubling) and `FeedError` sat unused one
   *    import away.
   *
   * **The ids are chunked, not just the page size**, which is the third fault —
   * found by measuring the first fix rather than by reading it. Sending all N
   * ids on every request while asking for fifty wastes the uplink and, worse,
   * walks into a wall: at **528 likes the URL crosses Node's 16 KB header cap**
   * and the request 431s, which is a 4xx, which `shouldRetryFeed` correctly
   * treats as permanent — a Retry button that can never succeed, on a list
   * deliberately left uncapped. Fifty ids per request keeps every URL at about
   * 1.6 KB whatever N is, and the chunks go in parallel: measured at 207 likes,
   * 24,405 → 5,001 bytes of request URLs and 15.9 → 9.3 ms locally, where on a
   * real network it is one round of RTTs instead of five in series.
   *
   * No cursor is needed once the ids are chunked: a chunk asks for exactly as
   * many pins as it names, so `getFeedPage` can never have more to give.
   */
  const pages = useQuery({
    queryKey: feedKey({ kind: "ids", ids: ids ?? [] }),
    enabled: key !== null && key !== "",
    staleTime: Infinity,
    retry: shouldRetryFeed,
    retryDelay: (attempt) => RETRY_BASE_DELAY_MS * 2 ** attempt,
    queryFn: async ({ signal }) => {
      const wanted = (key ?? "").split(",");
      const chunks: string[][] = [];
      for (let at = 0; at < wanted.length; at += MAX_PAGE_SIZE) {
        chunks.push(wanted.slice(at, at + MAX_PAGE_SIZE));
      }

      const pages = await Promise.all(
        chunks.map((chunk) =>
          fetchFeedPage(
            feedPageUrl({ kind: "ids", ids: chunk }, null, chunk.length),
            signal,
          ),
        ),
      );

      // Concatenated in chunk order, which is the reader's order: the service
      // ranks `ids` by the position the caller gave, so each chunk is already
      // internally ordered and the chunks were cut in sequence.
      return pages.flatMap((page) => page.pins);
    },
  });

  // "No ids" means "no pins", with nothing to ask anyone — derived rather than
  // fetched, which keeps the empty case out of the query's states entirely.
  const pins = ids === null ? null : ids.length === 0 ? [] : pages.data;

  if (pages.isError) return <FeedError onRetry={() => void pages.refetch()} />;

  // Not known yet: the device has not been read, or the pins have not arrived.
  // Rendering the empty state here would flash "nothing liked yet" at a reader
  // who has likes.
  if (pins === null) return null;
  if (pins === undefined) return <FeedLoading />;

  if (pins.length === 0) {
    return (
      <TextPanel>
        {/**
         * **Focusable, and focused when the wall empties.** The control that
         * empties this list is *inside* what it removes — the last heart on
         * `/likes`, or Clear beside a one-item history — so activating it
         * unmounts the element that had focus and drops focus to `<body>`. That
         * is the failure `focus-kept.spec.ts` exists to prevent.
         */}
        <EmptyFocus />
        <h2
          className="text-lg font-semibold"
          id="device-wall-empty"
          tabIndex={-1}
        >
          {empty.title}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{empty.body}</p>
        <div className="mt-4 flex items-center gap-3">
          <Button asChild variant="link" className="px-0">
            <Link href="/">Back to the feed</Link>
          </Button>
          {/* **Also here**, not only beside a non-empty wall: a history whose
              ids no longer resolve in the library would otherwise show the empty
              state with no way to clear the stored list. */}
          {action}
        </div>
      </TextPanel>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between pb-4">
        <p className="text-sm text-muted-foreground">
          {pins.length === 1 ? "1 photo" : `${pins.length} photos`}
        </p>
        {action}
      </div>
      <Masonry
        pins={pins}
        paint={computeFirstPaint(pins)}
        containerRef={null}
        setSize={pins.length}
        label={label}
        wall="feed"
      />
    </>
  );
};

/**
 * Move focus to the empty state, once, when it appears.
 *
 * Only if focus has been *lost* — `document.body` — so a reader who arrived by
 * link or by Tab is not yanked. Its own component, so the effect mounts with the
 * empty branch and needs no condition of its own.
 */
const EmptyFocus = () => {
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    document.getElementById("device-wall-empty")?.focus();
  }, []);

  return null;
};
