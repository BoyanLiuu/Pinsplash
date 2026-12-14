import "dotenv/config";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import pg from "pg";

import { uploadEnv } from "../src/lib/images/env.ts";

import { SourceTooSmall } from "./lib/ladder.ts";
import {
  SOURCE_CEILING,
  type PublishTarget,
  publishArtwork,
  sourceWidthFor,
} from "./lib/publish.ts";

/**
 * Builds every artwork's variant ladder and uploads it to our own S3 bucket
 * (M12).
 *
 * **Runs on a developer's machine, never in the deployed app**, which is the
 * whole reason `sharp` is a devDependency: it is a native libvips binding, and
 * no route imports it, so no Vercel function bundles it. `probe.ts` records why
 * that is a security position as much as a dependency one.
 *
 * **Resumable, with `cdn_key IS NULL` as its only progress record.** Each
 * artwork is downloaded, encoded into eight files, uploaded, and only then
 * claimed by writing its prefix to the row — `scripts/lib/publish.ts` owns that
 * order and `publish-order.test.ts` pins it. Kill this at any point and every
 * row is either fully published or still pointing at the museum; re-running
 * picks up exactly the ones that are not done. Because keys are the content hash
 * of the source, a re-run rewrites the same bytes to the same keys, so an
 * interrupted artwork leaves no mess to clean up.
 *
 * **It is a long run.** About 2 582 artworks at a second apart is ~43 minutes of
 * downloads alone, plus eight encodes each. Use `--limit` first.
 *
 * ```
 * pnpm publish:variants -- --limit 5     # a trial, five artworks
 * pnpm publish:variants                  # the real run
 * ```
 *
 * **`--limit` takes the first N unpublished rows in feed order, every time.** It
 * is for a trial, not for working through the library in batches: rows that can
 * never publish — the ~6 % whose source is too small — sit at the front of that
 * order for ever and would occupy the same slots on every limited run. The full
 * run passes over them once and gets on with the rest.
 *
 * Requires `DATABASE_URL`, `AWS_REGION`, `S3_IMAGE_BUCKET_NAME` and AWS
 * credentials with `PutObject` on `images/*` — the managed policy M11's stack
 * creates. `infrastructure/README.md` is the runbook.
 */

/**
 * One request a second to the museum, as `scripts/lib/aic.ts` does.
 *
 * Their API docs ask for restraint and this is the heaviest thing we ask of
 * them — 2 582 full-size images. A second apart is slow on purpose; it is also
 * why `--limit` exists.
 */
const REQUEST_INTERVAL_MS = 1000;

/** Two retries on a transient failure, then let the row stay unclaimed. */
const MAX_ATTEMPTS = 3;

/**
 * Stop after this many failures in a row.
 *
 * **Because the per-row catch is otherwise unbounded.** Keeping going is right
 * for a bad artwork and wrong for a bad *environment*: AWS credentials expiring
 * part-way through a 43-minute run — which is likely, not hypothetical — would
 * otherwise fail every remaining row in seconds, burn the museum's goodwill on
 * downloads whose uploads cannot land, and finish with a report naming two
 * thousand "failures" that share one cause. Ten consecutive is far more than any
 * real run of bad rows and far fewer than it takes to do damage.
 *
 * Counted consecutively, not in total: a library with thirty genuinely broken
 * artworks scattered through it should still publish the other 2 550.
 */
const MAX_CONSECUTIVE_FAILURES = 10;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One artwork's source bytes from the museum's IIIF server.
 *
 * **No `Referer`, which Node's `fetch` sends none of by default.** Their CDN
 * answers a request carrying a foreign one with `403 text/html` — measured in
 * `tile-image.tsx`, and the reason every `<img>` in the app sets
 * `referrerPolicy="no-referrer"`. Worth stating rather than relying on: a
 * well-meaning `headers` addition here would turn the whole run into 403s.
 */
const downloadSource = async (target: PublishTarget): Promise<Buffer> => {
  /**
   * **`min(nativeWidth, 1686)`, not a fixed 1686**, which a review corrected.
   *
   * MEASURED (12 December 2026): each image declares its own size pyramid in
   * `info.json`, and a request above it answers `307` down to the largest size
   * that exists — then `403` there if it is still too big. A 736 px artwork
   * asked for 1686 redirects to 843 and 403s; `fetch` follows the redirect, so
   * the script saw a 403 and, correctly, did not retry it. That made every
   * artwork narrower than 1686 permanently unpublishable: 15 of the fixture's
   * 233 rows, so roughly 165 of the library — and precisely the rows
   * `laddersFor`'s native rung was added for, which made that fix unreachable.
   *
   * Asking for the row's own width still redirects for some images (a 1489 px
   * artwork's own width lands on 843), which is why `buildLadder` checks what
   * actually arrived rather than trusting this number.
   */
  const width = sourceWidthFor(target.nativeWidth);
  const url = `https://www.artic.edu/iiif/2/${target.aicImageId}/full/${width},/0/default.jpg`;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) {
      return Buffer.from(await response.arrayBuffer());
    }
    /**
     * **A 403 is not retried.** Their server answers it for a width it will not
     * serve and for a referrer it does not like — neither of which a second
     * attempt changes, and both of which would otherwise cost three requests per
     * row across the whole library.
     */
    if (response.status === 403 || response.status === 404) {
      throw new Error(
        `${response.status} for ${target.aicImageId} at ${width} px`,
      );
    }
    if (attempt === MAX_ATTEMPTS) {
      throw new Error(
        `${response.status} for ${target.aicImageId} after ${attempt}`,
      );
    }
    await sleep(REQUEST_INTERVAL_MS * 2 ** attempt);
  }
  throw new Error("unreachable");
};

