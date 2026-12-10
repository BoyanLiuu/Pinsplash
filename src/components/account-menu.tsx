"use client";

import { UserButton, useAuth } from "@clerk/nextjs";
import { LogIn } from "lucide-react";
import Link from "next/link";

import { Skeleton } from "@/components/ui/skeleton";

/**
 * The account control at the foot of the rail: the avatar, and the menu behind
 * it holding Manage account and Sign out.
 *
 * **One component, where there were two.** `account-slot.tsx` stood here on the
 * browsing routes and read a *cookie hint*, then deferred to whether the server
 * had answered `/api/boards`, because those routes had no `ClerkProvider` to
 * ask. Both of 9 December's header bugs lived in that chain — a `__client_uat`
 * left non-zero after a session ended, and a hint reading `__clerk_db_jwt`,
 * which exists for anonymous visitors on a development instance. The provider is
 * global now (see `app/layout.tsx` for the price), so `useAuth()` answers
 * directly and there is nothing left to be stale.
 *
 * `<UserButton />` rather than a hand-rolled menu: it carries the avatar, the
 * account's email, Manage account and Sign out, and `builder-security` is
 * explicit that auth flows are not ours to re-implement. **It opens on click,
 * not on hover** — that is Clerk's own behaviour and not something to override;
 * a menu that opens on hover is one a reader cannot avoid opening while reaching
 * for something else.
 *
 * **Rendered twice by `app-shell.tsx`** — the rail from 640 px up, the header
 * below that, where the rail is `display: none` — so it takes a `className` for
 * the signed-out link, exactly as `NavLinks` does. The avatar itself is 32 px in
 * both and needs no variant.
 *
 * **A skeleton while Clerk loads, not `Log in`.** The reader sees a quiet circle
 * settle into an avatar rather than a word that turns out to be false, and it is
 * not a hydration risk: the server renders this branch too, because `isLoaded`
 * is false until the browser says otherwise.
 */
export const AccountMenu = ({ className }: { className?: string }) => {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return <Skeleton aria-hidden className="size-8 rounded-full" />;
  }

  if (isSignedIn) return <UserButton />;

  return (
    <Link href="/sign-in" className={className}>
      <LogIn aria-hidden className="size-5" />
      Log in
    </Link>
  );
};
