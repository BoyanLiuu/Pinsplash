/**
 * The three page sizes, in a module that imports nothing.
 *
 * **They were in `schema.ts`, and that cost 32 KB gzipped in the browser.**
 * `schema.ts` builds about fifteen Zod schemas at module scope, so importing a
 * single `const` from it pulls the whole validation library into the client
 * bundle — nothing can tree-shake a module whose top level runs. `page-size.ts`
 * imported `MAX_PAGE_SIZE` from there, and that one line was 69% of this
 * milestone's JavaScript growth: 114,547 bytes raw / 32,419 gzipped, of which
 * **71% never executed** (measured with V8 coverage after scrolling the entire
 * feed — JSON-Schema conversion, `.pick()` guards, `ZodError.format`, bigint and
 * surrogate helpers, none of it reachable from this app).
 *
 * So: the numbers live here, `schema.ts` imports them for its own validators,
 * and the client gets three integers.
 */

/**
 * The largest page the server will ever return, whatever `size` asks for.
 *
 * A client asking for more gets a 400, and a 400 is never retried — so the feed
 * would simply stop. `pageSizeFor` clamps to this for that reason.
 */
export const MAX_PAGE_SIZE = 50;

/** What a request with no `size` gets. Two to three screens at 3 or 4 columns. */
export const DEFAULT_PAGE_SIZE = 32;

/**
 * The first page a server-rendered feed asks for, bigger than a later one.
 *
 * It has to fill the viewport at five columns. It does **not** also manage to
 * leave the sentinel outside its prefetch margin — M5 measured that no page size
 * can, because a taller viewport both enlarges the margin and leaves less wall
 * below the fold, which is why the sentinel's lead distance is zero until the
 * reader scrolls (`feed-wall.tsx`).
 *
 * Shared by the home feed, the search results and the e2e specs that count
 * tiles, so a change here cannot leave one of the three expecting the old
 * number.
 */
export const FIRST_PAGE_SIZE = 40;

/**
 * The longest search query any part of the app will carry, in characters.
 *
 * **One number, because three places enforce it.** `schema.ts` rejects anything
 * longer at `/api/feed`, `recent.ts` refuses to store it, and `search-url.ts`
 * truncates the page's own URL to it. They were 200 three times over, and a
 * review found what happens when the page does *not*: a 239-character query
 * rendered a heading, a count and forty tiles, and then every continuation
 * 400ed with "q: Too big" — a permanent error row under perfectly good results.
 *
 * Truncating rather than rejecting, because the page's URL is editable by hand
 * and arrives mangled from chat apps: 200 characters of someone's query is a
 * search, and an error screen is not. The same reasoning as dropping an
 * unknown filter instead of 400ing on it.
 */
export const MAX_QUERY_LENGTH = 200;
