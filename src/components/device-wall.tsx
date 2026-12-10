"use client";

import { useEffect, useState } from "react";

import { FeedError, FeedLoading } from "@/components/feed-status";
import { Masonry } from "@/components/masonry";
import { RememberOpenedFrom } from "@/components/remember-opened-from";
import { DeadEnd } from "@/components/text-panel";
import { artworkCount } from "@/lib/format/counts";
import { usePinsByIds } from "@/lib/feed/use-pins-by-ids";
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

export const DeviceWall = ({
  live,
  label,
  empty,
  action,
}: {
  /**
   * The ids to show, or `null` while they are not known.
   *
   * **A list, not a store, since M10a.** It used to take the device store
   * itself, which was right while both callers had one — and wrong the moment
   * likes moved onto the account: `/likes` now gets its ids from a server query
   * and `/history` still reads `localStorage`. The component never cared where
   * they came from, only that the order must not reflow, so the prop became the
   * thing it actually uses.
   */
  live: string[] | null;
  /** The list's accessible name. */
  label: string;
  /** What to say when there is nothing yet. */
  empty: { title: string; body: string };
  /** An optional control above the wall, e.g. Clear. */
  action?: React.ReactNode;
}) => {
  /**
   * The ids as of arrival.
   *
   * **Captured the first time `live` is known, which is a frame later than it
   * used to be.** With a device store the list was readable synchronously in a
   * `useState` initialiser; a server-backed one starts as `null` and arrives
   * afterwards, so freezing the initial value would freeze `null` — and the
   * fallback below would then follow `live` and reflow, which is the behaviour
   * the whole paragraph after this exists to prevent.
   *
   * The effect runs once per non-null transition and never again, because it
   * writes only while `arrived` is still null. The frame of delay costs nothing
   * visible: the wall renders its loading state until the pins themselves
   * arrive, which is strictly later.
   */
  const [arrived, setArrived] = useState<string[] | null>(null);
  // Set during render, not in an effect: React documents this for exactly the
  // "remember the first value a prop had" case, and it re-renders before
  // committing rather than cascading — which is what the lint rule about
  // `setState` in an effect is there to stop.
  if (arrived === null && live !== null) setArrived(live);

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
   * The pins themselves, through the shared by-id client.
   *
   * `usePinsByIds` carries what three reviews put there — chunked ids in
   * parallel, no cursor, validation, a set-shaped query key — and M8b's board
   * covers and board wall need all of it too, which is why it is a hook rather
   * than a `useQuery` inline.
   *
   * **`resolve`, not `query.data`.** The hook sorts the ids for the request so
   * that a re-ordered list is not a new cache key, which means the response is
   * in *its* order and not this wall's. This version read `data` directly and
   * happened to be right only because the request used to carry the ids in list
   * order — the kind of agreement that holds until someone changes the other
   * side.
   */
  const { query, resolve, pending } = usePinsByIds(ids);

  // "No ids" means "no pins", with nothing to ask anyone — derived rather than
  // fetched, which keeps the empty case out of the query's states entirely.
  // `pending` rather than `query.data === undefined`: a list of nothing but
  // session uploads makes no request at all, so the raw query state would
  // leave this page loading for ever (M8c).
  const pins =
    ids === null
      ? null
      : ids.length === 0
        ? []
        : pending
          ? undefined
          : resolve(ids);

  if (query.isError) return <FeedError onRetry={() => void query.refetch()} />;

  // Not known yet: the device has not been read, or the pins have not arrived.
  // Rendering the empty state here would flash "nothing liked yet" at a reader
  // who has likes.
  if (pins === null) return null;
  if (pins === undefined) return <FeedLoading />;

  if (pins.length === 0) {
    return (
      <>
        {/**
         * **Focus the heading when the wall empties.** The control that empties
         * this list is *inside* what it removes — the last heart on `/likes`, or
         * Clear beside a one-item history — so activating it unmounts the
         * element that had focus and drops focus to `<body>`. That is the
         * failure `focus-kept.spec.ts` exists to prevent, and `headingId` below
         * is what gives it something to aim at.
         */}
        <EmptyFocus />
        {/**
         * `DeadEnd`, not a fourth copy of its markup. This branch was the
         * heading, the paragraph and the action row written out by hand — the
         * exact duplication `text-panel.tsx` exists to stop, and a review found
         * it in the same batch that converted the boards grid.
         *
         * **No "Back to the feed"** (Boyan, 8 December 2026): the rail is on
         * screen with Home in it, so a second way home earns nothing — which is
         * why `href` is omitted. The action stays, and it is here as well as
         * beside a non-empty wall, because a history whose ids no longer resolve
         * would otherwise show this state with no way to clear the stored list.
         */}
        <DeadEnd
          title={empty.title}
          body={empty.body}
          headingId="device-wall-empty"
        >
          {action}
        </DeadEnd>
      </>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between pb-4">
        <p className="text-sm text-muted-foreground">
          {artworkCount(pins.length)}
        </p>
        {action}
      </div>
      <RememberOpenedFrom pins={pins}>
        <Masonry
          pins={pins}
          paint={computeFirstPaint(pins)}
          containerRef={null}
          setSize={pins.length}
          label={label}
          wall="feed"
        />
      </RememberOpenedFrom>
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
