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
  "aria-label": "Search photos",
  placeholder: "Search photos: fog, kyoto, turquoise lake",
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
    className="relative max-w-xl flex-1"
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
  <SearchFieldFrame>
    <Input {...SEARCH_INPUT_PROPS} />
  </SearchFieldFrame>
);
