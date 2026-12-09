import { describe, expect, it } from "vitest";

import { MAX_FILE_BYTES, checkFile } from "./read-file";

/**
 * The gates that need nothing but the file's own metadata.
 *
 * The decode, the measurement and the dominant colour need a real browser and
 * are covered by `tests/e2e/upload-form.spec.ts`, which is where a renamed
 * `.txt` and a 150 px image are rejected. What is worth testing here is the
 * cheap pair that must run *before* a 25 MB file is decoded — and the messages,
 * because "invalid file" is the kind of rejection that leaves a reader who
 * dragged three files with no idea which one was wrong.
 */

const file = (name: string, type: string, size: number) =>
  ({ name, type, size }) as File;

describe("checkFile", () => {
  it("accepts the three formats a person is likely to have", () => {
    // PNG is the one that matters least obviously and most in practice: a
    // screenshot is a PNG, and it is the commonest upload no camera produced.
    for (const type of ["image/jpeg", "image/png", "image/webp"]) {
      expect(checkFile(file("photo", type, 1_000)), type).toBeNull();
    }
  });

  it("rejects what is not one of them, and names the file", () => {
    // SVG deliberately among them: it is a document that can carry script, and
    // nothing downstream could give it a sensible pixel size.
    // AVIF among them now: we *emit* it, we do not take it.
    for (const type of [
      "image/avif",
      "image/svg+xml",
      "image/gif",
      "text/plain",
      "",
    ]) {
      const rejection = checkFile(file("notes.txt", type, 1_000));
      expect(rejection?.reason, type).toBe("type");
      expect(rejection?.detail, type).toContain("notes.txt");
    }
  });

  it("rejects a file over the cap without contradicting itself", () => {
    /**
     * **The message this test first asserted was itself the bug.** It expected
     * the file's own size beside the limit — and one byte over the cap rounds to
     * the same number, so the sentence read "That image is 25 MB. The limit is
     * 25 MB." for a file it had just refused. No rounding fixes the boundary, so
     * the size is not printed at all.
     */
    for (const size of [MAX_FILE_BYTES + 1, MAX_FILE_BYTES * 4]) {
      const rejection = checkFile(file("huge.jpg", "image/jpeg", size));
      expect(rejection?.reason, String(size)).toBe("size");
      expect(rejection?.detail, String(size)).toBe(
        "huge.jpg is larger than the 25 MB limit.",
      );
    }
  });

  it("accepts a file exactly at the cap", () => {
    // The boundary is inclusive, which is the half of a `>` that silently
    // rejects the one file a reader resized to fit.
    expect(
      checkFile(file("exact.jpg", "image/jpeg", MAX_FILE_BYTES)),
    ).toBeNull();
  });

  it("still names something when the file has no name", () => {
    // A pasted or dragged blob can arrive nameless, and "undefined is not a
    // JPEG" is worse than no name at all.
    const rejection = checkFile(file("", "application/pdf", 10));
    expect(rejection?.detail).toContain("That file");
  });
});
