// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIXTURE_PINS } from "@/lib/fixtures/pins";
import { altTextFor } from "@/lib/feed/pin";
import type { Pin } from "@/lib/feed/pin";
import { resolveImages } from "@/lib/images/resolve-images";
import { downloadSizes } from "@/lib/images/download-sizes";
import { useImageDownload } from "@/lib/images/use-download";

/**
 * Saving a file, and what must not be saved (M10b).
 *
 * **The one test here that is not about plumbing**: a response that *arrived*
 * and said `403` must not become a file on the reader's disk, and must not raise
 * the Downloads figure. Everything else in this hook — the appended anchor, the
 * deferred revoke — is behaviour only a real browser exercises, and
 * `tests/e2e/download-menu.spec.ts` is where it is driven.
 */

const row = FIXTURE_PINS[0];
const pin = {
  id: row.id,
  altText: altTextFor(row) ?? "an artwork",
  ...resolveImages(row),
} as Pin;
const size = downloadSizes(resolveImages(row).images).at(-1)!;

/**
 * A button that downloads, and the hook's `failed` rendered beside it.
 *
 * **Driven through a real click rather than by capturing the function**, which
 * is what the first version did — assigning the hook's return to a module
 * variable during render, which is a side effect in render and which the
 * `react-hooks/globals` rule correctly refused. Clicking is also closer to what
 * the two real controls do.
 */
const Harness = () => {
  const { download, failureTitle } = useImageDownload(pin);
  // The `title` is what both real controls take from the hook, so asserting on
  // it is asserting what a reader can actually be told.
  return (
    <button
      type="button"
      title={failureTitle}
      onClick={() => void download(size)}
    >
      Download
    </button>
  );
};

const beacons: unknown[] = [];
const clicked: string[] = [];

/** Press the harness's button and let the hook's promise settle. */
const press = async (view: ReturnType<typeof render>) => {
  await act(async () => {
    view.getByRole("button", { name: "Download" }).click();
  });
};

beforeEach(() => {
  beacons.length = 0;
  clicked.length = 0;

  vi.stubGlobal("navigator", {
    sendBeacon: (_url: string, blob: Blob) => {
      beacons.push(blob);
      return true;
    },
  });
  // `createObjectURL` and `revokeObjectURL` do not exist in jsdom.
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: () => "blob:stub",
    revokeObjectURL: () => {},
  });
  /**
   * Every anchor the hook creates records its click instead of navigating —
   * except the harness's own button, which must still work. The hook's anchors
   * are the only ones carrying a `download` attribute.
   */
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this.download);
  });
});

afterEach(() => {
  // Explicit, because this project runs Vitest without `globals`, so
  // `@testing-library/react` never registers its automatic cleanup — without
  // this each test's harness stays in the document and the next one finds two
  // buttons named "Download".
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("downloading one of a pin's variants", () => {
  it("saves the file and counts it when the fetch succeeds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Blob(["x"], { type: "image/jpeg" }))),
    );

    await press(render(<Harness />));

    // The width is in the name so two sizes of one artwork do not collide in
    // the reader's folder.
    expect(clicked).toEqual([`${pin.id.replace(":", "-")}-${size.width}.jpg`]);
    expect(beacons).toHaveLength(1);
  });

  it("saves nothing and counts nothing when the response is an error", async () => {
    /**
     * **The bug this exists for, named by a review.** Only a *rejected* fetch
     * was handled — no network, a CORS refusal — and a 403 resolves perfectly
     * well with an error page in the body. Without the `ok` check the reader
     * saves a few hundred bytes of HTML called `.jpg` and the Downloads figure
     * rises to record it. The museum's IIIF server really does answer `403` for
     * a width it will not serve, so this is a response the app can provoke.
     */
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<html>Forbidden</html>", {
            status: 403,
            headers: { "Content-Type": "text/html" },
          }),
      ),
    );

    await press(render(<Harness />));

    expect(clicked, "an error page was saved as the image").toEqual([]);
    expect(beacons, "a failed download was counted").toEqual([]);
  });

  it("reports the failure, so the control can say the press did not work", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const view = render(<Harness />);
    await press(view);

    expect(view.getByRole("button", { name: "Download" })).toHaveAttribute(
      "title",
      "That download did not finish. Try again.",
    );
  });
});
