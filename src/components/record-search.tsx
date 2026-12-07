"use client";

import { useEffect } from "react";

import { addRecent } from "@/lib/search/recent";

/**
 * Remember a search that produced results.
 *
 * **Recorded where the results are, not where the typing is.** The first version
 * called `addRecent` from the search field's submit handler, which meant the
 * list only ever held searches re-typed *on* `/search`: a search run from the
 * shell's header form — the entry point on every other page — or opened from a
 * shared link was never remembered, so a reader could search all day and still
 * be told "Nothing yet". Measured: home → "mountains" → Enter → results on
 * screen, storage still empty.
 *
 * Every arrival at a search renders this, so every arrival counts, whatever
 * brought the reader here.
 *
 * **Only searches that found something.** A query with no matches is not a
 * search worth offering back — the recent list is a shortcut, and a shortcut to
 * an empty page is a trap. The prototype does the same, recording only once a
 * non-empty first page has arrived.
 *
 * Renders nothing. It is a side effect with a place in the tree, which is what
 * makes it run on exactly the pages that should record and lets the server
 * decide `hasResults` from the page it already fetched.
 */
export const RecordSearch = ({ query }: { query: string }) => {
  // Keyed on the query string, so a filter change within one search does not
  // re-record it, and two different searches both do.
  useEffect(() => {
    addRecent(query);
  }, [query]);

  return null;
};
