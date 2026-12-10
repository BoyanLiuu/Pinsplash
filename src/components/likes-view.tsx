"use client";

import { DeviceWall } from "@/components/device-wall";
import { SignedOutPanel } from "@/components/signed-out-panel";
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
  const { likedIds, isLoading } = useLiked();

  // `null` *after* the first answer means no account; `null` while loading is
  // just not knowing yet, and `DeviceWall` renders its own loading state.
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
