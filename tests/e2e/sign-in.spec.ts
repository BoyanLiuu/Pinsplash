import { expect, test } from "@playwright/test";

import { gotoWall, settle } from "./helpers/wall";

/** The `x-clerk-*` headers on a response, which say whether the middleware ran. */
const clerkHeadersOf = (response: { headers: () => Record<string, string> }) =>
  Object.keys(response.headers()).filter((name) => name.startsWith("x-clerk"));

/**
 * Clerk is installed, and the library did not pay for it (M10a).
 *
 * **These are mostly negative assertions, which is the point.** The milestone's
 * objective is that browsing stays open to everyone, and the two ways
 * installing an auth provider breaks that are both invisible to a reader:
 * Clerk's browser runtime arriving on every feed page, and Clerk's middleware
 * running in front of routes the edge is supposed to answer. Neither shows up
 * in a screenshot or a unit test.
 *
 * No sign-up is attempted here. Clerk's bot protection blocks automated
 * browsers, and `@clerk/testing` is what the real flow needs — which belongs
 * with the gate rather than with its installation.
 */

const WIDTH = 1200;

test("the sign-in screen renders, which only the scoped provider allows", async ({
  page,
}) => {
  await page.goto("/sign-in");

  // Clerk's own component, which renders only where `ClerkProvider` does — so
  // this is also the check that moving the provider off the root did not take
  // it away from the two routes that need it.
  await expect(
    page.getByRole("heading", { name: /sign in/i }).first(),
  ).toBeVisible({ timeout: 15_000 });

  /**
   * **The `shadcn` theme is deliberately not asserted here.** The first version
   * read `fontFamily` off `<body>` and matched Geist — which the root layout
   * sets for every page, so it passed with the theme *and* its CSS import both
   * deleted. A review named it.
   *
   * What the theme changes is Clerk's own palette and radii, through the shadcn
   * CSS variables `globals.css` already defines — reaching Clerk's card in the
   * ordinary DOM, **not** a shadow root, which an earlier version of this note
   * claimed. Measured: the only shadow host on this page is Next's route
   * announcer. It is still a visual judgement rather than something a
   * meaningful assertion here can hold, and a test that cannot fail is worse
   * than no test.
   */
});

test("the header offers sign-in from the feed", async ({ page }) => {
  await gotoWall(page, WIDTH);

  const logIn = page.getByRole("link", { name: "Log in" });
  await expect(logIn).toBeVisible();
  await logIn.click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("browsing loads no Clerk runtime at all", async ({ page }) => {
  /**
   * **What this catches: `ClerkProvider` drifting back into the root layout**,
   * which is where `clerk init` puts it and where it was for the first minutes
   * of this milestone. From there it fetches Clerk's scripts from Clerk's own
   * origin on every page of a library whose first requirement is that browsing
   * needs no account — and it would also tell every visitor which auth provider
   * the site uses. `app/sign-in/layout.tsx` carries the argument.
   */
  const clerkRequests: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/clerk|accounts\.dev/i.test(url)) clerkRequests.push(url);
  });

  await gotoWall(page, WIDTH);
  /**
   * **Waited past hydration, not just past the HTML.** `ClerkProvider` loads
   * its scripts from the *client*, so the first version — which asserted as
   * soon as a tile existed in the server HTML — passed with the provider back
   * at the root. A review caught it, and mutation-testing confirms this version
   * fails with the provider restored to the root layout. `settle()` is two
   * animation frames after hydration, which is what makes the wait real.
   *
   * A `scrollToBottom` sat here too and bought nothing: it is a bare
   * `window.scrollTo`, so whatever client work it triggers fired on the next
   * frame, after the navigation that used to follow had already begun.
   *
   * **And one route, not two.** A second `goto("/topic/water")` followed, which
   * a review measured as buying nothing: the two routes load a byte-identical
   * set of 19 chunks under the same shell, and `goto` is a hard navigation so
   * it did not exercise the client router either. It cost +97 ms and **+40 live
   * fetches to the museum's CDN** — and `playwright.config.ts` names exactly
   * those third-party image fetches as the reason this suite carries a retry.
   */
  await settle(page);

  expect(
    clerkRequests,
    `browsing fetched Clerk: ${clerkRequests.join(", ")}`,
  ).toEqual([]);
});

test("the edge-cached routes are not behind Clerk's middleware", async ({
  request,
}) => {
  /**
   * **What this catches: the generated denylist matcher coming back.**
   * `clerk init` writes a matcher covering everything that is not a static
   * file, which here is `/`, the nine topic pages, every `/photo/[id]` and
   * `/api/feed` — the routes §6.4's hit ratio is about. Middleware runs before
   * the edge cache, so that matcher puts a session lookup in front of all of
   * them.
   *
   * Clerk's middleware announces itself in response headers
   * (`x-clerk-auth-status`), which is how `tiny-url` measured the same mistake
   * on its `/:slug` hot path. Their absence here is the assertion.
   */
  for (const path of ["/", "/topic/water", "/api/feed?size=3"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBeLessThan(400);

    expect(clerkHeadersOf(response), `${path} ran Clerk's middleware`).toEqual(
      [],
    );
  }
});

test("but it does run on the routes the allowlist names", async ({
  request,
}) => {
  /**
   * **The other half of the pair, and without it the whole file passes with
   * `src/proxy.ts` deleted** — which a review demonstrated. An allowlist that
   * matches nothing looks exactly like an allowlist that matches the right
   * things, from the outside, until a gate is added and silently fails open.
   *
   * `x-clerk-auth-status` is the signal: `@clerk/backend`'s debug headers
   * always set it for a signed-out request state, and `clerkMiddleware` appends
   * them to the response.
   *
   * **`/sign-in` alone, and `/boards` was dropped from this list.** It proved
   * the same property while pinning three matcher patterns that nothing read —
   * so deleting that dead config would have broken a test, which is the worst
   * possible shape for the cheapest available cleanup. A review caught it. When
   * the gate adds routes here, they bring their own assertions.
   *
   * The `request` fixture rather than `page.request`: neither of these two
   * tests touches the DOM, and a browser page per HTTP assertion is two
   * launches a run for nothing.
   */
  const response = await request.get("/sign-in");
  expect(response.status()).toBeLessThan(400);
  expect(
    clerkHeadersOf(response),
    "/sign-in is in the matcher but Clerk's middleware did not run",
  ).toContain("x-clerk-auth-status");
});
