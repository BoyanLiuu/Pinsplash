"use client";

import { useRouter } from "next/navigation";

import { useSearchIntent } from "@/components/search-intent";
import { searchHref } from "@/lib/search/search-url";
import type { SearchState } from "@/lib/search/search-url";

/**
 * One filter control: a link whose destination is the search it produces.
 *
 * **A link, not a button.** It has a destination, so it can be shared and
 * middle-clicked, it is announced with where it goes, and — the part §3 cares
 * about — it holds no state of its own. A filter kept in a button's pressed
 * state is search state living somewhere other than the URL. (It is *not* a
 * no-JavaScript story: everything that reads `searchParams` is inside the
 * page's `Suspense` boundary, so with scripts off this markup is present but
 * hidden. `filter-bar.tsx` has the measurement.)
 *
 * **`replace`, not push.** Five filter toggles in one search would otherwise
 * leave five history entries, so Back would walk the reader through their own
 * fiddling instead of taking them where they came from
 * (`history-entries.spec.ts`). Arriving at a search is a push; refining one in
 * place is a replace.
 *
 * **The href comes from the shared intent, not from the props.** The field and
 * this control both write the URL, from different parts of the tree, and a
 * pending debounced query has to survive a filter click 200 ms later —
 * `search-intent.tsx` is where the two meet, and why both the rendered href and
 * the click's destination are built from the merge rather than from what the
 * server last rendered.
 *
 * **Modified clicks are left alone**, which is the easy part to get wrong: a
 * meta/ctrl/shift/alt click or any non-primary button is the reader asking for a
 * new tab, and `preventDefault` would silently break it.
 *
 * **Not `next/link`, and that is a judgement rather than an oversight.** `Link`
 * has `replace` and `scroll={false}` and its own modified-click handling, so it
 * would own the ~20 lines below; against that, it prefetches, and fifteen filter
 * controls on a streamed route would prefetch fifteen RSC payloads unless
 * `prefetch={false}` is also threaded through — and the click still has to be
 * intercepted anyway, because the destination is only correct once `merge` has
 * run. The hand-rolled anchor is covered by `history-entries.spec.ts` and
 * `search-input.spec.ts`; swapping it at the end of a milestone would mean
 * re-establishing both behaviours against `Link`'s internals for no behaviour
 * change. Worth revisiting if a second control ever needs the same treatment.
 */
export const FilterLink = ({
  state,
  patch,
  children,
  ...rest
}: {
  /** What the server rendered, for reconciling the intent. */
  state: SearchState;
  /** The change this control makes. */
  patch: Partial<SearchState>;
} & Omit<React.ComponentPropsWithoutRef<"a">, "href" | "onClick">) => {
  const router = useRouter();
  const { sync, merge } = useSearchIntent();

  // Idempotent: every control on the page is handed the same `state` by the same
  // server render, so this agrees wherever it is called, and calling it twice
  // (React's development double-render) changes nothing.
  const href = searchHref({ ...sync(state), ...patch });

  return (
    <a
      href={href}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        // Merged at click time, so a query typed since this rendered is carried
        // rather than overwritten.
        // `scroll: false` because a filter change refines what is already on
        // screen; jumping to the top would lose the reader's place in a result
        // set they are part-way down.
        router.replace(searchHref(merge(patch)), { scroll: false });
      }}
      {...rest}
    >
      {children}
    </a>
  );
};
