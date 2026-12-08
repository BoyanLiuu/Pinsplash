import { describe, expect, it } from "vitest";

import { relativeTime } from "./relative-time";

/**
 * The board header's one piece of formatted text.
 *
 * Worth testing because every bug in this kind of function is a boundary, and
 * boundaries are exactly what a glance at the screen does not show: "1 days
 * ago" needs a day to pass before anyone sees it, and a clock a second ahead of
 * a freshly written timestamp reads "in 0 minutes" — a board the reader just
 * edited claiming to have been updated in the future.
 */

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const ago = (ms: number) => relativeTime(NOW - ms, NOW);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("relativeTime", () => {
  it("says 'just now' for anything inside a minute", () => {
    expect(ago(0)).toBe("just now");
    expect(ago(59_999)).toBe("just now");
  });

  it("never reads as the future, however far ahead the stamp is", () => {
    /**
     * **Found on the screen, not here.** The board page reads the clock once per
     * mount, so a board edited while the page is open is stamped *after* that
     * reading — and the header said "Updated in 1 minute" right after an undo.
     * A skewed device clock does the same thing to a stamp out of storage.
     * Every timestamp this app formats is a past event, so there is no legible
     * future tense to preserve.
     */
    expect(relativeTime(NOW + 30_000, NOW)).toBe("just now");
    expect(relativeTime(NOW + 5 * MINUTE, NOW)).toBe("just now");
    expect(relativeTime(NOW + 3 * DAY, NOW)).toBe("just now");
  });

  it("uses the largest unit that fits, singular and plural", () => {
    expect(ago(MINUTE)).toBe("1 minute ago");
    expect(ago(2 * MINUTE)).toBe("2 minutes ago");
    expect(ago(HOUR)).toBe("1 hour ago");
    expect(ago(5 * HOUR)).toBe("5 hours ago");
    expect(ago(2 * DAY)).toBe("2 days ago");
    expect(ago(14 * DAY)).toBe("2 weeks ago");
    expect(ago(60 * DAY)).toBe("2 months ago");
    expect(ago(400 * DAY)).toBe("last year");
  });

  it("says 'yesterday' rather than '1 day ago'", () => {
    // `numeric: "auto"`, which is what `ux-26` shows. Flipping it to "always"
    // would read "1 day ago" and the screen would not look broken.
    expect(ago(DAY)).toBe("yesterday");
    expect(ago(DAY + 3 * HOUR)).toBe("yesterday");
  });

  it("rounds down, so a unit is never claimed before it has passed", () => {
    // 47 hours is one day and change, not two: "2 days ago" on something edited
    // the previous afternoon is the kind of wrong nobody reports.
    expect(ago(47 * HOUR)).toBe("yesterday");
    expect(ago(6 * DAY + 23 * HOUR)).toBe("6 days ago");
  });
});
