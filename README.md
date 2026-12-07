# Pinsplash

A masonry image feed. One scrolling wall mixing Unsplash photographs with
public-domain artworks from the Art Institute of Chicago, searchable and
filterable, where any image opens in an overlay with its own URL.

Nobody signs in and nothing is ever written by a visitor. The library is filled
by scripts, run by hand.

## Running it

Node 24 and pnpm (the exact version is pinned in `package.json`; `corepack` will
use it).

```bash
pnpm install
pnpm dev          # http://localhost:3031
```

| Command         | What it does                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm check`    | Typecheck, lint, format check, unit tests, production build. The gate every change has to pass |
| `pnpm test`     | Unit tests (Vitest)                                                                            |
| `pnpm test:e2e` | Browser tests (Playwright). Builds the app and serves it first                                 |
| `pnpm format`   | Rewrite with Prettier                                                                          |

## Where things are

| Path                | What lives there                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/lib/masonry/`  | The layout function, the breakpoints, the window search. Pure arithmetic over stored image dimensions |
| `src/lib/images/`   | The width ladder and `resolve-images.ts`, the one module that knows which source a pin came from      |
| `src/lib/feed/`     | Topics, the opaque cursor, the client feed store, page sizing                                         |
| `src/lib/server/`   | `feed-service.ts` — the only thing above it is the feed route and the pages                           |
| `src/app/api/feed/` | `GET /api/feed`, the only data route                                                                  |
| `tests/e2e/`        | The browser checks: first paint, image loading, virtualisation, the overlay                           |

`src/components/ui/` is shadcn/ui as installed and is not restyled.

## Image sources and credit

- **Unsplash photographs** are hotlinked from `images.unsplash.com`, never
  copied, as Unsplash's API guidelines require. Every photo is credited to its
  photographer and to Unsplash, with the UTM parameters their guidelines ask
  for.
- **Artworks** are public-domain works from the Art Institute of Chicago, used
  only where their API marks a work `is_public_domain`, credited with the title,
  the artist and the museum, and linked to the artwork's page.

## Design documents

The architecture document, the build plan and the UX deliverables are kept
outside this repository and are unpublished. References to them in the code
describe them rather than linking to them.

## Build status

Phase 1 of four: every screen is built against a committed fixture, with no
database. Phase 2 moves both sources' metadata into Postgres behind identical
service signatures, phase 3 publishes the artwork variants to our own CDN, and
phase 4 measures the budgets and deploys.
