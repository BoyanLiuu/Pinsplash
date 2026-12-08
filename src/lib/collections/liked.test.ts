// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { likedStore, toggleLiked } from "./liked";

const likedSnapshot = () => likedStore.snapshot();

/**
 * Likes: the semantics, not the mechanism.
 *
 * `device/store.test.ts` covers the cap, the defensive parse and the snapshot
 * contract that every device list shares. What is this file's own is the toggle
 * and the order.
 */

beforeEach(() => {
  window.localStorage.clear();
  likedStore.reset();
});

describe("toggleLiked", () => {
  it("adds, and puts the newest first", () => {
    // The order `/likes` shows. A reader who has just liked something expects
    // to find it at the top of the page they go to next, not the bottom.
    toggleLiked("a");
    toggleLiked("b");
    expect(likedSnapshot()).toEqual(["b", "a"]);
  });

  it("removes what is already liked", () => {
    toggleLiked("a");
    expect(likedSnapshot()).toEqual(["a"]);
    toggleLiked("a");
    expect(likedSnapshot()).toEqual([]);
  });

  it("does not cap, because a like is deliberate", () => {
    // The opposite of recently-viewed. A cap here would silently throw away
    // something the reader chose to keep.
    for (let index = 0; index < 60; index += 1) toggleLiked(`pin-${index}`);
    expect(likedSnapshot()).toHaveLength(60);
  });
});
