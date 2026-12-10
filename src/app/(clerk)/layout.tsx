import { Suspense } from "react";

/**
 * The frame around the two screens Clerk draws.
 *
 * **It used to own `ClerkProvider`, and that was the whole point of it.** The
 * provider was scoped here so that a library whose premise is that browsing
 * needs no account would not fetch an auth runtime on every page — an argument
 * this file carried at length, and which M10c priced at 43.5 KB gzipped. Boyan
 * chose to pay that to have the account menu on every page, so the provider
 * moved to the root layout, which now carries the reasoning and the number.
 *
 * **What is left is the frame, and it is still worth a layout.** The centring
 * and the `<Suspense>` are shared by `/sign-in` and `/sign-up` and belong to
 * neither — the boundary is what `cacheComponents` requires around a component
 * that reads the request, which Clerk's catch-all screens do. Putting it in each
 * page instead was the first version, and a review showed the two copies had
 * drifted within minutes.
 *
 * The `shadcn` theme moved with the provider; it is an appearance prop, so it
 * applies to these screens from the root.
 */
export default function ClerkScreenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Suspense>{children}</Suspense>
    </div>
  );
}
