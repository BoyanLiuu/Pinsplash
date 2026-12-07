import { expect, test } from "@playwright/test";

import {
  feedError,
  feedLoading,
  gotoWall,
  scrollToBottom,
  wallHeight,
} from "./helpers/wall";

/**
 * A page that will not load (`impeccable/ux-15-fetch-error.png`).
 *
 * Two things must be true and neither is obvious from the code:
 *
 * - **Retry continues from the cursor that failed.** `refetch` would re-request
 *   every page the reader already has, which on a long feed is minutes of work
 *   to arrive back where they started — and the reader's place is lost. The
 *   difference between `fetchNextPage` and `refetch` is one word and no visible
 *   symptom until the feed is long.
 * - **A 400 is not retried.** Asking again cannot fix a bad request, and three
 *   round trips of backoff before the error appears is three seconds of
 *   pretending.
 */

const WIDTH = 1200;

test("shows the error state, then continues from the same cursor", async ({
  page,
}) => {
  let failing = true;
  const cursors: (string | null)[] = [];
  await page.route("**/api/feed**", async (route) => {
    cursors.push(new URL(route.request().url()).searchParams.get("cursor"));
    if (failing) return route.fulfill({ status: 503, body: "nope" });
    // Held for half a second so the spinner below is something a test can
    // actually see. Against localhost the retry resolves in milliseconds and the
    // loading row flashes between polls — the same trap `prefetch.spec.ts` hit.
    await new Promise((resolve) => setTimeout(resolve, 500));
    return route.continue();
  });

  await gotoWall(page, WIDTH);
  const heightBefore = await wallHeight(page);
  await scrollToBottom(page);

  // Two retries happen first with doubling backoff, so the reader is not told
  // about a single dropped request — then the error state. Located by
  // `data-feed-error`, not `getByRole("alert")`: Next puts its own
  // `role="alert"` route announcer in every page, and a spec that matched on the
  // role passed instantly against *that* while the feed was still retrying.
  const errorRow = feedError(page);
  await expect(errorRow).toBeVisible({ timeout: 20000 });
  await expect(
    errorRow.getByRole("button", { name: /Try again/ }),
  ).toBeVisible();

  // The wall still holds everything it had. An error must not discard pages —
  // measured by the wall's height, which is the tallest column's full extent
  // whatever is mounted, because from M6 the DOM holds only a window.
  expect(await wallHeight(page)).toBe(heightBefore);

  const cursorsBeforeRetry = [...cursors];
  // Every attempt so far asked for the *same* cursor — the one after the
  // server's page — rather than restarting at the beginning.
  expect(new Set(cursorsBeforeRetry).size).toBe(1);
  expect(cursorsBeforeRetry[0]).toBeTruthy();

  failing = false;
  await errorRow.getByRole("button", { name: /Try again/ }).click();

  // **The click is acknowledged.** The error row is replaced by the spinner
  // while the retry is in flight. Checking `error` before `loading` left the
  // error row up for the whole sequence — measured: present in all ten samples
  // over three seconds while two more requests went out, spinner never shown.
  // The reader clicks, nothing changes, and they click again.
  await expect(feedLoading(page)).toBeVisible();

  // The feed continues: more tiles, and no page re-requested from scratch.
  await expect.poll(() => wallHeight(page)).toBeGreaterThan(heightBefore);
  await expect(errorRow).toBeHidden();
  expect(
    cursors.filter((cursor) => cursor === null),
    "a retry re-requested page one",
  ).toEqual([]);
});

test("does not retry a request the server has rejected", async ({ page }) => {
  // A 400 is the server saying the request is wrong — a cursor from a bookmark
  // made before a filter changed, say. It will be wrong next time too.
  let attempts = 0;
  await page.route("**/api/feed**", (route) => {
    attempts += 1;
    return route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: "cursor: filters" }),
    });
  });

  await gotoWall(page, WIDTH);
  await scrollToBottom(page);

  await expect(feedError(page)).toBeVisible({ timeout: 20000 });
  // Exactly once. A policy that retried would make this 3, and the reader would
  // watch a spinner for two backoffs before being told what was already known.
  expect(attempts).toBe(1);
});
