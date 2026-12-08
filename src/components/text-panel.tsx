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
