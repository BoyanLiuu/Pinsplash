# Pinsplash — project rules

Workspace-wide rules (stack defaults, commit format, the git permission rule)
live one directory up and are not repeated here. This file holds only what is
specific to this app.

## What this app is

A read-only masonry image feed over two sources. No sign-in, no writes, no
Server Actions. The architecture document, the build plan and the UX
deliverables are kept outside this repository and are unpublished — refer to
them by name, never by path.

## Rules this project adds

- **`src/components/ui/` is shadcn/ui as installed.** Do not restyle it, and do
  not edit the generated block in `src/app/globals.css`. This app's own CSS is
  appended below that block, under its own banner comment.
- **Three places share the breakpoint numbers**: `src/lib/masonry/breakpoints.ts`,
  the media queries in `globals.css`, and the `sizes` attribute on every tile.
  Change one and change all three; the browser check that compares the first two
  is `tests/e2e/first-paint-no-js.spec.ts`.
- **The layout function is pure and deterministic**, and must give identical
  results in Node and in the browser — it is computed on the server for the first
  page. Only `+`, `×`, `÷` and comparisons, no `Math` functions whose precision
  is engine-defined.
- **`src/lib/images/resolve-images.ts` is the only module that knows a pin's
  source.** Everything downstream handles one shape.
- **No `next/image`.** Unsplash's guidelines require hotlinking, and their CDN
  already does the resizing.
- **Parse every boundary with Zod**, not a cast: the feed route's query string,
  the cursor, both source APIs in the ingest scripts, and the feed response on
  the client.
- **`pnpm check` is the gate** — typecheck, lint, format check, unit tests and a
  production build. `pnpm test:e2e` builds and serves the app itself.
- **Every unit test names the bug it catches.** A test that only restates the
  implementation gets deleted rather than kept for the count.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
