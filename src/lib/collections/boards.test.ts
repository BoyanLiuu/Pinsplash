// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import {
  MAX_BOARD_DESCRIPTION,
  MAX_BOARD_NAME,
  addToBoard,
  boardsStore,
  createBoard,
  deleteBoard,
  editBoard,
  isBoard,
  removeFromBoard,
  reorderBoard,
  restoreToBoard,
} from "./boards";

/**
 * The board store's own rules.
 *
 * `device/store.test.ts` already covers the mechanism — the cached snapshot, the
 * cap, the defensive parse, de-duplication by identity. What is left here is
 * what a *board* is, and almost all of it is about `pinIds` being an **order**:
 * an operation can return the right set of images in the wrong sequence and look
 * entirely correct until the reader notices their arrangement is gone.
 */

const KEY = "pinsplash.boards.v1";

const board = (name = "Fog studies") => createBoard({ name });
const ids = (boardId: string) =>
  boardsStore.snapshot().find((entry) => entry.id === boardId)?.pinIds;
const stamp = (boardId: string) =>
  boardsStore.snapshot().find((entry) => entry.id === boardId)?.updatedAt;

beforeEach(() => {
  window.localStorage.clear();
  boardsStore.reset();
});

describe("createBoard", () => {
  it("returns the board it made, and puts it first", () => {
    // Returned because "Create and save" is one action: the popover creates a
    // board and saves into it, and searching the list for what it just made
    // would be a lookup by name — which is not unique.
    const first = board("Kitchen light");
    const second = board("Blue hour");

    expect(second.name).toBe("Blue hour");
    // Two boards can share a name, so the returned id is the only handle on the
    // one just made — and the newest comes first, which is what `/boards` shows.
    expect(first.id).not.toBe(second.id);
    expect(boardsStore.snapshot().map((entry) => entry.id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it("can hold its first image immediately", () => {
    const made = createBoard({ name: "Japan", pinId: "unsplash:a" });
    expect(ids(made.id)).toEqual(["unsplash:a"]);
  });

  it("trims, collapses and caps both text fields", () => {
    const made = createBoard({
      name: `  Fog   studies  ${"x".repeat(MAX_BOARD_NAME)}`,
      description: `  Low\n\ncloud  ${"y".repeat(MAX_BOARD_DESCRIPTION)}`,
    });

    expect(made.name).toBe(
      `Fog studies ${"x".repeat(MAX_BOARD_NAME)}`.slice(0, MAX_BOARD_NAME),
    );
    expect(made.name.length).toBe(MAX_BOARD_NAME);
    expect(made.description.length).toBe(MAX_BOARD_DESCRIPTION);
    // Collapsed, not just trimmed: a name pasted out of a document carries
    // newlines, and the board list is one line per board.
    expect(made.description.startsWith("Low cloud ")).toBe(true);
  });
});

describe("editBoard", () => {
  it("renames and re-describes", () => {
    const made = board();
    editBoard(made.id, { name: "Fog", description: "Soft edges." });

    const [stored] = boardsStore.snapshot();
    expect(stored.name).toBe("Fog");
    expect(stored.description).toBe("Soft edges.");
  });

  it("keeps the old name when given an empty one", () => {
    // The form blocks this; the store does not trust the form. A board with no
    // name is unreachable — it is the only thing in `/boards` you can click.
    const made = board("Fog studies");
    editBoard(made.id, { name: "   ", description: "still here" });

    const [stored] = boardsStore.snapshot();
    expect(stored.name).toBe("Fog studies");
    expect(stored.description).toBe("still here");
  });

  it("writes nothing for a board that is gone", () => {
    // A second tab can delete a board between this tab's render and its click.
    const made = board();
    deleteBoard(made.id);
    expect(editBoard(made.id, { name: "Ghost", description: "" })).toEqual([]);
  });
});

describe("addToBoard", () => {
  it("saves newest first", () => {
    const made = board();
    addToBoard(made.id, "unsplash:a");
    addToBoard(made.id, "unsplash:b");
    expect(ids(made.id)).toEqual(["unsplash:b", "unsplash:a"]);
  });

  it("does not move an image that is already saved, or stamp the board", () => {
    /**
     * **The no-op is deliberate and it is testable.** `ux-18` shows a board the
     * image is in as "Saved" with nothing further to press, so re-saving is not
     * an action the reader can ask for — and if it moved the image to the top it
     * would silently rearrange a board they had ordered by hand. Stamping
     * `updatedAt` would be the same lie in the header.
     */
    const made = createBoard({ name: "Fog", pinId: "unsplash:a", now: 1_000 });
    addToBoard(made.id, "unsplash:b", 2_000);
    addToBoard(made.id, "unsplash:a", 3_000);

    expect(ids(made.id)).toEqual(["unsplash:b", "unsplash:a"]);
    expect(stamp(made.id)).toBe(2_000);
  });
});

describe("removeFromBoard", () => {
  it("removes one image and leaves the rest in order", () => {
    const made = board();
    for (const id of ["c", "b", "a"]) addToBoard(made.id, `unsplash:${id}`);
    removeFromBoard(made.id, "unsplash:b");
    expect(ids(made.id)).toEqual(["unsplash:a", "unsplash:c"]);
  });
});

describe("restoreToBoard", () => {
  it("puts the image back at the position it left", () => {
    // The undo's entire value. An undo that appended would hand back a board the
    // reader then has to re-order, so what they got is not what they undid.
    const made = board();
    for (const id of ["d", "c", "b", "a"])
      addToBoard(made.id, `unsplash:${id}`);
    expect(ids(made.id)).toEqual([
      "unsplash:a",
      "unsplash:b",
      "unsplash:c",
      "unsplash:d",
    ]);

    removeFromBoard(made.id, "unsplash:c");
    restoreToBoard(made.id, "unsplash:c", 2);

    expect(ids(made.id)).toEqual([
      "unsplash:a",
      "unsplash:b",
      "unsplash:c",
      "unsplash:d",
    ]);
  });

  it("clamps a position the board no longer has, and never duplicates", () => {
    // Between the removal and the undo the reader can remove more, or a second
    // tab can. Splicing at 9 in a list of two appends, which is the best answer
    // available; adding it twice is not.
    const made = board();
    addToBoard(made.id, "unsplash:a");
    restoreToBoard(made.id, "unsplash:b", 9);
    expect(ids(made.id)).toEqual(["unsplash:a", "unsplash:b"]);

    restoreToBoard(made.id, "unsplash:b", 0);
    expect(ids(made.id)).toEqual(["unsplash:a", "unsplash:b"]);
  });
});

describe("reorderBoard", () => {
  it("moves one image and closes the gap behind it", () => {
    const made = board();
    for (const id of ["d", "c", "b", "a"])
      addToBoard(made.id, `unsplash:${id}`);

    // a b c d → move the first to the end.
    reorderBoard(made.id, 0, 3);
    expect(ids(made.id)).toEqual([
      "unsplash:b",
      "unsplash:c",
      "unsplash:d",
      "unsplash:a",
    ]);

    // …and back, which a swap-based implementation would also pass, so:
    reorderBoard(made.id, 3, 1);
    expect(ids(made.id)).toEqual([
      "unsplash:b",
      "unsplash:a",
      "unsplash:c",
      "unsplash:d",
    ]);
  });

  it("writes nothing when the move is a no-op or out of range", () => {
    // A drag that ends where it started, and an arrow key pressed at the end of
    // the board. Neither is an edit, so neither may stamp `updatedAt` — the
    // header would otherwise report an update for a key press that did nothing.
    const made = createBoard({ name: "Fog", pinId: "unsplash:a", now: 1_000 });
    addToBoard(made.id, "unsplash:b", 1_000);

    reorderBoard(made.id, 0, 0, 5_000);
    reorderBoard(made.id, 1, 2, 5_000);
    reorderBoard(made.id, -1, 0, 5_000);

    expect(ids(made.id)).toEqual(["unsplash:b", "unsplash:a"]);
    expect(stamp(made.id)).toBe(1_000);
  });
});

describe("updatedAt", () => {
  it("is stamped by every operation that changes a board", () => {
    // Centralised in one helper precisely so this holds: six operations each
    // remembering to set it is five chances to forget, and the one that forgets
    // shows "Updated last year" on a board edited a moment ago.
    const made = createBoard({ name: "Fog", now: 1_000 });
    expect(stamp(made.id)).toBe(1_000);

    addToBoard(made.id, "unsplash:a", 2_000);
    expect(stamp(made.id)).toBe(2_000);

    editBoard(made.id, { name: "Fog studies", description: "" }, 3_000);
    expect(stamp(made.id)).toBe(3_000);

    addToBoard(made.id, "unsplash:b", 4_000);
    reorderBoard(made.id, 0, 1, 5_000);
    expect(stamp(made.id)).toBe(5_000);

    removeFromBoard(made.id, "unsplash:a", 6_000);
    expect(stamp(made.id)).toBe(6_000);

    restoreToBoard(made.id, "unsplash:a", 0, 7_000);
    expect(stamp(made.id)).toBe(7_000);
  });
});

describe("deleteBoard", () => {
  it("removes only that board", () => {
    const keep = board("Keep");
    const drop = board("Drop");
    deleteBoard(drop.id);
    expect(boardsStore.snapshot().map((entry) => entry.id)).toEqual([keep.id]);
  });
});

describe("isBoard", () => {
  it("rejects a value that would render as a broken board", () => {
    const good = {
      id: "b1",
      name: "Fog",
      description: "",
      pinIds: ["unsplash:a"],
      updatedAt: 1,
    };
    expect(isBoard(good)).toBe(true);

    // Each of these is a shape an older version or a hand edit could leave, and
    // each would reach a component as a board: no name to click, `pinIds`
    // undefined where the page maps over it, a date that formats as "Invalid".
    expect(isBoard({ ...good, name: "" })).toBe(false);
    expect(isBoard({ ...good, pinIds: undefined })).toBe(false);
    expect(isBoard({ ...good, pinIds: ["ok", 42] })).toBe(false);
    expect(isBoard({ ...good, description: undefined })).toBe(false);
    expect(isBoard({ ...good, updatedAt: "yesterday" })).toBe(false);
    expect(isBoard({ ...good, updatedAt: Number.NaN })).toBe(false);
    expect(isBoard(null)).toBe(false);
    expect(isBoard("Fog studies")).toBe(false);
  });

  it("drops a bad board from storage and keeps the good ones", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify([
        { id: "b1", name: "Fog", description: "", pinIds: [], updatedAt: 1 },
        { id: "b2", name: "Broken" },
        {
          id: "b3",
          name: "Blue",
          description: "",
          pinIds: ["x"],
          updatedAt: 2,
        },
      ]),
    );
    boardsStore.reset();

    expect(boardsStore.snapshot().map((entry) => entry.id)).toEqual([
      "b1",
      "b3",
    ]);
  });
});
