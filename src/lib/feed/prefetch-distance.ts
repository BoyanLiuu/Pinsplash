/**
 * How far before the end of the feed to ask for the next page
 * (ARCHITECTURE §6.5).
 *
 * Measured in viewports, because that is the unit of "how much scrolling is
 * left": 1.5 viewports ahead means a reader scrolling at any speed meets the
 * next page already loaded, and never sees the loading row.
 *
 * **It shrinks on a slow connection, and that is the whole point.** The distance
 * is a bet that the reader will keep scrolling. On a fast connection a wrong bet
 * costs a few unseen images; on `2g` it costs the bytes the reader is actually
 * waiting for. So the slower the connection, the later we ask — down to not
 * speculating at all, where the next page is fetched only once the reader can
 * see that there is more to come.
 */

/** `navigator.connection`, which is Chromium-only and not in TypeScript's DOM lib. */
type NetworkInformation = {
  effectiveType?: string;
  saveData?: boolean;
};

export type ConnectionHint = NetworkInformation | undefined;

/**
 * Viewports of lead time, from the connection the browser reports.
 *
 * `0` means "no speculation": the sentinel sits at the end of the feed rather
 * than ahead of it, so the request goes out when the reader reaches the bottom.
 *
 * A browser with no `navigator.connection` — Safari and Firefox both — gets the
 * `4g` answer. That is the right default rather than a cautious one: assuming a
 * slow connection for every Safari reader would make the common case worse to
 * protect a case we cannot detect, and Safari's own heuristics already throttle
 * what it thinks is speculative.
 */
export const prefetchViewports = (connection: ConnectionHint): number => {
  // Data-saver is an explicit request, not a measurement, so it outranks the
  // connection class: a reader on fibre who has asked to save data has asked.
  if (connection?.saveData) return 0;

  switch (connection?.effectiveType) {
    case "slow-2g":
    case "2g":
      return 0;
    case "3g":
      return 0.5;
    default:
      // `4g`, anything newer, and every browser that does not report at all.
      return 1.5;
  }
};

/** The hint from this browser, or `undefined` where there is none. */
export const connectionHint = (): ConnectionHint =>
  typeof navigator === "undefined"
    ? undefined
    : (navigator as Navigator & { connection?: NetworkInformation }).connection;
