import { expect, test } from "@playwright/test";

import { gotoWall, settle, tileInView } from "./helpers/wall";

/**
 * What a reader with no account meets where boards and likes used to be
 * (`ux-16`, `ux-17`, M10a).
 *
 * **These exist because thirty-four specs were deleted.** Boards and likes moved
 * onto an account, so every spec that arranged one by seeding `localStorage`
 * stopped being able to — and the decision was to delete rather than rewrite
 * them against a signed-in browser. That left the whole new client path with no
 * browser coverage at all, and a review found the consequence immediately: a
 * disabled TanStack query reports `isPending` for ever, so every one of these
 * pages rendered **blank** and the signed-out panel was unreachable. Nothing
 * else in the suite could see it.
 *
 * So this file covers exactly the half that needs no account: the gate, the
 * panels, and the promise that browsing still costs nothing. The signed-in half
 * — arranging a board, dragging a tile, the undo — is manually verified, which
 * is the stated cost of the deletion.
 */

const WIDTH = 1200;

for (const [path, heading] of [
  ["/boards", /sign in to make boards/i],
  ["/likes", /sign in to keep your likes/i],
] as const) {
  test(`${path} invites a signed-out reader in, rather than showing nothing`, async ({
    page,
  }) => {
    await page.goto(path);

    /**
     * **Visible, which is the assertion a blank page fails.** The bug a review
     * found was not a wrong panel — it was no panel: the page rendered empty
     * for ever, because the query it waited on was disabled and a disabled
     * query reports `isPending` permanently.
     */
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();

    /**
     * Both ways in, because `ux-16` offers both — scoped to `#view`, the
     * shell's `<main>`. Unscoped, `Log in` also matches the header's own
     * control, which is on every page and is not what this panel promises.
     */
    const panel = page.locator("#view");
    await expect(
      panel.getByRole("link", { name: /create a free account/i }),
    ).toBeVisible();
    await expect(panel.getByRole("link", { name: /^log in$/i })).toBeVisible();
  });
}

test("a board link opened without an account explains itself", async ({
  page,
}) => {
  // Not "no such board", which is what it would say if the signed-out case fell
  // through to the not-found branch: the board may well exist.
  await page.goto("/boards/some-board-id");
  await expect(
    page.getByRole("heading", { name: /sign in to open this board/i }),
  ).toBeVisible();
});

test("the save popover gates in place, keeping the artwork in view", async ({
  page,
}) => {
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await page.locator(`[data-pin-id="${pinId}"] .tile-save`).click();

  /**
   * **In the popover, not a redirect.** The reader opened this to save *this*
   * artwork; sending them to a form loses that. A review found the first version
   * showing an empty board list with no explanation, which reads as broken
   * rather than gated.
   */
  await expect(page.getByText(/sign in to save this artwork/i)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("browsing signed out asks the server for nothing", async ({ page }) => {
  /**
   * **Why this matters: `LikeButton` renders on forty tiles.** Without a gate on
   * the query, every anonymous page view fetched `/api/likes` and got a `401` —
   * a request per page on a route the edge otherwise answers, and a console
   * error `shell.spec.ts` failed on.
   *
   * **The gate it protects has changed twice.** It was `session-hint.ts`, a
   * cookie read; a review caught that reading `__clerk_db_jwt`, which exists for
   * *anonymous* visitors on a development instance, so the hint was true for
   * every signed-out reader in dev and the request happened anyway — invisible
   * in production. M10c made the provider global and the gate is now
   * `useAuth().isSignedIn`, which cannot be wrong in either direction. The
   * assertion is unchanged, which is the useful part: it survived both
   * mechanisms.
   */
  const collections: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/\/api\/(boards|likes)/.test(url)) collections.push(url);
  });

  await gotoWall(page, WIDTH);
  await settle(page);

  expect(
    collections,
    `browsing fetched collections: ${collections.join(", ")}`,
  ).toEqual([]);
});

test("the heart is on every tile, unfilled, and reaches the gate", async ({
  page,
}) => {
  /**
   * **It renders for everyone**, which is both a product decision and a
   * hydration one. An earlier version rendered nothing without a session, which
   * emptied `ux-1`'s whole hover layer for anonymous readers *and* mismatched:
   * the server has no cookie and drew a heart, the hydrating client with one
   * drew none.
   */
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);
  const heart = page.locator(`[data-pin-id="${pinId}"] .tile-like`);

  await expect(heart).toBeVisible();
  await expect(heart).toHaveAttribute("aria-pressed", "false");

  await heart.click();
  await expect(page).toHaveURL(/\/sign-in\?redirect_url=/);
});

test("a planted session cookie signs nobody in", async ({ page, context }) => {
  /**
   * **Two tests collapsed into one, because the thing they distinguished is
   * gone** (M10c).
   *
   * They were a matched pair while `account-slot.tsx` read a cookie hint on the
   * browsing routes and `account-menu.tsx` asked Clerk on the account routes:
   * the same planted `__client_uat` made the feed's control say `Your boards`
   * and left `/boards` saying `Log in`. That asymmetry *was* Boyan's fourth bug
   * — the header claiming a session the page refused — and the hint is now
   * deleted, so there is one mechanism and one answer.
   *
   * **It is still worth one test.** A cookie named like Clerk's is the cheapest
   * thing an attacker or a stale tab can produce, and what it must buy is
   * nothing: `useAuth()` verifies, and `requireOwner()` verifies again on the
   * server. Asserting that on both a browsing route and an account route is the
   * whole of what the pair used to cover.
   */
  await context.addCookies([
    {
      name: "__client_uat",
      value: String(Math.floor(Date.now() / 1000)),
      domain: "localhost",
      path: "/",
    },
  ]);

  for (const path of ["/", "/boards"]) {
    await page.goto(path);

    const account = page.locator("[data-account]:visible");
    await expect(
      account.getByRole("link", { name: "Log in" }),
      `${path} believed a planted cookie`,
    ).toBeVisible({ timeout: 15_000 });
  }
});

test("a signed-out rail offers the way in", async ({ page }) => {
  // The other half of the pair: without the cookie the label is `Log in`, which
  // is also what the server renders and what the client must first agree with.
  await gotoWall(page, WIDTH);

  const account = page.locator("[data-account]:visible");
  await expect(account.getByRole("link", { name: "Log in" })).toBeVisible();
  await expect(account.getByRole("link", { name: "Account" })).toHaveCount(0);
});
