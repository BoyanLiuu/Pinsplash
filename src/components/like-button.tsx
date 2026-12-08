"use client";

import { Heart } from "lucide-react";
import { useSyncExternalStore } from "react";

import { likedStore, toggleLiked } from "@/lib/collections/liked";
import { cn } from "@/lib/utils";

/**
 * The like control, wherever it appears (`impeccable/ux-1`, `ux-7`).
 *
 * **One owner for the semantics, two placements.** M8a's objective is that "a
 * tile *and the detail view* can be liked", and the two look nothing alike — a
 * small circle revealed on a tile's hover, a labelled button beside a
 * photograph's credit — but everything else about them is identical: the
 * subscription, the toggle, `aria-pressed`, and the name. The second caller is
 * what justifies the extraction; before it there was only a tile.
 *
 * **A stable name, with `aria-pressed` carrying the state.** Flipping the name
 * as well announces "Unlike …, toggle button, pressed" — the state twice, the
 * two halves contradicting each other. The name says what the control is *for*,
 * and it names the image, because forty identical hearts are forty controls
 * called "Like" to anyone navigating by label.
 */
export const LikeButton = ({
  pinId,
  alt,
  className,
  children,
}: {
  pinId: string;
  /** The image's description, so the button's name says *which* image. */
  alt: string;
  className?: string;
  /** A visible label, where there is room for one. */
  children?: React.ReactNode;
}) => {
  const liked = useSyncExternalStore(
    likedStore.subscribe,
    likedStore.snapshot,
    likedStore.serverSnapshot,
  );

  // `null` is the server's answer — it cannot know this device's list — so
  // nothing is rendered until the store has been read. Rendering "not liked"
  // first would flash an empty heart over an image the reader has liked.
  if (liked === null) return null;

  // `has`, not `liked.includes(pinId)`: forty mounted tiles each ask this, any
  // toggle re-runs all forty, and likes are deliberately uncapped — so a scan is
  // O(n) per tile on the app's core screen. The store keeps an index.
  const isLiked = likedStore.has(pinId);

  return (
    <button
      type="button"
      aria-label={`Like “${alt}”`}
      aria-pressed={isLiked}
      data-liked={isLiked ? "" : undefined}
      className={cn("tile-like", className)}
      onClick={() => toggleLiked(pinId)}
    >
      <Heart aria-hidden className="size-4" />
      {children}
    </button>
  );
};
