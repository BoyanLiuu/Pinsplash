import { Button } from "@/components/ui/button";
import type { FeedQuery } from "@/lib/feed/schema";

/**
 * The three rows below the wall: loading, end of feed, and a failed page
 * (ARCHITECTURE §6.5).
 *
 * Pure presentation, no hooks and no store, which is why they are not in
 * `feed-wall.tsx` — that file is about the hydration boundary and the feed's
 * continuation, and 65 lines of markup between those two made both harder to
 * follow.
 */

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
export const FeedLoading = () => (
  // Announced, because a reader who cannot see the spinner still needs to know
  // the feed is working rather than finished. `data-feed-loading` is what the
  // specs match: the role is shared with anything else that announces politely.
  <FeedStatusRow role="status" data-feed-loading>
    <span className="flex items-center">
      <span className="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
      <span className="ml-3">Loading more artworks…</span>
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
export const FeedEnd = ({ kind }: { kind: FeedQuery["kind"] }) => (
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
export const FeedError = ({ onRetry }: { onRetry: () => void }) => (
  // `role="alert"` is right for an error with an action, but it is **not a
  // usable test locator**: Next renders its own `role="alert"` route announcer
  // into every page, so `getByRole("alert")` matches that instead and a spec
  // written against it passes before this ever renders.
  <FeedStatusRow role="alert" data-feed-error>
    <p>Could not load more artworks.</p>
    {/* shadcn's own button, not a hand-styled one: the radius, the focus ring
        and the height are the ones every other control in the app uses. */}
    <Button variant="outline" size="sm" onClick={onRetry}>
      Try again
    </Button>
  </FeedStatusRow>
);
