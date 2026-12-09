import { describe, expect, it } from "vitest";

import { describeEmpty } from "./empty-state";

/**
 * The empty search's sentence.
 *
 * One bug, and it is a dead end: a reader with a portrait filter and a blue
 * filter applied reads "No artworks match ‘kyoto’", concludes the word is wrong,
 * and retypes it — which cannot work, because the word was never the problem.
 * The sentence has to name what is actually narrowing the results.
 */

describe("describeEmpty", () => {
  it("names the query", () => {
    expect(describeEmpty({ q: "kyoto", orientation: null, color: null })).toBe(
      "No artworks match “kyoto”",
    );
  });

  it("names every applied filter, so the sentence matches the bar", () => {
    expect(
      describeEmpty({ q: "kyoto", orientation: "portrait", color: "blue" }),
    ).toBe("No artworks match “kyoto” in portrait, blue");
  });

  it("names one filter when only one is applied, by its human name", () => {
    // "squarish" is a database value; a sentence reading "in squarish" is the
    // schema leaking onto the screen. `ORIENTATION_LABEL` is shared with the
    // filter bar so the two cannot drift, and the exact string below is what
    // proves the label and not the value reached the copy.
    expect(
      describeEmpty({ q: "kyoto", orientation: "squarish", color: null }),
    ).toBe("No artworks match “kyoto” in square");
    expect(
      describeEmpty({
        q: "kyoto",
        orientation: null,
        color: "black_and_white",
      }),
    ).toBe("No artworks match “kyoto” in black and white");
  });
});
