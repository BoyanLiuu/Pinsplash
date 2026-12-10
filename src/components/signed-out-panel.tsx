import Link from "next/link";

import { DeadEnd } from "@/components/text-panel";
import { Button } from "@/components/ui/button";

/**
 * What `/boards` and `/likes` show a visitor with no account (`ux-17`, M10a).
 *
 * **A panel, not a redirect, and `ux-17` is explicit about it.** The middleware
 * could bounce a signed-out visitor to `/sign-in` — `proxy.ts` records why it
 * does not — but that answers a question the reader did not ask. They clicked
 * "Boards"; the honest reply is *what boards are and why an account is needed*,
 * on the page they asked for, with the way in beside it. A form with no
 * explanation is the version of this that makes people leave.
 *
 * **It is not an error state**, which is the distinction `useLiked` and
 * `useBoards` exist to report: they return `null` rather than throwing, so this
 * renders where `ux-15`'s failure panel would otherwise. On a library anyone may
 * browse, having no account is the *common* case, not a fault.
 *
 * Built on `DeadEnd` because the shape is the one it already draws — a heading,
 * a sentence, a control — and a second near-copy of that is what its own
 * comment history is a record of.
 */
export const SignedOutPanel = ({
  title,
  body,
}: {
  title: string;
  /** Why an account, in the reader's terms rather than the schema's. */
  body: string;
}) => (
  <DeadEnd as="h1" title={title} body={body}>
    {/*
      Both ways in, because `ux-16` offers both and a reader who has never been
      here needs the second one. `Log in` is the quieter of the two: most people
      reaching this panel have an account, and the one who does not is served by
      the primary control.
    */}
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild>
        <Link href="/sign-up">Create a free account</Link>
      </Button>
      <Button asChild variant="ghost" className="text-muted-foreground">
        <Link href="/sign-in">Log in</Link>
      </Button>
    </div>
  </DeadEnd>
);
