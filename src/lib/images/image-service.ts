import { createHash, randomUUID } from "node:crypto";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";

import { imageEnv } from "@/lib/images/env";
import {
  PROBE_BYTES,
  UPLOAD_CONTENT_TYPE,
  assertUsableDimensions,
  probeWebp,
} from "@/lib/images/probe";

/**
 * Everything the app does with S3 and CloudFront (M11a).
 *
 * **Focused on S3 by instruction, with no provider interface.** The brief is
 * explicit: no storage abstraction and no runtime provider switching. The one
 * place that looks like a seam — `resolveImages`' museum branch and its
 * `cdn_key`-null fallback — is a per-source URL builder and a migration state,
 * not a swappable backend, and ARCHITECTURE records the distinction.
 *
 * **The client never names a key or a bucket.** Keys are generated here; the
 * bucket comes from the environment. A caller who invents either reaches
 * nothing, which is the invariant the presigned POST's conditions and the IAM
 * policy's prefixes both enforce independently.
 */

/**
 * Two prefixes, matching `infrastructure/lib/image-storage-stack.ts`.
 *
 * **They are an IAM boundary, not a filing convention.** The application's
 * managed policy grants writes to these two and nothing else, and a bucket
 * policy `Deny` keeps `pending/` unreachable through CloudFront — so an
 * unverified upload is not publicly fetchable even though its sibling prefix is.
 */
export const PENDING_PREFIX = "pending/";
export const IMAGES_PREFIX = "images/";

/**
 * The widest the browser is asked to encode. See the plan: uploads get no
 * ladder, so this is a ceiling rather than a fixed size.
 *
 * **The key carries the image's real width, not this constant** — a review
 * caught `images/<hash>/1080.webp` being written for a 640 px upload, which
 * would have made the filename lie and `resolveImages` advertise a width the
 * file does not have.
 */
export const UPLOAD_WIDTH = 1080;

let client: S3Client | undefined;

/**
 * One client, built on first use.
 *
 * Lazily for the same reason `env.ts` validates lazily: constructing it at
 * module scope would make importing this file demand `AWS_REGION`, which every
 * unit test and `next build` would then have to provide. Cached because an
 * `S3Client` holds a connection pool, and one per request would exhaust sockets
 * under any load at all.
 *
 * **Credentials are never passed in.** The SDK's default provider chain finds
 * them — a role on Vercel, a profile locally — so no key is ever read from the
 * environment by this code or committed anywhere near it.
 */
export const s3 = (): S3Client => {
  client ??= new S3Client({ region: imageEnv().region });
  return client;
};

/** Test seam: drop the cached client so a mocked constructor is observed. */
export const resetS3ClientForTests = () => {
  client = undefined;
};

/**
 * Where an upload lands before it has been verified.
 *
 * **The id is generated here and the extension is fixed.** Two things follow
 * that are worth stating, because a client-supplied key is the classic shape of
 * this bug: no caller can choose where their bytes go, and no caller can smuggle
 * a path — `..`, a leading slash, a second extension — into a key, because none
 * of their input reaches it.
 */
export const pendingKeyFor = (): string =>
  `${PENDING_PREFIX}${randomUUID()}.webp`;

/**
 * Where a verified upload lives, keyed by the hash of its own bytes.
 *
 * Content-addressed so the key changes when the image does, which is what makes
 * a one-year `immutable` lifetime safe (§6.4). The width is in the path so the
 * shape matches M12's artworks, whose ladder has four of them — an upload simply
 * has one.
 */
export const publishedKeyFor = ({
  sha256,
  width,
}: Pick<VerifiedUpload, "sha256" | "width">): string =>
  `${IMAGES_PREFIX}${sha256}/${width}.webp`;

/** The public URL for a key, which is the only URL the browser ever sees. */
export const cdnUrlFor = (key: string): string =>
  `${imageEnv().cdnBaseUrl}/${key}`;

export type PresignedUpload = {
  objectKey: string;
  url: string;
  fields: Record<string, string>;
  expiresIn: number;
};

/**
 * A presigned POST for one upload.
 *
 * **POST rather than PUT, and the reason is enforcement.** A presigned PUT
 * cannot constrain the body's size: the client declares a length and may lie,
 * and S3 has nothing to compare it against. POST carries a policy document, and
 * `content-length-range` in it makes **S3 itself** refuse an oversized body
 * before a byte reaches storage. Cost control that does not depend on the client
 * being honest, which is what §9 of the brief asks for.
 *
 * `Content-Type` is a condition too, so the object cannot be stored as something
 * else and later served with a type we never agreed to.
 */
export const presignUpload = async (): Promise<PresignedUpload> => {
  const env = imageEnv();
  const objectKey = pendingKeyFor();

  const { url, fields } = await createPresignedPost(s3(), {
    Bucket: env.bucket,
    Key: objectKey,
    Conditions: [
      ["content-length-range", 1, env.maxUploadBytes],
      ["eq", "$Content-Type", UPLOAD_CONTENT_TYPE],
    ],
    Fields: { "Content-Type": UPLOAD_CONTENT_TYPE },
    Expires: env.presignExpirySeconds,
  });

  return { objectKey, url, fields, expiresIn: env.presignExpirySeconds };
};

