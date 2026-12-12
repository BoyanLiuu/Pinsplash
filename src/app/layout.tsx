import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";

import { QueryProvider } from "@/components/query-provider";

import "./globals.css";

export const metadata: Metadata = {
  title: "Pinsplash",
  description:
    "A masonry feed of public-domain artworks from the Art Institute of Chicago, searchable and filterable.",
  // Discoverability is not a goal (ARCHITECTURE §5): no sitemap, no canonical
  // tags, no Open Graph, and `src/app/robots.ts` disallows every crawler.
  robots: { index: false, follow: false },
};

/**
 * **No `preconnect` to the image origins, and that is a measurement, not an
 * oversight.** §6.3 called for one `<link>` per origin to save that origin's
 * first image a DNS lookup and a TLS handshake. In the built page, React puts
 * the wall's ten image preloads at **byte 208** of the response — the first
 * thing in the `<head>` — while a `<link rel="preconnect">`, written in JSX or
 * asked for with `ReactDOM.preconnect`, lands at **byte 9016**, after the
 * stylesheet and the scripts. A preload opens the connection to its origin as
 * soon as it is parsed, so the connections are already being made 8 KB before
 * the preconnect is read.
 *
 * **The pivot made this unconditional.** The argument used to carry an escape
 * clause: a preconnect would be worth having if the first ten tiles all came
 * from one source, leaving *the other* origin unwarmed until the body's first
 * tile was parsed. Since 9 December there is no other origin — every image is
 * the museum's — so all ten preloads warm the only origin there is, 8 KB before
 * a preconnect could be read. The clause cannot be satisfied.
 *
 * It returns as a question at M12, when our image subdomain becomes a second
 * origin and the published artworks move onto it.
 *
 * `tests/e2e/preload-no-double.spec.ts` asserts the property this depends on —
 * that every origin the first screen needs is preloaded, from the head, before
 * any `<img>`.
 */
/**
 * `modal` is the parallel slot the intercepted photo route renders into.
 *
 * It sits beside `children` rather than inside it, which is what keeps the feed
 * mounted while the overlay is open: the two slots are siblings, so drawing one
 * does not unmount the other. On every route that is not an intercepted photo it
 * renders `@modal/default.tsx`, which is nothing.
 */
/**
 * **`ClerkProvider` is here, and that is a reversal with a price attached.**
 *
 * It was scoped to `(clerk)` and then `(account)` on the argument that a library
 * whose premise is that browsing needs no account should not fetch an auth
 * runtime from a third-party origin on every page. Boyan chose to pay for it
 * anyway (9 December), to have the account menu — name, email, Manage account,
 * Sign out — at the foot of the rail on *every* page rather than only on the
 * three that own a reader's things. The scoped version put a link there instead,
 * one click from the menu, and that reads as a menu that failed to open.
 *
 * **The price, measured after the move and not before it.** The figure quoted
 * when he decided was **43.5 KB gzipped**, measured on `/boards` while the
 * provider was scoped. Global, it is **54.3 KB gzipped / 193.4 KB raw** of
 * clerk-bearing chunks on the feed, and the feed's whole script payload went
 * from 768.0 KB raw to 913.5 KB — **+145.5 KB**. The estimate understated it by
 * about a quarter, because scoping had let Clerk sit in chunks only three routes
 * loaded, and at the root it merges into the ones every route shares. The
 * decision was made on the smaller number; it stands, but the honest figure is
 * this one.
 *
 * **What the reversal bought back, which is not nothing.** Everything downstream
 * of "the browsing routes cannot ask Clerk" is gone: `session-hint.ts` and its
 * cookie regexes, `account-slot.tsx` and its hint-then-server chain, the
 * `(account)` route group, and `app-shell.tsx`'s render-prop slot that existed
 * only so the shell would not import Clerk. Both of 9 December's header bugs
 * were in that machinery — a stale `__client_uat` and a hint reading the wrong
 * cookie — and `useAuth()` cannot have either.
 *
 * **It does not make these pages dynamic.** Without `dynamic`, `ClerkProvider`
 * never reads the request on the server, so `'use cache'` on `/` and
 * `/topic/[slug]` is untouched and the build still reports them as static. The
 * middleware matcher in `src/proxy.ts` is also unchanged: Clerk's middleware
 * still runs on the gated routes only, so §6.4's edge-cached routes keep their
 * hit ratio. What changed is bytes, not cacheability.
 *
 * `afterSignOutUrl` sends a reader who has just signed out to the feed, which is
 * where someone who just left their account wants to be.
 */
export default function RootLayout({ children, modal }: LayoutProps<"/">) {
  return (
    <ClerkProvider appearance={{ theme: shadcn }} afterSignOutUrl="/">
      <html
        lang="en"
        className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
      >
        <body className="min-h-full">
          <QueryProvider>
            {children}
            {modal}
          </QueryProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
