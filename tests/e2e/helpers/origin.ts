/**
 * Where the suite's server lives, in one place.
 *
 * **Extracted from `playwright.config.ts` at M10**, because the helpers need it
 * too: `firstPage` used to call `getFeedPage` in the Playwright process, and
 * from M10 that would mean importing the Prisma client into a CJS test runner
 * (`SyntaxError: Cannot use 'import.meta' outside a module`) and opening a
 * second connection pool per worker against a pooler that allows fifteen for
 * the whole Supabase project. It asks the running server instead — which is
 * also the more honest question for an end-to-end suite.
 *
 * The config still owns `baseURL` and `webServer.url`; both read these.
 */

// 3031 = project 31, not the shared default. Port 3000 is routinely occupied by
// another app in this workspace, and reusing a server on a shared port silently
// runs the whole suite against whatever answered.
export const PORT = 3031;

// `localhost`, NOT `127.0.0.1`. `next start -H localhost` binds whatever
// `localhost` resolves to, which on macOS is `::1` first — so a config pointed at
// `127.0.0.1` waits for a server that is listening on the other loopback address
// and fails with "Timed out waiting 240000ms from config.webServer", which reads
// like a slow build rather than a wrong address.
export const ORIGIN = `http://localhost:${PORT}`;
