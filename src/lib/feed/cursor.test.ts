import { describe, expect, it } from "vitest";

import { decodeCursor, encodeCursor, filterHash } from "./cursor";
import type { FeedQuery } from "./schema";

const seaSearch: FeedQuery = { kind: "search", q: "sea" };
const seaPortrait: FeedQuery = {
  kind: "search",
  q: "sea",
  orientation: "portrait",
};

describe("a cursor round trip", () => {
  it("returns the position it was given", () => {
    const cursor = encodeCursor(seaSearch, 412, "aic:27992");
    const decoded = decodeCursor(seaSearch, cursor);
    expect(decoded).toEqual({
      ok: true,
      cursor: { sortKey: 412, id: "aic:27992" },
    });
  });

  it("is URL-safe, so it survives a query string unescaped", () => {
    const cursor = encodeCursor(seaSearch, 1, "unsplash:a-b_c");
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(new URLSearchParams({ cursor }).toString()).toBe(`cursor=${cursor}`);
  });
});

describe("a cursor replayed under different filters", () => {
  // THE point of the filter hash. The reader searches "sea", scrolls, then adds
  // the portrait filter. The client abandons the old generation, but the old
  // cursor can still arrive — from a shared link, a bookmark, or an edited URL —
  // and continuing the new feed from the old feed's position would show the
  // reader a page that does not match the filters the UI says are applied.
  it("is rejected when a filter is added", () => {
    const cursor = encodeCursor(seaSearch, 412, "aic:27992");
    expect(decodeCursor(seaPortrait, cursor)).toEqual({
      ok: false,
      reason: "filters",
    });
  });

  it("is rejected when a filter is removed", () => {
    const cursor = encodeCursor(seaPortrait, 412, "aic:27992");
    expect(decodeCursor(seaSearch, cursor)).toEqual({
      ok: false,
      reason: "filters",
    });
  });

  it("is rejected when the query text changes", () => {
    const cursor = encodeCursor(seaSearch, 412, "aic:27992");
    expect(decodeCursor({ kind: "search", q: "fog" }, cursor)).toEqual({
      ok: false,
      reason: "filters",
    });
  });

  it("is rejected when the kind changes", () => {
    const cursor = encodeCursor({ kind: "home" }, 7, "unsplash:abc");
    expect(
      decodeCursor({ kind: "topic", topic: "landscapes" }, cursor),
    ).toEqual({
      ok: false,
      reason: "filters",
    });
  });

  it("is rejected when the topic changes", () => {
    const cursor = encodeCursor({ kind: "topic", topic: "landscapes" }, 7, "x");
    expect(decodeCursor({ kind: "topic", topic: "religion" }, cursor)).toEqual({
      ok: false,
      reason: "filters",
    });
  });
});

describe("filterHash", () => {
  it("ignores case and surrounding space in the query text", () => {
    // Otherwise `  Sea ` and `sea` are two feeds, each with its own cursor chain
    // and its own edge cache entry, for the same results.
    expect(filterHash({ kind: "search", q: "  Sea " })).toBe(
      filterHash(seaSearch),
    );
  });

  it("does not depend on the order the query object was built in", () => {
    // What this catches: hashing `JSON.stringify(query)`, where key order is an
    // implementation detail — two objects meaning the same thing would hash
    // differently and every cursor would be rejected depending on who built the
    // query.
    const a: FeedQuery = {
      kind: "search",
      q: "sea",
      orientation: "portrait",
      color: "blue",
    };
    const b: FeedQuery = {
      kind: "search",
      color: "blue",
      orientation: "portrait",
      q: "sea",
    };
    expect(filterHash(a)).toBe(filterHash(b));
  });

  it("treats an absent filter and an undefined one as the same feed", () => {
    expect(
      filterHash({ kind: "search", q: "sea", orientation: undefined }),
    ).toBe(filterHash(seaSearch));
  });

  it("separates fields, so moving text between them changes the hash", () => {
    // What this catches: concatenating the fields with no delimiter, where
    // `topic=forestnight` and `topic=forest` + `q=night` collide.
    expect(filterHash({ kind: "search", q: "sea blue" })).not.toBe(
      filterHash({ kind: "search", q: "seablue" }),
    );
  });
});

describe("a cursor that cannot be read", () => {
  it("reports malformed rather than throwing", () => {
    expect(decodeCursor(seaSearch, "not-base64!!")).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(decodeCursor(seaSearch, "")).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("reports a version mismatch for a cursor from an older encoding", () => {
    const old = btoa(
      JSON.stringify({ v: 0, k: "search", f: "x", s: 1, i: "a" }),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(decodeCursor(seaSearch, old)).toEqual({
      ok: false,
      reason: "version",
    });
  });

  it("reports malformed for a cursor missing its position", () => {
    const partial = btoa(
      JSON.stringify({ v: 1, k: "search", f: filterHash(seaSearch) }),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(decodeCursor(seaSearch, partial)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});
