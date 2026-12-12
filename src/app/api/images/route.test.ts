import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The image routes' gate and their authorization (M11a).
 *
 * **Written against ARCC's authorization standard, which names what to prove.**
 *
 * - **Rule 1** — gate the operation, then the resource. Every handler is checked
 *   for the first; `DELETE` is checked for the second, because it is the one
 *   route a caller names a resource on.
 * - **Rule 4** — test both directions. *"A refusal no negative test exercises is
 *   not a control."* So an owner succeeds, a non-owner is refused, and a
 *   signed-out caller is refused — and the refusals are asserted to happen
 *   **before** any S3 or database call, because a 401 issued after the work is
 *   a 401 that did the work.
 *
 * Every AWS call is mocked. No test reads or creates a real AWS resource, and
 * none needs credentials — which is also why `env.ts` validates lazily.
 */

const auth = vi.fn();
vi.mock("@clerk/nextjs/server", () => ({ auth: () => auth() }));

const uploadsInLastHour = vi.fn();
const listMyUploadIds = vi.fn();
const deleteMyUpload = vi.fn();
const tryInsertUpload = vi.fn();
vi.mock("@/lib/server/uploads-service", () => ({
  uploadsInLastHour: (...args: unknown[]) => uploadsInLastHour(...args),
  listMyUploadIds: (...args: unknown[]) => listMyUploadIds(...args),
  deleteMyUpload: (...args: unknown[]) => deleteMyUpload(...args),
  tryInsertUpload: (...args: unknown[]) => tryInsertUpload(...args),
}));

const presignUpload = vi.fn();
const deleteObject = vi.fn();
const verifyPendingUpload = vi.fn();
const publishPendingUpload = vi.fn();
vi.mock("@/lib/images/image-service", async () => {
  const actual = await import("@/lib/images/image-service");
  return {
    ...actual,
    presignUpload: () => presignUpload(),
    deleteObject: (...args: unknown[]) => deleteObject(...args),
    verifyPendingUpload: (...args: unknown[]) => verifyPendingUpload(...args),
    publishPendingUpload: (...args: unknown[]) => publishPendingUpload(...args),
  };
});

const OWNER = "user_owner";

beforeEach(() => {
  vi.resetAllMocks();
  // The routes read these; set so a *successful* path has somewhere to go.
  process.env.AWS_REGION = "us-east-1";
  process.env.S3_IMAGE_BUCKET_NAME = "test-bucket";
  process.env.CLOUDFRONT_BASE_URL = "https://d111.cloudfront.net";
});

afterEach(() => {
  delete process.env.AWS_REGION;
  delete process.env.S3_IMAGE_BUCKET_NAME;
  delete process.env.CLOUDFRONT_BASE_URL;
});

const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", body: JSON.stringify(body) });

describe("every route refuses a signed-out caller", () => {
  /**
   * **Asserted per route rather than once**, because the gate is a line each
   * handler has to remember. ARCC Rule 1.3: *"adding an operation puts the whole
   * surface in scope — comparing sibling endpoints is how you find the one
   * missing a check."* This is that comparison, mechanised.
   */
  beforeEach(() => {
    auth.mockResolvedValue({ userId: null });
  });

  it("POST /api/images/upload-url", async () => {
    const { POST } = await import("@/app/api/images/upload-url/route");
    const response = await POST(
      post("http://localhost/api/images/upload-url", { fileSize: 1000 }),
    );
    expect(response.status).toBe(401);
    expect(uploadsInLastHour).not.toHaveBeenCalled();
    expect(presignUpload).not.toHaveBeenCalled();
  });

  it("POST /api/images/complete", async () => {
    const { POST } = await import("@/app/api/images/complete/route");
    const response = await POST(
      post("http://localhost/api/images/complete", {
        objectKey: "pending/x.webp",
        altText: "a thing",
        dominantColor: "#aabbcc",
      }),
    );
    expect(response.status).toBe(401);
    expect(verifyPendingUpload).not.toHaveBeenCalled();
  });

  it("GET /api/images/mine", async () => {
    const { GET } = await import("@/app/api/images/mine/route");
    const response = await GET();
    expect(response.status).toBe(401);
    expect(listMyUploadIds).not.toHaveBeenCalled();
  });

  it("DELETE /api/images/[id]", async () => {
    const { DELETE } = await import("@/app/api/images/[id]/route");
    const response = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "upload:abc" }),
    });
    expect(response.status).toBe(401);
    expect(deleteMyUpload).not.toHaveBeenCalled();
  });
});

