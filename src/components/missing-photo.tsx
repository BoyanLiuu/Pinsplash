import Link from "next/link";

import { TextPanel } from "@/components/text-panel";
import { Button } from "@/components/ui/button";

/**
 * The answer to a link to an image the library does not hold.
 *
 * **An ordinary outcome, not an error.** A shared link outlives the library it
 * was shared from, and the ingest is a script someone runs by hand. So this
 * offers the way on rather than apologising.
 *
 * **One component, because `notFound()` is not available to both routes.** The
 * cold page could call it; the intercepted overlay cannot — a parallel slot has
 * no boundary for it to land in, so Next replaces the *entire app* with its bare
 * "404, This page could not be found", feed and shell and every way back
 * (measured during review). The first fix kept `notFound()` on the cold page and
 * hand-copied this copy into the overlay, which left the same sentence in two
 * files and the trap still sitting in the sibling route for the next person to
 * copy. Expressing "no such pin" as *a thing you render* removes the trap
 * instead of forbidding it: there is no `notFound()` in either route now, and
 * nothing to guard with a test about source text.
 *
 * The one real difference is the way out, so that is the one prop: the cold page
 * is a dead end without a link to the feed, and the overlay already has the feed
 * behind it.
 */
export const MissingPhoto = ({
  /** Show a link to the feed — true on a page, false inside the overlay. */
  withFeedLink = false,
}: {
  withFeedLink?: boolean;
}) => (
  <TextPanel>
    <h1 className="text-2xl font-semibold">That image is not here</h1>
    <p className="mt-2 text-sm text-muted-foreground">
      The link may be older than the library — nothing in Pinsplash is permanent
      until an ingest puts it there.
      {withFeedLink ? null : " Close this to go back to the feed."}
    </p>
    {withFeedLink ? (
      // shadcn's own link button, not a hand-styled anchor: the underline, the
      // focus ring and the hover colour are the ones every other control uses.
      <Button asChild variant="link" className="mt-4 px-0">
        <Link href="/">Back to the feed</Link>
      </Button>
    ) : null}
  </TextPanel>
);