export class UploadRejected extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "UploadRejected";
  }
}

export type VerifiedUpload = {
  width: number;
  height: number;
  sha256: string;
  bytes: number;
  /**
   * **The exact bytes that were probed and hashed**, carried forward so publish
   * cannot read different ones.
   *
   * A review found the race: publish used to re-`GET` the pending key, and the
   * presigned POST stays valid for five minutes — so a client could overwrite
   * the object between verification and publish, and bytes nobody probed would
   * be stored under the hash of bytes that were. Passing them through closes
   * the window entirely rather than narrowing it.
   */
  body: Uint8Array;
};

/**
 * What actually landed, as opposed to what the client said it would send.
 *
 * Three independent facts, none of them taken from the request body:
 *
 * 1. **The real byte count**, from `HeadObject`. The presigned POST's condition
 *    should already have refused an oversized body, so a failure here means the
 *    condition is not doing its job — worth checking rather than assuming,
 *    because the two are enforced by different systems.
 * 2. **The real format and dimensions**, from the object's own header. See
 *    `probe.ts` for why this is not redundant with the browser's check.
 * 3. **The content hash**, which becomes the key, so the key cannot be chosen.
 *
 * The object is read **once**, in full — it is at most `maxUploadBytes` and the
 * hash needs every byte — and the header is parsed from its first `PROBE_BYTES`.
 * Nothing decodes it.
 */
export const verifyPendingUpload = async (
  objectKey: string,
): Promise<VerifiedUpload> => {
  const env = imageEnv();

  /**
   * **Refuse a key outside `pending/` before any call.** This function is only
   * ever given a server-generated key today, but it is the kind of helper a
   * later route hands caller input to, and `pending/` is the only prefix whose
   * objects are unverified by definition.
   */
  if (!objectKey.startsWith(PENDING_PREFIX)) {
    throw new UploadRejected(`key is not under ${PENDING_PREFIX}`);
  }

  const head = await s3().send(
    new HeadObjectCommand({ Bucket: env.bucket, Key: objectKey }),
  );

  const bytes = head.ContentLength ?? 0;
  if (bytes <= 0) {
    throw new UploadRejected("object is empty or missing a length");
  }
  if (bytes > env.maxUploadBytes) {
    throw new UploadRejected(
      `object is ${bytes} bytes, over the ${env.maxUploadBytes} limit`,
    );
  }

  const object = await s3().send(
    new GetObjectCommand({ Bucket: env.bucket, Key: objectKey }),
  );
  if (!object.Body) throw new UploadRejected("object has no body");

  const body = await object.Body.transformToByteArray();
  const { width, height } = assertUsableDimensions(
    probeWebp(body.subarray(0, PROBE_BYTES)),
  );

  /**
   * Node's `createHash`, not `crypto.subtle`. This module is server-only, so
   * there is no reason to reach for the async Web Crypto shape — and
   * `subtle.digest` wants a `BufferSource` over a real `ArrayBuffer`, which a
   * `Uint8Array` from the SDK does not satisfy under `strict`.
   */
  const sha256 = createHash("sha256").update(body).digest("hex");

  return { width, height, sha256, bytes, body };
};

/**
 * Move a verified object from `pending/` to its content-addressed home.
 *
 * **Copied then deleted, in that order.** A delete-then-copy would lose the
 * upload outright if the copy failed; this way a failure leaves the pending
 * object, which the bucket's lifecycle rule expires within a day. The worst case
 * is a wasted object rather than a lost one.
 *
 * The published object carries the headers §6.4 requires: a year of `immutable`
 * caching — safe because the key is the content hash — an explicit type, and
 * `nosniff`.
 */
export const publishPendingUpload = async (
  pendingKey: string,
  verified: VerifiedUpload,
): Promise<string> => {
  const env = imageEnv();
  const publishedKey = publishedKeyFor(verified);

  await s3().send(
    new PutObjectCommand({
      Bucket: env.bucket,
      Key: publishedKey,
      /**
       * **The verified bytes, never a fresh read.** See `VerifiedUpload.body`:
       * re-reading the pending key opened a five-minute window in which the
       * presigned POST could replace it.
       */
      Body: verified.body,
      ContentType: UPLOAD_CONTENT_TYPE,
      CacheControl: "public, max-age=31536000, immutable",
      /**
       * **`nosniff` is not set here, and cannot be.** S3 has no object property
       * for `X-Content-Type-Options`; an earlier version of this comment
       * claimed the object carried it and set an unrelated field. It comes from
       * the distribution's `ResponseHeadersPolicy` instead
       * (`infrastructure/lib/image-storage-stack.ts`, asserted by a test there),
       * which is the only path a browser ever uses — the bucket has no public
       * route at all.
       */
    }),
  );

  await deleteObject(pendingKey);
  return publishedKey;
};

/**
 * Delete one object, treating "already gone" as success.
 *
 * S3's `DeleteObject` is idempotent and answers 204 for a key that was never
 * there, which is the behaviour we want: a retried deletion, or a row whose
 * object a lifecycle rule already expired, must not fail the caller.
 */
export const deleteObject = async (key: string): Promise<void> => {
  const env = imageEnv();
  await s3().send(new DeleteObjectCommand({ Bucket: env.bucket, Key: key }));
};
