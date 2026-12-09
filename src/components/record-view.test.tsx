// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RecordView } from "@/components/record-view";
import { COUNTS_ENDPOINT } from "@/lib/counts/endpoint";
import { viewedStore } from "@/lib/collections/viewed";

/**
 * Counting a view once, and the suppression that makes "once" mean anything
 * (M10b).
 *
 * **The counter is the thing under test, not the recently-viewed list** — that
 * has its own tests in `lib/collections/viewed.test.ts`. What is only visible
 * from here is the *ordering* between the two: the store has to be read before
 * it is written, because `recordViewed` moves a repeat to the front and after
 * that there is no way left to tell a repeat from a first visit.
 */

const beacons: { url: string; body: unknown }[] = [];

beforeEach(() => {
  beacons.length = 0;
  localStorage.clear();
  // The store caches its parsed list in module scope — that cache is what makes
  // `snapshot()` usable from `useSyncExternalStore` — so clearing storage is not
  // enough between tests.
  viewedStore.reset();
  vi.stubGlobal(
    "navigator",
    Object.create(navigator, {
      sendBeacon: {
        // Captured rather than asserted on here: `sentFor` reads each Blob
        // back, so the assertions are about the JSON that was sent rather than
        // about Blob plumbing.
        value: (url: string, blob: Blob) => {
          beacons.push({ url, body: blob });
          return true;
        },
      },
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const sentFor = async () =>
  Promise.all(
    beacons.map(async ({ url, body }) => ({
      url,
      body: JSON.parse(await (body as Blob).text()),
    })),
  );

describe("recording that a photograph was opened", () => {
  it("counts a view once, with the counter the route expects", async () => {
    render(<RecordView pinId="aic:129884" />);

    const sent = await sentFor();
    expect(sent).toEqual([
      {
        url: COUNTS_ENDPOINT,
        body: { pinId: "aic:129884", counter: "views" },
      },
    ]);
  });

  it("does not count the same photograph again", async () => {
    /**
     * **What this catches: the snapshot read after the write.** Swap the two
     * lines in `record-view.tsx` and `recordViewed` has already put this id at
     * the front, so `includes` is true on a *first* visit too — no view is ever
     * counted and the figure on the detail view stays at zero for ever. The
     * opposite order, reading nothing at all, counts Back and Forward as new
     * readers.
     */
    const first = render(<RecordView pinId="aic:129884" />);
    first.unmount();
    render(<RecordView pinId="aic:129884" />);

    expect(await sentFor()).toHaveLength(1);
  });

  it("counts a different photograph opened after it", async () => {
    render(<RecordView pinId="aic:129884" />);
    render(<RecordView pinId="aic:27992" />);

    const sent = await sentFor();
    expect(sent.map(({ body }) => body)).toEqual([
      { pinId: "aic:129884", counter: "views" },
      { pinId: "aic:27992", counter: "views" },
    ]);
  });

  it("does not count one the device already had in its history", async () => {
    // Suppression survives a reload, because the store does: the figure means
    // roughly how many people have looked at this, not how many times a page
    // rendered. A reader returning to something in their recent list is the
    // same reader.
    viewedStore.write(["aic:129884"]);

    render(<RecordView pinId="aic:129884" />);

    expect(await sentFor()).toEqual([]);
  });

  it("still records the view in the device's own list", async () => {
    // The suppression must not cost the thing this component was built for:
    // `/history` is a list of what was opened, counted or not.
    render(<RecordView pinId="aic:129884" />);
    expect(viewedStore.snapshot()).toEqual(["aic:129884"]);
  });
});
