"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

/**
 * One `QueryClient` per browser tab, created inside the component.
 *
 * `useState` with an initialiser rather than a module-level `new QueryClient()`:
 * a module-level client is created once per *server process* and shared by every
 * request it handles, so one visitor's feed would be served from another's cache.
 * This is `server-no-shared-module-state` and it is a data leak, not a
 * performance note.
 *
 * The defaults here are the ones that apply to anything added later; the feed
 * sets its own in `lib/feed/store.ts`, where the reasons for them live.
 */
export const QueryProvider = ({ children }: { children: React.ReactNode }) => {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // The library changes only when someone runs an ingest, so there is
            // nothing a refocus could pick up — and refetching the feed on every
            // tab switch is how a reader loses their place.
            refetchOnWindowFocus: false,
            retry: false,
          },
        },
      }),
  );

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
