import Link from "next/link";

import { Button } from "@/components/ui/button";

/**
 * The app's one text column: a dead end, an empty result, a loading state.
 *
 * **Promoted to a component because the alternative keeps happening.** M7
 * deleted a local version of this and immediately grew three copies of
 * `max-w-xl py-10` in one file, with the deleted one's comment explaining
 * exactly why that is a mistake — "two copies of the same four lines of markup,
 * which is how one of them ends up restyled and the other not". By M8a there
 * were four: the search landing (since deleted), the empty search, the missing
 * photo, and the empty likes wall. They are all the same box and should stay that way.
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
  headingId,
}: {
  as?: "h1" | "h2";
  title: string;
  body: React.ReactNode;
  /**
   * Where to go instead, when there is somewhere worth sending them.
   *
   * Optional, because "Back to the feed" is not always worth saying: the rail is
   * always on screen with Home in it, so a second way home is a control that
   * earns nothing (Boyan, 8 December 2026).
   *
   */
  href?: string;
  linkText?: string;
  /**
   * A control instead of, or beside, the link — "Clear" on an empty history.
   *
   * Nearly deleted on 8 December: removing the duplicate "New board" took its
   * last caller, and a review found the slot dead the same afternoon. It came
   * back an hour later when a second review found `device-wall.tsx` hand-rolling
   * this whole component to get it, which is the duplication
   * `TextPanel`'s own history is a record of.
   */
  children?: React.ReactNode;
  /**
   * Send focus here when the panel appears, by id.
   *
   * **For the empty states whose own control emptied them.** The last heart on
   * `/likes` and Clear beside a one-item history are *inside* what they remove,
   * so activating one unmounts the focused element and drops focus to `<body>`
   * — the failure `focus-kept.spec.ts` exists to prevent. The id and the
   * `tabIndex` go together, which is why this is one prop and not two.
   */
  headingId?: string;
}) => (
  <TextPanel>
    {as === "h1" ? (
      <h1
        className="text-2xl font-semibold"
        id={headingId}
        tabIndex={headingId === undefined ? undefined : -1}
      >
        {title}
      </h1>
    ) : (
      <h2
        className="text-lg font-semibold"
        id={headingId}
        tabIndex={headingId === undefined ? undefined : -1}
      >
        {title}
      </h2>
    )}
    <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    {href === undefined && children === undefined ? null : (
      <div className="mt-4 flex items-center gap-3">
        {href === undefined ? null : (
          <Button asChild variant="link" className="px-0">
            <Link href={href}>{linkText}</Link>
          </Button>
        )}
        {children}
      </div>
    )}
  </TextPanel>
);
