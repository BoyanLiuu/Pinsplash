"use client";

import Link from "next/link";
import { useLayoutEffect, useRef } from "react";

/**
 * The active topic tab, which brings itself into view.
 *
 * **Measured at 390 px wide:** arriving at `/topic/night` left this tab 347 px
 * past the right edge of the scrolling row and `/topic/people` 417 px, with the
 * row at scroll 0. So a reader opening a shared topic link on a phone saw a row
 * beginning "Editorial, Fog & forest, Coast & water" with nothing marked — the
 * one piece of state the row exists to show was the piece off-screen. On a
 * desktop all ten fit and this does nothing.
 *
 * **It scrolls its own ref, not a selector.** The first version was a separate
 * null-rendering component that did
 * `document.querySelector('nav[aria-label="Topics"] [aria-current="page"]')` —
 * which is the pattern this same milestone removed from `feed-wall.tsx`'s
 * sentinel, for the reason recorded there: Next retains the outgoing page's DOM
 * across a client-side navigation, so after a tab click there are two topic rows
 * each with a current tab, and a document-order lookup works by luck. A
 * component that needs an element should *be* that element.
 *
 * `useLayoutEffect` so the row is in position at the first paint rather than
 * visibly jumping. `block: "nearest"` is what stops this scrolling the *page*
 * vertically — without it, bringing the tab into view also scrolls the wall, so
 * arriving at a topic drops the reader part-way down the feed.
 */
export const CurrentTopicTab = ({
  href,
  label,
  className,
}: {
  href: string;
  label: string;
  className: string;
}) => {
  const tab = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    tab.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, []);

  return (
    <Link ref={tab} href={href} aria-current="page" className={className}>
      {label}
    </Link>
  );
};