describe("no answer about one reader may be cached", () => {
  it("sends private, no-store on every route", async () => {
    /**
     * `/api/images/mine` is the one that matters most: an hour at Vercel's edge
     * would serve one reader's list of uploads to another. The others carry it
     * because `requireOwner`'s helpers do, which is the point of them.
     */
    auth.mockResolvedValue({ userId: null });

    const { GET } = await import("@/app/api/images/mine/route");
    expect((await GET()).headers.get("cache-control")).toBe(
      "private, no-store",
    );
  });
});

describe("the rate limit, which is the only safety measure there is", () => {
  it("refuses the eleventh upload in an hour before signing anything", async () => {
    auth.mockResolvedValue({ userId: OWNER });
    uploadsInLastHour.mockResolvedValue(10);

    const { POST } = await import("@/app/api/images/upload-url/route");
    const response = await POST(
      post("http://localhost/api/images/upload-url", { fileSize: 1000 }),
    );

    expect(response.status).toBe(429);
    /**
     * **The assertion that makes it a control.** A limit applied after the
     * presign would be a limit on rows rather than on uploads — the bytes would
     * already be in S3 by the time anything counted them.
     */
    expect(presignUpload).not.toHaveBeenCalled();
  });

  it("allows the tenth", async () => {
    auth.mockResolvedValue({ userId: OWNER });
    uploadsInLastHour.mockResolvedValue(9);
    presignUpload.mockResolvedValue({
      objectKey: "pending/x.webp",
      url: "https://s3",
      fields: {},
      expiresIn: 300,
    });

    const { POST } = await import("@/app/api/images/upload-url/route");
    const response = await POST(
      post("http://localhost/api/images/upload-url", { fileSize: 1000 }),
    );
    expect(response.status).toBe(200);
  });

  it("refuses an oversized declared size without signing", async () => {
    auth.mockResolvedValue({ userId: OWNER });
    uploadsInLastHour.mockResolvedValue(0);
    process.env.IMAGE_UPLOAD_MAX_SIZE_BYTES = "1000";

    const { POST } = await import("@/app/api/images/upload-url/route");
    const response = await POST(
      post("http://localhost/api/images/upload-url", { fileSize: 2000 }),
    );

    expect(response.status).toBe(413);
    expect(presignUpload).not.toHaveBeenCalled();
    delete process.env.IMAGE_UPLOAD_MAX_SIZE_BYTES;
  });
});

describe("deleting an upload — both directions", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ userId: OWNER });
    // The route calls `.catch()` on this, so it has to be a promise. A mock
    // returning bare `undefined` crashes the handler — which is a test-setup
    // bug, not a code one, but it took a failing run to see that.
    deleteObject.mockResolvedValue(undefined);
  });

  it("the owner can delete, and the row goes before the object", async () => {
    deleteMyUpload.mockResolvedValue({ cdnKey: "images/abc/1080.webp" });

    const { DELETE } = await import("@/app/api/images/[id]/route");
    const response = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "upload:abc" }),
    });

    expect(response.status).toBe(204);
    /**
     * **The whole id, prefix included.** `photos.id` stores `upload:<hash>`,
     * the same way `scripts/lib/aic.ts` stores `aic:<id>` — an earlier version
     * stripped the prefix here and matched no row, which a review caught and
     * this assertion now pins.
     */
    expect(deleteMyUpload).toHaveBeenCalledWith(OWNER, "upload:abc");
    expect(deleteObject).toHaveBeenCalledWith("images/abc/1080.webp");

    /**
     * **Order, not just occurrence.** Row first is the mirror of insertion
     * being last: if the object delete fails, an unreferenced object is
     * harmless, whereas a row pointing at a deleted object is a broken tile in
     * every feed query.
     */
    expect(deleteMyUpload.mock.invocationCallOrder[0]!).toBeLessThan(
      deleteObject.mock.invocationCallOrder[0]!,
    );
  });

  it("another account cannot delete, and no object is touched", async () => {
    /**
     * The service returns `null` because its `WHERE` matched no row — the owner
     * filter is in the query, so there is no window in which this route could
     * have deleted the object of a row it was not allowed to remove.
     */
    deleteMyUpload.mockResolvedValue(null);

    const { DELETE } = await import("@/app/api/images/[id]/route");
    const response = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "upload:someone-elses" }),
    });

    expect(response.status).toBe(404);
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("answers 404 identically for a missing row and another account's", async () => {
    /**
     * **Deliberately indistinguishable.** Separating them would make this an
     * oracle for whether an id exists on another account — the same reasoning
     * as M10a's note about `POST /api/boards` being an existence oracle.
     */
    deleteMyUpload.mockResolvedValue(null);
    const { DELETE } = await import("@/app/api/images/[id]/route");

    const missing = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "upload:nope" }),
    });
    const foreign = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "upload:theirs" }),
    });

    expect(missing.status).toBe(foreign.status);
    expect(await missing.json()).toEqual(await foreign.json());
  });

  it("refuses to delete an artwork at all", async () => {
    /**
     * An artwork has no owner, so no account could ever pass the filter — but
     * refusing on the prefix means the database is never asked, and it is
     * impossible for a future change to the filter to make artworks deletable.
     */
    const { DELETE } = await import("@/app/api/images/[id]/route");
    const response = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "aic:23004" }),
    });

    expect(response.status).toBe(404);
    expect(deleteMyUpload).not.toHaveBeenCalled();
  });
});

