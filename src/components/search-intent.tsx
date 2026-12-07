"use client";

import { createContext, useContext, useState } from "react";

import { EMPTY_SEARCH, searchHref } from "@/lib/search/search-url";
import type { SearchState } from "@/lib/search/search-url";

/**
 * Where the two writers of the search URL meet, scoped to one `/search` mount.
 *
 * **The problem.** The search field writes `q` after a 300 ms debounce and the
 * filter bar writes `orientation`/`color` on click, and they sit in different
 * parts of the tree — the field in the shell's header slot, the bar inside the
 * streamed results. Neither can see the other's *pending* change. Measured with
 * the navigation slowed to 400 ms: type "forest", click Purple 200 ms later, and
 * the final URL was `/search?q=forest` with the bar showing "Any colour" — the
 * click gone.
 *
 * Two fixes failed first, and both look sufficient. Reading the component's
 * props is too stale: a filter click is a `replace`, so the new props only
 * arrive once the server has answered. Reading `window.location.search` when the
 * timer fires is *also* too stale: an App Router navigation does not change the
 * URL until the response lands. There is no source either writer can consult —
 * what was missing is a place for the two intents to meet.
 *
 * **Why a provider and not module state.** The first version of this was a
 * module-level object, justified in its own comment by the claim that a provider
 * "would have to wrap the whole shell, putting a client boundary around cached
 * chrome". That claim is false, and this repo disproves it: `app/layout.tsx`
 * already wraps *every* page — including the `'use cache'` home and topic feeds
 * — in `QueryProvider`, a client component, and those pages are still
 * prerendered. Server children passed through a client component stay
 * server-rendered.
 *
 * Worse, the module version broke the rule `query-provider.tsx` states by name:
 * both writers are client components that are **server-rendered per request** on
 * this route, so each request mutated shared state in the Node process. That is
 * `server-no-shared-module-state`, which that file calls "a data leak, not a
 * performance note". Forty concurrent request pairs did not actually produce a
 * crossed query, so it was a latent hazard rather than a live bug — but the
 * mechanism was wrong, and the fix costs one provider on one route.
 *
 * A ref rather than state: nothing should re-render when the intent moves. It is
 * read during render to build an href and written from handlers, and a fresh ref
 * per mount is what ties its lifetime to the route — leaving `/search` and
 * coming back now starts clean, which the module version never did.
 */

type IntentStore = {
  intent: SearchState;
  /**
   * The last state the *server* rendered, so a genuine URL change can be told
   * apart from this provider's own writes. Without it, Back would be ignored:
   * the URL moves, the server re-renders with the previous search, and a stale
   * intent is what the next click merges into.
   *
   * Keyed by `searchHref`, which already guarantees one URL per state — a second
   * hand-written serialisation would be a second place to add a future field,
   * and forgetting it would silently stop Back being detected for that field.
   */
  lastServer: string | null;
};

type IntentApi = {
  /**
   * Reconcile with what the server rendered and return the state to build URLs
   * from. Idempotent, and every control calls it with the same props from the
   * same render, so they always agree. A *changed* server state wins — Back,
   * Forward, a recent-search link, or a navigation that has landed — and
   * otherwise the local intent is kept, which is what carries a pending filter
   * click across a slow navigation.
   */
  sync: (server: SearchState) => SearchState;
  /** Merge one writer's change in, and return the full state to navigate to. */
  merge: (patch: Partial<SearchState>) => SearchState;
};

const IntentContext = createContext<IntentApi | null>(null);

export const SearchIntentProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  /**
   * The store and its two functions, created once per mount.
   *
   * `useState` with an initialiser, which is the shape `query-provider.tsx`
   * already uses and for the same reason: one instance per mount, never one per
   * server process. The store is a plain object closed over by the functions, so
   * there is no ref to read during render — React's lint rejects both passing a
   * mutable ref through context ("this value cannot be modified") and reading
   * `.current` while rendering, and both rejections point the same way: the
   * mutation belongs inside the provider and callers should only call.
   */
  const [api] = useState<IntentApi>(() => {
    const store: IntentStore = { intent: EMPTY_SEARCH, lastServer: null };
    return {
      sync: (server) => {
        const key = searchHref(server);
        if (key !== store.lastServer) {
          store.intent = server;
          store.lastServer = key;
        }
        return store.intent;
      },
      merge: (patch) => {
        store.intent = { ...store.intent, ...patch };
        return store.intent;
      },
    };
  });

  return <IntentContext value={api}>{children}</IntentContext>;
};

export const useSearchIntent = (): IntentApi => {
  const api = useContext(IntentContext);
  if (!api) {
    throw new Error("useSearchIntent must be used inside SearchIntentProvider");
  }
  return api;
};
