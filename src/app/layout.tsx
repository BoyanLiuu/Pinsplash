import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";

import { QueryProvider } from "@/components/query-provider";

import "./globals.css";

export const metadata: Metadata = {
  title: "Pinsplash",
  description:
    "A masonry feed of photographs and public-domain artworks, searchable and filterable.",
  // Discoverability is not a goal (ARCHITECTURE §5): no sitemap, no canonical
  // tags, no Open Graph, and `src/app/robots.ts` disallows every crawler.
  robots: { index: false, follow: false },
};

/**
 * **No `preconnect` to the image origins, and that is a measurement, not an
 * oversight.** §6.3 called for one `<link>` per origin to save that origin's
 * first image a DNS lookup and a TLS handshake. In the built page, React puts
 * the wall's ten image preloads at **byte 208** of the response — the first
 * thing in the `<head>` — while a `<link rel="preconnect">`, written in JSX or
 * asked for with `ReactDOM.preconnect`, lands at **byte 9016**, after the
 * stylesheet and the scripts. A preload opens the connection to its origin as
 * soon as it is parsed, so the connections are already being made 8 KB before
 * the preconnect is read.
 *
 * It would only be worth having if a page's first ten tiles were all from one
 * source, leaving the other origin unwarmed. They are not: the first ten are
 * eight photographs and two artworks, so both origins get a preload. Two links
 * on every response that save nothing are not worth keeping, and the museum's
 * origin goes away at M12 regardless.
 *
 * `tests/e2e/preload-no-double.spec.ts` asserts the property this depends on —
 * that both origins are preloaded, from the head, before any `<img>`.
 */
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
