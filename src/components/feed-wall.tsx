"use client";

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { FeedEnd, FeedError, FeedLoading } from "@/components/feed-status";
import { feedKey } from "@/lib/feed/fetch-page";
import { Masonry } from "@/components/masonry";
import { RememberOpenedFrom } from "@/components/remember-opened-from";
import {
  connectionHint,
  prefetchViewports,
} from "@/lib/feed/prefetch-distance";
import type { Pin } from "@/lib/feed/pin";
import { belongsInFeed } from "@/lib/feed/upload-placement";
import { useUploads } from "@/lib/uploads/session";
import type { FeedQuery } from "@/lib/feed/schema";
import { useFeed } from "@/lib/feed/store";

import { computeFirstPaint } from "@/lib/masonry/first-paint";
import { mountedIndices } from "@/lib/masonry/find-window";
import { useColumnCount } from "@/lib/masonry/use-column-count";
import { useFocusedIndex } from "@/lib/masonry/use-focused-index";
import { useResizeAnchor } from "@/lib/masonry/use-resize-anchor";
import { useTabTraversal } from "@/lib/masonry/use-tab-traversal";
import { useWindowRange } from "@/lib/masonry/use-window-range";
import type { FeedPage } from "@/lib/server/feed-service";

/**
 * The feed: the wall, plus everything about *continuing* it (ARCHITECTURE §6.5).
 *
 * Split from `Masonry` on purpose. `Masonry` stays a pure function of the pins it
 * is handed — no state, no fetching, no measuring — which is what lets the server
 * render it (M3) and what will let M6 hand it a window instead of a whole feed.
 * Everything that needs a browser lives here.
 *
 * **The store starts after hydration, not during the prerender.** `/` is
 * `'use cache'`, so Next prerenders it at build time, and `useInfiniteQuery`
 * reads `Date.now()` while rendering — which a prerender refuses, because a
 * timestamp baked into cached HTML is wrong for every visitor who reads it. The
 * alternatives are all worse: making the wall dynamic gives up the edge-cached
 * HTML §6.4 chose, dropping `'use cache'` gives up M3's whole first paint, and
 * TanStack's own RSC path (`dehydrate`/`HydrationBoundary`) bakes the same
 * `Date.now()` into the payload. `useInfiniteQuery` simply has no server-side
 * job here: page one is already in the HTML.
 *
 * **The wall never unmounts for a page append**, which is the part that took two
 * attempts. Switching between two different components at the same position — a
 * plain wall before hydration, a live one after — makes React unmount the first
 * and mount the second, so every tile's `<img>` is destroyed and recreated a tick
 * after the page appears. It is measurable: `image-failure.spec.ts` counted four
 * requests for one image instead of three. So `Masonry` is rendered here
 * unconditionally and the continuation is a **sibling** that mounts beside it
 * and reports pins back up.
 *
 * **It does unmount for a different feed**, through a `key` derived from the
 * query. That is deliberate: a new search is a new feed, its pins are new, and
 * remounting is both the simplest reset and the only one that cannot leave the
 * previous query's tiles on screen. An earlier version compared the identity of
 * the `firstPage` prop instead — an object deserialised afresh across the RSC
 * boundary, so any unrelated re-render of the server component would have
 * snapped the wall back to page one for a frame.
 *
 * **The key is applied here, not by the caller.** All three pages that mount a
 * feed were writing `key={feedKey(query).join("|")}` from memory. An invariant
 * every caller has to restate is one the component should own, so `FeedWall` is
 * a thin wrapper that keys the real wall at its own render position; React
 * remounts on a new feed exactly as before, and no caller can forget.
 *
 * **What the key is *not*: the thing that prevents a stale feed.** Measured by
 * mutation — remove it entirely and the whole suite still passes, including both
 * race specs. The actual protection is the store's query key (`store.ts`), which
 * changes with the feed and gives a previous generation's response nowhere to be
 * written; without the React key the wall also corrects itself within a frame,
 * because the continuation reports the new feed's pins up through an effect. So
 * this is a reset that closes a one-frame window, not a load-bearing guard, and
 * it is kept because it costs nothing — the earlier version of this comment
 * implied the race depended on it, which measurement does not support.
 */
export const FeedWall = (props: FeedWallProps) => (
  <FeedWallInner key={feedKey(props.query).join("|")} {...props} />
);

type FeedWallProps = {
  query: FeedQuery;
  firstPage: FeedPage;
  /** The list's accessible name — an unnamed list announces as just "list". */
  label: string;
};

