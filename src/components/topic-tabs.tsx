import Link from "next/link";

import { CurrentTopicTab } from "@/components/current-topic-tab";
import { TOPICS } from "@/lib/feed/topics";
import type { Topic } from "@/lib/feed/topics";

/**
 * Editorial plus the nine topics, as links (`impeccable/index.html`, `.topics`).
 *
 * **Links, not tabs.** The ARIA tab pattern would be wrong here: a tab panel's
 * content is in the same document, and these are ten separate cached pages. The
 * prototype's own markup is a `nav` of anchors with `aria-current="page"` on the
 * active one, which is also what makes a topic shareable and middle-clickable,
 * and what lets the whole row work before any JavaScript loads.
 *
 * A Server Component with no state: which one is current comes from the route,
 * passed down by the page, so there is nothing to synchronise and no flash of
 * the wrong tab on hydration.
 *
 * `aria-label` rather than a heading, because the row is navigation within the
 * feed rather than a section of it — and `nav` with no label is one of several
 * unlabelled landmarks on the page, which is how a screen-reader reader loses
 * track of which is which.
 */

/** `null` is Editorial — the home feed, which is not one of the nine topics. */
export const TopicTabs = ({ current }: { current: Topic | null }) => (
  <nav
    aria-label="Topics"
    // Scrolls horizontally on a phone rather than wrapping to two rows, which is
    // the prototype's behaviour. The negative margin lets the row bleed to the
    // screen edges while its items keep the page's padding, so the first tab
    // lines up with the wall below it and the last one can scroll fully into
    // view.
    className="-mx-[var(--pad)] mb-3.5 flex [scrollbar-width:none] gap-0.5 overflow-x-auto border-b border-border px-[var(--pad)] [&::-webkit-scrollbar]:hidden"
  >
    <TopicTab href="/" label="Editorial" current={current === null} />
    {TOPICS.map((topic) => (
      <TopicTab
        key={topic.slug}
        href={`/topic/${topic.slug}`}
        label={topic.label}
        current={current === topic.slug}
      />
    ))}
  </nav>
);

/**
 * One tab's classes, named because two components render them.
 *
 * The 2px underline is a pseudo-element pinned to the row's own border, so the
 * active tab sits *on* the line rather than above it — inset by the item's
 * padding, matching the prototype. `first:ps-0` and the matching inset keep
 * Editorial flush with the page's left edge.
 */
const TAB_CLASS =
  "relative flex-none px-3 pt-3 pb-3.5 text-[13.5px] font-medium whitespace-nowrap text-muted-foreground first:ps-0 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-3 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-0.5 aria-[current=page]:after:bg-primary aria-[current=page]:first:after:left-0";

/**
 * The current tab is a client component so it can scroll itself into view on a
 * phone; every other tab is a plain server-rendered link, so the row costs one
 * small component rather than ten.
 */
const TopicTab = ({
  href,
  label,
  current,
}: {
  href: string;
  label: string;
  current: boolean;
}) =>
  current ? (
    <CurrentTopicTab href={href} label={label} className={TAB_CLASS} />
  ) : (
    <Link href={href} className={TAB_CLASS}>
      {label}
    </Link>
  );
