import { Home, Search } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Input } from "@/components/ui/input";

/**
 * The page chrome from `impeccable/ux-1-feed.png`: an icon rail on the left, a
 * sticky top bar holding the search field, and — below 640 px, where the rail is
 * hidden — a bottom tab bar.
 *
 * Two destinations, not the prototype's five. Boards, Likes and History were
 * part of the signed-in scope that was cut, so the rail holds Home and Search
 * (ARCHITECTURE Appendix E).
 *
 * A Server Component: nothing here is interactive beyond links and a GET form,
 * both of which work with no JavaScript.
 */

const NAV = [
  { href: "/", label: "Home", icon: Home },
  { href: "/search", label: "Search", icon: Search },
] as const;

type NavHref = (typeof NAV)[number]["href"];

type AppShellProps = {
  /** Marks the current nav destination, for `aria-current`. */
  current?: NavHref;
  children: ReactNode;
};

/**
 * The two destinations, rendered twice: once down the rail and once across the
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

export const AppShell = ({ current, children }: AppShellProps) => (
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

    <nav
      aria-label="Main"
      className="sticky top-0 z-30 hidden h-screen flex-col items-center gap-1 bg-sidebar px-2 py-4 text-sidebar-foreground sm:flex"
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
      <NavLinks
        current={current}
        className="flex w-full flex-col items-center gap-1 rounded-md py-2 text-[11px] font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
      />
    </nav>

    <div className="flex min-w-0 flex-col pb-24 sm:pb-0">
      <header className="sticky top-0 z-25 flex h-[60px] items-center gap-4 bg-background px-[var(--pad)] sm:h-[72px]">
        {/* A plain GET form. It navigates to `/search?q=…` with no JavaScript, so
            the entry point works before any script loads. M7 adds the debounced
            client input and the recent-search suggestions on top of it. */}
        <form
          action="/search"
          role="search"
          className="relative max-w-xl flex-1"
        >
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          {/* Not prefilled from the current query, on purpose: the shell is
              rendered by cached pages, and reading `searchParams` here would put
              every page's whole chrome behind a request-time boundary. The
              search page shows the query it is answering in its own header, and
              M7's client input takes over prefilling from the URL. */}
          <Input
            type="search"
            name="q"
            aria-label="Search photos"
            placeholder="Search photos: fog, kyoto, turquoise lake"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className="h-10 pl-9"
          />
        </form>
      </header>

      {/* The topic tabs (M7) go inside `main`, not between it and the top bar:
          they are content a reader navigates with, they share the page's
          horizontal padding, and the skip link should land above them. */}
      <main
        id="view"
        tabIndex={-1}
        className="min-w-0 flex-1 px-[var(--pad)] pb-10 focus-visible:outline-none"
      >
        {children}
      </main>
    </div>

    {/* The same two destinations as the rail, which is hidden at this width. Only
        one of the two is ever in the accessibility tree, because the other is
        `display: none`, so they can share a label. */}
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 bg-sidebar px-1 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] text-sidebar-foreground sm:hidden"
    >
      <NavLinks
        current={current}
        className="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10.5px] font-medium text-sidebar-foreground/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
      />
    </nav>
  </div>
);
