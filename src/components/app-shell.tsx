import { Clock, Heart, Home, LayoutGrid, Upload } from "lucide-react";
import Link from "next/link";

import { AccountMenu } from "@/components/account-menu";
import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";

import { HeaderSearchForm } from "@/components/search-suggest";

/**
 * The page chrome from `impeccable/ux-1-feed.png`: an icon rail on the left, a
 * sticky top bar holding the search field, and — below 640 px, where the rail is
 * hidden — a bottom tab bar.
 *
 * The prototype's destinations (`ux-20`). `NAV` below carries the history.
 *
 * A Server Component: nothing here is interactive beyond links and a GET form,
 * both of which work with no JavaScript.
 */

/**
 * The rail's destinations.
 *
 * **Four, where M1 had two and the prototype drew five.** Boards, Likes and
 * History were part of the signed-in scope the 5 December revision cut, and the
 * 7 December reversal brought them back — all three are device-local, so none of
 * them waits for an account.
 *
 * **Search left the rail with the search landing** (8 December 2026). It pointed
 * at `/search`, and with no query that page is no longer a page: it redirects
 * home. A rail item that bounces the reader back where they started is worse
 * than no item, and search is not missing — the field is in the header of every
 * page, on phones too, with its own dropdown of recents and tags. `ux-20` drew
 * five because the comps had a landing to send people to.
 *
 * The phone tab bar renders the same list, so its column count follows from the
 * length rather than being written out again.
 */
const NAV = [
  { href: "/", label: "Home", icon: Home },
  { href: "/boards", label: "Boards", icon: LayoutGrid },
  { href: "/likes", label: "Likes", icon: Heart },
  { href: "/history", label: "History", icon: Clock },
] as const;

type NavHref = (typeof NAV)[number]["href"];

/**
 * One rail item's shape, shared by the destinations and the account control.
 *
 * The account control is not a destination — it carries no `aria-current`, and
 * signed in it is Clerk's avatar rather than a link — but it is in the same
 * 80 px column and has to read as the same kind of thing. Written out twice, the
 * hover and focus treatments would drift within a week.
 */
const RAIL_ITEM =
  "flex w-full flex-col items-center gap-1 rounded-md py-2 text-[11px] font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground";

/**
 * The same control in the header, which only phones see.
 *
 * Horizontal rather than stacked, because a 60 px header beside a search field
 * is not the 80 px column the rail version is drawn for.
 */
const HEADER_ACCOUNT =
  "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

type AppShellProps = {
  /** Marks the current nav destination, for `aria-current`. */
  current?: NavHref;
  /**
   * The search field, when the page has a better one than the default.
   *
   * `/search` passes M7's client input, which prefills from the URL, refines
   * live and remembers what was searched. Every other page gets the GET form
   * with the suggestions dropdown below — which is the point of the slot: the shell stays a Server
   * Component rendered inside a cached page, and the one route that is already
   * request-bound is the only one that ships the client component.
   */
  search?: ReactNode;
  children: ReactNode;
};

/**
 * The destinations, rendered twice: once down the rail and once across the
 * phone tab bar. Only the typography and spacing differ, so `className` is the
 * difference and everything else — including which link is marked as the current
 * page — has one owner. Threading `aria-current` to one copy and not the other
 * is a defect that looks correct in whichever one you happen to open.
 */
const NavLinks = ({
  current,
  className,
}: {
  current?: NavHref;
  className: string;
}) =>
  NAV.map(({ href, label, icon: Icon }) => (
    <Link
      key={href}
      href={href}
      aria-current={current === href ? "page" : undefined}
      className={className}
    >
      <Icon aria-hidden className="size-5" />
      {label}
    </Link>
  ));

