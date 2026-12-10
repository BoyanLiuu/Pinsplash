import { expect, test } from "@playwright/test";

import { gotoWall, settle } from "./helpers/wall";

/** The `x-clerk-*` headers on a response, which say whether the middleware ran. */
const clerkHeadersOf = (response: { headers: () => Record<string, string> }) =>
  Object.keys(response.headers()).filter((name) => name.startsWith("x-clerk"));

/**
 * Clerk is installed, and what the library pays for it (M10a, rewritten M10c).
 *
 * **One of the two promises this file was written for is gone, deliberately.**
 * It asserted that browsing loaded *no* Clerk runtime, which was true while the
 * provider was scoped to a route group and is false now that Boyan has chosen
 * the account menu on every page — `app/layout.tsx` carries the decision and the
 * measured price. A test for a property the product no longer has is worse than
 * no test, so that one is replaced by the figure it was protecting.
 *
 * **The other promise still holds and is the one that mattered more.** Clerk's
 * *middleware* must not run in front of the routes the edge answers: middleware
 * runs before the cache, so a generated denylist matcher would put a session
 * lookup ahead of `/`, the nine topic pages, every `/photo/[id]` and
 * `/api/feed`. Bytes are a cost; that would be a cache miss. The two matcher
 * tests below are unchanged by the reversal.
 *
 * No sign-up is attempted here. Clerk's bot protection blocks automated
 * browsers, and `@clerk/testing` is what the real flow needs — which belongs
 * with the gate rather than with its installation.
 */

const WIDTH = 1200;

test("the sign-in screen renders", async ({ page }) => {
  await page.goto("/sign-in");

  // Clerk's own component, which renders only where `ClerkProvider` does.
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

test("the rail offers sign-in from the feed", async ({ page }) => {
  await gotoWall(page, WIDTH);

  /**
   * **Scoped to the account control, which moved to the foot of the rail in
   * M10c** (Boyan: *"can we put log off icon on bottom left"*). It is rendered
   * twice — the rail for `sm` and up, the header below it, where there is no
   * rail — so `:visible` is what picks the one this width actually shows.
   */
  const logIn = page
    .locator("[data-account]:visible")
    .getByRole("link", { name: "Log in" });
  await expect(logIn).toBeVisible();
  await logIn.click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("the whole app loads Clerk, which is the trade that was chosen", async ({
  page,
}) => {
  /**
   * **This test asserted the opposite until M10c, and the inversion is the
   * point.** It was the file's most load-bearing assertion: browsing fetched
   * nothing from Clerk's origin, enforced so that `ClerkProvider` could not
   * drift back into the root layout — which is where `clerk init` puts it.
   *
   * Boyan moved it there on purpose, for the account menu on every page, and
   * `app/layout.tsx` records what that costs: the feed's script payload went
   * from **768.0 KB raw to 913.5 KB**, of which **193.4 KB raw / 54.3 KB
   * gzipped** is clerk-bearing. Deleting the test would have left the reversal
   * unrecorded in the suite; inverting it means the next person to wonder why
   * the feed loads an auth runtime finds the answer in the thing that would
   * fail if they removed it.
   *
   * **What is NOT given up is below**: Clerk's middleware still does not run in
   * front of the edge-cached routes. Bytes are a cost that shows up once per
   * reader; a session lookup ahead of the cache is a cost per request.
   */
  const clerkRequests: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/clerk|accounts\.dev/i.test(url)) clerkRequests.push(url);
  });

  await gotoWall(page, WIDTH);
  /**
   * **Waited past hydration, not just past the HTML**, which is the detail a
   * review caught when this ran the other way round: `ClerkProvider` loads its
   * scripts from the *client*, so asserting as soon as a tile exists in the
   * server HTML proves nothing either way. `settle()` is two animation frames
   * after hydration.
   */
  await settle(page);

  expect(
    clerkRequests.length,
    "the feed loaded no Clerk runtime, so the provider is no longer global",
  ).toBeGreaterThan(0);

  /**
   * And the rail's control is the avatar's place, signed in or not — reached
   * here in its signed-out form, which only renders once `useAuth()` has
   * answered. That is the second proof the runtime arrived and ran.
   */
  await expect(
    page
      .locator("[data-account]:visible")
      .getByRole("link", { name: "Log in" }),
  ).toBeVisible({ timeout: 15_000 });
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