const parseLimit = (): number | undefined => {
  const at = process.argv.indexOf("--limit");
  if (at === -1) return undefined;
  const value = Number(process.argv[at + 1]);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `--limit needs a positive integer, got ${process.argv[at + 1]}`,
    );
  }
  return value;
};

const main = async () => {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. It belongs in `.env`, not `.env.local` — see .env.example.",
    );
  }

  /**
   * Read before anything else, so a missing `S3_IMAGE_BUCKET_NAME` fails in a
   * second rather than after the first download and encode.
   *
   * **`uploadEnv()`, not `imageEnv()`**, which a review caught: `imageEnv()`
   * evaluates every `required()` eagerly, so this run demanded
   * `CLOUDFRONT_BASE_URL` — a value it never reads, and one its own "Requires"
   * note above does not list. The same mistake `resolveImages` made in the other
   * direction, and the same fix: ask for the configuration this path actually
   * uses.
   */
  const env = uploadEnv();
  const s3 = new S3Client({ region: env.region });
  const limit = parseLimit();

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    const { rows } = await client.query<{
      id: string;
      aic_image_id: string;
      width: number;
      height: number;
    }>(
      `SELECT "id", "aic_image_id", "width", "height"
         FROM pinsplash.photos
        WHERE "source" = 'aic'
          AND "cdn_key" IS NULL
          AND "aic_image_id" IS NOT NULL
        ORDER BY "feed_rank"
        ${limit ? "LIMIT $1" : ""}`,
      limit ? [limit] : [],
    );

    if (rows.length === 0) {
      process.stdout.write("every artwork is already published\n");
      return;
    }

    process.stdout.write(
      `publishing ${rows.length} artwork(s), sources up to ${SOURCE_CEILING} px, ` +
        `about one download a second\n\n`,
    );

    let done = 0;
    let failed = 0;
    let skipped = 0;
    let consecutiveFailures = 0;
    let totalBytes = 0;
    const startedAt = Date.now();

    for (const row of rows) {
      const at = Date.now();
      try {
        const result = await publishArtwork(
          {
            download: downloadSource,
            upload: async (key, body, contentType) => {
              await s3.send(
                new PutObjectCommand({
                  Bucket: env.bucket,
                  Key: key,
                  Body: body,
                  ContentType: contentType,
                  /**
                   * **A year, immutable, and safe only because the key is the
                   * content hash.** Different bytes are a different key, so
                   * nothing stored here is ever replaced — which is also why a
                   * *re-encode* at different settings needs an invalidation,
                   * written down in `infrastructure/README.md` where an operator
                   * will read it.
                   *
                   * `X-Content-Type-Options` is not set per object: S3 would
                   * store it as metadata and not return it as a header.
                   * CloudFront's ResponseHeadersPolicy adds `nosniff` to every
                   * response, which is where M11 put it.
                   */
                  CacheControl: "public, max-age=31536000, immutable",
                }),
              );
            },
            setCdnKey: async (id, cdnKey) => {
              await client.query(
                `UPDATE pinsplash.photos SET "cdn_key" = $2 WHERE "id" = $1`,
                [id, cdnKey],
              );
            },
          },
          {
            id: row.id,
            aicImageId: row.aic_image_id,
            nativeWidth: row.width,
            nativeHeight: row.height,
          },
        );

        done += 1;
        consecutiveFailures = 0;
        totalBytes += result.bytes;
        process.stdout.write(
          `${done}/${rows.length} ${row.id} → ${result.cdnKey} ` +
            `(${result.variants} files, ${(result.bytes / 1024).toFixed(0)} KB)\n`,
        );
      } catch (error) {
        /**
         * **A source too small is a skip, not a failure.** The museum serves
         * that artwork better than our ladder could, the row keeps its null
         * `cdn_key` and goes on being served by IIIF, and no re-run will change
         * it — so it must not set a non-zero exit code or be reported as
         * something to retry.
         */
        if (error instanceof SourceTooSmall) {
          skipped += 1;
          consecutiveFailures = 0;
          process.stdout.write(`${row.id} skipped: ${error.message}\n`);
        } else {
          /**
           * **One bad artwork does not end the run**, but ten in a row do — see
           * `MAX_CONSECUTIVE_FAILURES`. The row keeps its null `cdn_key`, so it
           * still renders from the museum and the next run tries it again, which
           * is better than stopping 400 rows in and leaving the rest unpublished.
           */
          failed += 1;
          consecutiveFailures += 1;
          process.stdout.write(
            `${row.id} FAILED: ${error instanceof Error ? error.message : error}\n`,
          );
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            throw new Error(
              `${consecutiveFailures} failures in a row — stopping. ` +
                `This is usually the environment, not the artworks: check AWS ` +
                `credentials have not expired and the bucket still exists. ` +
                `${done} published so far; re-run to continue.`,
            );
          }
        }
      }

      // Measured from the start of the row, so encode time counts towards the
      // interval rather than being added to it.
      const wait = REQUEST_INTERVAL_MS - (Date.now() - at);
      if (wait > 0) await sleep(wait);
    }

    const minutes = ((Date.now() - startedAt) / 60_000).toFixed(1);
    process.stdout.write(
      `\n${done} published, ${skipped} skipped (too small — staying on IIIF), ` +
        `${failed} failed, ` +
        `${(totalBytes / 1024 / 1024).toFixed(1)} MB uploaded, ${minutes} min\n`,
    );
    if (failed > 0) {
      process.stdout.write("re-run to retry the failures\n");
      process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
};

// `main().catch()` rather than top-level await, which `tsx` rejects for a `.ts`
// file in a package with no `"type": "module"` — the same shape `ingest-aic.ts`
// and `reset-schema.ts` use.
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
