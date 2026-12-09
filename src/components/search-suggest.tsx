"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";

import {
  SEARCH_INPUT_PROPS,
  SearchFieldFrame,
} from "@/components/search-field";
import { Input } from "@/components/ui/input";

/**
 * What the search field offers when you put the cursor in it (`ux-9`).
 *
 * **It exists because the landing page it replaces was a dead screen.**
 * `/search` with no query used to render a heading, a sentence about what search
 * is for, and the recent list — a page a reader reached only by clicking Search
 * and then had to leave again to do anything. Boyan's instruction was to drop
 * it and keep the results page (8 December 2026), and this is where its one
 * useful part goes: the recents and the tags are now offered *at the field*, in
 * the moment the reader is deciding what to type, on every page.
 *
 * **A disclosure, not a combobox.** An ARIA combobox promises arrow-key
 * selection, `aria-activedescendant` and inline completion of the field's value;
 * these are links to places, and Tab already moves through links. Claiming the
 * combobox pattern and implementing a list of links is the kind of half-kept
 * promise that is worse than not claiming it: a screen-reader reader told
 * "combobox, 12 options" would press Down and nothing would happen. So it is a
 * labelled panel, `aria-expanded` says whether it is open, and the controls
 * inside it are ordinary links.
 *
 * **The suggestions are the nine topics, which is the whole tag vocabulary
 * today.** Measured in the fixture: 207 rows, 207 tag uses, 9 distinct — because
 * the ingest fetches topic by topic and tags each row with the topic it came
 * from. Offering a longer list would mean inventing one. A reader's own upload
 * tags are not here either: uploads do not survive a reload yet, so a tag that
 * vanishes with the image would be a suggestion leading nowhere. Both get better
 * at M10, where the typeahead queries real tag rows.
 */

/**
 * The panel, on first focus and not before.
 *
 * `ssr: false` because it renders nothing until a reader focuses the field, and
 * because what it draws — this device's recent searches — the server cannot know
 * and must not cache.
 */
const SuggestPanel = dynamic(
  () => import("@/components/search-suggest-panel").then((m) => m.SuggestPanel),
  { ssr: false },
);

/** Open while focus is inside the field or the panel, and shut by Escape. */
const useSuggestions = () => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  return {
    open,
    /**
     * Props for the **form**, which is how the panel is re-opened.
     *
     * **Escape leaves the reader inside a field that will not open again**, and
     * a test caught it: focus never left, so no further focus event ever
     * fires, and the panel could only be recovered by tabbing away and back.
     * Clicking the field and typing in it are the two things a reader does
     * next, and both say "show me the suggestions".
     *
     * On the form rather than the container because the panel is the
     * container's other child: a click on a suggestion bubbles to the container
     * *after* the link has closed the panel, which would re-open it on the way
     * out. The form holds only the field.
     */
    fieldProps: {
      onClick: () => setOpen(true),
      onInput: () => setOpen(true),
    },
    /**
     * Props for the element wrapping both the field and the panel.
     *
     * **`focusout` with `relatedTarget`, not `blur` on the input.** Closing on
     * the input's own blur closes the panel on the way to clicking a link in it,
     * which is the one interaction it exists for — the panel is gone before the
     * click lands. Asking where focus *went* is the question that distinguishes
     * "left the field for the panel" from "left the search altogether", and it
     * is the same shape as the drop target's `dragleave` in `upload-view.tsx`.
     */
    containerProps: {
      ref: box,
      onFocus: () => setOpen(true),
      onBlur: (event: React.FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      },
      onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Escape" || !open) return;
        // Stopped here, or Radix closes the photo overlay underneath: the field
        // is in the shell, and the shell is behind the dialog.
        event.stopPropagation();
        setOpen(false);
      },
    },
    /**
     * Shut it from inside, which is what following a suggestion means.
     *
     * `useCallback` so the deferred panel's `memo` can actually hold: a fresh
     * function per render would re-render ~40 elements on every keystroke, which
     * is what `/search` does to this component.
     */
    close: useCallback(() => setOpen(false), []),
  };
};

/**
 * The field with its panel: one owner for the behaviour, two callers.
 *
 * `SearchFieldFrame` stays the pure frame — form, magnifier, geometry — because
 * it is also rendered by the server as the no-script and streaming fallback.
 * This adds the part that needs a browser.
 */
export const SearchSuggest = ({
  children,
  ...form
}: React.ComponentPropsWithoutRef<"form">) => {
  const { open, containerProps, fieldProps, close } = useSuggestions();

  /**
   * **No `aria-expanded`, which this had and could not keep.** It was on the
   * `<form role="search">`, where ARIA does not support it — the state was
   * simply ignored, which is worse than absent because it reads as handled. The
   * roles that take `aria-expanded` are `button`, `combobox` and their
   * relatives, and `searchbox` is not one of them, so there is nowhere valid to
   * move it to short of claiming the combobox pattern this panel deliberately
   * does not implement (see above). `aria-controls` went with it, and so did the
   * `useId` that existed only to feed it — a review found the id still being
   * threaded to a `<div>` nothing pointed at.
   *
   * What a screen-reader reader gets instead: the panel is a group named
   * "Suggestions", one Tab from the field, holding named links. Discoverable by
   * the same key that reaches everything else, with nothing promised that is
   * not there.
   */
  return (
    <div className="search-suggest-wrap" {...containerProps}>
      <SearchFieldFrame {...form} {...fieldProps}>
        {children}
      </SearchFieldFrame>
      {open ? <SuggestPanel onPick={close} /> : null}
    </div>
  );
};

/**
 * The shell's field on every page but `/search`.
 *
 * Uncontrolled and submitting as a plain GET, exactly as `PlainSearchForm` did
 * — the shell is rendered by cached pages, so it cannot read the current query
 * and must not try (`search-field.tsx` has the argument). What it gains is the
 * panel. With no JavaScript this still renders the working form and simply never
 * opens, which is what `first-paint-no-js.spec.ts` asks of every surface.
 */
export const HeaderSearchForm = () => (
  <SearchSuggest>
    <Input {...SEARCH_INPUT_PROPS} />
  </SearchSuggest>
);
