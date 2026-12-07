import Link from "next/link";

import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";

/**
 * The answer to a link to an image the library does not hold.
 *
 * An ordinary outcome, not an error: a shared link outlives the library it was
 * shared from, and the ingest is a script someone runs by hand. So it offers the
 * feed rather than apologising.
 *
 * **The HTTP status is 200, not 404.** The page reads `params` inside a
 * `Suspense` boundary, as `cacheComponents` requires, so the response has
 * already begun streaming by the time `getPin` answers — the status line is
 * gone. The alternative is making the whole page per-request to keep a status
 * code that nothing here reads: the site is `noindex` (`robots.ts`), so no
 * crawler is relying on it.
 */
export default function PhotoNotFound() {
  return (
    <AppShell>
      <div className="max-w-xl py-16">
        <h1 className="text-2xl font-semibold">That image is not here</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The link may be older than the library — nothing in Pinsplash is
          permanent until an ingest puts it there.
        </p>
        {/* shadcn's own link button, not a hand-styled anchor: the underline,
            the focus ring and the hover colour are the ones every other control
            in the app already uses. */}
        <Button asChild variant="link" className="mt-4 px-0">
          <Link href="/">Back to the feed</Link>
        </Button>
      </div>
    </AppShell>
  );
}