const FeedWallInner = ({ query, firstPage, label }: FeedWallProps) => {
  // The server's page, advanced by the continuation. A plain array with a plain
  // setter: a `useState` setter is stable by React's contract and bails out on an
  // identical value, so neither the render loop an unstable callback caused nor
  // the idempotence check it needed can come back.
  const [served, setServed] = useState<Pin[]>(firstPage.pins);
  const [exhausted, setExhausted] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  /**
   * This session's uploads, at the front of the wall (M8c).
   *
   * **Safe by construction rather than by luck.** Inserting at the front shifts
   * every index after it, which is precisely the case M6 built for: the focused
   * tile is tracked *by id* because "a page arriving ahead of it would shift
   * every index after it", and the window is derived from the layout, which is
   * derived from this list. So prepending needs no other change — and an upload
   * is a `Pin` (`uploads/session.ts`), so nothing below here can tell.
   *
   * **Which feeds an upload belongs to is `belongsInFeed`'s question**, and the
   * first version never asked it: every upload went to the front of *every*
   * wall, so an Ocean upload topped `/topic/architecture` and a search returned
   * it above a server-counted "40 photos". The form collects a topic and tells
   * the reader it decides the feed tab, so this is the code that has to mean it.
   *
   * `null` until the browser has been asked, which on the server is always.
   */
  const uploads = useUploads();
  const mine = useMemo(
    () => (uploads ?? []).filter((upload) => belongsInFeed(query, upload)),
    [uploads, query],
  );
  // The `=== 0` branch is a referential-stability guard, not a redundant
  // check: `computeFirstPaint`, the window and the resize anchor all key off
  // this array's identity, so handing them a fresh copy on every render when
  // there is nothing to merge would recompute the whole chain for nothing.
  const pins = useMemo(
    () => (mine.length === 0 ? served : [...mine, ...served]),
    [mine, served],
  );

  // One layout for the three jobs that need it: rendering, the visible window,
  // and putting the reader back after a column-count change.
  const paint = useMemo(() => computeFirstPaint(pins), [pins]);
  const columns = useColumnCount();
  const layout = paint.byColumns[columns];

  const range = useWindowRange({ layout, columns, container });
  const focused = useFocusedIndex(container, pins);
  useResizeAnchor({ layout, columns, container });
  // Tab off the last mounted tile has nowhere to go, because the next tile is
  // not in the DOM — so it brings the next tiles in first. `exhausted` tells it
  // when the end of the wall really is the end of the feed.
  useTabTraversal({ container, hasMore: !exhausted });

  // `range === null` before the first measurement, and on the server, which has
  // no viewport — both mount everything, because the alternative is guessing a
  // window and unmounting tiles the server correctly rendered.
  const mounted = range ? mountedIndices(range, focused) : undefined;

  return (
    <>
      <RememberOpenedFrom pins={pins}>
        <Masonry
          pins={pins}
          paint={paint}
          containerRef={container}
          mounted={mounted}
          // Only once the feed has ended is the count knowable; `-1` means
          // "unknown" to a screen reader, which is the truth until then.
          setSize={exhausted ? pins.length : -1}
          label={label}
          wall="feed"
        />
      </RememberOpenedFrom>
      {useHydrated() ? (
        <FeedContinuation
          query={query}
          firstPage={firstPage}
          // The continuation appends to what the *server* has sent, never to
          // the merged list — an upload is not a page and must not be
          // re-appended behind one.
          onPins={setServed}
          onExhausted={setExhausted}
        />
      ) : null}
    </>
  );
};

/**
 * Is this render happening in a hydrated browser?
 *
 * `false` on the server and in the hydrating render, `true` from then on.
 * Through `useSyncExternalStore` rather than `useState` plus an effect: it needs
 * no subscription, so the store never notifies, and React reads the server
 * snapshot during SSR and the client one afterwards. The `useState` version does
 * the same thing by setting state inside an effect, which React's own lint rule
 * flags as a cascading render — correctly, because it is one.
 *
 * It cannot be merged with `useHasScrolled` below, even though a scroll implies
 * hydration: a feed shorter than one page is not scrollable, so no scroll event
 * ever fires and `FeedEnd` would never mount to tell the reader the results had
 * ended. `/search?q=city` is exactly that case.
 */
const noSubscription = () => () => {};
const useHydrated = (): boolean =>
  useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

/**
 * Has the reader scrolled this page at all?
 *
 * One passive listener that removes itself after firing once. Passive because it
 * never calls `preventDefault`, and a non-passive scroll listener makes the
 * browser wait for it before painting the scroll.
 */
