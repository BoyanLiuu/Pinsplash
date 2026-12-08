import Link from "next/link";

import { Button } from "@/components/ui/button";

/**
 * The app's one text column: a landing, a dead end, a loading state.
 *
 * **Promoted to a component because the alternative keeps happening.** M7
 * deleted a local version of this and immediately grew three copies of
 * `max-w-xl py-10` in one file, with the deleted one's comment explaining
 * exactly why that is a mistake — "two copies of the same four lines of markup,
 * which is how one of them ends up restyled and the other not". By M8a there
 * were four: the search landing, the empty search, the missing photo, and the
 * empty likes wall. They are all the same box and should stay that way.
 *
 * No heading inside it: the level differs by context — `h1` where the panel is
 * the page, `h2` where a heading already owns it — and that is a caller's
 * decision, not a shared one.
 */
export const TextPanel = ({ children }: { children: React.ReactNode }) => (
  <div className="max-w-xl py-10">{children}</div>
);

/**
 * A dead end: a heading, a sentence, and the way out.
 *
 * **`TextPanel`'s own argument, one level in.** That component exists because
 * two copies of the same four lines of markup is how one of them ends up
 * restyled and the other not — and by M8b there were five copies of *this*
 * inside it: the missing photo, the missing board, a board whose images have
 * left the library, the empty likes wall and the empty boards grid. A review
 * counted them.
 *
 * The heading level is a prop because it differs by context — `h1` where the
 * panel is the page, `h2` where a heading already owns it — which is the same
 * reason `TextPanel` has no heading of its own.
 */
export const DeadEnd = ({
  as = "h2",
  title,
  body,
  href,
  linkText,
  children,
}: {
  as?: "h1" | "h2";
  title: string;
  body: React.ReactNode;
  /** Where to go instead. */
  href: string;
  linkText: string;
  /** A second control beside the link, e.g. Clear or New board. */
  children?: React.ReactNode;
}) => (
  <TextPanel>
    {as === "h1" ? (
      <h1 className="text-2xl font-semibold">{title}</h1>
    ) : (
      <h2 className="text-lg font-semibold">{title}</h2>
    )}
    <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    <div className="mt-4 flex items-center gap-3">
      <Button asChild variant="link" className="px-0">
        <Link href={href}>{linkText}</Link>
      </Button>
      {children}
    </div>
  </TextPanel>
);
