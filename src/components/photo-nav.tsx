"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useNeighbours } from "@/lib/feed/opened-from";
import { photoHref } from "@/lib/feed/photo-href";

/**
 * Step through the list a photograph was opened from (product doc capability 3).
 *
 * `photo-detail.tsx` has listed this as a known omission since M8: "prev/next
 * through the feed and its '4 / 60' counter". The overlay was a dead end — open
 * one image, close it, open another — which is the single biggest difference
 * between how this app felt and how the reference does.
 *
 * **`router.replace`, not `push`, and that is the load-bearing decision.** M8
 * worked hard to make Escape exactly one history step back to the feed, with a
 * spec for it: stepping with `push` would bury the feed under one entry per
 * photograph, so Escape would walk back through everything the reader had
 * looked at instead of returning them to the wall. Replacing keeps the wall one
 * step away however far they browse.
 *
 * **It renders nothing when there is nothing to step through** — a cold load, a
 * reload, or an image reached from the related wall, whose neighbours are not
 * the ones the reader was browsing.
 *
 * **The chevrons sit outside the panel on the backdrop** (Boyan, 8 December
 * 2026), where the reference puts them, and inside it on a narrow screen where
 * there is no backdrop to put them on. Two things had to change for that: the
 * panel went from `96vw` to `88vw` so there is room, and its scroll moved to an
 * inner element, because `overflow-y: auto` forces the other axis to `auto` too
 * and was clipping them.
 *
 * They are children of the dialog's content rather than siblings in the portal,
 * which is not a layout choice: Radix `aria-hidden`s everything outside the
 * content while the dialog is modal, so a sibling would be both unreachable by
 * Tab and invisible to a screen reader.
 */
export const PhotoNav = ({ pinId }: { pinId: string }) => {
  const router = useRouter();
  const { previous, next, position, total } = useNeighbours(pinId);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Not while typing: the overlay holds no field today, but the save
      // popover's filter opens inside it.
      //
      // `instanceof`, not a cast: a keydown's target is an element, but
      // `window` and `document` are also valid targets and have no `closest` —
      // so the cast turns a stray event into a `TypeError` thrown out of a
      // window listener. Measured while testing this: a synthetic
      // `window.dispatchEvent` killed stepping silently.
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select")
      )
        return;

      const to =
        event.key === "ArrowLeft"
          ? previous
          : event.key === "ArrowRight"
            ? next
            : null;
      if (to === null) return;
      event.preventDefault();
      router.replace(photoHref(to));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previous, next, router]);

  if (position === null) return null;

  return (
    <div className="photo-nav">
      <Step
        to={previous}
        icon={ChevronLeft}
        label={
          previous === null
            ? "Previous artwork, none before this one"
            : `Previous artwork, ${position - 1} of ${total}`
        }
      />
      <Step
        to={next}
        icon={ChevronRight}
        label={
          next === null
            ? "Next artwork, none after this one"
            : `Next artwork, ${position + 1} of ${total}`
        }
      />
    </div>
  );
};

/**
 * One chevron.
 *
 * **Written once, because the two were identical but for three values** — the
 * target, the icon and the name — and the twelve-line comment explaining the
 * names sat on the first of them and silently governed the second. A review
 * counted it. The DOM shape is unchanged, so `globals.css`'s `:first-of-type`
 * and `:last-of-type` still pick out the left and right edges.
 *
 * The position goes in the *name* rather than beside the icon: a screen reader
 * gets "Previous artwork, 1 of 40" where a sighted reader gets the counter in the
 * panel. **And no position at the ends**, where there is no photograph to
 * number — the first image announced "Previous artwork, 0 of 40" and the last
 * "Next artwork, 41 of 40", a control describing somewhere that does not exist. A
 * review caught both, which is why the whole name is the caller's to compute.
 *
 * `aria-disabled`, not `disabled`: readable and reachable at either end, so the
 * name can say why nothing happens — the same choice the save popover makes for
 * a board the image is already on.
 */
const Step = ({
  to,
  icon: Icon,
  label,
}: {
  to: string | null;
  icon: typeof ChevronLeft;
  label: string;
}) => {
  const router = useRouter();
  return (
    <button
      type="button"
      className="photo-nav-step"
      aria-label={label}
      aria-disabled={to === null}
      onClick={() => to !== null && router.replace(photoHref(to))}
    >
      <Icon aria-hidden className="size-6" />
    </button>
  );
};

/**
 * "4 / 60", in the panel beside the photograph's own controls.
 *
 * Separate from the chevrons because they ended up in different places: the
 * chevrons belong at the panel's edges where a reader reaches for them, and a
 * counter there would be a third thing floating over an image. The product doc
 * asks for both (capability 3), and this is the half that is information rather
 * than a control.
 */
export const PhotoCount = ({ pinId }: { pinId: string }) => {
  const { position, total } = useNeighbours(pinId);
  if (position === null) return null;

  return (
    <p className="mt-3 text-sm text-muted-foreground tabular-nums">
      {position} / {total}
    </p>
  );
};
