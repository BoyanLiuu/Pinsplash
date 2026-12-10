"use client";

import { Check, Plus } from "lucide-react";

/**
 * What the Save control looks like, in one place.
 *
 * **Because there are two buttons, not one, and only one of them was telling the
 * truth.** `save-to-board.tsx` renders a plain button until it is pressed, and
 * `save-to-board-popover.tsx` then renders Radix's `PopoverTrigger` in the same
 * place — Radix needs its own anchor to position against and to return focus
 * to. Both are "the Save control" to a reader, and they looked identical
 * because each hard-coded a `Plus` and the word "Save".
 *
 * So when the saved state arrived (Boyan, 9 December), it was added to the
 * first button and the second kept its `+` for ever. The icon only changed on a
 * reload, which is exactly what he saw.
 *
 * One definition, two callers. Adding a third state here cannot miss one of
 * them again.
 */
export const saveLabel = (altText: string, saved: boolean) =>
  saved
    ? `“${altText}” is saved. Change its boards`
    : `Save “${altText}” to a board`;

export const SaveFace = ({
  saved,
  withLabel,
}: {
  saved: boolean;
  /** Show the word beside the icon, which the detail view's control does. */
  withLabel?: boolean;
}) => (
  <>
    {saved ? (
      <Check aria-hidden className="size-4" />
    ) : (
      <Plus aria-hidden className="size-4" />
    )}
    {withLabel ? (saved ? "Saved" : "Save") : null}
  </>
);
