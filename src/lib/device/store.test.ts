// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDeviceStore, isStoredId } from "./store";

/**
 * The mechanism four device-local lists share.
 *
 * Tested here once rather than in each of them, because what can go wrong is in
 * the mechanism and not in the semantics: a snapshot that is a new array each
 * call loops React forever, a cap that is not applied grows without bound, and a
 * parse that trusts the stored value throws on data that is not ours — the value
 * is editable by the reader, written by older code, and shared with whatever
 * else is on the origin.
 */

const KEY = "pinsplash.test.v1";

const makeStore = (cap?: number) =>
  createDeviceStore<string>({ key: KEY, isEntry: isStoredId, cap });

beforeEach(() => {
  window.localStorage.clear();
});

describe("createDeviceStore", () => {
  it("returns the same array until something writes", () => {
    // **The property React depends on.** `useSyncExternalStore` compares
    // snapshots with `Object.is`, so a snapshot that re-parsed the JSON would
    // differ every call and re-render forever.
    const store = makeStore();
    const first = store.snapshot();
    expect(store.snapshot()).toBe(first);

    store.write(["a"]);
    expect(store.snapshot()).not.toBe(first);
    expect(store.snapshot()).toBe(store.snapshot());
  });

  it("tells the server it does not know", () => {
    // `null`, not `[]`: "nothing yet" and "not known yet" are different screens,
    // and a component has to be able to tell them apart or it flashes an empty
    // state at a reader whose list is full.
    expect(makeStore().serverSnapshot()).toBe(null);
  });

  it("notifies subscribers on a write, and stops after unsubscribing", () => {
    const store = makeStore();
    const seen = vi.fn();
    const unsubscribe = store.subscribe(seen);

    store.write(["a"]);
    expect(seen).toHaveBeenCalledTimes(1);

    unsubscribe();
    store.write(["b"]);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("persists across stores sharing a key", () => {
    // Which is what a reload is: a new module instance reading the same key.
    makeStore().write(["a", "b"]);
    expect(makeStore().snapshot()).toEqual(["a", "b"]);
  });

  it("applies the cap on write and on read", () => {
    // On read as well, because the stored value may have been written by a
    // version with a larger cap — or by hand.
    makeStore(2).write(["a", "b", "c", "d"]);
    expect(makeStore(2).snapshot()).toEqual(["a", "b"]);

    window.localStorage.setItem(KEY, JSON.stringify(["a", "b", "c"]));
    expect(makeStore(2).snapshot()).toEqual(["a", "b"]);
  });

  it("drops entries it does not recognise rather than trusting them", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify(["ok", 42, null, "", { id: "x" }, "also-ok"]),
    );
    expect(makeStore().snapshot()).toEqual(["ok", "also-ok"]);
  });

  it("drops a duplicate, on read and on write", () => {
    // **Nothing tested this.** A duplicate id renders one pin twice — two tiles
    // sharing a React key, which M2 established is a recycled-node bug — and a
    // review found that `liked.test.ts`'s "never holds the same image twice"
    // could not reach it: its three toggles are add, remove, add, so the store's
    // dedupe was never involved. The stored value is editable and may come from
    // older code, so both directions matter.
    window.localStorage.setItem(KEY, JSON.stringify(["a", "a", "b"]));
    expect(makeStore().snapshot()).toEqual(["a", "b"]);

    const store = makeStore();
    expect(store.write(["x", "y", "x"])).toEqual(["x", "y"]);
  });

  it("is empty for a value that is not a list, and never throws", () => {
    for (const stored of ['{"not":"a list"}', "null", "7", "not json at all"]) {
      window.localStorage.setItem(KEY, stored);
      expect(makeStore().snapshot(), stored).toEqual([]);
    }
  });

  it("survives storage that refuses to be written", () => {
    // Safari's private mode historically threw here and a blocked-cookies
    // setting still can. A *convenience* list must not break the page it
    // decorates, so the write is swallowed and the value is still published —
    // the UI stays consistent for this page view and forgets on reload.
    const store = makeStore();
    const setItem = vi
      .spyOn(window.localStorage, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });

    expect(() => store.write(["a"])).not.toThrow();
    expect(store.snapshot()).toEqual(["a"]);
    setItem.mockRestore();
  });
});

describe("has", () => {
  it("answers membership, and follows every write", () => {
    const store = makeStore();
    expect(store.has("a")).toBe(false);

    store.write(["a", "b"]);
    expect(store.has("a")).toBe(true);
    expect(store.has("z")).toBe(false);

    // The index is invalidated with the cache, or it answers for the old list.
    store.write(["b"]);
    expect(store.has("a")).toBe(false);
    expect(store.has("b")).toBe(true);
  });

  it("de-duplicates objects by identity, not by reference", () => {
    /**
     * **The gap a review caught before M8b could fall into it.** `new Set(...)`
     * de-duplicates by `Object.is`, so for a list of *objects* — boards — every
     * parsed entry is a distinct reference and the dedupe silently does nothing,
     * exactly for the case it exists to prevent. `identify` is what keeps one
     * implementation honest for both shapes.
     */
    type Board = { id: string; name: string };
    const boards = createDeviceStore<Board>({
      key: KEY,
      isEntry: (value): value is Board =>
        typeof value === "object" && value !== null && "id" in value,
      identify: (board) => board.id,
    });

    expect(
      boards.write([
        { id: "a", name: "first" },
        { id: "a", name: "same id" },
        { id: "b", name: "other" },
      ]),
    ).toEqual([
      { id: "a", name: "first" },
      { id: "b", name: "other" },
    ]);
    expect(boards.has("b")).toBe(true);
  });
});

describe("isStoredId", () => {
  it("accepts a pin id and rejects what is not one", () => {
    expect(isStoredId("unsplash:fVqKjePcClo")).toBe(true);
    expect(isStoredId("aic:23004")).toBe(true);
    expect(isStoredId("")).toBe(false);
    expect(isStoredId(42)).toBe(false);
    // Long enough to be someone else's data rather than one of our ids.
    expect(isStoredId("x".repeat(201))).toBe(false);
  });
});
