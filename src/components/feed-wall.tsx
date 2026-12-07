"use client";

import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";

import { Masonry } from "@/components/masonry";
import { Button } from "@/components/ui/button";
import {
  connectionHint,
  prefetchViewports,
} from "@/lib/feed/prefetch-distance";
import type { Pin } from "@/lib/feed/pin";
import type { FeedQuery } from "@/lib/feed/schema";
import { useFeed } from "@/lib/feed/store";
import { useColumnCount } from "@/lib/masonry/use-column-count";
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
 * **It does unmount for a different feed**, through the `key` its callers give
 * it. That is deliberate: a new search is a new feed, its pins are new, and
 * remounting is both the simplest reset and the only one that cannot leave the
 * previous query's tiles on screen. An earlier version compared the identity of
 * the `firstPage` prop instead — an object deserialised afresh across the RSC
 * boundary, so any unrelated re-render of the server component would have
 * snapped the wall back to page one for a frame.
 */
export const FeedWall = ({
  query,
  firstPage,
}: {
  query: FeedQuery;
  firstPage: FeedPage;
}) => {
  // The server's page, advanced by the continuation. A plain array with a plain
  // setter: a `useState` setter is stable by React's contract and bails out on an
  // identical value, so neither the render loop an unstable callback caused nor
  // the idempotence check it needed can come back.
  const [pins, setPins] = useState<Pin[]>(firstPage.pins);

  return (
    <>
      <Masonry pins={pins} />
      {useHydrated() ? (
        <FeedContinuation
          query={query}
          firstPage={firstPage}
          onPins={setPins}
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

/** The sentinel's id, so the observer can find it without threading a ref. */
const SENTINEL_ID = "feed-sentinel";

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
}: {
  query: FeedQuery;
  firstPage: FeedPage;
  onPins: (pins: Pin[]) => void;
}) => {
  const columns = useColumnCount();
  const feed = useFeed({ query, firstPage, columns });
  const scrolled = useHasScrolled();

  // The store's pins are the wall's pins. In an effect because a child must not
  // set a parent's state while rendering; the first value is the one already on
  // screen, so this changes nothing until a page actually arrives.
  useEffect(() => onPins(feed.pins), [feed.pins, onPins]);

  // The observer's callback has to reach the *current* `loadMore`, which is a
  // fresh closure every render and changes most often precisely while a page is
  // in flight. `useEffectEvent` is exactly that: a stable function that always
  // sees the latest render's values, and one the lint rule forbids putting in a
  // dependency array (it is a lint *error* to try) — so tearing the observer
  // down mid-flight is now unexpressible rather than merely commented against.
  const onSentinel = useEffectEvent(() => feed.loadMore());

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
    const target = document.getElementById(SENTINEL_ID);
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
      <div id={SENTINEL_ID} aria-hidden className="h-px" />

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

/** One shape for all three rows below the wall, so their spacing cannot drift. */
const FeedStatusRow = ({ children, ...props }: React.ComponentProps<"div">) => (
  <div
    className="flex flex-col items-center justify-center gap-3 py-10 text-sm text-muted-foreground"
    {...props}
  >
    {children}
  </div>
);

/**
 * The loading row (`impeccable/ux-6-infinite-scroll-loading-row.png`).
 *
 * On a fast connection the reader never sees it: the next page is asked for 1.5
 * viewports early and has arrived by the time the wall reaches it. This is what
 * the slow case looks like, not the normal one.
 */
const FeedLoading = () => (
  // Announced, because a reader who cannot see the spinner still needs to know
  // the feed is working rather than finished. `data-feed-loading` is what the
  // specs match: the role is shared with anything else that announces politely.
  <FeedStatusRow role="status" data-feed-loading>
    <span className="flex items-center">
      <span className="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
      <span className="ml-3">Loading more photos…</span>
    </span>
  </FeedStatusRow>
);

/**
 * The end of the feed — said plainly, so the reader knows to stop scrolling.
 *
 * The sentence depends on which feed ended. "That's everything in the library"
 * under six search results is simply false, and it is the kind of false that
 * makes a reader think the library is six photographs.
 */
const FeedEnd = ({ kind }: { kind: FeedQuery["kind"] }) => (
  <FeedStatusRow data-feed-end>
    <p>
      {kind === "home"
        ? "That’s everything in the library."
        : "That’s every match."}
    </p>
  </FeedStatusRow>
);

/**
 * A page that failed every retry (`impeccable/ux-15-fetch-error.png`).
 *
 * Retry continues from the cursor that failed rather than starting the feed
 * again, so the reader keeps their place and their scroll position.
 */
const FeedError = ({ onRetry }: { onRetry: () => void }) => (
  // `role="alert"` is right for an error with an action, but it is **not a
  // usable test locator**: Next renders its own `role="alert"` route announcer
  // into every page, so `getByRole("alert")` matches that instead and a spec
  // written against it passes before this ever renders.
  <FeedStatusRow role="alert" data-feed-error>
    <p>Could not load more photos.</p>
    {/* shadcn's own button, not a hand-styled one: the radius, the focus ring
        and the height are the ones every other control in the app uses. */}
    <Button variant="outline" size="sm" onClick={onRetry}>
      Try again
    </Button>
  </FeedStatusRow>
);
