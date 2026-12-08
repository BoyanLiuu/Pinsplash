// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { MAX_VIEWED, clearViewed, recordViewed, viewedStore } from "./viewed";

const viewedSnapshot = () => viewedStore.snapshot();

/**
 * Recently viewed: capped and clearable, which is what the product doc asks for.
 *
 * Both halves exist because this list is written *for* the reader rather than
 * *by* them — every photo they open joins it.
 */

beforeEach(() => {
  window.localStorage.clear();
  viewedStore.reset();
});

describe("recordViewed", () => {
  it("keeps the newest first", () => {
    recordViewed("a");
    recordViewed("b");
    expect(viewedSnapshot()).toEqual(["b", "a"]);
  });

  it("moves a repeat view to the front instead of adding it again", () => {
    // The list answers "what have I looked at". A reader who returns to one
    // photo three times has looked at one photo — and a duplicate would also be
    // a duplicate React key on the page.
    recordViewed("a");
    recordViewed("b");
    recordViewed("a");
    expect(viewedSnapshot()).toEqual(["a", "b"]);
  });

  it("drops the oldest past the cap", () => {
    // Without this the page becomes a worse copy of the feed, and the stored
    // value grows forever with nobody pruning it.
    for (let index = 0; index < MAX_VIEWED + 5; index += 1) {
      recordViewed(`pin-${index}`);
    }
    const list = viewedSnapshot();
    expect(list).toHaveLength(MAX_VIEWED);
    // The newest survived and the oldest went.
    expect(list[0]).toBe(`pin-${MAX_VIEWED + 4}`);
    expect(list).not.toContain("pin-0");
  });

  it("is emptied by clearing, and the clear persists", () => {
    recordViewed("a");
    clearViewed();
    expect(viewedSnapshot()).toEqual([]);
    expect(window.localStorage.getItem("pinsplash.viewed.v1")).toBe("[]");
  });
});