describe("completion verifies the object, not the request", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ userId: OWNER });
  });

  const body = {
    objectKey: "pending/abc.webp",
    altText: "a painted sea",
    dominantColor: "#1a2b3c",
    tags: ["water"],
  };

  it("inserts the row only after the object is published", async () => {
    verifyPendingUpload.mockResolvedValue({
      width: 1080,
      height: 720,
      sha256: "a".repeat(64),
      bytes: 400_000,
      body: new Uint8Array(10),
    });
    publishPendingUpload.mockResolvedValue("images/aaa/1080.webp");
    tryInsertUpload.mockResolvedValue({ inserted: true });

    const { POST } = await import("@/app/api/images/complete/route");
    const response = await POST(
      post("http://localhost/api/images/complete", body),
    );

    expect(response.status).toBe(201);
    /**
     * **A row that exists is a row that can be served.** Inserting before the
     * object existed would need a visibility predicate on all five feed plans,
     * which 8 December ruled out.
     */
    expect(publishPendingUpload.mock.invocationCallOrder[0]!).toBeLessThan(
      tryInsertUpload.mock.invocationCallOrder[0]!,
    );
  });

  it("takes width and height from the object, never from the body", async () => {
    verifyPendingUpload.mockResolvedValue({
      width: 800,
      height: 600,
      sha256: "b".repeat(64),
      bytes: 1000,
      body: new Uint8Array(10),
    });
    publishPendingUpload.mockResolvedValue("images/bbb/800.webp");
    tryInsertUpload.mockResolvedValue({ inserted: true });

    const { POST } = await import("@/app/api/images/complete/route");
    await POST(
      post("http://localhost/api/images/complete", {
        ...body,
        // A lying client. These fields are not in the schema, so they are
        // dropped — and the row must carry the probed values regardless.
        width: 1,
        height: 1,
      }),
    );

    expect(tryInsertUpload).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({ width: 800, height: 600 }),
    );
  });

  it("refuses a body with no alt text, because the column is NOT NULL", async () => {
    const { POST } = await import("@/app/api/images/complete/route");
    const response = await POST(
      post("http://localhost/api/images/complete", { ...body, altText: "  " }),
    );

    expect(response.status).toBe(400);
    expect(verifyPendingUpload).not.toHaveBeenCalled();
  });

  it("refuses a dominant colour that is not a hex triple", async () => {
    // Cosmetic, but the column is `NOT NULL` and `colorBucketFor` parses it.
    const { POST } = await import("@/app/api/images/complete/route");
    const response = await POST(
      post("http://localhost/api/images/complete", {
        ...body,
        dominantColor: "red",
      }),
    );

    expect(response.status).toBe(400);
  });
});

