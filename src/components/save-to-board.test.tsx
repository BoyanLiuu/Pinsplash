// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SaveToBoard } from "@/components/save-to-board";
import type { Pin } from "@/lib/feed/pin";

/**
 * Boyan's third bug, from the outside (M10a).
 *
 * **`use-boards.test.tsx` claimed to cover this and could not.** It was written
 * for his report — *"after I click +, and save it, that icon does not change to
 * saved icon. We see the changes after we refresh the page"* — and it renders
 * its own two-consumer harness, so it proves the optimistic cache propagates and
 * nothing more. The cache was never broken. A review pointed out that both of
 * its tests pass against the component code that had the bug, which is the
 * definition of a test that cannot fail for the reason it exists.
 *
 * **The bug was in the control, and specifically in there being two of them.**
 * `save-to-board.tsx` renders a plain button until it is pressed; the popover
 * then renders Radix's `PopoverTrigger` in the same place. Both are "the Save
 * control" to a reader, and the second hard-coded a `+` and the word "Save", so
 * the state added to the first never reached it. Only a reload, which went back
 * to the plain button, showed the tick.
 *
 * So this presses the control for real and asserts the state on the button that
 * is actually on screen *afterwards*. Mutation-tested: restoring the
 * hard-coded `Plus` and dropping `data-saved` from the popover's trigger fails
 * it, which is what `use-boards.test.tsx` could not do.
 *
 * It runs in jsdom including the `next/dynamic` import and Radix's portal, which
 * was the open question — the deleted `save-to-board.spec.ts` covered this from
 * a browser, and this is the cheapest honest replacement for the part of it that
 * needs no account.
 */

/**
 * Clerk's hook, mocked, because the session is no longer a cookie.
 *
 * These tests used to arrange a signed-in reader with one line —
 * `document.cookie = "__client_uat=…"` — which was the cheap half of the
 * cookie-hint trade. The provider is global now and `useBoards` asks
 * `useAuth()`, so the session comes from here instead. It is a smaller mock than
 * a real `ClerkProvider`, which would want network.
 */
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
}));

const PIN = {
  id: "aic:1",
  altText: "A sea",
  images: { src: "x", srcSet: "x 1x", width: 10, height: 10 },
  dominantColor: "#ffffff",
  attribution: { creator: "A Painter", label: "Art Institute of Chicago" },
} as unknown as Pin;

const SAVED_BOARD = {
  id: "b1",
  name: "Sea",
  description: "",
  pinIds: [PIN.id],
  updatedAt: 1,
};

let client: QueryClient;

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ boards: [SAVED_BOARD] })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saveControl = () =>
  render(
    <QueryClientProvider client={client}>
      <SaveToBoard pin={PIN} className="tile-save" />
    </QueryClientProvider>,
  );

it("keeps the saved state when the press swaps in the popover's own trigger", async () => {
  saveControl();

  const plain = await screen.findByRole("button");
  await waitFor(() => expect(plain).toHaveAttribute("data-saved", ""));

  fireEvent.click(plain);

  // Only the popover renders this heading, so reaching it proves the swap
  // happened rather than the plain button still being on screen.
  await waitFor(
    () => expect(screen.getByText("Save to board")).toBeInTheDocument(),
    { timeout: 5_000 },
  );

  /**
   * **The assertion the bug failed**, by name rather than by icon: the
   * accessible name carries the state too, because a tick is invisible to a
   * screen reader. `save-face.tsx` owns both so they cannot disagree again.
   */
  const trigger = screen.getByRole("button", {
    name: /is saved\. Change its boards/i,
  });
  expect(trigger).toHaveAttribute("data-saved", "");
});

it("does not claim an unsaved artwork is saved", async () => {
  // The other direction, so the test above cannot pass by hard-coding a tick —
  // which is the mirror of the bug it is about.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ boards: [{ ...SAVED_BOARD, pinIds: [] }] }),
    ),
  );

  saveControl();

  const plain = await screen.findByRole("button");
  await waitFor(() =>
    expect(screen.getByRole("button")).toHaveAccessibleName(
      /^Save “A sea” to a board$/,
    ),
  );
  expect(plain).not.toHaveAttribute("data-saved");
});
