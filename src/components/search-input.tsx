"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SEARCH_INPUT_PROPS } from "@/components/search-field";
import { SearchSuggest } from "@/components/search-suggest";
import { Input } from "@/components/ui/input";
import { useSearchIntent } from "@/components/search-intent";
import { searchHref } from "@/lib/search/search-url";
import type { SearchState } from "@/lib/search/search-url";

/**
 * The search field, with the URL as its value.
 *
 * **Typing replaces, submitting pushes.** A debounced *push* per keystroke is
 * the back-button trap in its purest form — typing "kyoto" would leave five
 * history entries, and Back would delete the reader's query one letter at a
 * time. So live refinement is a `replace`, and Enter is the moment the reader
 * says "this is the search I meant", which is worth a history entry and is what
 * Back should return to.
 *
 * **300 ms** (the plan's figure, and the prototype's). Short enough that the
 * results feel attached to the typing, long enough that a word is one request
 * rather than five. The wait is restarted on each keystroke, so it is idle time
 * that triggers it, not elapsed time.
 *
 * **Why this is a client component at all**, when `app-shell.tsx`'s plain GET
 * form already works: the form cannot prefill from the URL. The shell is
 * rendered by cached pages, so reading `searchParams` there would put every
 * page's chrome behind a request-time boundary (its own comment says so). This
 * component is mounted only by `/search`, which is already request-bound, and it
 * takes over prefilling, live results and the recent list.
 */

/** Restarted on every keystroke, so it measures idle time, not elapsed time. */
const DEBOUNCE_MS = 300;

export const SearchInput = ({ state }: { state: SearchState }) => {
  const router = useRouter();

  /**
   * The field's own value, which leads the URL by up to one debounce.
   *
   * Uncontrolled would be simpler and wrong: the URL can change under this
   * component — Back, Forward, a recent-search link, a filter click — and the
   * field has to follow. Controlled, with the URL as the authority whenever the
   * reader is not mid-word.
   */
  const { sync, merge } = useSearchIntent();

  // Idempotent, and called by every control on the page with the same props —
  // a changed server state wins (Back, Forward, a recent link), otherwise the
  // local intent is kept. It is the only reconciliation when there is no filter
  // bar to do it — emptying the field drops `?q=`, and without this, typing
  // "mist" afterwards would resurrect the colour from the search before it.
  sync(state);

  const [value, setValue] = useState(state.q);

  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /**
   * Follow the URL, except while the reader is typing into this field.
   *
   * The exception is the whole point. Without it, a Back press mid-word is
   * overwritten by the pending debounce, and with the naive version — syncing
   * unconditionally — the field fights the reader: each keystroke sets state,
   * the URL catches up 300 ms later, and the effect then re-sets what they have
   * since typed.
   */
  useEffect(() => {
    if (document.activeElement === field.current) return;
    setValue(state.q);
  }, [state.q]);

  /**
   * Merge the typed query into the shared intent, and navigate to the result.
   *
   * **This field owns `q` and nothing else.** The filters belong to the filter
   * bar, which writes them from a different part of the tree, so the two intents
   * have to meet somewhere.
   *
   * The case that forced it, measured with the navigation slowed to 400 ms: type
   * "forest", click Purple 200 ms later, and the final URL was
   * `/search?q=forest` with the bar showing "Any colour" — the click gone.
   * Neither props nor `window.location` can prevent that, and `intent.ts`
   * explains why: during a slow navigation the props are the previous render's
   * and the URL has not changed yet. Merging means a colour clicked 200 ms ago
   * survives this navigation, and a query typed 200 ms ago survives the colour's.
   */
  const navigate = (next: string, commit: boolean) => {
    /**
     * **An empty field is not a destination.** `searchHref` with no query is
     * `/search`, which now redirects home — so clearing the box to retype
     * threw the reader out of their results mid-word, and because the
     * navigation is a document-level redirect, focus dropped to `<body>` and
     * the next keystrokes went nowhere. A review measured it.
     *
     * Doing nothing is what the reader means: the URL stays on the last search
     * until they type words worth searching for, which is also how the field
     * behaves before the first search of a visit.
     */
    if (next.trim() === "") return;

    const href = searchHref(merge({ q: next.trim() }));
    if (commit) {
      router.push(href);
    } else {
      router.replace(href, { scroll: false });
    }
  };

  // One timer, cleared on unmount so a pending navigation cannot fire into a
  // page the reader has already left.
  useEffect(() => () => clearTimeout(timer.current), []);

  const schedule = (next: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => navigate(next, false), DEBOUNCE_MS);
  };

  return (
    <SearchSuggest
      onSubmit={(event) => {
        event.preventDefault();
        clearTimeout(timer.current);
        navigate(value, true);
        // Dismisses the phone keyboard, and makes the URL the authority again:
        // the sync effect above steps aside only while this field has focus.
        field.current?.blur();
      }}
    >
      <Input
        {...SEARCH_INPUT_PROPS}
        ref={field}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          schedule(event.target.value);
        }}
      />
      {/* The filters ride along, so a submit from this form keeps them rather
          than silently clearing them — and so the no-JavaScript path produces
          the same URL this component would. */}
      {state.orientation ? (
        <input type="hidden" name="orientation" value={state.orientation} />
      ) : null}
      {state.color ? (
        <input type="hidden" name="color" value={state.color} />
      ) : null}
    </SearchSuggest>
  );
};