export const AppShell = ({ current, search, children }: AppShellProps) => (
  <div className="grid min-h-screen grid-cols-1 sm:grid-cols-[80px_minmax(0,1fr)]">
    {/* The prototype's bypass link. First in the DOM, visible only on focus, and
        it targets `main`, which is given `tabindex="-1"` so the browser moves
        focus there rather than only scrolling to it. */}
    <a
      href="#view"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring"
    >
      Skip to content
    </a>

    {/**
     * **A column, not just a `<nav>`, since M10c.** The account control sits at
     * the bottom of the rail (Boyan, 9 December: *"can we put log off icon on
     * bottom left"*) and it is not a destination — signed in it is Clerk's
     * avatar and its sign-out menu. Putting it inside `aria-label="Main"` would
     * announce it as part of the site navigation, so the nav keeps the
     * destinations and this wrapper owns the column.
     */}
    <div className="sticky top-0 z-30 hidden h-screen flex-col items-center bg-sidebar px-2 py-4 text-sidebar-foreground sm:flex">
      <nav
        aria-label="Main"
        className="flex w-full flex-col items-center gap-1"
      >
        <Link
          href="/"
          className="mb-4 flex flex-col items-center gap-1 rounded-md px-1 py-1 text-[11px] font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span
            aria-hidden
            className="flex size-8 items-center justify-center rounded-md bg-sidebar-accent text-sidebar-accent-foreground"
          >
            P
          </span>
          Pinsplash
        </Link>
        <NavLinks current={current} className={RAIL_ITEM} />
      </nav>

      {/* `mt-auto` rather than a fixed offset, so it sits on the bottom edge at
          every height and never collides with the destinations above it.

          `data-account` on both copies because the specs need to name *this*
          control: `/boards` signed out also has a `Log in` in `#view`, and at
          desktop widths the header's copy is `display: none` — so neither
          `getByRole("banner")` nor an unscoped `Log in` identifies it any
          more. */}
      <div
        data-account
        className="mt-auto flex w-full flex-col items-center pt-4"
      >
        <AccountMenu className={RAIL_ITEM} />
      </div>
    </div>

    <div className="flex min-w-0 flex-col pb-24 sm:pb-0">
      <header className="sticky top-0 z-25 flex h-[60px] items-center gap-4 bg-background px-[var(--pad)] sm:h-[72px]">
        {search ?? <HeaderSearchForm />}
        {/**
         * **An action, not a sixth destination.** The prototype's rail is five
         * and `ux-20` draws it; Upload is a thing you do rather than a place
         * you go, so it sits here — where Unsplash and every app of this shape
         * puts it — instead of growing the rail the comps fix.
         *
         * A plain link, so it works with no JavaScript and costs the header
         * nothing.
         */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {/**
           * **The same control, for the widths where there is no rail.** Below
           * 640 px the rail is `display: none` and the destinations move to the
           * bottom tab bar, so without this copy a phone reader would have no
           * way to reach their account or sign out at all. `NavLinks` above is
           * rendered twice for exactly this reason, and only one of the two is
           * ever in the accessibility tree.
           *
           * **This used to be a render-prop slot** so that `app-shell.tsx` would
           * not import Clerk and put it in the module graph of every route.
           * `ClerkProvider` is at the root now — see `app/layout.tsx` for what
           * that costs and why Boyan chose it — so the indirection protects
           * nothing and `AccountMenu` is imported directly.
           */}
          <div data-account className="sm:hidden">
            <AccountMenu className={HEADER_ACCOUNT} />
          </div>
          <Button asChild variant="outline">
            <Link href="/upload">
              <Upload aria-hidden />
              <span className="hidden sm:inline">Submit an artwork</span>
              <span className="sr-only sm:hidden">Submit an artwork</span>
            </Link>
          </Button>
        </div>
      </header>

      {/* The topic tabs go inside `main`, not between it and the top bar: they
          are content a reader navigates with, they share the page's horizontal
          padding, and the skip link lands above them. */}
      <main
        id="view"
        tabIndex={-1}
        className="min-w-0 flex-1 px-[var(--pad)] pb-10 focus-visible:outline-none"
      >
        {children}
      </main>
    </div>

    {/* The same destinations as the rail, which is hidden at this width. Only
        one of the two is ever in the accessibility tree, because the other is
        `display: none`, so they can share a label. */}
    <nav
      aria-label="Main"
      // The column count comes from `NAV.length`, so adding a destination does
      // not leave the tab bar silently clipping one.
      style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }}
      className="fixed inset-x-0 bottom-0 z-30 grid bg-sidebar px-1 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] text-sidebar-foreground sm:hidden"
    >
      <NavLinks
        current={current}
        className="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10.5px] font-medium text-sidebar-foreground/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
      />
    </nav>
  </div>
);