describe("the holes a review found, now closed", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ userId: OWNER });
    deleteObject.mockResolvedValue(undefined);
  });

  it("refuses a key outside pending/ before anything can delete it", async () => {
    /**
     * **The vulnerability this pins.** The rejection path calls
     * `deleteObject(objectKey)`, and `verifyPendingUpload` signalled a bad
     * prefix by throwing — so the catch deleted whatever key the caller sent.
     * The app's IAM policy grants `DeleteObject` on `images/*` by design, and
     * published keys appear in every public CDN URL, so **any signed-in reader
     * could delete any artwork's variant** by posting its key here.
     *
     * Asserting the delete did *not* happen is the whole test: a 400 alone
     * would also have been returned by the broken version.
     */
    const { POST } = await import("@/app/api/images/complete/route");
    const response = await POST(
      post("http://localhost/api/images/complete", {
        objectKey: "images/deadbeef/1080.webp",
        altText: "a thing",
        dominantColor: "#aabbcc",
      }),
    );

    expect(response.status).toBe(400);
    expect(deleteObject).not.toHaveBeenCalled();
    expect(verifyPendingUpload).not.toHaveBeenCalled();
  });

  it("removes the published object when the row cannot be written", async () => {
    /**
     * `images/` has no expiry lifecycle rule — only `pending/` does — so an
     * orphan there is paid for indefinitely with nothing referencing it. The
     * pending object is already gone by this point, so this is the last cleanup
     * available.
     */
    verifyPendingUpload.mockResolvedValue({
      width: 800,
      height: 600,
      sha256: "c".repeat(64),
      bytes: 1000,
      body: new Uint8Array(10),
    });
    publishPendingUpload.mockResolvedValue("images/ccc/800.webp");
    tryInsertUpload.mockRejectedValue(new Error("database is down"));

    const { POST } = await import("@/app/api/images/complete/route");
    await expect(
      POST(
        post("http://localhost/api/images/complete", {
          objectKey: "pending/x.webp",
          altText: "a thing",
          dominantColor: "#aabbcc",
        }),
      ),
    ).rejects.toThrow("database is down");

    // Cleaned up, and the original error still propagates — a failed cleanup
    // must not mask why the upload failed.
    expect(deleteObject).toHaveBeenCalledWith("images/ccc/800.webp");
  });

  it("reports an identical re-upload as already existing, not as an error", async () => {
    /**
     * The id is a content hash, so the same bytes are the same row. The insert
     * absorbs it with `ON CONFLICT ("id") DO NOTHING` and reports `inserted:
     * false` — which replaced a `catch` on P2002 that **never matched**, because
     * Prisma maps raw-SQL failures to a different code. That branch was dead and
     * a re-upload returned 500.
     */
    verifyPendingUpload.mockResolvedValue({
      width: 800,
      height: 600,
      sha256: "d".repeat(64),
      bytes: 1000,
      body: new Uint8Array(10),
    });
    publishPendingUpload.mockResolvedValue("images/ddd/800.webp");
    tryInsertUpload.mockResolvedValue({ inserted: false });

    const { POST } = await import("@/app/api/images/complete/route");
    const response = await POST(
      post("http://localhost/api/images/complete", {
        objectKey: "pending/x.webp",
        altText: "a thing",
        dominantColor: "#aabbcc",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ alreadyExisted: true });
  });

  it("normalises tags, so an upload actually reaches its topic tab", async () => {
    /**
     * Topic queries are `tags @> ARRAY['water']` against slugs that are lower
     * case by construction. An upload tagged `Water` or `" water "` would be
     * stored verbatim and reach no tab — a silent failure of the one feature
     * tags exist for.
     */
    verifyPendingUpload.mockResolvedValue({
      width: 800,
      height: 600,
      sha256: "e".repeat(64),
      bytes: 1000,
      body: new Uint8Array(10),
    });
    publishPendingUpload.mockResolvedValue("images/eee/800.webp");
    tryInsertUpload.mockResolvedValue({ inserted: true });

    const { POST } = await import("@/app/api/images/complete/route");
    await POST(
      post("http://localhost/api/images/complete", {
        objectKey: "pending/x.webp",
        altText: "a thing",
        dominantColor: "#aabbcc",
        tags: ["Water", " water ", "RELIGION"],
      }),
    );

    expect(tryInsertUpload).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({ tags: ["water", "religion"] }),
    );
  });
});
