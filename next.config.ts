import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Caching is explicit and build-checked: cached code says `'use cache'` with a
  // lifetime, and anything that reads the request sits inside `Suspense` or the
  // build fails. That is the point for this project — the home page and every
  // `/api/feed` page are identical for every visitor and are meant to be served
  // from the edge, so making the cached parts visible in the code is the lesson,
  // not an incidental setting.
  cacheComponents: true,

  // OFF ON PURPOSE. `create-next-app` on Next 16.4.6 generates `true`, which
  // shows a permanent error badge in the development overlay on every page. The
  // app does not need partial prefetching — there are five routes and the feed's
  // continuation is driven by the client store, not by prefetched segments.
  partialPrefetching: false,

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
