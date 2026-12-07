/**
 * Recent searches, on this device only (`impeccable/ux-12`).
 *
 * Local storage rather than a cookie or a row: there is no account in this app
 * (ARCHITECTURE §1), nothing here should reach the server, and a cookie would
 * send the reader's search history on every request including every image.
 *
 * **Reads are defensive because the value is not ours.** It is editable by the
 * reader, written by an older version of this code, and shared with whatever
 * else is on the origin. So the parse drops anything that is not a short list of
 * non-empty strings rather than trusting the shape — `CLAUDE.md`'s rule about
 * casting at a boundary applies to storage exactly as it does to a response.
 * `client-localstorage-schema` is the same point: the key is versioned, so the
 * next shape change cannot be handed a value in the old one.
 */

import { MAX_QUERY_LENGTH } from "@/lib/feed/page-limits";

const KEY = "pinsplash.recent.v1";

/**
 * The list, cached, so `getSnapshot` can return the same array twice.
 *
 * **This cache is what makes the store usable from React at all.**
 * `useSyncExternalStore` compares snapshots with `Object.is` and re-renders
 * whenever they differ, so a `getSnapshot` that parsed the JSON on every call
 * would hand back a new array each time and loop forever. The cache is
 * invalidated by the writers below — this module is the only one — so it cannot
 * go stale.
 */
let cached: string[] | null = null;
const listeners = new Set<() => void>();

const publish = (next: string[]) => {
  cached = next;
  for (const listener of listeners) listener();
};

/**
 * React's subscription. There is nothing to listen to in *this* tab — local
 * storage fires `storage` only in others — so the only publisher is a write
 * from this module.
 */
export const subscribeRecent = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};

/** The current list, stable until something writes. */
export const recentSnapshot = (): string[] => (cached ??= readRecent());

/**
 * `null` on the server, which is the honest answer: the list is on the reader's
 * device, so the server does not know it. A component distinguishes this from an
 * empty list, because "nothing yet" and "not known yet" are different screens.
 */
export const recentServerSnapshot = (): null => null;

/**
 * Eight, the prototype's list length.
 *
 * Short on purpose: the point is "the handful I keep coming back to", and the
 * list is rendered in full on the search landing, so a hundred entries would be
 * a wall of text and a growing storage value nobody prunes.
 */
const MAX_RECENT = 8;

/** The longest query kept — the app-wide limit, not a second copy of it. */
const MAX_LENGTH = MAX_QUERY_LENGTH;

const isUsable = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= MAX_LENGTH;

/**
 * The stored list, or `[]` for anything unreadable.
 *
 * Never throws. Local storage access itself can throw — Safari's private mode
 * historically did, and a blocked-cookies setting still can — and a search page
 * that fails to render because a *convenience* list could not be read would be
 * the feature breaking the thing it decorates.
 */
/**
 * Not exported: this is the *uncached* read. A component calling it would get a
 * fresh array every time, which breaks `useSyncExternalStore`'s `Object.is`
 * comparison and loops forever — the reason `recentSnapshot` exists. Keeping the
 * foot-gun unreachable is cheaper than documenting it.
 */
const readRecent = (): string[] => {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isUsable).slice(0, MAX_RECENT);
  } catch {
    return [];
  }
};

const write = (queries: string[]): string[] => {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(queries));
  } catch {
    // Full, or storage denied. The list is still published below, so the UI
    // stays consistent for this page view and simply forgets on reload.
  }
  publish(queries);
  return queries;
};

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
  if (!isUsable(trimmed)) return recentSnapshot();
  // From the cache, not from storage. When `setItem` throws — full, or denied —
  // storage still holds the old list, so computing the next write from it would
  // lose every addition made since, not merely forget on reload as the comment
  // below promises.
  const existing = recentSnapshot().filter(
    (entry) => entry.toLowerCase() !== trimmed.toLowerCase(),
  );
  return write([trimmed, ...existing].slice(0, MAX_RECENT));
};

export const removeRecent = (query: string): string[] =>
  write(recentSnapshot().filter((entry) => entry !== query));
