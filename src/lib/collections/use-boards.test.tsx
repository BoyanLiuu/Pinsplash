// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useBoardActions, useBoards } from "@/lib/collections/use-boards";

/**
 * The optimistic cache, from the outside (M10a).
 *
 * **What this covers, corrected.** It was written while chasing the bug Boyan
 * reported — the Save control showing a `+` until the page was reloaded — and
 * its first docblock claimed to be a test for it. It is not: a review showed
 * both tests below pass against the component code that had the bug, because
 * they render their own harness and never touch the Save control. The cause was
 * in the components, and `save-to-board.test.tsx` is the test for it.
 *
 * What these two do cover is worth keeping on its own terms: that an optimistic
 * write reaches a *different* component reading the same query key, including
 * when the writer unmounts in the same tick. That is the seam the deleted
 * `save-to-board.spec.ts` used to exercise from a browser, and it is real — it
 * is simply not what was broken.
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

/** A reader and a writer of the same key, as the tile and its popover are. */
const Harness = ({ pinId }: { pinId: string }) => {
  const { isSaved, boards } = useBoards();
  const { addToBoard } = useBoardActions();

  return (
    <div>
      <output>{isSaved(pinId) ? "saved" : "not saved"}</output>
      <span data-testid="count">{boards?.length ?? "none"}</span>
      <button type="button" onClick={() => addToBoard("b1", pinId)}>
        Save
      </button>
    </div>
  );
};

let client: QueryClient;

const wrap = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (
        String(url).includes("/api/boards") &&
        (init?.method ?? "GET") === "GET"
      ) {
        return Response.json({
          boards: [
            {
              id: "b1",
              name: "Sea",
              description: "",
              pinIds: [],
              updatedAt: 1,
            },
          ],
        });
      }
      // The write, answering with the board as the route does.
      return Response.json({
        board: {
          id: "b1",
          name: "Sea",
          description: "",
          pinIds: ["aic:1"],
          updatedAt: 2,
        },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("saving an artwork", () => {
  it("shows as saved at once, without waiting for a refetch", async () => {
    wrap(<Harness pinId="aic:1" />);

    // The list arrives first, as it does on a real page load.
    await vi.waitFor(() =>
      expect(screen.getByTestId("count")).toHaveTextContent("1"),
    );
    expect(screen.getByRole("status")).toHaveTextContent("not saved");

    await act(async () => {
      screen.getByRole("button", { name: "Save" }).click();
    });

    /**
     * **The assertion the bug failed.** `onMutate` writes the expected board
     * into the `["boards"]` cache, so every consumer of that key — here the
     * `output`, in the app the Save control on the tile — must see it before the
     * request has even finished.
     */
    expect(screen.getByRole("status")).toHaveTextContent("saved");
  });

  it("still shows as saved when the popover unmounts on the same press", async () => {
    /**
     * **A writer that unmounts before its own request finishes**, which the test
     * above does not exercise: `onMutate` is `async` and awaits `cancelQueries`
     * before it writes the cache, so there is a window in which the component
     * that started the mutation is already gone.
     *
     * **It used to be the save popover's literal shape** — `onSaved()` set
     * `asked` to false and unmounted the whole popover in the same tick — and
     * that is no longer true: closing it no longer unmounts anything, because
     * the unmount caused two defects of its own (see `save-to-board.tsx`). The
     * property is still worth pinning; any mutation fired from a component that
     * closes itself hits this window, and TanStack's guarantee that the cache
     * write survives is not obvious.
     */
    const Writer = ({ onDone }: { onDone: () => void }) => {
      const { addToBoard } = useBoardActions();
      return (
        <button
          type="button"
          onClick={() => {
            addToBoard("b1", "aic:1");
            onDone();
          }}
        >
          Save and close
        </button>
      );
    };

    const Both = () => {
      const [open, setOpen] = useState(true);
      const { isSaved, boards } = useBoards();
      return (
        <div>
          <output>{isSaved("aic:1") ? "saved" : "not saved"}</output>
          <span data-testid="count">{boards?.length ?? "none"}</span>
          {open ? <Writer onDone={() => setOpen(false)} /> : null}
        </div>
      );
    };

    wrap(<Both />);
    await vi.waitFor(() =>
      expect(screen.getByTestId("count")).toHaveTextContent("1"),
    );

    await act(async () => {
      screen.getByRole("button", { name: "Save and close" }).click();
    });

    expect(screen.getByRole("status")).toHaveTextContent("saved");
  });
});
