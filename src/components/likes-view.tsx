"use client";

import { DeviceWall } from "@/components/device-wall";
import { SignedOutPanel } from "@/components/signed-out-panel";
import { DeadEnd } from "@/components/text-panel";
import { Button } from "@/components/ui/button";
import { useLiked } from "@/lib/collections/use-liked";

/**
 * The liked wall (`ux-27`), and `ux-17`'s invitation when there is no account.
 *
 * **Likes moved onto the account at M10a**, so this view has a third state it
 * did not have: not "empty" and not "loading" but *signed out*. `useLiked`
 * reports that as `null` ids, which is why the distinction is a value here
 * rather than an error — a visitor with no account is the common case on a
 * library anyone may browse.
 *
 * The copy changed with the backing. It used to end "Likes are kept on this
 * device only", which was the honest promise then and is false now.
 */
export const LikesView = () => {
  const { likedIds, isLoading, error, reload } = useLiked();

  // `null` *after* the first answer means no account; `null` while loading is
  // just not knowing yet, and `DeviceWall` renders its own loading state.
  /**
   * **A failed request is not "signed out", which it used to be rendered as.**
   *
   * `likedIds === null` covers both — the query returning `null` for a refused
   * session, and it having no data because the request *failed*. Rendering the
   * invitation for the second tells a reader to sign in when they already have,
   * and the real problem is an outage. `ux-15` is the state for that, with a
   * retry; `/boards`'s grid already uses `FeedError` for its covers.
   *
   * **Three corrections from one review.** `useLiked`'s `error` used to include
   * the *toggle*'s error, so a single failed heart press anywhere in the app
   * replaced this whole page with this screen — permanently, because a
   * mutation's error does not clear itself. It is `query.error` alone now.
   * `&& likedIds === null` so a failed background refetch cannot take away a
   * wall that is still correct in the cache. And a retry, which this panel was
   * missing while the boards one had it.
   */
  if (error && likedIds === null) {
    return (
      <DeadEnd
        as="h1"
        title="Could not load your likes"
        body="Something went wrong reaching the server. Your likes are safe — this is only the request that failed."
      >
        <Button variant="outline" onClick={() => reload()}>
          Try again
        </Button>
      </DeadEnd>
    );
  }

  if (likedIds === null && !isLoading) {
    return (
      <SignedOutPanel
        title="Sign in to keep your likes"
        body="Likes are saved to your account, so the artworks you press the heart on are there on every device you use."
      />
    );
  }

  return (
    <DeviceWall
      live={likedIds}
      label="Liked artworks"
      empty={{
        title: "Nothing liked yet",
        body: "Hover an artwork in the feed and press the heart. Your likes are saved to your account.",
      }}
    />
  );
};
