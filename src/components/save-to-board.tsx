"use client";

import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";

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
  children,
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
  /** A label beside the icon, which the detail view's wider control has. */
  children?: React.ReactNode;
}) => {
  const [asked, setAsked] = useState(false);

  if (asked) {
    return (
      <SaveToBoardPopover
        pin={pin}
        className={className}
        onClose={() => setAsked(false)}
      >
        {children}
      </SaveToBoardPopover>
    );
  }

  return (
    <button
      type="button"
      className={className}
      // Named after the image, like the heart beside it: forty controls called
      // "Save" are forty identical rows in a screen reader's element list.
      aria-label={`Save “${pin.altText}” to a board`}
      onClick={() => setAsked(true)}
    >
      <Plus aria-hidden className="size-4" />
      {children}
    </button>
  );
};
