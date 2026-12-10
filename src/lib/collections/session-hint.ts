"use client";

/**
 * Whether this browser *might* have a session — a hint, never a decision.
 *
 * **It exists so a signed-out reader's feed makes no requests at all.** Without
 * it, `LikeButton` renders on forty tiles, `useLiked` asks `/api/likes` on every
 * page, and every anonymous visitor gets a `401` — which is a request per page
 * view on a route that is otherwise answered by the edge, and a console error
 * on every load. `shell.spec.ts` is what caught it: *"Failed to load resource:
 * the server responded with a status of 401"*.
 *
 * **It is not authentication and must never be used as any.** It reads for the
 * presence of a cookie name, nothing more: it cannot verify the cookie, it is
 * trivially forged by anyone with a console, and it says nothing about *who*
 * the reader is. Its only job is deciding whether asking the server is worth a
 * round trip. Every answer still comes from `requireOwner()`, which verifies a
 * real Clerk session server-side — so a forged hint buys exactly one `401`.
 *
 * The honest alternative was `useAuth()` from Clerk, which knows the truth —
 * and needs `ClerkProvider` on every page, which is the cost
 * `app/(clerk)/layout.tsx` exists to avoid. This is the cheap half of that
 * trade, with the expensive half still done on the server.
 */

/**
 * Clerk's "a user is signed in" markers.
 *
 * `__client_uat` is the one to read: Clerk sets it to a non-zero timestamp while
 * a user is signed in and to `0` when they are not, on both development and
 * production instances. `__session` is the session JWT and is present alongside
 * it.
 *
 * **`__clerk_db_jwt` was wrong and a review caught it.** On a development
 * instance that cookie exists for *anonymous* visitors too — it is the dev
 * browser's own handshake marker, not a sign-in — so the hint was true for
 * every signed-out reader in development: exactly the request-per-page-view
 * this module exists to avoid, invisible in production.
 */
const SIGNED_IN = /(^|;\s*)__client_uat=(?!0(;|$))[^;]/;
const SESSION = /(^|;\s*)__session(_|=)/;

export const mayHaveSession = (): boolean => {
  // `false` on the server, which is the right default for a cached page: the
  // query starts disabled and enables itself after hydration if the cookie is
  // there, so no prerendered HTML ever depends on a reader's session.
  if (typeof document === "undefined") return false;
  const cookie = document.cookie;
  return SIGNED_IN.test(cookie) || SESSION.test(cookie);
};
