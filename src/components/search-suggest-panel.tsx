"use client";

import Link from "next/link";
import { memo } from "react";

import { RecentSearches } from "@/components/recent-searches";
import { TOPICS } from "@/lib/feed/topics";

/**
 * What the field offers: this device's recent searches, and the tags to browse.
 *
 * **Its own module so it can be deferred.** The field is in the shell of every
 * page, and measuring the batch showed this panel's graph —
 * `RecentSearches` → the device store, `TOPICS`, `search-url.ts`, two icons,
 * about 23 KB of source — landing in the client bundle of all nine shelled
 * routes, `/upload` included, where nothing can act on it. It is needed on the
 * first focus and never before, which is exactly what `next/dynamic` is for.
 * `save-to-board-popover.tsx` made the same move for Radix's popover and
 * recovered 94% of 26 KB.
 *
 * **The suggestions are the nine topics, which is the whole tag vocabulary
 * today.** Measured in the fixture: 207 rows, 207 tag uses, 9 distinct — the
 * ingest fetches topic by topic and tags each row with the topic it came from.
 * A longer list would have to be invented. A reader's own upload tags are not
 * here either: uploads do not survive a reload, so a suggestion that vanishes
 * with its image leads nowhere. Both improve at M10.
 *
 * `memo`, because on `/search` the field holds the query in state and every
 * keystroke re-renders its parent — this subtree is ~40 elements that do not
 * change while someone types.
 */
export const SuggestPanel = memo(({ onPick }: { onPick: () => void }) => (
  <div
    className="search-suggest"
    role="group"
    aria-label="Suggestions"
    /**
     * **Focusable by script only, and that is what keeps the panel open.**
     * `mousedown` moves focus to whatever was pressed, and on a non-interactive
     * part of this panel that used to be `<body>` — which closed the panel out
     * from under the press. The first fix was an `onMouseDown` that prevented
     * the default on anything that was not a link or a button, and it covered
     * the search input too, so clicking the field stopped focusing it.
     *
     * A review named the one-attribute version: with `tabIndex={-1}` the press
     * focuses *this* element, which is inside the wrapper, so the wrapper's own
     * `contains(relatedTarget)` check already answers "focus is still in the
     * search" and nothing else has to be enumerated. It is also what Radix's own
     * content does.
     */
    tabIndex={-1}
  >
    <RecentSearches onPick={onPick} />

    <section>
      <h2 className="search-suggest-heading">Browse by tag</h2>
      <ul aria-label="Tags" className="mt-2 flex flex-wrap gap-2">
        {TOPICS.map((topic) => (
          <li key={topic.slug}>
            {/* To the topic feed, not `?q=forest`. A topic tag has a page of its
                own that is cached whole and shows the label rather than the slug
                — the same rule the detail page's chips follow. */}
            <Link
              href={`/topic/${topic.slug}`}
              className="tag-chip"
              onClick={onPick}
            >
              {topic.label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  </div>
));

SuggestPanel.displayName = "SuggestPanel";
