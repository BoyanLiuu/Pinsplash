import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import { Suspense } from "react";

/*
 * The two screens Clerk draws, and the only place in the app that loads it.
 *
 * **`ClerkProvider` fetches Clerk's browser scripts from the Clerk instance's
 * own origin**, so wherever it renders, that origin is contacted. At the root —
 * where `clerk init` puts it — that is every page of a library whose whole point
 * is that browsing needs no account: the feed, the nine topic tabs, every
 * artwork, and the share links people open from them. §1.3's argument is that
 * images are nearly all the bytes; a third-party auth runtime on routes with
 * nothing to authenticate is the opposite of that.
 *
 * Nothing else misses it. `auth()` and `currentUser()` from
 * `@clerk/nextjs/server` need no provider, and the only components that *do* are
 * Clerk's own prebuilt screens — which are exactly the two routes below.
 * `tests/e2e/sign-in.spec.ts` guards both halves: these screens render, and
 * browsing fetches nothing from Clerk.
 *
 * **A route group, `(clerk)`, and not two copies of this file.** The first
 * version put an identical layout in each route and argued that the alternative
 * was "a route group whose purpose needs explaining" — which was wrong twice. A
 * group adds no URL segment, so this is the mechanism Next provides for exactly
 * this; and `(clerk)` explains itself. The copies had also already drifted
 * within minutes of being written, and what was duplicated was mostly *this
 * comment* rather than the six lines of code — the half that actually rots. A
 * review named it.
 *
 * The `shadcn` theme because `components.json` is in this project: without it
 * Clerk's screens arrive in their own palette and type, and the two pages that
 * ask a reader to trust us look like somebody else's.
 *
 * **The centring frame and the `<Suspense>` live here**, not in each page, for
 * the same reason. The boundary is what `cacheComponents` requires around a
 * component that reads the request, which Clerk's catch-all screens do.
 */
export default function ClerkScreenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ClerkProvider appearance={{ theme: shadcn }}>
      <div className="flex min-h-screen items-center justify-center">
        <Suspense>{children}</Suspense>
      </div>
    </ClerkProvider>
  );
}