const useHasScrolled = (): boolean => {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(true);
    window.addEventListener("scroll", onScroll, { passive: true, once: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return scrolled;
};

/**
 * Everything that continues the feed: the store, the sentinel, and the three
 * states below the wall.
 *
 * Renders no tiles of its own. It owns the pins and hands them up, which is what
 * keeps the wall mounted across the hydration boundary.
 */
const FeedContinuation = ({
  query,
  firstPage,
  onPins,
  onExhausted,
}: {
  query: FeedQuery;
  firstPage: FeedPage;
  onPins: (pins: Pin[]) => void;
  onExhausted: (exhausted: boolean) => void;
}) => {
  const columns = useColumnCount();
  const feed = useFeed({ query, firstPage, columns });
  const scrolled = useHasScrolled();

  // The store's pins are the wall's pins. In an effect because a child must not
  // set a parent's state while rendering; the first value is the one already on
  // screen, so this changes nothing until a page actually arrives.
  useEffect(() => onPins(feed.pins), [feed.pins, onPins]);

  // `aria-setsize` can only be honest once there is nothing more to come.
  useEffect(() => onExhausted(!feed.hasMore), [feed.hasMore, onExhausted]);

  // The observer's callback has to reach the *current* `loadMore`, which is a
  // fresh closure every render and changes most often precisely while a page is
  // in flight. `useEffectEvent` is exactly that: a stable function that always
  // sees the latest render's values, and one the lint rule forbids putting in a
  // dependency array (it is a lint *error* to try) — so tearing the observer
  // down mid-flight is now unexpressible rather than merely commented against.
  const onSentinel = useEffectEvent(() => feed.loadMore());

  /**
   * The sentinel, by ref rather than by `document.getElementById`.
   *
   * **Ids stopped being unique at M7.** Next retains the outgoing page's DOM
   * across a client-side navigation so Back can restore it instantly, and the
   * topic tabs made such navigations reachable: measured, three tab clicks leave
   * three elements carrying this one's id. `getElementById` returns the first in
   * document order, which happens to be the live page — so the feed continued
   * working by luck, and would have stopped the day that order changed, with
   * the symptom "the feed never loads page 2 after switching tabs".
   */
  const sentinel = useRef<HTMLDivElement>(null);

  /**
   * How far ahead to look, in viewports.
   *
   * **Zero until the reader has scrolled, rather than no observer at all.** The
   * first version of this gate skipped creating the observer, which is one notch
   * too strong and produced a permanent dead end: if the document fits the
   * viewport, no scroll event can ever fire, so the gate never opens. Measured
   * on the production build at 1440×2600, 1500×3200 and 1920×3400 — 40 of 207
   * photographs, forever, with neither an end marker nor a spinner to say so.
   *
   * A zero margin keeps what the gate was for. The reason it exists: 1.5
   * viewports of lead is more than a 40-pin first page leaves below the fold at
   * five columns, so page two was being fetched on load — measured at 1400×900,
   * 1440×1050 and 1600×1080. No page size fixes that, because a taller viewport
   * both enlarges the margin and leaves less wall below the fold. But with a
   * zero margin the sentinel still fires when the end of the feed is *genuinely*
   * visible, which is the one case where fetching at once is obviously right —
   * and that is the case the disarmed version broke.
   */
  const viewports = scrolled ? prefetchViewports(connectionHint()) : 0;

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !feed.hasMore) return;

    // A root margin on the **bottom** edge, so the sentinel counts as visible
    // while it is still that far below the fold. A scroll handler would answer
    // the same question on every frame; an observer answers when the answer
    // changes, which is what §6.5 asks for.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onSentinel();
      },
      { rootMargin: `0px 0px ${Math.round(viewports * 100)}% 0px` },
    );
    observer.observe(target);
    return () => observer.disconnect();

    // **Re-armed after every page**, not only when `hasMore` flips. An
    // `IntersectionObserver` reports *changes*, so if the sentinel is still
    // inside the margin once a page lands — which it is on a tall screen, or
    // whenever a page is shorter than the margin — no further callback comes and
    // the feed stalls. Re-observing fires immediately for an element already in
    // view, so the chain continues on its own until the sentinel is out of
    // range. Measured before this: the wall stopped at 56 tiles and reported
    // itself as the end of the feed.
    //
    // Keyed on `pageCount`, not the deduped pin count: a page contributing no
    // new pins would leave that unchanged and stall the chain with neither a
    // spinner nor an end marker.
  }, [feed.hasMore, feed.pageCount, viewports]);

  return (
    <>
      {/*
        After the wall in the DOM, at the bottom of its container. §6.5 asks for
        the *shortest* column's bottom, because that column runs out first — and
        the container's height is the *tallest* column, so this is at most one
        tile later than ideal. That difference is bounded by the tile clamp (2.2
        column widths) while the prefetch distance is 1.5 viewports, which is far
        larger. Putting it inside the wall would mean `Masonry` knowing about
        fetching, which is the split this file exists to avoid.
      */}
      <div ref={sentinel} aria-hidden className="h-px" />

      {/*
        **`loading` before `error`.** TanStack keeps `error` set until a fetch
        succeeds, so checking `error` first left the error row on screen for the
        whole retry — measured: after clicking Try again, `[data-feed-error]` was
        present in all ten samples over three seconds while two further requests
        went out, and the spinner never appeared once. The reader clicks, nothing
        acknowledges it, and the natural response is to click again.
      */}
      {feed.loading ? (
        <FeedLoading />
      ) : feed.error ? (
        <FeedError onRetry={feed.retry} />
      ) : feed.hasMore ? null : (
        <FeedEnd kind={query.kind} />
      )}
    </>
  );
};
