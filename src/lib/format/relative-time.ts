/**
 * "Updated 2 days ago" (`impeccable/ux-21`).
 *
 * **`Intl.RelativeTimeFormat` rather than a ladder of `if`s**, because it is the
 * one that gets plurals, "yesterday" and other languages right for free — a
 * hand-rolled version reads "1 days ago" the day after it ships.
 *
 * `now` is a parameter with no default, which is deliberate: a function that
 * reads the clock itself cannot be tested without faking time, and this one has
 * five boundaries worth checking. The caller passes `Date.now()`.
 *
 * It only ever renders in the browser — a board's `updatedAt` comes from local
 * storage, which the server does not have — so there is no risk of the server
 * and the client formatting the same timestamp in different time zones.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/**
 * Largest unit first: the first one a gap clears is the one used.
 *
 * One number per row, not two. The first version carried a `limit` and a `per`
 * that were the same value in all six rows — a field that cannot legitimately
 * differ is a field the next editor has to check.
 */
const UNITS: readonly { ms: number; unit: Intl.RelativeTimeFormatUnit }[] = [
  { ms: YEAR, unit: "year" },
  { ms: MONTH, unit: "month" },
  { ms: WEEK, unit: "week" },
  { ms: DAY, unit: "day" },
  { ms: HOUR, unit: "hour" },
  { ms: MINUTE, unit: "minute" },
];

const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export const relativeTime = (at: number, now: number): string => {
  /**
   * **Never the future, by construction.**
   *
   * Every timestamp this app formats is something that already happened, so a
   * stamp later than `now` is always an artifact — and it is a reachable one:
   * the board page reads the clock once per mount, so a board edited *while the
   * page is open* carries a stamp minutes ahead of it. Caught by looking at the
   * header after an undo, where it read **"Updated in 1 minute"**. A device
   * clock a few seconds off does the same thing from storage.
   *
   * Clamping here rather than at the call site, because "how long ago" is this
   * function's whole contract and every caller would otherwise need the same
   * `Math.max`.
   */
  const gap = Math.max(0, now - at);

  // "0 minutes ago" is not something a person says.
  if (gap < MINUTE) return "just now";

  // The minute row always matches, because anything smaller returned above —
  // so the fallback is for the type rather than for a reachable case, and it is
  // written as "the last row" rather than as the index 5, which a seventh unit
  // would silently make wrong.
  const { ms, unit } = UNITS.find((row) => gap >= row.ms) ?? UNITS.at(-1)!;
  const count = Math.floor(gap / ms);

  // `numeric: "auto"` turns 1 day into "yesterday", which is what `ux-26`
  // shows, and leaves everything else as "2 days ago".
  return formatter.format(-count, unit);
};
