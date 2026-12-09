"use client";

import { Clock, X } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import {
  recentSnapshot,
  recentServerSnapshot,
  removeRecent,
  subscribeRecent,
} from "@/lib/search/recent";
import { searchHref } from "@/lib/search/search-url";

/**
 * The searches this device has run (`impeccable/ux-12`).
 *
 * **It lives in the field's dropdown now, not on a landing page.** The landing
 * was dropped (Boyan, 8 December 2026) and this was the only part of it worth
 * keeping — so it moved to where a reader is already deciding what to search,
 * which is the field. `search-suggest.tsx` is its only caller.
 *
 * **Rendered after mount, never on the server.** The list is in local storage,
 * so the server cannot know it; rendering a guess and correcting it would be a
 * hydration mismatch, and rendering it inside a cached page would be worse —
 * one reader's searches cached and served to the next. The server snapshot is
 * `null`, which is "not known yet" rather than "empty", and the landing copy
 * above fills the screen meanwhile.
 *
 * `useSyncExternalStore`, not `useState` + `useEffect`. The first version read
 * storage in an effect and called `setState`, which React's lint rule rejects as
 * a cascading render — correctly: the value is external state, and this is the
 * hook for external state. `recent.ts` caches the parsed list so the snapshot is
 * referentially stable, which is the requirement that makes this work at all.
 * Same shape as `use-column-count.ts` and `use-resize-anchor.ts`.
 */
export const RecentSearches = ({
  /**
   * Shut the dropdown on the way out.
   *
   * The navigation alone does not: the panel is in the shell, which survives a
   * client navigation, so following a recent search left the panel hanging open
   * over the results it had just loaded.
   */
  onPick,
}: {
  onPick?: () => void;
}) => {
  const recent = useSyncExternalStore(
    subscribeRecent,
    recentSnapshot,
    recentServerSnapshot,
  );

  if (recent === null) return null;

  return (
    <section>
      <h2 className="search-suggest-heading">Recent searches</h2>
      {recent.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Nothing yet. Searches you run are kept on this device only.
        </p>
      ) : (
        // Named, so it is addressable: a screen-reader reader can jump to the
        // list, and a test can ask about *this* list rather than about every
        // link on the page.
        <ul
          aria-label="Recent searches"
          className="mt-1 divide-y divide-border"
        >
          {recent.map((query) => (
            <li key={query} className="flex items-center">
              {/* A real `Link`: a recent search is a destination, so it pushes a
                  history entry like any other navigation. */}
              <Link
                href={searchHref({ q: query, orientation: null, color: null })}
                onClick={onPick}
                className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Clock
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{query}</span>
              </Link>
              <button
                type="button"
                // Names the query, because "Remove" eight times over is a list
                // of identical buttons to anyone navigating by label.
                aria-label={`Remove “${query}” from recent searches`}
                onClick={() => removeRecent(query)}
                className="rounded-md p-2 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <X aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
