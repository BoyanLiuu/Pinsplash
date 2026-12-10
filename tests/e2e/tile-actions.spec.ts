import { expect, test } from "@playwright/test";

import {
  appendToEnd,
  gotoWall,
  likeButton,
  mountedPositions,
  scrollToFraction,
  tileInView,
} from "./helpers/wall";

/**
 * The like control lives *on* the tile without breaking it (`impeccable/ux-1`).
 *
 * Two failures, and both are the kind that only a test notices. The tile is one
 * big click target — a stretched anchor — so a control inside it **navigates
 * instead of acting**: `tile-image.tsx` records that exact bug for the Retry
 * button, where nesting it in the link meant pressing Retry opened the photo.
 * And a control revealed only on `:hover` is a control **a keyboard cannot
 * reach**, which no pointer-driven test would ever show.
 */

const WIDTH = 1200;

test("liking a tile opens the gate, and never the photo", async ({ page }) => {
  /**
   * **Signed out, which is every reader this suite has** (M10a). Likes moved
   * onto the account, so a press cannot toggle a heart here — `ux-16`'s gate is
   * the behaviour, and it carries the artwork's page in `redirect_url` so the
   * reader comes back to where they pressed.
   *
   * What this still guards is the original property, and it is the one that
   * mattered: the control is a sibling of the tile's stretched link, so a press
   * must not open the photograph. `tile-image.tsx` records that exact bug for
   * the Retry button. The destination simply changed from "nowhere" to
   * "sign-in".
   */
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);

  await likeButton(page, pinId).click();

  await expect(page).toHaveURL(/\/sign-in\?redirect_url=/);
  // Not the photograph, and not its overlay.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/photo\//);
});

test("both tile controls are reachable and operable by keyboard", async ({
  page,
}) => {
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);
  const download = page.locator(`[data-pin-id="${pinId}"] .tile-download`);
  const save = page.locator(`[data-pin-id="${pinId}"] .tile-save`);
  const like = likeButton(page, pinId);

  /**
   * **Three controls now, in this order** — Download, Save, then the heart
   * (8 December 2026; it was two from M8b and one from M8a). Written out rather
   * than tabbing until something is focused, because the *order* is the part a
   * reader learns — and because **the heart being last is what M6's
   * trailing-edge intercept depends on**, which is the real reason this test
   * cares. See the last test in this file.
   *
   * All three are in the DOM whether or not a pointer has ever been near the
   * tile.
   */
  await page.locator(`[data-pin-id="${pinId}"] .tile-link`).focus();
  await page.keyboard.press("Tab");
  await expect(download).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(like).toBeFocused();

  // Visible, because the tile has focus inside it — not only on hover.
  await expect(like).toBeVisible();

  /**
   * **Operable, which signed out means reaching the gate.** The heart used to
   * toggle here; likes are account-owned from M10a, so Enter opens `ux-16`
   * instead. The property under test is unchanged — the control responds to the
   * keyboard, from the keyboard, with no pointer involved.
   */
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sign-in/);
});

test("the control names the image it belongs to", async ({ page }) => {
  // Forty identical hearts are forty controls called "Like" to anyone
  // navigating by label.
  await gotoWall(page, WIDTH);
  const { pinId } = await tileInView(page);
  const like = likeButton(page, pinId);

  // **Against the image's own alt text**, not a length. The first version
  // asserted the label was longer than "Like " plus five characters, which only
  // fails if some alt text is shorter than six — a proxy for the contract rather
  // than the contract.
  const alt = await page
    .locator(`[data-pin-id="${pinId}"] img`)
    .getAttribute("alt");
  const label = await like.getAttribute("aria-label");
  expect(label).toMatch(/^Like/);
  expect(label).toContain(alt!);

  /**
   * **The name does not flip; `aria-pressed` carries the state.** Flipping both
   * announces "Unlike …, toggle button, pressed" — the state twice, and the two
   * halves contradicting each other.
   *
   * Asserted without pressing it, since M10a: a press signed out opens `ux-16`'s
   * gate and navigates away, so there is nothing left to read the label off.
   * The property is about the *name*, which never depended on the state.
   */
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await expect(like).toHaveAttribute("aria-label", label!);
});

test("Tab from the last mounted tile's link reaches that tile's own heart", async ({
  page,
}) => {
  /**
   * **The bug M8a introduced into M6's keyboard traversal.**
   * `use-tab-traversal.ts` intercepts Tab at the window's trailing edge so the
   * reader can walk past it, and it asked "is focus inside the last tile" — true
   * while a tile held exactly one focusable. With a like control on every tile,
   * Tab from the last tile's *link* was hijacked: the feed scroll-jumped and the
   * reader never reached their own heart. Nothing covered it.
   */
  await gotoWall(page, WIDTH);
  await appendToEnd(page);
  await scrollToFraction(page, 0.5);

  const positions = await mountedPositions(page);
  const last = Math.max(...positions);
  const tile = page.locator(`[aria-posinset="${last}"]`);

  // **The baseline is taken after focusing**, because `focus()` scrolls its
  // element into view — the same trap that cost an afternoon in M8
  // (`overlay-return.spec.ts`). A tile at the trailing edge is partly below the
  // fold, so focusing its link legitimately moves the page; what must not move
  // it is the Tab that follows.
  await tile.locator(".tile-link").focus();
  const before = await page.evaluate(() => Math.round(window.scrollY));

  // Three presses, because a tile holds four focusables now: the link,
  // Download, Save and the heart. The intercept must stay out of the way for
  // all of them, and only hand over once focus is on the *last* one.
  await page.keyboard.press("Tab");
  await expect(tile.locator(".tile-download")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(tile.locator(".tile-save")).toBeFocused();
  await page.keyboard.press("Tab");

  // Focus is on this tile's own last control, and the feed has not moved.
  await expect(tile.locator(".tile-like")).toBeFocused();
  expect(
    await page.evaluate(() => Math.round(window.scrollY)),
    "the feed scroll-jumped instead of moving focus within the tile",
  ).toBe(before);
});
