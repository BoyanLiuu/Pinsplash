import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Pinsplash",
  description:
    "A masonry feed of photographs and public-domain artworks, searchable and filterable.",
  // Discoverability is not a goal (ARCHITECTURE §5): no sitemap, no canonical
  // tags, no Open Graph, and `src/app/robots.ts` disallows every crawler.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">{children}</body>
    </html>
  );
}
