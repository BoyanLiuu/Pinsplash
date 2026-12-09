/**
 * Where an increment is posted.
 *
 * **Its own module, so the browser bundle has no value edge to zod.** Two
 * `"use client"` modules want this string — `record-view.tsx` through
 * `reportCount`, and `use-download.ts` — and taking it from `schema.ts` would
 * make them value-importers of a module that builds a zod schema at module
 * scope. Every other zod-bearing module in this project is reached from client
 * code through `import type` alone; a review caught M10b being the first
 * exception, and whether the bundler shook it out again was a guess the code did
 * not need to make.
 */
export const COUNTS_ENDPOINT = "/api/counts";
