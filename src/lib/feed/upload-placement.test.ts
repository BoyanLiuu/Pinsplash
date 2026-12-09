import { describe, expect, it } from "vitest";

import type { Pin } from "@/lib/feed/pin";
import { belongsInFeed } from "@/lib/feed/upload-placement";

/**
 * Where a session upload may appear.
 *
 * Worth a test because it has a regression behind it: the first version ignored
 * the query altogether, so every upload went to the front of *every* wall — an
 * Ocean upload on top of `/topic/architecture`, and a search result count of
 * "40 photos" above 41 tiles. The form asks the reader for a topic and tells
 * them it decides the feed tab, so this is the function that has to mean it.
 */

const upload = { id: "upload:1", tags: ["coast"] } as unknown as Pin;

describe("belongsInFeed", () => {
  it("puts an upload at the front of the editorial feed", () => {
    expect(belongsInFeed({ kind: "home" }, upload)).toBe(true);
  });

  it("puts it under its own topic and no other", () => {
    expect(belongsInFeed({ kind: "topic", topic: "coast" }, upload)).toBe(true);
    expect(belongsInFeed({ kind: "topic", topic: "cities" }, upload)).toBe(
      false,
    );
  });

  it("keeps it out of search, whatever the query", () => {
    // Not an oversight: matching a query is ranking, and the count above the
    // results comes from a server that has never heard of this image.
    for (const q of ["coast", "teal", ""]) {
      expect(belongsInFeed({ kind: "search", q }, upload), q).toBe(false);
    }
  });

  it("keeps it out of the feeds that answer about specific images", () => {
    // `related` is about one pin's neighbours and `ids` about a named list —
    // session uploads reach the latter through `usePinsByIds` instead.
    expect(
      belongsInFeed({ kind: "related", relatedTo: "unsplash:x" }, upload),
    ).toBe(false);
    expect(belongsInFeed({ kind: "ids", ids: ["upload:1"] }, upload)).toBe(
      false,
    );
  });
});
