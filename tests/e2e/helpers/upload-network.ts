import type { Page } from "@playwright/test";

/**
 * Mock the three network boundaries an upload crosses (M11b).
 *
 * **These specs predate the upload having a server.** At M8c "Add to the feed"
 * put a pin in a session store and navigated — no requests at all — so
 * `upload.spec.ts`, `upload-form.spec.ts` and `upload-detail.spec.ts` drove the
 * button directly. M11a and M11b gave it a real flow, and all three would now
 * fail: the presign needs a Clerk session, and the transfer needs S3.
 *
 * **Mocked rather than made real**, for two reasons that are both constraints
 * rather than preferences. The project's brief forbids any test touching a real
 * AWS resource. And `sign-in.spec.ts` records why this suite cannot create a
 * Clerk session at all — their bot protection blocks automated browsers — so
 * the authenticated half of every milestone since M10a is manually verified.
 *
 * What is mocked is exactly the three seams, so everything between them is the
 * real thing: the canvas re-encode runs, the multipart form is built, the
 * progress events fire, the session store takes the server's id, and the feed
 * draws the tile.
 */

/** A pin id shaped like the server's: the prefix plus a content hash. */
export const MOCK_PIN_ID = `upload:${"a".repeat(32)}`;

/** Where the fake S3 lives. Any origin the app does not own will do. */
const MOCK_S3 = "https://mock-s3.test/bucket";

export const mockUploadFlow = async (
  page: Page,
  options: {
    /** Fail one step, to exercise the "which step failed" copy. */
    failAt?: "presign" | "transfer" | "complete";
  } = {},
) => {
  await page.route("**/api/images/upload-url", async (route) => {
    if (options.failAt === "presign") {
      await route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({
          error: "that is ten uploads in an hour. Try again later.",
        }),
      });
      return;
    }

    /**
     * The real route answers the presigned POST's `fields` — the policy, the
     * signature and the key. The browser appends them to the form before the
     * file, so the shape matters even though the values are nonsense here.
     */
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        objectKey: "pending/mock.webp",
        url: MOCK_S3,
        fields: {
          key: "pending/mock.webp",
          policy: "mock",
          "Content-Type": "image/webp",
        },
        expiresIn: 300,
      }),
    });
  });

  await page.route(`${MOCK_S3}**`, async (route) => {
    if (options.failAt === "transfer") {
      // What S3 answers when `content-length-range` refuses the body.
      await route.fulfill({
        status: 400,
        body: "<Error>EntityTooLarge</Error>",
      });
      return;
    }
    // S3 answers 204 with an empty body on success.
    await route.fulfill({ status: 204, body: "" });
  });

  await page.route("**/api/images/complete", async (route) => {
    if (options.failAt === "complete") {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          error: "not a readable WebP: no RIFF signature",
        }),
      });
      return;
    }

    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ pinId: MOCK_PIN_ID }),
    });
  });

  /**
   * **`mine` answers empty.** The Delete control is drawn from it, and these
   * specs are signed out — so the honest mock is the 401 the real route
   * returns, which `use-my-images.ts` treats as "no account" rather than an
   * error.
   */
  await page.route("**/api/images/mine", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "sign in to use boards and likes" }),
    });
  });
};
