import { describe, expect, it } from "vitest";

import { prefetchViewports } from "./prefetch-distance";

/**
 * How far ahead to fetch, from what the browser says about the connection.
 *
 * The distance is a bet that the reader will keep scrolling. On fibre a wrong
 * bet costs a few unseen images; on `2g` it costs the bytes the reader is
 * actually waiting for. Nothing on screen distinguishes a good policy from a bad
 * one — only the network panel of someone on a slow connection does.
 */

describe("prefetchViewports", () => {
  it("looks 1.5 viewports ahead on a fast connection", () => {
    expect(prefetchViewports({ effectiveType: "4g" })).toBe(1.5);
  });

  it("halves the distance on 3g", () => {
    expect(prefetchViewports({ effectiveType: "3g" })).toBe(0.5);
  });

  it("does not speculate at all on 2g", () => {
    expect(prefetchViewports({ effectiveType: "2g" })).toBe(0);
    expect(prefetchViewports({ effectiveType: "slow-2g" })).toBe(0);
  });

  it("obeys data-saver whatever the connection class", () => {
    // Data-saver is a request, not a measurement, so it outranks the class: a
    // reader on fibre who has asked to save data has asked. What this catches is
    // a `switch` on `effectiveType` with the `saveData` check after it, which
    // would ignore the preference on every fast connection.
    expect(prefetchViewports({ effectiveType: "4g", saveData: true })).toBe(0);
    expect(prefetchViewports({ saveData: true })).toBe(0);
  });

  it("assumes fast where the browser does not say", () => {
    // Safari and Firefox report no `connection` at all. Assuming slow for every
    // reader on either would make the common case worse to protect a case that
    // cannot be detected.
    expect(prefetchViewports(undefined)).toBe(1.5);
    expect(prefetchViewports({})).toBe(1.5);
    expect(prefetchViewports({ effectiveType: "5g" })).toBe(1.5);
  });
});
