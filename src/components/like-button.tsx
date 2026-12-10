"use client";

import { Heart } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { useLiked } from "@/lib/collections/use-liked";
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
  const { isLiked, toggleLiked, signedOut } = useLiked();
  const router = useRouter();
  const pathname = usePathname();
  const liked = isLiked(pinId);

  /**
   * **The heart always renders**, unfilled until the list says otherwise.
   *
   * It returned `null` for "not known yet" until a review found two faults in
   * one: the tile's whole hover layer vanished for anonymous readers, and the
   * server and the hydrating client disagreed about it — a mismatch on every
   * tile. `useLiked` carries the reasoning.
   *
   * The membership test is a `Set` built once per list there, not `includes`
   * per tile: forty mounted tiles each ask this, and likes are uncapped.
   */
  return (
    <button
      type="button"
      aria-label={`Like “${alt}”`}
      aria-pressed={liked}
      data-liked={liked ? "" : undefined}
      className={cn("tile-like", className)}
      onClick={() => {
        /**
         * **`ux-16`'s gate carries the intent.** A press with no account is not
         * ignored and not an error: the reader is sent to sign in *from here*,
         * and `redirect_url` brings them back to the artwork they were looking
         * at — which is what the comp promises with "Your boards open right
         * after you sign in". A gate that merely interrupts is a different,
         * worse product.
         *
         * The like itself is not replayed on return. That is the honest limit
         * of this step: the reader lands back where they were with the heart
         * still unfilled, one press from what they wanted, rather than having
         * an action performed for them minutes later on a page they may have
         * forgotten.
         */
        if (signedOut) {
          router.push(`/sign-in?redirect_url=${encodeURIComponent(pathname)}`);
          return;
        }
        toggleLiked(pinId);
      }}
    >
      <Heart aria-hidden className="size-4" />
      {children}
    </button>
  );
};
