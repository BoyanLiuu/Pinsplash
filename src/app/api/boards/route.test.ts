import { describe, expect, it, vi } from "vitest";

/**
 * The collections routes answer a signed-out caller with 401, and nothing else
 * (M10a).
 *
 * **This is the only test in the project that mocks Clerk**, and the reason is
 * worth stating: what it checks is that every one of the ten handlers calls
 * `requireOwner()` *before* it touches the service. That is the gate — there is
 * none in middleware (`proxy.ts` explains why) — so a handler that forgot it
 * would read or write a collection for anyone, and no other test in the suite
 * can see it. The failure mode is total and silent.
 *
 * It runs **without a database**, deliberately: a 401 is returned before any
 * query, so this file is part of every clone's `pnpm test` rather than opt-in
 * like `collections-service.test.ts`. If a handler drops its gate, the mocked
 * service below records the call and the assertion fails on the *status*, so a
 * missing gate cannot pass as a connection error.
 */

/** Signed out, which is what every case here is about. */
vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => ({ userId: null })),
}));

/**
 * The service, recording every call.
 *
 * Mocked so this file needs no connection — and so "the handler reached the
 * service while signed out" is observable rather than inferred from a 500.
 */
const calls: string[] = [];
const record =
  (name: string) =>
  async (...args: unknown[]) => {
    calls.push(name);
    void args;
    return null;
  };

vi.mock("@/lib/server/collections-service", () => ({
  listBoards: record("listBoards"),
  getBoard: record("getBoard"),
  createBoard: record("createBoard"),
  editBoard: record("editBoard"),
  deleteBoard: record("deleteBoard"),
  addToBoard: record("addToBoard"),
  removeFromBoard: record("removeFromBoard"),
  reorderBoard: record("reorderBoard"),
  listLikedIds: record("listLikedIds"),
  toggleLiked: record("toggleLiked"),
  EmptyBoardNameError: class extends Error {},
}));

const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", body: JSON.stringify(body) });

/** Every handler, with a request it would accept if it were signed in. */
const handlers = async () => {
  const boards = await import("@/app/api/boards/route");
  const board = await import("@/app/api/boards/[id]/route");
  const items = await import("@/app/api/boards/[id]/items/route");
  const item = await import("@/app/api/boards/[id]/items/[pinId]/route");
  const likes = await import("@/app/api/likes/route");

  const params = { params: Promise.resolve({ id: "b1" }) };
  const itemParams = {
    params: Promise.resolve({ id: "b1", pinId: "aic:1" }),
  };
  const url = "http://localhost:3031/api/boards";

  return [
    ["GET /api/boards", () => boards.GET()],
    [
      "POST /api/boards",
      () => boards.POST(post(url, { id: "b1", name: "Sea" })),
    ],
    ["GET /api/boards/[id]", () => board.GET(new Request(url), params)],
    [
      "PATCH /api/boards/[id]",
      () => board.PATCH(post(url, { name: "Sky" }), params),
    ],
    ["DELETE /api/boards/[id]", () => board.DELETE(new Request(url), params)],
    [
      "POST /api/boards/[id]/items",
      () => items.POST(post(url, { pinId: "aic:1" }), params),
    ],
    [
      "PATCH /api/boards/[id]/items",
      () => items.PATCH(post(url, { from: 0, to: 1 }), params),
    ],
    [
      "DELETE /api/boards/[id]/items/[pinId]",
      () => item.DELETE(new Request(url), itemParams),
    ],
    ["GET /api/likes", () => likes.GET()],
    ["POST /api/likes", () => likes.POST(post(url, { pinId: "aic:1" }))],
  ] as const;
};

describe("the list of handlers under test", () => {
  it("is every HTTP method the five route files export", async () => {
    /**
     * **Because the list below is hand-written.** A review pointed out that an
     * eleventh handler — a `PUT` on a board, a `DELETE` on a like — would be
     * added to a route file and simply not appear here, escaping the only test
     * that checks the gate at all. So the modules are asked what they export
     * and the answer is compared with what is exercised.
     */
    const modules = {
      "/api/boards": await import("@/app/api/boards/route"),
      "/api/boards/[id]": await import("@/app/api/boards/[id]/route"),
      "/api/boards/[id]/items":
        await import("@/app/api/boards/[id]/items/route"),
      "/api/boards/[id]/items/[pinId]":
        await import("@/app/api/boards/[id]/items/[pinId]/route"),
      "/api/likes": await import("@/app/api/likes/route"),
    };

    const VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
    const exported = Object.entries(modules)
      .flatMap(([path, module]) =>
        VERBS.filter((verb) => verb in module).map((verb) => `${verb} ${path}`),
      )
      .sort();

    const tested = (await handlers()).map(([name]) => name).sort();
    expect(exported).toEqual(tested);
  });
});

describe("a signed-out caller", () => {
  it("is refused by every collections handler, before the service", async () => {
    for (const [name, call] of await handlers()) {
      calls.length = 0;
      const response = await call();

      expect(response.status, name).toBe(401);
      // **And nothing was asked of the service.** A handler that queried first
      // and checked the session afterwards would still answer 401 here while
      // having already read somebody's board.
      expect(calls, `${name} reached the service while signed out`).toEqual([]);
    }
  });

  it("is told to sign in, and the answer is never cached", async () => {
    for (const [name, call] of await handlers()) {
      const response = await call();
      expect(response.headers.get("Cache-Control"), name).toBe(
        "private, no-store",
      );

      // A shared cache holding one reader's collection is the failure this
      // header exists for; the body says what to do about the 401.
      const body = (await response.json()) as { error?: string };
      expect(body.error, name).toMatch(/sign in/i);
    }
  });
});
