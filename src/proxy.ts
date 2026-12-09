import { clerkMiddleware } from "@clerk/nextjs/server";

/*
 * Clerk's middleware, and nothing else (M10a).
 *
 * `proxy.ts`, not `middleware.ts`: Next 16 renamed it. This is the app's first
 * middleware of any kind.
 *
 * AN ALLOWLIST, NOT CLERK'S GENERATED DENYLIST, and for this app that is the
 * decision that matters most. `clerk init` writes a matcher covering everything
 * that is not a static file — which here is `/`, the nine topic pages, every
 * `/photo/[id]` and **`/api/feed`**. Those are the routes ARCHITECTURE §6.4 is
 * about: identical for every visitor, cached at Vercel's edge for an hour, and
 * fetched eight times during one scroll. Middleware runs *before* the edge cache
 * is consulted, so the generated matcher puts a Clerk session lookup in front of
 * the whole of N4's hit ratio — and tells every visitor which auth provider the
 * site uses while it is there. The same mistake was measured in `tiny-url`,
 * where the hot path was `/:slug`.
 *
 * So only routes that have something to do with an account are listed. Adding
 * one is cheap; the cost of the default was invisible.
 *
 * WHAT IS DELIBERATELY ABSENT, and the consequence of each:
 *
 * - **`/api/feed`** reads nothing about the reader. Every kind it serves is
 *   either shared and cacheable or a list of ids the *device* sent (§6.4's
 *   `kind=ids`, which is why that one answers `private, no-store`). A session
 *   here would buy nothing and cost the cache.
 * - **`/api/counts`** is the one unauthenticated write, by design (M10b): both
 *   counters are about the image rather than the reader.
 * - **`/`, `/topic/[slug]`, `/search`, `/photo/[id]`, `/history`** are browsing,
 *   which stays open to everyone — the product's first requirement. The cost is
 *   real and named below.
 *
 * THE COST OF LEAVING BROWSING OUT: `auth()` throws where `clerkMiddleware()`
 * has not run, so the shell's account slot cannot know who is signed in on a
 * feed page. `app-shell.tsx` degrades to the signed-out link there and says so.
 * That is the trade — a correct header on every page against a session lookup in
 * front of every cached one — and it is the reason to revisit this if the shell's
 * header ever needs to show an avatar rather than a destination.
 */
/*
 * **The gate is in the routes, not here.** `clerkMiddleware()` takes no
 * callback, so this file only makes `auth()` *available* on the paths below —
 * it demands nothing. Every collections route begins with `requireOwner()`
 * (`lib/server/require-owner.ts`), and the authorization is that call plus the
 * `ownerId` filter in every query.
 *
 * **Why not `auth.protect()` in middleware.** Measured in `tiny-url`: a bare
 * `auth.protect()` answers 404 for a signed-out visitor, refusing rather than
 * redirecting — right for an API, wrong for a page. And `ux-17` wants neither:
 * a signed-out visit to `/boards` or `/likes` renders a *panel* explaining why
 * an account is needed, which is a better answer than bouncing someone to a
 * form they did not ask for, and it is the page that can say why. So those two
 * pages are in the matcher to read the session, not to be stopped by it.
 *
 * **`/upload` is deliberately not gated.** It would be the one page worth
 * redirecting, and gating it today buys nothing: an upload lives in one browser
 * tab with no `owner_id` until M11a gives it a service, so requiring an account
 * would protect no data — and it would turn sixteen upload specs red for that
 * nothing. It gets its gate when it gets an owner.
 */
export default clerkMiddleware();

export const config = {
  matcher: [
    /*
     * Clerk's own prebuilt screens, and **nothing else, because nothing else
     * reads a session yet**.
     *
     * The first version of this list had seven patterns. A review counted what
     * they bought: `/boards`, `/likes` and `/upload` are prerendered pages no
     * `auth()` call touches, so each paid a middleware invocation — and a Clerk
     * session read — in front of a page the CDN would otherwise answer alone;
     * `/api/likes` and `/api/boards` matched **no file at all**, since
     * `src/app/api/` holds only `counts` and `feed`.
     *
     * The argument written here for that pair was also wrong on its own terms:
     * it said listing them meant the gate "cannot be forgotten", but a matcher
     * entry gates nothing. A handler that forgets to read `auth()` fails open
     * whether or not its path is listed. What an entry actually buys is that
     * `auth()` does not throw when the handler lands — one line, added in the
     * same commit as the handler that needs it.
     *
     * So the routes the gate will cover are added *with* the gate. Known cost
     * of the narrow list meanwhile: Clerk refreshes an expiring session cookie
     * through its middleware handshake, which now happens only on these two
     * routes. Nothing reads a session anywhere else today, so nothing notices
     * — and when the gated routes join this list they bring their own refresh.
     */
    "/sign-in/:path*",
    "/sign-up/:path*",

    /*
     * The account's own pages and the routes behind them (M10a).
     *
     * `/boards` and `/likes` read the session to choose between `ux-17`'s
     * signed-out panel and the reader's own collection, so they genuinely need
     * the middleware — unlike the earlier version of this list, which named
     * them before anything read `auth()` and paid a session lookup in front of
     * a prerendered page for it.
     *
     * The API paths are `/api/boards` and `/api/likes`; `:path*` covers the
     * nested item and order routes under them.
     */
    "/boards/:path*",
    "/likes/:path*",
    "/api/boards/:path*",
    "/api/likes/:path*",
  ],
};
