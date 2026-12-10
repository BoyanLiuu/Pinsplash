"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { SaveFace, saveLabel } from "@/components/save-face";
import { useBoards } from "@/lib/collections/use-boards";
import type { Pin } from "@/lib/feed/pin";

/**
 * The control that saves one image to a board (`impeccable/ux-18`).
 *
 * **One control, two homes.** It opens from a tile in the wall and from the
 * detail view, which is the requirement that makes it a popover rather than a
 * page: the reader is looking at the photograph they are filing, and taking
 * them somewhere else to file it loses that.
 *
 * **A plain button until it is pressed, and the popover is a separate chunk.**
 * Every tile renders this, so what it imports is what the feed must parse
 * before it can hydrate — and importing the popover directly cost **26,028
 * bytes gzipped on every page with a wall** (Radix's Popover, Popper and
 * floating-ui, its dismissable layer and focus scope, and the boards store),
 * measured by a review against four builds. The `open` gate inside the popover
 * was real but one level too shallow: it stopped forty tiles *subscribing*, not
 * forty tiles *shipping the machinery*.
 *
 * What survives in the server-rendered HTML is the button and its name, so the
 * control is visible, focusable and labelled before any of this loads — and
 * `.tile-save` is still 40 buttons in the markup. The first press swaps in the
 * popover, which mounts already open.
 */
const SaveToBoardPopover = dynamic(
  () =>
    import("@/components/save-to-board-popover").then(
      (module) => module.SaveToBoardPopover,
    ),
  // No SSR: it only ever exists in response to a press, and rendering a closed
  // popover on the server would put the machinery back in the payload.
  { ssr: false },
);

export const SaveToBoard = ({
  pin,
  className,
  withLabel,
}: {
  /**
   * The whole pin, not just its id.
   *
   * `ux-18` puts the photograph and its credit in the popover's header, and it
   * earns the extra prop: the popover opens *over* the tile it came from, so
   * without it the reader is choosing a board for an image they can no longer
   * see.
   */
  pin: Pin;
  className?: string;
  /**
   * Show the word beside the icon, which the detail view's wider control does.
   *
   * **A flag, not `children`, since M10a** — because the *word* is now state.
   * It reads "Saved" once the artwork is on a board, and a label passed in from
   * the parent could not know that without every caller asking the same hook.
   * Both call sites changed; the state and its wording live in one place.
   */
  withLabel?: boolean;
}) => {
  const [asked, setAsked] = useState(false);
  /**
   * **Whether this artwork is already on a board** (Boyan, 9 December: *"after
   * we save to board, there is no news to indicate we successfully saved"*).
   *
   * A persistent state rather than a passing confirmation, and that is the
   * better answer to what he asked for: a toast says "that worked" for three
   * seconds, where this also answers "have I saved this one?" on a later visit
   * — which is the question a reader actually has in front of a wall of four
   * hundred artworks. It is the same language the popover's own rows use.
   *
   * The popover is still a separate chunk; this adds a shared query, not the
   * 26 KB of Radix the docblock above is about.
   */
  const { isSaved } = useBoards();
  const saved = isSaved(pin.id);

  /**
   * **One way only: once pressed, the popover owns this control for good.**
   *
   * It used to swap back to the plain button on close, through an `onClose`
   * callback, and that was the cause of two separate defects. Closing unmounted
   * the `PopoverTrigger` in the same commit as Radix's focus restore, so a
   * keyboard reader who saved an artwork was returned to a button that no longer
   * existed and landed on `<body>`. And because the swap had to be *driven*,
   * `BoardList` called `setOpen(false)` directly on a controlled `Popover`,
   * `onOpenChange` never fired, `onClose` never ran — which is half of why
   * Boyan's save icon only changed after a reload.
   *
   * Nothing was gained by going back. The closed popover renders its trigger and
   * nothing else, the chunk is already parsed, and the subscription is dropped
   * inside `PopoverContent`. So there is no swap, no callback, and neither
   * defect has anywhere to live.
   */
  if (asked) {
    return (
      <SaveToBoardPopover
        pin={pin}
        className={className}
        withLabel={withLabel}
      />
    );
  }

  return (
    <button
      type="button"
      className={className}
      /*
       * Named after the image, like the heart beside it: forty controls called
       * "Save" are forty identical rows in a screen reader's element list. The
       * name says the *state* too, because the icon alone does not — a reader
       * using a screen reader gets "Saved …" where a sighted one gets a tick.
       */
      aria-label={saveLabel(pin.altText, saved)}
      data-saved={saved ? "" : undefined}
      onClick={() => setAsked(true)}
    >
      <SaveFace saved={saved} withLabel={withLabel} />
    </button>
  );
};
