import type { MetadataRoute } from "next";

/**
 * Nothing here is meant to be found through a search engine (ARCHITECTURE §5).
 * The `noindex` metadata in the root layout covers crawlers that render the page;
 * this covers the ones that read `/robots.txt` and stop.
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
