import { ENCODE_TYPE, encodeForUpload } from "@/lib/uploads/encode";

/**
 * The three-step upload, as one function the UI can report on (M11b).
 *
 * **Which step failed is part of the answer, not a log line.** The flow touches
 * three different systems — our API, S3 directly, our API again — and each
 * fails for its own reasons: a rate limit, a refused body, a verification that
 * rejected the bytes. A single "upload failed" would leave the reader with no
 * idea whether to try again, choose a smaller file, or wait an hour.
 */
export type UploadStep = "encode" | "presign" | "transfer" | "complete";

export class UploadStepFailed extends Error {
  constructor(
    readonly step: UploadStep,
    message: string,
  ) {
    super(message);
    this.name = "UploadStepFailed";
  }
}

type Presigned = {
  objectKey: string;
  url: string;
  fields: Record<string, string>;
};

/** What the reader typed, alongside what the browser measured. */
export type UploadInput = {
  file: File;
  altText: string;
  /** Optional, and it has to be sent — see `images/schema.ts`. */
  title: string;
  tags: string[];
  dominantColor: string;
};

const asJson = async (response: Response): Promise<unknown> =>
  response.json().catch(() => null);

const errorFrom = (body: unknown, fallback: string): string => {
  const message =
    typeof body === "object" && body !== null && "error" in body
      ? (body as { error?: unknown }).error
      : null;
  return typeof message === "string" ? message : fallback;
};

/**
 * Upload one file, reporting progress.
 *
 * **`XMLHttpRequest` for the transfer, and only for the transfer.** `fetch` has
 * no upload-progress event — there is no way to observe bytes leaving with it —
 * and a progress bar is the whole difference between a slow upload and an app
 * that looks broken. This is the one place in the project that uses XHR, which
 * is why it is isolated in a function rather than spread through a component.
 *
 * The two API calls are `fetch`, because nothing about them needs progress.
 */
export const uploadImage = async (
  input: UploadInput,
  onProgress: (fraction: number) => void,
): Promise<{ pinId: string }> => {
  const body = await encodeForUpload(input.file).catch((error: unknown) => {
    throw new UploadStepFailed(
      "encode",
      error instanceof Error ? error.message : "could not prepare the image",
    );
  });

  const presignResponse = await fetch("/api/images/upload-url", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fileSize: body.size }),
  }).catch(() => {
    throw new UploadStepFailed("presign", "could not reach the server");
  });

  if (!presignResponse.ok) {
    throw new UploadStepFailed(
      "presign",
      errorFrom(await asJson(presignResponse), "the server refused the upload"),
    );
  }

  const presigned = (await asJson(presignResponse)) as Presigned | null;
  if (!presigned?.url) {
    throw new UploadStepFailed("presign", "the server sent no upload URL");
  }

  await transfer(presigned, body, onProgress);

  const completeResponse = await fetch("/api/images/complete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      objectKey: presigned.objectKey,
      altText: input.altText,
      title: input.title,
      dominantColor: input.dominantColor,
      tags: input.tags,
    }),
  }).catch(() => {
    throw new UploadStepFailed(
      "complete",
      "the image uploaded, but the server could not be reached to finish",
    );
  });

  if (!completeResponse.ok) {
    throw new UploadStepFailed(
      "complete",
      errorFrom(
        await asJson(completeResponse),
        "the server rejected the image",
      ),
    );
  }

  const completed = (await asJson(completeResponse)) as {
    pinId?: string;
  } | null;
  if (!completed?.pinId) {
    throw new UploadStepFailed("complete", "the server sent no image id");
  }

  return { pinId: completed.pinId };
};

/**
 * POST the body straight to S3, as a form, reporting bytes as they leave.
 *
 * **A multipart form, not a raw body**, because the presigned POST's policy
 * lives in those fields — the signature, the key and the `content-length-range`
 * condition. The file must be appended **last**: S3 reads the policy fields
 * before the body, and a file field ahead of them is rejected.
 */
const transfer = (
  presigned: Presigned,
  body: Blob,
  onProgress: (fraction: number) => void,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(presigned.fields)) {
      form.append(name, value);
    }
    form.append("file", new File([body], "upload.webp", { type: ENCODE_TYPE }));

    const request = new XMLHttpRequest();
    request.open("POST", presigned.url);

    /**
     * **A timeout, because the form has no cancel.** Both buttons are disabled
     * while the upload runs, so a transfer that stalls — a dropped connection
     * that never errors, a captive portal swallowing the request — would trap
     * the reader with a progress bar that never moves and no way out but a
     * reload, which loses the file.
     *
     * Two minutes is generous for 400 KB on any connection that works at all,
     * and the presigned POST expires at five, so a transfer still running past
     * two has already lost.
     */
    request.timeout = 120_000;
    request.addEventListener("timeout", () => {
      reject(
        new UploadStepFailed(
          "transfer",
          "the upload timed out — check your connection and try again",
        ),
      );
    });

    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(event.loaded / event.total);
      }
    });

    request.addEventListener("load", () => {
      /**
       * **S3 answers 204 with an empty body on success**, and 4xx with an XML
       * document naming the condition that failed — most often
       * `EntityTooLarge` from `content-length-range`. The status is what to
       * read; the body is XML and parsing it to find a nicer message is not
       * worth it when the client already knows the size limit.
       */
      if (request.status >= 200 && request.status < 300) {
        onProgress(1);
        resolve();
        return;
      }
      reject(
        new UploadStepFailed(
          "transfer",
          request.status === 413 || request.status === 400
            ? "that image was too large to upload"
            : `the storage service refused the upload (${request.status})`,
        ),
      );
    });

    request.addEventListener("error", () => {
      reject(new UploadStepFailed("transfer", "the upload was interrupted"));
    });
    request.addEventListener("abort", () => {
      reject(new UploadStepFailed("transfer", "the upload was cancelled"));
    });

    request.send(form);
  });
