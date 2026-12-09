import { Search } from "lucide-react";

import { Input } from "@/components/ui/input";

/**
 * The search field's frame and its input's fixed props.
 *
 * **One owner, because two components render this field into the same slot and
 * swap at stream time.** `/search` passes a prefilled client input; every other
 * page — and `/search` itself while that input streams — gets the plain GET form
 * below. They were two copies of the same form element, icon and eight input
 * props, and the search page's own comment asserted "the plain form is the same
 * size" with nothing enforcing it: change `h-10`, `pl-9` or `max-w-xl` in one
 * and the header visibly jumps at the moment the stream lands, in a project
 * that keeps a `hydration-no-shift.spec.ts`.
 *
 * `aria-label` matters as much as the geometry: four specs locate the field by
 * it, so a copy that drifted would silently re-point them at the other field.
 */

/** Everything about the input that does not depend on who is rendering it. */
export const SEARCH_INPUT_PROPS = {
  type: "search",
  name: "q",
  "aria-label": "Search artworks",
  placeholder: "Search artworks: woman, impressionism, landscape",
  enterKeyHint: "search",
  autoComplete: "off",
  spellCheck: false,
  className: "h-10 pl-9",
} as const;

/**
 * The form, with the magnifier positioned over the input's padding.
 *
 * A real `<form action="/search">`, so Enter submits and the browser offers the
 * affordances it gives a search form — and so the field works before any script
 * has loaded.
 */
export const SearchFieldFrame = ({
  children,
  ...form
}: React.ComponentPropsWithoutRef<"form">) => (
  <form
    action="/search"
    role="search"
    /**
     * **Positioning only; the width belongs to the parent.** It used to carry
     * `max-w-xl flex-1` as the header bar's flex child — then `SearchSuggest`
     * wrapped it in a `div` that needs the same two, because the panel is
     * positioned against that wrapper. Two reviews found the same thing
     * independently: `36rem` and `max-w-xl` are the same number written in two
     * languages, and whichever one you edited, nothing moved.
     *
     * `PlainSearchForm` below restores them at its own call site, because it is
     * rendered bare as `/search`'s streaming fallback.
     */
    className="relative w-full"
    {...form}
  >
    <Search
      aria-hidden
      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
    />
    {children}
  </form>
);

/**
 * The search entry point that needs nothing from the request.
 *
 * Deliberately **not** prefilled from the current query: the shell is rendered
 * by cached pages, and reading `searchParams` there would put every page's whole
 * chrome behind a request-time boundary. `/search` passes its own prefilled
 * input instead, and uses this as that input's fallback.
 */
export const PlainSearchForm = () => (
  // The sizing the wrapper would otherwise give it: this one has no wrapper, and
  // a full-bar-width field for the moment before the stream lands is exactly the
  // jump `hydration-no-shift.spec.ts` exists to catch.
  <SearchFieldFrame className="relative max-w-xl flex-1">
    <Input {...SEARCH_INPUT_PROPS} />
  </SearchFieldFrame>
);
