import { createDeviceStore } from "@/lib/device/store";
import { MAX_QUERY_LENGTH } from "@/lib/feed/page-limits";

/**
 * Recent searches, on this device only (`impeccable/ux-12`).
 *
 * Local storage rather than a cookie or a row: nothing here should reach the
 * server, and a cookie would send the reader's search history on every request
 * including every image.
 *
 * **The mechanism moved to `device/store.ts` at M8a**, which is where the
 * reasons for the cached snapshot, the `null` server snapshot, the defensive
 * parse, the cap and the versioned key now live. This file was the first of what
 * became four such lists — likes, recently viewed and boards followed — and
 * keeping its own copy would have meant four places to get those four things
 * right. Its specs are unchanged, which is what proves the move.
 */

/**
 * Eight, the prototype's list length.
 *
 * Short on purpose: the point is "the handful I keep coming back to", and the
 * list is rendered in full in the field's dropdown, so a hundred entries would
 * be a panel taller than the window and a growing storage value nobody prunes.
 */
const MAX_RECENT = 8;

/** A usable query: non-blank, and no longer than the app-wide limit. */
const isQuery = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= MAX_QUERY_LENGTH;

const store = createDeviceStore<string>({
  key: "pinsplash.recent.v1",
  isEntry: isQuery,
  cap: MAX_RECENT,
});

export const {
  subscribe: subscribeRecent,
  snapshot: recentSnapshot,
  serverSnapshot: recentServerSnapshot,
} = store;

/**
 * Add a query, most recent first, and return the new list.
 *
 * Case-insensitive de-duplication, because "Kyoto" and "kyoto" are one search
 * everywhere else in the app (`feedParams` lowercases `q` for the request). Two
 * entries differing only in case would look like a bug in the list itself. The
 * newly typed form is the one kept, so the list shows what the reader actually
 * wrote most recently.
 */
export const addRecent = (query: string): string[] => {
  const trimmed = query.trim();
  if (!isQuery(trimmed)) return recentSnapshot();
  return store.write([
    trimmed,
    ...recentSnapshot().filter(
      (entry) => entry.toLowerCase() !== trimmed.toLowerCase(),
    ),
  ]);
};

export const removeRecent = (query: string): string[] =>
  store.write(recentSnapshot().filter((entry) => entry !== query));
