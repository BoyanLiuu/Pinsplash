import { expect, test } from "@playwright/test";

import { gotoWall, holdFeedResponses } from "./helpers/wall";

/**
 * The search field against the URL it shares with everything else.
 *
 * Both tests here exist because a review found the bug; neither failure is
 * visible without deliberately slowing the network, which is exactly why they
 * are worth holding in place.
 */

const WIDTH = 1200;
const field = (page: import("@playwright/test").Page) =>
  page.getByRole("searchbox", { name: "Search artworks" });

test("a filter clicked mid-debounce is not overwritten", async ({ page }) => {
  // **The race the component's props cannot see.** A filter click is a
  // `replace`, so the new state only reaches the field once the server answers.
  // With the answer slowed to 400 ms: type "landscapes", click Purple 200 ms later,
  // and the pending debounced navigation used to write the *old* filters back —
  // final URL `/search?q=landscapes`, bar showing "Any colour". The click vanished.
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });

  // **Held, not slept.** A fixed 400 ms delay — the first version — is a bet on
  // the test machine and cost ~0.8 s of pure waiting per run, which is the exact
  // objection `holdFeedResponses` was written for. Holding the *document*
  // navigation open makes the overlap certain: the typed query's `replace` is
  // still in flight when the colour is clicked.
  const held = await holdFeedResponses(page, () => true, "**/search?**");

  await field(page).fill("");
  await field(page).pressSequentially("landscapes", { delay: 40 });
  await expect.poll(() => held.count).toBeGreaterThan(0);

  await page.getByRole("link", { name: "Purple", exact: true }).click();
  held.release();

  // Both survive: the colour the reader chose and the word they typed.
  await expect(page).toHaveURL(/color=purple/);
  await expect(page).toHaveURL(/q=landscapes/);
});

test("the field follows the URL when it does not have focus", async ({
  page,
}) => {
  // The other half of the same ownership question. The URL is the authority, so
  // Back, Forward, a recent link or a filter click must all be reflected — but
  // not while the reader is mid-word, or the field fights them.
  await gotoWall(page, WIDTH, { path: "/search?q=sea" });
  await expect(field(page)).toHaveValue("sea");

  await field(page).fill("landscapes");
  await field(page).press("Enter");
  await expect(page).toHaveURL(/q=landscapes/);

  await page.goBack();
  await expect(field(page)).toHaveValue("sea");
});
