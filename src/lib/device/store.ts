"use client";

import { isStoredId } from "@/lib/feed/pin";

/**
 * **`isStoredId` moved to `lib/feed/pin.ts`** and is re-exported here, because a
 * review found `collections/board.ts` — a module whose whole purpose is to be
 * free of this client-only store — importing it from here and so pulling a
 * `"use client"` reference into the server graph. It is a pure guard about a pin
 * id and belongs beside `MAX_PIN_ID_LENGTH`, which it uses.
 */
export { isStoredId };
import { useSyncExternalStore } from "react";

/**
 * A list kept on the reader's own device, readable from React.
 *
 * **One mechanism, because M8a and M8b need four of these.** Recent searches
 * (M7) worked out the shape; likes, recently viewed and boards would have been
 * three more copies of it, and the parts that are easy to get wrong are exactly
 * the parts that would have been copied:
 *
 * - **The cached snapshot is what makes it usable from React at all.**
 *   `useSyncExternalStore` compares snapshots with `Object.is` and re-renders
 *   whenever they differ, so a `snapshot` that re-parsed the JSON each call
 *   would hand back a new array every time and loop forever.
 * - **`null` on the server**, which is the honest answer rather than an empty
 *   list: the data is on the reader's device, so the server does not know it,
 *   and a component must be able to tell "nothing yet" from "not known yet" —
 *   they are different screens.
 * - **Reads are defensive, because the value is not ours.** It is editable by
 *   the reader, written by an older version of this code, and shared with
 *   whatever else is on the origin. `CLAUDE.md`'s rule about casting at a
 *   boundary applies to storage exactly as it does to a response, so every
 *   entry is validated and anything unrecognised is dropped rather than
 *   trusted.
 * - **The key carries a version**, so the next shape change cannot be handed a
 *   value in the old one (`client-localstorage-schema`).
 * - **Nothing throws.** Local storage access itself can throw — Safari's
 *   private mode historically did, a blocked-cookies setting still can — and a
 *   page that failed to render because a *convenience* list could not be read
 *   would be the feature breaking the thing it decorates.
 */

export type DeviceStore<T> = {
  /** React's subscription. */
  subscribe: (onChange: () => void) => () => void;
  /** The current list, referentially stable until something writes. */
  snapshot: () => T[];
  /** `null` on the server — see above. */
  serverSnapshot: () => null;
  /**
   * Whether an entry with this identity is in the list, in constant time.
   *
   * **Because the alternative is a scan on every tile.** `tile-actions.tsx`
   * renders on all forty mounted tiles and asks "is this pin liked"; likes are
   * deliberately uncapped, so `list.includes(id)` is O(n) per tile and any
   * toggle re-runs all forty — eighty thousand string comparisons for a reader
   * with two thousand likes, on the app's core screen. A `Set` kept beside the
   * cached array costs nothing and answers at once.
   *
   * M8b needs it more: the save-to-board popover asks "is this pin in this
   * board" once per board per tile.
   */
  has: (id: string) => boolean;
  /** Replace the list, publish it, and return what was stored. */
  write: (next: T[]) => T[];
  /** Test-only: forget the cache so a fresh storage value is read. */
  reset: () => void;
};

export const createDeviceStore = <T>({
  key,
  isEntry,
  identify = (entry) => String(entry),
  cap,
}: {
  /** Versioned, e.g. `pinsplash.liked.v1`. */
  key: string;
  /** Whether one stored entry is usable. Anything else is dropped. */
  isEntry: (value: unknown) => value is T;
  /**
   * One entry's identity, for de-duplication and `has`.
   *
   * **Defaults to the entry itself, which is only right for a list of ids.**
   * `new Set(entries)` de-duplicates by `Object.is`, so for a list of *objects*
   * — M8b's boards — every parsed entry is a distinct reference and the dedupe
   * silently becomes a no-op, exactly for the case it exists to prevent. A
   * review caught that before it could happen; passing `identify` keeps one
   * implementation honest for both shapes.
   */
  identify?: (entry: T) => string;
  /**
   * The most entries to keep. Omit for unbounded.
   *
   * The front of the list is kept, so a caller that wants "drop the oldest"
   * must write newest-first — which both of M8a's lists do, and which is why
   * this says *front* rather than *oldest*.
   */
  cap?: number;
}): DeviceStore<T> => {
  let cached: T[] | null = null;
  /** Identities of `cached`, invalidated with it. */
  let index: Set<string> | null = null;
  const listeners = new Set<() => void>();

  /** De-duplicate by identity, keeping the first of each. */
  const unique = (entries: T[]): T[] => {
    const seen = new Set<string>();
    return entries.filter((entry) => {
      const id = identify(entry);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };

  const read = (): T[] => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      // **Deduped by identity**, because a duplicate renders one pin twice —
      // two tiles sharing a React key, which M2 established is a recycled-node
      // bug. The writers below never produce one, but the stored value is
      // editable and may come from older code.
      const usable = unique(parsed.filter(isEntry));
      return cap === undefined ? usable : usable.slice(0, cap);
    } catch {
      return [];
    }
  };

  /**
   * Another tab wrote, so this one's cache is stale.
   *
   * **Without this a second tab silently discards the first's work:** `write`
   * replaces the whole key from the cached list, so a like made in tab A is
   * gone the moment tab B likes anything. `storage` fires only in *other* tabs,
   * which is exactly the case that needs it. Attached on the first subscription
   * rather than at module load, so nothing touches `window` during SSR.
   */
  let watching = false;
  const watchOtherTabs = () => {
    if (watching) return;
    watching = true;
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== key) return;
      cached = null;
      index = null;
      for (const listener of listeners) listener();
    });
  };

  return {
    subscribe: (onChange) => {
      watchOtherTabs();
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },

    snapshot: () => (cached ??= read()),

    has: (id) => {
      index ??= new Set((cached ??= read()).map(identify));
      return index.has(id);
    },

    serverSnapshot: () => null,

    write: (next) => {
      const deduped = unique(next);
      const capped = cap === undefined ? deduped : deduped.slice(0, cap);
      try {
        window.localStorage.setItem(key, JSON.stringify(capped));
      } catch {
        // Full, or storage denied. The list is still published, so the UI stays
        // consistent for this page view and simply forgets on reload.
      }
      cached = capped;
      index = null;
      for (const listener of listeners) listener();
      return capped;
    },

    reset: () => {
      cached = null;
      index = null;
    },
  };
};

/**
 * A device store's read side.
 *
 * Named here because two components want only this much — `DeviceWall` is
 * handed a store it must never write to — and `device-wall.tsx` had declared
 * its own `Pick<…>` for it.
 */
export type ReadableDeviceStore<T> = Pick<
  DeviceStore<T>,
  "subscribe" | "snapshot" | "serverSnapshot"
>;

/**
 * One device list, read from React.
 *
 * **The three arguments and the `null` rule, in one place.** Five components
 * had written `useSyncExternalStore(store.subscribe, store.snapshot,
 * store.serverSnapshot)` followed by their own paraphrase of why `null` is not
 * `[]` — a review counted them. The contract is documented at the top of this
 * module, so the hook belongs here too: `null` means "this device has not been
 * read yet", and a caller that renders an empty state for it flashes "nothing
 * saved" at a reader whose list is full.
 */
export const useDeviceList = <T>(store: ReadableDeviceStore<T>): T[] | null =>
  useSyncExternalStore(store.subscribe, store.snapshot, store.serverSnapshot);
